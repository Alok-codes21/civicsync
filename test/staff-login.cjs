/* Staff sign-in is two factors: the account password and a code emailed to the address
   on the account. A password alone never returns a staff session, and the staff path
   fails closed for a citizen account, an unknown username, and a staff account with no
   email. The citizen code path keeps refusing staff roles, so neither path crosses over. */
process.env.AI_DETECTOR = 'off'
process.env.DEMO_MODE = 'false'
process.env.DB_PATH = ':memory:'
process.env.EMAIL_PROVIDER = 'memory'
process.env.MAIL_FROM = 'no-reply@civicsync.test'
process.env.OTP_SECRET = 'test-only-secret-0123456789abcdef'
const { test, after, beforeEach } = require('node:test')
const assert = require('node:assert/strict')
const { app, db, stop, _mailer, _otpAuth } = require('../server/index.cjs')
const server = app.listen(0), base = 'http://127.0.0.1:' + server.address().port

async function req(path, body) {
  const r = await fetch(base + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const text = await r.text()
  return { status: r.status, body: text ? JSON.parse(text) : null }
}
const outbox = () => _mailer._outbox
const lastCode = () => {
  const mail = outbox()[outbox().length - 1]
  const match = mail && /\b(\d{6})\b/.exec(mail.text)
  return match && match[1]
}

// Passwords are hashed the way the app hashes them, so the accounts are real accounts.
const crypto = require('node:crypto')
const hash = password => {
  const salt = crypto.randomBytes(16).toString('hex')
  return `scrypt:${salt}:${crypto.scryptSync(password, salt, 64).toString('hex')}`
}
const STAFF_PASSWORD = 'official-demo-password-1'

function account({ username, role, email, password = STAFF_PASSWORD }) {
  db.prepare('INSERT INTO users(username,passhash,name,role,email,email_verified) VALUES (?,?,?,?,?,0)')
    .run(username, hash(password), username, role, email || null)
}

beforeEach(() => {
  outbox().length = 0
  db.prepare('DELETE FROM email_otps').run()
  db.prepare('DELETE FROM tokens').run()
  db.prepare('DELETE FROM users').run()
  _otpAuth.emailSends.clear(); _otpAuth.ipSends.clear(); _otpAuth.ipVerifies.clear()
})
after(async () => { await new Promise(r => server.close(r)); stop() })

test('the password endpoint refuses a staff account and asks for the emailed code', async () => {
  account({ username: 'official', role: 'official', email: 'official@example.com' })
  const r = await req('/api/login', { username: 'official', password: STAFF_PASSWORD })
  assert.equal(r.status, 409)
  assert.equal(r.body.staffCodeRequired, true)
  assert.equal(r.body.token, undefined, 'no session from a password alone')
  assert.equal(outbox().length, 0, 'and no code is sent by the password endpoint')
})

test('staff start sends a code to the account address and returns no session', async () => {
  account({ username: 'official', role: 'official', email: 'official@example.com' })
  const r = await req('/api/auth/staff/start', { username: 'official', password: STAFF_PASSWORD })
  assert.equal(r.status, 202)
  assert.equal(r.body.sent, true)
  assert.equal(r.body.token, undefined)
  assert.ok(!JSON.stringify(r.body).includes(lastCode()), 'the code never comes back in the response')
  assert.equal(outbox().length, 1)
  assert.equal(outbox()[0].to, 'official@example.com')
  assert.match(outbox()[0].subject, /sign-in code/i)
})

test('the code completes the sign-in and the session is a staff session', async () => {
  account({ username: 'official', role: 'official', email: 'official@example.com' })
  assert.equal((await req('/api/auth/staff/start', { username: 'official', password: STAFF_PASSWORD })).status, 202)
  const code = lastCode()
  const wrong = await req('/api/auth/staff/verify', { username: 'official', code: '000000' })
  assert.equal(wrong.status, 401, 'a wrong code is refused')
  const ok = await req('/api/auth/staff/verify', { username: 'official', code })
  assert.equal(ok.status, 200)
  assert.equal(ok.body.user.role, 'official')
  assert.ok(ok.body.token)
  const reuse = await req('/api/auth/staff/verify', { username: 'official', code })
  assert.equal(reuse.status, 401, 'a used code cannot be replayed')
})

test('the staff path fails closed for a citizen, an unknown user and a staff account with no email', async () => {
  account({ username: 'citizen1', role: 'citizen', email: 'citizen@example.com' })
  account({ username: 'noemail', role: 'supervisor' })
  const citizen = await req('/api/auth/staff/start', { username: 'citizen1', password: STAFF_PASSWORD })
  assert.equal(citizen.status, 401, 'a citizen cannot use the staff path')
  const unknown = await req('/api/auth/staff/start', { username: 'nobody', password: STAFF_PASSWORD })
  assert.equal(unknown.status, 401)
  const noEmail = await req('/api/auth/staff/start', { username: 'noemail', password: STAFF_PASSWORD })
  assert.equal(noEmail.status, 409, 'a staff account without an email cannot start the second factor')
  const verify = await req('/api/auth/staff/verify', { username: 'citizen1', code: '123456' })
  assert.equal(verify.status, 401, 'a citizen cannot complete the staff path either')
  assert.equal(outbox().length, 0, 'no code was sent to anyone')
})

test('the citizen code path still refuses a staff address, so neither path crosses over', async () => {
  account({ username: 'official', role: 'official', email: 'official@example.com' })
  const start = await req('/api/auth/email/otp/request', { email: 'official@example.com' })
  assert.equal(start.status, 202, 'the answer does not disclose the account')
  assert.equal(outbox().length, 0, 'and no code is sent for a staff address')
  const verify = await req('/api/auth/email/otp/verify', { email: 'official@example.com', code: '123456' })
  assert.equal(verify.status, 401)
})
