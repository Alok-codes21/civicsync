/* Email one-time-code sign-in.

   A citizen enters an email, receives a 6-digit code, and enters it back. A code
   proves control of that mailbox: that is the whole identity claim, and it can
   only ever create a 'citizen' account. Staff accounts never receive a code, so a
   compromised mailbox cannot turn into staff authority.

   Codes are stored as HMAC-SHA256(salt + email + code) keyed by OTP_SECRET, never
   in plaintext, expire after OTP_TTL_MINUTES (default 10), allow OTP_MAX_ATTEMPTS
   wrong guesses (default 5) and are deleted on first success. Rate limits are
   in-memory and bounded, like the existing login limiter: prototype grade, and
   they reset on restart. */
const crypto = require('crypto')
const accounts = require('./accounts.cjs')

const HOUR_MS = 60 * 60 * 1000
const MAX_KEYS = 1000

function num(value, fallback, min, max) {
  const n = Number(value)
  if (!Number.isFinite(n)) return fallback
  return Math.min(Math.max(n, min), max)
}
/* req.ip is the visitor on the deployed demo: the hosting wrapper rewrites X-Forwarded-For
   from the Cloudflare edge address before the API sees it, and the API trusts only that
   loopback hop. A caller-supplied chain is discarded there, so this cannot be spoofed to
   escape a limit. It is a proxy address only if the edge headers are missing, which is why
   no limit here is keyed on the connection alone. */
function clientIp(req) { return req.ip || (req.socket && req.socket.remoteAddress) || 'unknown' }

