/* Identity helpers shared by Google sign-in and email one-time-code sign-in.

   Authorization rule enforced here: these two flows can only ever produce a
   'citizen' account. Staff roles (official, supervisor, reviewer, intake) are
   created only by seeding or scripts/provision-user.cjs and keep password login.
   An email that belongs to a staff account is never linked to Google or to an
   email code, so controlling a mailbox cannot buy staff authority. */
const crypto = require('crypto')

const EMAIL_MAX = 254
const EMAIL_RE = /^[a-z0-9!#$%&'*+/=?^_`{|}~.-]+@[a-z0-9-]+(\.[a-z0-9-]+)+$/
// Stored in users.passhash for accounts that have no password at all. It has no
// 'scrypt:' prefix, so verifyPassword/verifyPasswordAsync can never match it.
const NO_PASSWORD = 'no-password'

function normalizeEmail(value) {
  if (typeof value !== 'string') return null
  const email = value.trim().toLowerCase()
  if (!email || email.length > EMAIL_MAX || email.includes('..')) return null
  return EMAIL_RE.test(email) ? email : null
}

function ensureIdentityColumns(db) {
  const cols = db.prepare('PRAGMA table_info(users)').all().map(c => c.name)
  const columns = { email: 'TEXT', google_sub: 'TEXT', email_verified: 'INTEGER DEFAULT 0', created_via: "TEXT DEFAULT 'password'" }
  for (const [name, type] of Object.entries(columns)) if (!cols.includes(name)) db.exec(`ALTER TABLE users ADD COLUMN ${name} ${type}`)
  // Partial unique indexes: every linked email and Google subject is unique, while
  // the many accounts without one stay NULL and unconstrained.
  db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email ON users(email) WHERE email IS NOT NULL;
           CREATE UNIQUE INDEX IF NOT EXISTS idx_users_google_sub ON users(google_sub) WHERE google_sub IS NOT NULL;`)
}

function sanitizeName(value, fallback) {
  if (typeof value !== 'string') return fallback
  const name = value.replace(/[\x00-\x1f\x7f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 100)
  return name || fallback
}

function uniqueUsername(db, email) {
  const raw = email.split('@')[0].toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 40)
  const stem = raw.length >= 3 ? raw : `${raw}citizen`.slice(0, 40)
  for (let i = 0; i < 50; i++) {
    const candidate = i === 0 ? stem : `${stem}-${i + 1}`
    if (!db.prepare('SELECT 1 FROM users WHERE username=?').get(candidate)) return candidate
  }
  return `citizen-${crypto.randomBytes(6).toString('hex')}`
}

function publicUser(row) {
  return { username: row.username, name: row.name, role: row.role, ...(row.email ? { email: row.email } : {}) }
}

function issueSession(db, hashToken, username) {
  const token = crypto.randomBytes(24).toString('hex')
  db.prepare('INSERT INTO tokens(token,username,createdTs) VALUES (?,?,?)').run(hashToken(token), username, Date.now())
  return token
}

/* Creates a citizen account for a verified email. Returns the public user; the
   caller issues the session so both flows share one session policy. */
function createCitizen(db, { email, name, googleSub }) {
  const username = uniqueUsername(db, email)
  const displayName = sanitizeName(name, email.split('@')[0].slice(0, 100))
  db.prepare("INSERT INTO users(username,passhash,name,role,email,email_verified,created_via,google_sub) VALUES (?,?,?,'citizen',?,1,?,?)")
    .run(username, NO_PASSWORD, displayName, email, googleSub ? 'google' : 'email_otp', googleSub || null)
  return publicUser({ username, name: displayName, role: 'citizen', email })
}

module.exports = { NO_PASSWORD, normalizeEmail, ensureIdentityColumns, sanitizeName, uniqueUsername, publicUser, issueSession, createCitizen }
