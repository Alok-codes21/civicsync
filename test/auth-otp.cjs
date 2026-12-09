/* Email one-time-code sign-in: delivery, single use, expiry, attempt limits,
   rate limits, and the citizen-only authorization boundary. */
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

async function req(path, body, token) {
  const r = await fetch(base + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const text = await r.text()
  return { status: r.status, body: text ? JSON.parse(text) : null, headers: r.headers }
}
const outbox = () => _mailer._outbox
const lastCode = () => {
  const mail = outbox()[outbox().length - 1]
  const match = mail && /\b(\d{6})\b/.exec(mail.text)
  return match && match[1]
}
const request = email => req('/api/auth/email/otp/request', { email })
const verify = (email, code, extra = {}) => req('/api/auth/email/otp/verify', { email, code, ...extra })

beforeEach(() => {
  outbox().length = 0
  db.prepare('DELETE FROM email_otps').run()
  db.prepare('DELETE FROM tokens').run()
  db.prepare('DELETE FROM users').run()
  _otpAuth.emailSends.clear(); _otpAuth.ipSends.clear(); _otpAuth.ipVerifies.clear()
  process.env.EMAIL_PROVIDER = 'memory'
})
after(async () => { await new Promise(r => server.close(r)); stop() })

test('request emails a 6-digit code, stores only a hash, and never echoes the code', async () => {
  const r = await request('Citizen@Example.COM')
  assert.equal(r.status, 202)
  assert.deepEqual(Object.keys(r.body).sort(), ['expiresInSec', 'resendAfterSec', 'sent'])
  assert.equal(r.body.expiresInSec, 600)
  assert.equal(outbox().length, 1)
  const mail = outbox()[0]
  assert.equal(mail.to, 'citizen@example.com') // normalized to lower case
  assert.match(mail.subject, /sign-in code/i)
  const code = lastCode()
  assert.match(code, /^\d{6}$/)
  assert.ok(!JSON.stringify(r.body).includes(code), 'the code must not come back in the response')
  const row = db.prepare('SELECT * FROM email_otps').get()
  assert.equal(row.email, 'citizen@example.com')
  assert.ok(!JSON.stringify(row).includes(code), 'the plaintext code must never be stored')
  assert.equal(row.codeHmac.length, 64)
  assert.equal(row.attempts, 0)
  assert.ok(row.expiresTs > Date.now())
})

test('a correct code signs in, creates one citizen account, and is then dead', async () => {
  const email = 'new.citizen@example.com'
  assert.equal((await request(email)).status, 202)
  const code = lastCode()
  const r = await verify(email, code, { name: '  New   Citizen  ' })
  assert.equal(r.status, 200)
  assert.equal(r.body.user.role, 'citizen')
  assert.equal(r.body.user.email, email)
  assert.equal(r.body.user.name, 'New Citizen')
  assert.equal(db.prepare('SELECT COUNT(*) n FROM users').get().n, 1)
  const row = db.prepare('SELECT * FROM users').get()
  assert.equal(row.created_via, 'email_otp')
  assert.equal(row.passhash, 'no-password') // no password can ever match this account
  assert.equal(row.email_verified, 1)
  assert.equal(db.prepare('SELECT COUNT(*) n FROM email_otps').get().n, 0)
  const me = await req('/api/me', undefined, r.body.token)
  assert.equal(me.status, 200)
  assert.equal(me.body.user.username, row.username)
  // second use of the same code
  assert.equal((await verify(email, code)).status, 401)
})

test('an existing citizen with that email signs in to the same account', async () => {
  db.prepare("INSERT INTO users(username,passhash,name,role,email) VALUES ('existing','no-password','Existing Citizen','citizen','existing@example.com')").run()
  assert.equal((await request('existing@example.com')).status, 202)
  const r = await verify('existing@example.com', lastCode())
  assert.equal(r.status, 200)
  assert.equal(r.body.user.username, 'existing')
  assert.equal(db.prepare('SELECT COUNT(*) n FROM users').get().n, 1)
})

test('a staff email never receives a code and cannot sign in this way', async () => {
  db.prepare("INSERT INTO users(username,passhash,name,role,email) VALUES ('sup','scrypt:x:y','Supervisor','supervisor','boss@example.com')").run()
  const r = await request('boss@example.com')
  assert.equal(r.status, 202, 'answer must look the same as for a citizen address')
  assert.equal(outbox().length, 0, 'no code may be delivered to a staff mailbox')
  assert.equal((await verify('boss@example.com', '123456')).status, 401)
  assert.equal(db.prepare("SELECT COUNT(*) n FROM tokens").get().n, 0)
})

test('five wrong guesses burn the code even if the real code arrives afterwards', async () => {
  const email = 'guess@example.com'
  await request(email)
  const code = lastCode()
  const wrong = code === '000000' ? '111111' : '000000'
  for (let i = 0; i < _otpAuth.maxAttempts; i++) assert.equal((await verify(email, wrong)).status, 401)
  assert.equal(db.prepare('SELECT COUNT(*) n FROM email_otps').get().n, 0)
  assert.equal((await verify(email, code)).status, 401)
})

test('an expired code is refused and removed', async () => {
  const email = 'expired@example.com'
  await request(email)
  const code = lastCode()
  db.prepare('UPDATE email_otps SET expiresTs=? WHERE email=?').run(Date.now() - 1000, email)
  assert.equal((await verify(email, code)).status, 401)
  assert.equal(db.prepare('SELECT COUNT(*) n FROM email_otps').get().n, 0)
})

test('a code is bound to the address it was sent to', async () => {
  await request('one@example.com')
  const code = lastCode()
  assert.equal((await verify('two@example.com', code)).status, 401)
  assert.equal(db.prepare('SELECT COUNT(*) n FROM users').get().n, 0)
})

test('resend cooldown and the hourly cap return 429 with Retry-After', async () => {
  const email = 'limit@example.com'
  assert.equal((await request(email)).status, 202)
  const again = await request(email)
  assert.equal(again.status, 429)
  assert.ok(Number(again.headers.get('retry-after')) > 0)
  assert.equal(outbox().length, 1)
  // pretend the cooldown has passed five times: the hourly cap still applies
  _otpAuth.emailSends.set(email, [Date.now() - 50 * 60 * 1000, Date.now() - 40 * 60 * 1000, Date.now() - 30 * 60 * 1000, Date.now() - 20 * 60 * 1000, Date.now() - 10 * 60 * 1000])
  assert.equal((await request(email)).status, 429)
})

test('malformed input is rejected without sending anything', async () => {
  const noBody = await fetch(base + '/api/auth/email/otp/request', { method: 'POST' })
  assert.equal(noBody.status, 400)
  for (const body of [null, {}, { email: '' }, { email: 'not-an-email' }, { email: 'a@b' }, { email: 'x'.repeat(250) + '@example.com' }, { email: 42 }])
    assert.equal((await req('/api/auth/email/otp/request', body)).status, 400, String(JSON.stringify(body)).slice(0, 60))
  for (const body of [{}, { email: 'a@example.com' }, { email: 'a@example.com', code: '12345' }, { email: 'a@example.com', code: 'abcdef' }, { email: 'a@example.com', code: 123456 }])
    assert.equal((await req('/api/auth/email/otp/verify', body)).status, 400)
  assert.equal(outbox().length, 0)
})

test('sign-in is refused cleanly when no email provider is configured', async () => {
  process.env.EMAIL_PROVIDER = 'none'
  const r = await request('someone@example.com')
  assert.equal(r.status, 503)
  assert.equal(outbox().length, 0)
  const providers = await req('/api/auth/providers')
  assert.equal(providers.body.emailOtp.enabled, false)
})

test('a delivery failure leaves no usable code and reports 502 without leaking details', async () => {
  const email = 'bounce@example.com'
  process.env.EMAIL_PROVIDER = 'smtp'
  process.env.MAIL_FROM = 'no-reply@civicsync.test'
  process.env.SMTP_HOST = '127.0.0.1'
  process.env.SMTP_PORT = '9' // discard port: nothing listens, connection refused
  process.env.SMTP_TIMEOUT_MS = '3000'
  try {
    const r = await request(email)
    assert.equal(r.status, 502)
    assert.ok(!JSON.stringify(r.body).toLowerCase().includes('econnrefused'))
    assert.equal(db.prepare('SELECT COUNT(*) n FROM email_otps').get().n, 0)
  } finally {
    delete process.env.SMTP_HOST; delete process.env.SMTP_PORT; delete process.env.SMTP_TIMEOUT_MS
    process.env.EMAIL_PROVIDER = 'memory'
  }
})

test('name defaults to the address local part; provider list reports what is enabled', async () => {
  const email = 'quiet.fox@example.com'
  await request(email)
  const r = await verify(email, lastCode())
  assert.equal(r.status, 200)
  assert.equal(r.body.user.name, 'quiet.fox')
  const providers = await req('/api/auth/providers')
  assert.equal(providers.status, 200)
  assert.equal(providers.body.emailOtp.enabled, true)
  assert.equal(providers.body.emailOtp.delivery, 'memory')
  assert.equal(providers.body.password, true)
  assert.equal(typeof providers.body.google.enabled, 'boolean')
})

test('an email-code session is a citizen session and cannot reach staff endpoints', async () => {
  const email = 'plain.citizen@example.com'
  await request(email)
  const r = await verify(email, lastCode())
  assert.equal(r.status, 200)
  for (const path of ['/api/work-queue', '/api/escalations', '/api/audit'])
    assert.equal((await req(path, undefined, r.body.token)).status, 403, path)
  assert.equal((await req('/api/complaints', undefined, r.body.token)).status, 200)
})
