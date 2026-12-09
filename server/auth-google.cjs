/* Google sign-in (OpenID Connect, authorization-code flow with PKCE).

   Flow: the frontend opens /api/auth/google/start, the backend sends the browser
   to Google with a single-use state and an S256 code challenge, Google returns a
   code to /api/auth/google/callback, the backend swaps it for an ID token, checks
   the RS256 signature against Google's published keys plus issuer, audience,
   expiry, nonce and email_verified, then creates or links a CITIZEN account.

   The session token never travels in a URL: the callback issues a 2-minute
   single-use login code that the frontend swaps at /api/auth/google/exchange.

   Accounts created or reached here are always role 'citizen'. An email that
   belongs to a staff account is refused, so Google access to a mailbox never
   becomes municipal authority. */
const crypto = require('crypto')
const accounts = require('./accounts.cjs')

const STATE_TTL_MS = 10 * 60 * 1000
const LOGIN_CODE_TTL_MS = 2 * 60 * 1000
const ISSUERS = ['https://accounts.google.com', 'accounts.google.com']
const MAX_KEYS = 1000

const env = (name, fallback) => {
  const value = String(process.env[name] || '').trim()
  return value || fallback
}
const endpoints = () => ({
  auth: env('GOOGLE_AUTH_URL', 'https://accounts.google.com/o/oauth2/v2/auth'),
  token: env('GOOGLE_TOKEN_URL', 'https://oauth2.googleapis.com/token'),
  jwks: env('GOOGLE_JWKS_URL', 'https://www.googleapis.com/oauth2/v3/certs'),
})
const clientId = () => env('GOOGLE_CLIENT_ID', '')
const clientSecret = () => env('GOOGLE_CLIENT_SECRET', '')
const redirectUri = () => env('GOOGLE_REDIRECT_URI', '')

function isConfigured() { return Boolean(clientId() && clientSecret() && redirectUri()) }

/* A frontend return address is only accepted from an origin the operator listed in
   AUTH_REDIRECT_ORIGINS, so a crafted return_to cannot be used as an open redirect. */
function allowedReturnTo(value) {
  if (typeof value !== 'string' || !value) return ''
  if (value.includes('#')) return null
  let url
  try { url = new URL(value) } catch { return null }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null
  const allowed = String(process.env.AUTH_REDIRECT_ORIGINS || '').split(',').map(o => o.trim()).filter(Boolean)
  return allowed.includes(url.origin) ? url.toString() : null
}

function badRequest(message, status = 400) { return Object.assign(new Error(message), { status }) }

