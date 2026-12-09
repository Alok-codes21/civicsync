/* Which tab a code was requested from decides what that code may do.
   Sign-in never creates an account, and sign-up never takes over an existing one. */
process.env.AI_DETECTOR = 'off'
process.env.DEMO_MODE = 'false'
process.env.DB_PATH = ':memory:'
process.env.EMAIL_PROVIDER = 'memory'
process.env.MAIL_FROM = 'no-reply@civicsync.test'
process.env.OTP_SECRET = 'test-only-secret-0123456789abcdef'
const { test, after, beforeEach } = require('node:test')
const assert = require('node:assert/strict')
const { app, db, stop, _otpAuth, _mailer } = require('../server/index.cjs')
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
beforeEach(() => {
  outbox().length = 0
  db.prepare('DELETE FROM email_otps').run()
  db.prepare('DELETE FROM tokens').run()
  db.prepare('DELETE FROM users').run()
  _otpAuth.emailSends.clear(); _otpAuth.ipSends.clear(); _otpAuth.ipVerifies.clear()
})
after(async () => { await new Promise(r => server.close(r)); stop() })

test('sign in with an unknown email is told there is no account, and nothing is sent', async () => {
  const r = await req('/api/auth/email/otp/request', { email: 'stranger@example.com', mode: 'signin' })
  assert.equal(r.status, 404)
  assert.equal(r.body.code, 'no_account')
  assert.match(r.body.error, /Sign up/)
  assert.equal(outbox().length, 0, 'no mail for an address with no account')
  assert.equal(db.prepare('SELECT count(*) n FROM email_otps').get().n, 0)
  assert.equal(db.prepare('SELECT count(*) n FROM users').get().n, 0, 'sign in never creates an account')
})

test('sign up with an email that already has an account is refused, and that account is untouched', async () => {
  const first = await req('/api/auth/email/otp/request', { email: 'neighbour@example.com', mode: 'signup', name: 'Neighbour', password: 'a-long-test-password' })
  assert.equal(first.status, 202)
  const created = await req('/api/auth/email/otp/verify', { email: 'neighbour@example.com', code: lastCode(), mode: 'signup', name: 'Neighbour', password: 'a-long-test-password' })
  assert.equal(created.status, 200)
  assert.equal(created.body.user.role, 'citizen')
  _otpAuth.emailSends.clear() // the resend window is not what this test is about
  const again = await req('/api/auth/email/otp/request', { email: 'neighbour@example.com', mode: 'signup', name: 'Someone else', password: 'a-long-test-password' })
  assert.equal(again.status, 409)
  assert.equal(again.body.code, 'account_exists')
  assert.match(again.body.error, /Sign in/)
  assert.equal(db.prepare('SELECT name FROM users WHERE email=?').get('neighbour@example.com').name, 'Neighbour')
})

test('a code from the sign up tab signs the same citizen back in on the sign in tab', async () => {
  await req('/api/auth/email/otp/request', { email: 'repeat@example.com', mode: 'signup', name: 'Repeat Visitor', password: 'a-long-test-password' })
  const created = await req('/api/auth/email/otp/verify', { email: 'repeat@example.com', code: lastCode(), mode: 'signup', name: 'Repeat Visitor', password: 'a-long-test-password' })
  assert.equal(created.status, 200)
  outbox().length = 0
  _otpAuth.emailSends.clear()
  const signin = await req('/api/auth/email/otp/request', { email: 'repeat@example.com', mode: 'signin' })
  assert.equal(signin.status, 202)
  const session = await req('/api/auth/email/otp/verify', { email: 'repeat@example.com', code: lastCode(), mode: 'signin' })
  assert.equal(session.status, 200)
  assert.equal(session.body.user.role, 'citizen')
  assert.equal(db.prepare('SELECT count(*) n FROM users').get().n, 1, 'sign in reused the account instead of creating another')
})

test('sign in with a staff address answers like an unknown one, so staff cannot be found this way', async () => {
  const crypto = require('crypto')
  const salt = crypto.randomBytes(16).toString('hex')
  const hash = crypto.scryptSync('a-long-staff-password', salt, 64).toString('hex')
  db.prepare("INSERT INTO users(username,passhash,name,role,email) VALUES ('official1','scrypt:'+?,'Official','official','official1@example.com')".replace("'scrypt:'+?","?"))
    .run(`scrypt:${salt}:${hash}`)
  const r = await req('/api/auth/email/otp/request', { email: 'official1@example.com', mode: 'signin' })
  assert.equal(r.status, 404)
  assert.equal(r.body.code, 'no_account')
  assert.equal(outbox().length, 0, 'no citizen code is ever sent to a staff address')
})

test('the password is stored and the account stays inactive until the emailed code is entered', async () => {
  const created = await req('/api/auth/email/otp/request', { email: 'pending@example.com', mode: 'signup', name: 'Pending Person', password: 'a-long-test-password' })
  assert.equal(created.status, 202)
  const row = db.prepare('SELECT email_verified, passhash FROM users WHERE email=?').get('pending@example.com')
  assert.ok(row, 'the account row exists so the password is kept with it')
  assert.equal(row.email_verified, 0, 'not active until the code is verified')
  assert.match(row.passhash, /^scrypt:/)
  const done = await req('/api/auth/email/otp/verify', { email: 'pending@example.com', code: lastCode(), mode: 'signup' })
  assert.equal(done.status, 200)
  assert.equal(db.prepare('SELECT email_verified FROM users WHERE email=?').get('pending@example.com').email_verified, 1)
})