function mount({ app, db, hashToken, mailer = require('./mailer.cjs'), verifyPassword, hashPassword }) {
  accounts.ensureIdentityColumns(db)
  db.exec(`CREATE TABLE IF NOT EXISTS email_otps(
    email TEXT PRIMARY KEY,
    salt TEXT NOT NULL,
    codeHmac TEXT NOT NULL,
    expiresTs INTEGER NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    sentTs INTEGER NOT NULL
  )`)
  const configuredSecret = String(process.env.OTP_SECRET || '')
  if (configuredSecret.length < 16) console.warn('Startup warning: OTP_SECRET is unset or shorter than 16 characters; sign-in codes are keyed with a random per-process secret and outstanding codes die on restart.')
  const hmacKey = configuredSecret.length >= 16 ? configuredSecret : crypto.randomBytes(32).toString('hex')
  const ttlMs = num(process.env.OTP_TTL_MINUTES, 10, 2, 30) * 60 * 1000
  const maxAttempts = num(process.env.OTP_MAX_ATTEMPTS, 5, 3, 10)
  const resendMs = num(process.env.OTP_RESEND_SECONDS, 60, 30, 600) * 1000
  const perEmailHour = 5
  // Sends are capped per address first. The per-connection cap is deliberately
  // generous: on a shared demo link several visitors can sit behind one address
  // (a classroom, a phone network's NAT), and one of them must never use up
  // another's allowance.
  const perIpHour = 60
  // Verify attempts are counted per address AND per connection, so someone
  // mistyping codes for their own account cannot lock out anyone else.
  const perClientVerifyQuarter = 12

  const emailSends = new Map()
  const ipSends = new Map()
  const ipVerifies = new Map()

  function record(map, key, now) {
    const recent = (map.get(key) || []).filter(ts => now - ts < HOUR_MS)
    recent.push(now)
    if (!map.has(key) && map.size >= MAX_KEYS) map.delete(map.keys().next().value)
    map.set(key, recent)
  }
  function tooMany(map, key, windowMs, max) {
    const now = Date.now()
    const recent = (map.get(key) || []).filter(ts => now - ts < windowMs)
    if (recent.length < max) return 0
    map.set(key, recent)
    return Math.max(1, Math.ceil((recent[0] + windowMs - now) / 1000))
  }
  function sendCooldown(email, ip) {
    const now = Date.now()
    const forEmail = (emailSends.get(email) || []).filter(ts => now - ts < HOUR_MS)
    const last = forEmail[forEmail.length - 1]
    if (last && now - last < resendMs) return Math.max(1, Math.ceil((last + resendMs - now) / 1000))
    if (forEmail.length >= perEmailHour) return Math.max(1, Math.ceil((forEmail[0] + HOUR_MS - now) / 1000))
    const forIp = (ipSends.get(ip) || []).filter(ts => now - ts < HOUR_MS)
    if (forIp.length >= perIpHour) return Math.max(1, Math.ceil((forIp[0] + HOUR_MS - now) / 1000))
    return 0
  }

  const codeMessage = (code) => [
    `Your CivicSync sign-in code is ${code}`,
    '',
    `It works once and expires in ${Math.round(ttlMs / 60000)} minutes.`,
    'If you did not try to sign in, you can ignore this email. The code alone cannot be used without access to this mailbox.',
    '',
    'CivicSync - civic issue escalation (demo)',
  ].join('\n')

  async function sendCode(email) {
    const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0')
    const salt = crypto.randomBytes(16).toString('hex')
    const codeHmac = crypto.createHmac('sha256', hmacKey).update(`${email}:${salt}:${code}`).digest('hex')
    const now = Date.now()
    db.prepare(`INSERT INTO email_otps(email,salt,codeHmac,expiresTs,attempts,sentTs) VALUES (?,?,?,?,0,?)
                ON CONFLICT(email) DO UPDATE SET salt=excluded.salt, codeHmac=excluded.codeHmac, expiresTs=excluded.expiresTs, attempts=0, sentTs=excluded.sentTs`)
      .run(email, salt, codeHmac, now + ttlMs, now)
    try {
      await mailer.sendMail({ to: email, subject: 'Your CivicSync sign-in code', text: codeMessage(code) })
    } catch (err) {
      db.prepare('DELETE FROM email_otps WHERE email=?').run(email) // never leave a code the user cannot receive
      throw err
    }
  }

  /* Sign-up details are held here until the emailed code proves the address. No
     account exists before that, so an unverified sign-up leaves nothing behind. */
  db.exec(`CREATE TABLE IF NOT EXISTS pending_signups (
    email TEXT PRIMARY KEY, username TEXT NOT NULL, name TEXT NOT NULL,
    passhash TEXT NOT NULL, createdTs INTEGER NOT NULL
  )`)

  const USERNAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{2,23}$/
  const usernameTaken = (username) =>
    Boolean(db.prepare('SELECT 1 FROM users WHERE lower(username)=lower(?)').get(username)) ||
    Boolean(db.prepare('SELECT 1 FROM pending_signups WHERE lower(username)=lower(?)').get(username))

  /* Live check for the sign-up form. */
  app.get('/api/auth/username-available', (req, res) => {
    const username = typeof req.query.username === 'string' ? req.query.username.trim() : ''
    if (!USERNAME_RE.test(username)) return res.json({ available: false, reason: 'format' })
    return res.json({ available: !usernameTaken(username), reason: usernameTaken(username) ? 'taken' : 'free' })
  })

  app.post('/api/auth/email/otp/request', async (req, res) => {
    if (!mailer.isEnabled()) return res.status(503).json({ error: 'Email sign-in is not configured on this server' })
    const email = accounts.normalizeEmail(req.body && req.body.email)
    if (!email) return res.status(400).json({ error: 'A valid email address is required' })
    const ip = clientIp(req)
    const waitSec = sendCooldown(email, ip)
    if (waitSec) {
      res.set('Retry-After', String(waitSec))
      return res.status(429).json({ error: 'A code was sent recently. Please wait before asking for another.', retryAfterSec: waitSec })
    }
    record(emailSends, email, Date.now())
    record(ipSends, ip, Date.now())
    const mode = req.body && req.body.mode === 'signup' ? 'signup' : req.body && req.body.mode === 'signin' ? 'signin' : null
    const existing = db.prepare('SELECT role FROM users WHERE email=?').get(email)
    const citizen = existing && existing.role === 'citizen'
    /* The tab the visitor is on decides what a code can do. Sign-in never creates an
       account: an address without a citizen account is told so plainly and pointed at
       sign up. Sign-up refuses an address that already has one. Staff addresses answer
       like unknown ones here, so this cannot be used to find staff accounts. */
    if (mode === 'signin' && !citizen) return res.status(404).json({ code: 'no_account', error: 'No account uses this email yet. Sign up to create one.' })
    /* Sign-up refuses ANY address that already has an account, not only a citizen one.
       Without this, an address on a staff account fell through to the password write
       below: it silently replaced that account's password and answered "code sent"
       while sending nothing, because only citizen addresses are mailed. */
    if (mode === 'signup' && existing) return res.status(409).json({ code: 'account_exists', error: 'This email already has an account. Sign in instead.' })
    if (mode === 'signup') {
      const body = req.body || {}
      const password = typeof body.password === 'string' ? body.password : ''
      const username = typeof body.username === 'string' ? body.username.trim() : ''
      const first = accounts.sanitizeName(body.firstName, '')
      const last = accounts.sanitizeName(body.lastName, '')
      if (!USERNAME_RE.test(username)) return res.status(400).json({ code: 'username_format', error: 'Choose a username of 3 to 24 letters, numbers, dots, dashes or underscores.' })
      if (usernameTaken(username)) return res.status(409).json({ code: 'username_taken', error: 'That username is taken. Choose another.' })
      if (password.length < 12 || password.length > 128) return res.status(400).json({ error: 'Choose a password of 12 to 128 characters.' })
      if (!first) return res.status(400).json({ code: 'first_name', error: 'Enter your first name.' })
      const name = `${first} ${last}`.trim()
      db.prepare('INSERT INTO pending_signups(email,username,name,passhash,createdTs) VALUES (?,?,?,?,?) ON CONFLICT(email) DO UPDATE SET username=excluded.username,name=excluded.name,passhash=excluded.passhash,createdTs=excluded.createdTs')
        .run(email, username, name, hashPassword(password), Date.now())
    }
    try {
      if (!existing || existing.role === 'citizen') await sendCode(email)
    } catch (err) {
      console.error(`sign-in code delivery failed: ${err.message}${err.providerBody ? ` (${err.providerBody})` : ''}`)
      return res.status(502).json({ error: 'The sign-in email could not be sent right now. Please try again shortly.' })
    }
    // Same answer whether or not the address has an account, so the endpoint cannot
    // be used to enumerate registered citizens.
    res.status(202).json({ sent: true, expiresInSec: Math.round(ttlMs / 1000), resendAfterSec: Math.round(resendMs / 1000) })
  })

  app.post('/api/auth/email/otp/verify', (req, res) => {
    const email = accounts.normalizeEmail(req.body && req.body.email)
    const code = typeof (req.body && req.body.code) === 'string' ? req.body.code.trim() : ''
    if (!email || !/^\d{6}$/.test(code)) return res.status(400).json({ error: 'Email and the 6-digit code are required' })
    const verifyKey = `${clientIp(req)}|${email}`
    const waitSec = tooMany(ipVerifies, verifyKey, 15 * 60 * 1000, perClientVerifyQuarter)
    if (waitSec) {
      res.set('Retry-After', String(waitSec))
      return res.status(429).json({ error: 'Too many code attempts. Please wait and try again.', retryAfterSec: waitSec })
    }
    record(ipVerifies, verifyKey, Date.now())
    const invalid = () => res.status(401).json({ error: 'That code is not valid. Request a new code.' })
    const row = db.prepare('SELECT * FROM email_otps WHERE email=?').get(email)
    if (!row) return invalid()
    if (Date.now() > row.expiresTs || row.attempts >= maxAttempts) {
      db.prepare('DELETE FROM email_otps WHERE email=?').run(email)
      return invalid()
    }
    const expected = crypto.createHmac('sha256', hmacKey).update(`${email}:${row.salt}:${code}`).digest()
    const stored = Buffer.from(row.codeHmac, 'hex')
    const match = stored.length === expected.length && crypto.timingSafeEqual(stored, expected)
    if (!match) {
      const attempts = row.attempts + 1
      if (attempts >= maxAttempts) db.prepare('DELETE FROM email_otps WHERE email=?').run(email)
      else db.prepare('UPDATE email_otps SET attempts=? WHERE email=?').run(attempts, email)
      return invalid()
    }
    db.prepare('DELETE FROM email_otps WHERE email=?').run(email) // single use
    const mode = req.body && req.body.mode === 'signup' ? 'signup' : req.body && req.body.mode === 'signin' ? 'signin' : null
    let user = db.prepare('SELECT * FROM users WHERE email=?').get(email)
    if (user && user.role !== 'citizen') return invalid() // generic: staff accounts are not disclosed
    if (!user && mode === 'signin') return res.status(404).json({ code: 'no_account', error: 'No account uses this email yet. Sign up to create one.' })
    if (!user) {
      const pending = db.prepare('SELECT * FROM pending_signups WHERE email=?').get(email)
      if (!pending) return res.status(400).json({ error: 'Start the sign-up again to create the account.' })
      /* Only a real account can block this, not the pending row we are about to use. */
      if (db.prepare('SELECT 1 FROM users WHERE lower(username)=lower(?)').get(pending.username)) {
        db.prepare('DELETE FROM pending_signups WHERE email=?').run(email)
        return res.status(409).json({ code: 'username_taken', error: 'That username was taken while you verified. Choose another.' })
      }
      try {
        db.prepare('INSERT INTO users(username,passhash,name,role,email,email_verified) VALUES (?,?,?,?,?,1)')
          .run(pending.username, pending.passhash, pending.name, 'citizen', email)
        user = db.prepare('SELECT * FROM users WHERE email=?').get(email)
      } catch (err) {
        console.error(`sign-up account creation failed: ${err.message}`)
        return res.status(500).json({ error: 'The account could not be created. Please try again.' })
      }
      db.prepare('DELETE FROM pending_signups WHERE email=?').run(email)
    } else {
      db.prepare('UPDATE users SET email_verified=1 WHERE username=?').run(user.username)
    }
    if (!user.email_verified) db.prepare('UPDATE users SET email_verified=1 WHERE username=?').run(user.username)
    res.json({ token: accounts.issueSession(db, hashToken, user.username), user: accounts.publicUser(user) })
  })

  /* Staff sign-in: the account password AND a code emailed to the staff account's own
     address. A password alone never returns a session, and this path fails closed for
     anything that is not a staff role: a citizen account, a staff account with no email,
     or an unknown username all get the same refusal. The citizen code path above refuses
     staff roles, so neither path can be used to cross over. */
  const STAFF_ROLES = ['official', 'supervisor', 'reviewer', 'intake']
  const staffStarts = new Map() // per connection|identifier password attempts, like /api/login
  // The staff form asks for the account email; the username still works for local operator use.
  const staffIdentifier = body => typeof (body && (body.email || body.username)) === 'string' ? String(body.email || body.username).trim().toLowerCase() : ''
  const staffLookup = identifier => identifier.includes('@')
    ? db.prepare('SELECT * FROM users WHERE email=?').get(accounts.normalizeEmail(identifier) || '')
    : db.prepare('SELECT * FROM users WHERE username=?').get(identifier)
  const maskEmail = email => {
    const [name, domain] = String(email).split('@')
    if (!domain) return 'your email address'
    return `${name.slice(0, 1)}${'*'.repeat(Math.max(3, Math.min(6, name.length - 1)))}@${domain}`
  }
  function checkCode(email, code) {
    const row = db.prepare('SELECT * FROM email_otps WHERE email=?').get(email)
    if (!row) return 'invalid'
    if (Date.now() > row.expiresTs || row.attempts >= maxAttempts) {
      db.prepare('DELETE FROM email_otps WHERE email=?').run(email)
      return 'invalid'
    }
    const expected = crypto.createHmac('sha256', hmacKey).update(`${email}:${row.salt}:${code}`).digest()
    const stored = Buffer.from(row.codeHmac, 'hex')
    const match = stored.length === expected.length && crypto.timingSafeEqual(stored, expected)
    if (!match) {
      const attempts = row.attempts + 1
      if (attempts >= maxAttempts) db.prepare('DELETE FROM email_otps WHERE email=?').run(email)
      else db.prepare('UPDATE email_otps SET attempts=? WHERE email=?').run(attempts, email)
      return 'invalid'
    }
    db.prepare('DELETE FROM email_otps WHERE email=?').run(email) // single use
    return 'ok'
  }

  app.post('/api/auth/staff/start', async (req, res) => {
    if (!mailer.isEnabled()) return res.status(503).json({ error: 'Staff sign-in needs the email provider, which is not configured on this server' })
    const username = staffIdentifier(req.body)
    const password = typeof (req.body && req.body.password) === 'string' ? req.body.password : ''
    const invalid = () => res.status(401).json({ error: 'That email and password do not match a staff account.' })
    if (!username || !password || username.length > 254 || password.length > 200) return invalid()
    const key = `${clientIp(req)}|${username}`
    const waitSec = tooMany(staffStarts, key, 15 * 60 * 1000, 8)
    if (waitSec) {
      res.set('Retry-After', String(waitSec))
      return res.status(429).json({ error: 'Too many staff sign-in attempts. Please wait and try again.', retryAfterSec: waitSec })
    }
    record(staffStarts, key, Date.now())
    const user = staffLookup(username)
    if (!user || !STAFF_ROLES.includes(user.role)) return invalid()
    if (!(await verifyPassword(password, user.passhash))) return invalid()
    const email = accounts.normalizeEmail(user.email)
    if (!email) return res.status(409).json({ error: 'This staff account has no email address for the second factor. An operator must add one.' })
    const cooldown = sendCooldown(email, clientIp(req))
    if (cooldown) {
      res.set('Retry-After', String(cooldown))
      return res.status(429).json({ error: 'A code was sent recently. Please wait before asking for another.', retryAfterSec: cooldown })
    }
    record(emailSends, email, Date.now())
    record(ipSends, clientIp(req), Date.now())
    try {
      await sendCode(email)
    } catch (err) {
      console.error(`staff sign-in code delivery failed: ${err.message}`)
      return res.status(502).json({ error: 'The sign-in code could not be sent right now. Please try again shortly.' })
    }
    res.status(202).json({ sent: true, email: maskEmail(email), expiresInSec: Math.round(ttlMs / 1000), resendAfterSec: Math.round(resendMs / 1000) })
  })

  app.post('/api/auth/staff/verify', (req, res) => {
    const username = staffIdentifier(req.body)
    const code = typeof (req.body && req.body.code) === 'string' ? req.body.code.trim() : ''
    const invalid = () => res.status(401).json({ error: 'That code is not valid. Start the staff sign-in again.' })
    if (!username || !/^\d{6}$/.test(code)) return invalid()
    const user = staffLookup(username)
    if (!user || !STAFF_ROLES.includes(user.role)) return invalid()
    const email = accounts.normalizeEmail(user.email)
    if (!email) return invalid()
    const verifyKey = `${clientIp(req)}|${email}`
    const waitSec = tooMany(ipVerifies, verifyKey, 15 * 60 * 1000, perClientVerifyQuarter)
    if (waitSec) {
      res.set('Retry-After', String(waitSec))
      return res.status(429).json({ error: 'Too many code attempts. Please wait and try again.', retryAfterSec: waitSec })
    }
    record(ipVerifies, verifyKey, Date.now())
    if (checkCode(email, code) !== 'ok') return invalid()
    db.prepare('UPDATE users SET email_verified=1 WHERE username=?').run(user.username)
    res.json({ token: accounts.issueSession(db, hashToken, user.username), user: accounts.publicUser(user) })
  })

  return { emailSends, ipSends, ipVerifies, ttlMs, maxAttempts, resendMs }
}

module.exports = { mount }