function mount({ app, db, hashToken }) {
  accounts.ensureIdentityColumns(db)
  db.exec(`CREATE TABLE IF NOT EXISTS oauth_states(
    state TEXT PRIMARY KEY, verifier TEXT NOT NULL, nonce TEXT NOT NULL,
    returnTo TEXT NOT NULL DEFAULT '', createdTs INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS login_codes(
    code TEXT PRIMARY KEY, username TEXT NOT NULL, createdTs INTEGER NOT NULL);`)

  let keyCache = { keys: [], fetchedAt: 0 }
  const starts = new Map() // per-IP start attempts, in-memory and bounded

  async function googleKeys(force) {
    const maxAge = 60 * 60 * 1000
    if (!force && keyCache.keys.length && Date.now() - keyCache.fetchedAt < maxAge) return keyCache.keys
    let data
    try {
      const res = await fetch(endpoints().jwks, { signal: AbortSignal.timeout(10000) })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      data = await res.json()
    } catch (err) {
      if (keyCache.keys.length) return keyCache.keys // a stale key set beats locking everyone out
      throw badRequest('Google sign-in could not be verified right now. Please try again.', 503)
    }
    const keys = Array.isArray(data && data.keys) ? data.keys.filter(k => k && k.kty === 'RSA' && k.n && k.e) : []
    if (!keys.length) throw badRequest('Google sign-in could not be verified right now. Please try again.', 503)
    keyCache = { keys, fetchedAt: Date.now() }
    return keys
  }

  function verifySignature(idToken, keys) {
    const parts = String(idToken || '').split('.')
    if (parts.length !== 3) return null
    const [head, payload, signature] = parts
    let header
    try { header = JSON.parse(Buffer.from(head, 'base64url').toString('utf8')) } catch { return null }
    if (!header || header.alg !== 'RS256') return null
    const candidates = keys.filter(k => !header.kid || k.kid === header.kid)
    for (const jwk of candidates.length ? candidates : keys) {
      try {
        const key = crypto.createPublicKey({ key: jwk, format: 'jwk' })
        if (crypto.verify('RSA-SHA256', Buffer.from(`${head}.${payload}`), key, Buffer.from(signature, 'base64url')))
          return JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'))
      } catch { /* wrong key: try the next one */ }
    }
    return null
  }

  async function verifyIdToken(idToken, expectedNonce) {
    let claims = verifySignature(idToken, await googleKeys(false))
    if (!claims) claims = verifySignature(idToken, await googleKeys(true)) // key rotation
    if (!claims) throw badRequest('Google returned a token that could not be verified')
    const audience = Array.isArray(claims.aud) ? claims.aud : [claims.aud]
    if (!ISSUERS.includes(claims.iss)) throw badRequest('Google token came from an unexpected issuer')
    if (!audience.includes(clientId())) throw badRequest('Google token was issued for a different application')
    if (claims.azp && claims.azp !== clientId()) throw badRequest('Google token was issued for a different application')
    if (typeof claims.exp !== 'number' || claims.exp * 1000 < Date.now() - 60000) throw badRequest('Google token has expired')
    if (typeof claims.iat === 'number' && claims.iat * 1000 > Date.now() + 300000) throw badRequest('Google token is not valid yet')
    if (claims.nonce !== expectedNonce) throw badRequest('Google token does not match this sign-in attempt')
    if (claims.email_verified !== true && claims.email_verified !== 'true') throw badRequest('That Google account has no verified email address')
    if (typeof claims.sub !== 'string' || !claims.sub) throw badRequest('Google token has no subject')
    return claims
  }

  async function exchangeCode(code, verifier) {
    const body = new URLSearchParams({
      code, client_id: clientId(), client_secret: clientSecret(), redirect_uri: redirectUri(),
      grant_type: 'authorization_code', code_verifier: verifier,
    })
    let data
    try {
      const res = await fetch(endpoints().token, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body,
        signal: AbortSignal.timeout(15000),
      })
      data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data && data.error ? String(data.error) : `HTTP ${res.status}`)
    } catch (err) {
      console.error(`google token exchange failed: ${err.message}`)
      throw badRequest('Google sign-in could not be completed. Please try again.')
    }
    if (typeof data.id_token !== 'string') throw badRequest('Google did not return an identity token')
    return data.id_token
  }

  /* Citizen-only account resolution. Existing citizen accounts are reused and
     linked to the Google subject; staff accounts are refused, never linked. */
  function resolveAccount(email, sub, name) {
    const bySub = db.prepare('SELECT * FROM users WHERE google_sub=?').get(sub)
    if (bySub) return { user: accounts.publicUser(bySub) }
    const byEmail = db.prepare('SELECT * FROM users WHERE email=?').get(email)
    if (byEmail) {
      if (byEmail.role !== 'citizen') throw badRequest('This email belongs to a staff account. Sign in with your staff username and password.', 403)
      if (byEmail.google_sub && byEmail.google_sub !== sub) throw badRequest('This email is already linked to a different Google account.', 403)
      db.prepare('UPDATE users SET google_sub=?, email_verified=1 WHERE username=?').run(sub, byEmail.username)
      return { user: accounts.publicUser({ ...byEmail, google_sub: sub }) }
    }
    return { user: accounts.createCitizen(db, { email, name, googleSub: sub }) }
  }

  function issueLoginCode(username) {
    const code = crypto.randomBytes(24).toString('hex')
    db.prepare('INSERT INTO login_codes(code,username,createdTs) VALUES (?,?,?)').run(hashToken(code), username, Date.now())
    return code
  }

  app.get('/api/auth/google/start', (req, res) => {
    if (!isConfigured()) return res.status(503).json({ error: 'Google sign-in is not configured on this server' })
    const now = Date.now()
    const ip = req.ip || (req.socket && req.socket.remoteAddress) || 'unknown'
    // Generous per-connection cap: several visitors can share one address on a demo
    // link, and a Google start costs nothing, so one visitor must not lock the rest out.
    const recent = (starts.get(ip) || []).filter(ts => now - ts < 10 * 60 * 1000)
    if (recent.length >= 120) {
      res.set('Retry-After', String(Math.ceil((recent[0] + 10 * 60 * 1000 - now) / 1000)))
      return res.status(429).json({ error: 'Too many sign-in attempts. Please wait a few minutes.' })
    }
    recent.push(now)
    if (!starts.has(ip) && starts.size >= MAX_KEYS) starts.delete(starts.keys().next().value)
    starts.set(ip, recent)

    const returnTo = allowedReturnTo(req.query.return_to)
    if (returnTo === null) return res.status(400).json({ error: 'return_to is not an allowed frontend address' })
    const state = crypto.randomBytes(24).toString('hex')
    const verifier = crypto.randomBytes(32).toString('base64url')
    const challenge = crypto.createHash('sha256').update(verifier).digest('base64url')
    const nonce = crypto.randomBytes(16).toString('base64url')
    db.prepare('INSERT INTO oauth_states(state,verifier,nonce,returnTo,createdTs) VALUES (?,?,?,?,?)').run(state, verifier, nonce, returnTo, now)

    const url = new URL(endpoints().auth)
    url.searchParams.set('client_id', clientId())
    url.searchParams.set('redirect_uri', redirectUri())
    url.searchParams.set('response_type', 'code')
    url.searchParams.set('scope', 'openid email profile')
    url.searchParams.set('state', state)
    url.searchParams.set('nonce', nonce)
    url.searchParams.set('code_challenge', challenge)
    url.searchParams.set('code_challenge_method', 'S256')
    url.searchParams.set('prompt', 'select_account')
    if (req.query.format === 'json') return res.json({ authUrl: url.toString(), expiresInSec: Math.round(STATE_TTL_MS / 1000) })
    res.redirect(302, url.toString())
  })

  app.get('/api/auth/google/callback', async (req, res, next) => {
    if (!isConfigured()) return res.status(503).json({ error: 'Google sign-in is not configured on this server' })
    const state = typeof req.query.state === 'string' ? req.query.state : ''
    const row = state ? db.prepare('SELECT * FROM oauth_states WHERE state=?').get(state) : null
    if (row) db.prepare('DELETE FROM oauth_states WHERE state=?').run(state) // single use, success or not
    const returnTo = row ? row.returnTo : ''
    const fail = (status, message) => {
      if (returnTo) return res.redirect(302, `${returnTo}#error=${encodeURIComponent(message)}`)
      return res.status(status).json({ error: message })
    }
    if (typeof req.query.error === 'string') return fail(400, 'Google sign-in was cancelled')
    if (!row) return fail(400, 'This sign-in attempt is unknown or was already used')
    if (Date.now() - row.createdTs > STATE_TTL_MS) return fail(400, 'This sign-in attempt expired. Please start again')
    const code = typeof req.query.code === 'string' ? req.query.code : ''
    if (!code) return fail(400, 'Google did not return an authorization code')
    try {
      const idToken = await exchangeCode(code, row.verifier)
      const claims = await verifyIdToken(idToken, row.nonce)
      const email = accounts.normalizeEmail(claims.email)
      if (!email) return fail(400, 'That Google account has no usable email address')
      const { user } = resolveAccount(email, claims.sub, claims.name)
      if (returnTo) return res.redirect(302, `${returnTo}#code=${encodeURIComponent(issueLoginCode(user.username))}`)
      return res.json({ token: accounts.issueSession(db, hashToken, user.username), user })
    } catch (err) {
      if (err && err.status) return fail(err.status, err.message)
      next(err)
    }
  })

  app.post('/api/auth/google/exchange', (req, res) => {
    const code = req.body && typeof req.body.code === 'string' ? req.body.code.trim() : ''
    const invalid = () => res.status(400).json({ error: 'This sign-in code is not valid or has expired' })
    if (!/^[0-9a-f]{48}$/.test(code)) return invalid()
    const row = db.prepare('SELECT * FROM login_codes WHERE code=?').get(hashToken(code))
    if (row) db.prepare('DELETE FROM login_codes WHERE code=?').run(hashToken(code))
    if (!row || Date.now() - row.createdTs > LOGIN_CODE_TTL_MS) return invalid()
    const user = db.prepare('SELECT * FROM users WHERE username=?').get(row.username)
    if (!user) return invalid()
    res.json({ token: accounts.issueSession(db, hashToken, user.username), user: accounts.publicUser(user) })
  })

  return { starts, isConfigured }
}

module.exports = { mount, isConfigured, allowedReturnTo, STATE_TTL_MS, LOGIN_CODE_TTL_MS }
