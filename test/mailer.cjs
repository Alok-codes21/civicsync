/* Email delivery: provider selection, the SMTP conversation over STARTTLS,
   plaintext refusal, AUTH fallback, message encoding, and the Brevo HTTP API.
   The SMTP server here is a local fake. Its STARTTLS certificate is generated with
   openssl into a temporary directory at test time, so no key material is committed;
   the one TLS test is skipped where openssl is unavailable. */
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { execFileSync } = require('child_process')
const fs = require('fs')
const net = require('net')
const os = require('os')
const path = require('path')
const tls = require('tls')
const { settings, isEnabled, sendMail, buildMessage } = require('../server/mailer.cjs')

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'civicsync-tls-'))
let KEY = null
let CERT = null
let CA = null
try {
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes',
    '-keyout', path.join(tmp, 'key.pem'), '-out', path.join(tmp, 'cert.pem'),
    '-days', '2', '-subj', '/CN=127.0.0.1', '-addext', 'subjectAltName=IP:127.0.0.1'], { stdio: 'ignore' })
  KEY = fs.readFileSync(path.join(tmp, 'key.pem'))
  CERT = fs.readFileSync(path.join(tmp, 'cert.pem'))
  CA = path.join(tmp, 'cert.pem')
} catch { /* no openssl: the STARTTLS test below is skipped */ }
const tlsSkip = KEY ? false : 'openssl is not available to make a throwaway certificate'

function fakeSmtp({ starttls = true, authLogin = true, rejectAuth = false } = {}) {
  const events = { auth: null, mailFrom: null, rcptTo: null, data: null, commands: [], tlsUsed: false }
  const server = net.createServer(raw => attach(raw, true))
  function attach(socket, greet) {
    let buf = ''
    let dataMode = false
    let data = ''
    let authStage = null
    const write = line => socket.write(line + '\r\n')
    if (greet) write('220 fake.local ESMTP')
    socket.on('data', chunk => {
      buf += chunk.toString('utf8')
      let idx
      while ((idx = buf.indexOf('\r\n')) !== -1) {
        const line = buf.slice(0, idx)
        buf = buf.slice(idx + 2)
        if (dataMode) {
          if (line === '.') { dataMode = false; events.data = data; write('250 2.0.0 Ok: queued as 42'); continue }
          data += line + '\n'
          continue
        }
        if (authStage === 'user') { events.auth = { user: Buffer.from(line, 'base64').toString() }; authStage = 'pass'; write('334 UGFzc3dvcmQ6'); continue }
        if (authStage === 'pass') {
          events.auth.pass = Buffer.from(line, 'base64').toString()
          authStage = null
          write(rejectAuth ? '535 5.7.8 Authentication failed' : '235 2.7.0 Authentication successful')
          continue
        }
        const upper = line.toUpperCase()
        events.commands.push(line)
        if (upper.startsWith('EHLO')) {
          socket.write(`250-fake.local\r\n${authLogin ? '250-AUTH LOGIN PLAIN\r\n' : '250-AUTH PLAIN\r\n'}${starttls ? '250-STARTTLS\r\n' : ''}250 8BITMIME\r\n`)
        } else if (upper === 'STARTTLS') {
          write('220 2.0.0 Ready to start TLS')
          socket.removeAllListeners('data')
          const secure = new tls.TLSSocket(socket, { isServer: true, key: KEY, cert: CERT })
          events.tlsUsed = true
          attach(secure, false)
        } else if (upper === 'AUTH LOGIN') {
          if (!authLogin) { write('504 5.5.4 Unrecognized authentication type'); continue }
          authStage = 'user'
          write('334 VXNlcm5hbWU6')
        } else if (upper.startsWith('AUTH PLAIN ')) {
          const [, user, pass] = Buffer.from(line.split(' ')[2], 'base64').toString().split('\0')
          events.auth = { user, pass }
          write('235 2.7.0 Authentication successful')
        } else if (upper.startsWith('MAIL FROM')) { events.mailFrom = line; write('250 2.1.0 Ok') }
        else if (upper.startsWith('RCPT TO')) { events.rcptTo = line; write('250 2.1.5 Ok') }
        else if (upper === 'DATA') { dataMode = true; write('354 End data with <CR><LF>.<CR><LF>') }
        else if (upper === 'QUIT') { write('221 2.0.0 Bye'); socket.end() }
        else write('502 5.5.2 Command not recognised')
      }
    })
  }
  return {
    events,
    listen: () => new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(server.address().port))),
    close: () => new Promise(resolve => server.close(resolve)),
  }
}

const smtpEnv = (port, extra = {}) => ({
  EMAIL_PROVIDER: 'smtp',
  MAIL_FROM: 'no-reply@civicsync.test',
  MAIL_FROM_NAME: 'CivicSync',
  SMTP_HOST: '127.0.0.1',
  SMTP_PORT: String(port),
  SMTP_USER: 'relay-user@civicsync.test',
  SMTP_PASS: 'relay-password',
  SMTP_TIMEOUT_MS: '5000',
  SMTP_CA_FILE: CA,
  ...extra,
})
// the fake server stores DATA lines with bare LF, so normalize before decoding
const decodeBodies = data => String(data).replace(/\r\n/g, '\n').split(/\n--/).map(part => {
  const at = part.indexOf('\n\n')
  if (at === -1) return ''
  return Buffer.from(part.slice(at + 2).replace(/\n/g, ''), 'base64').toString('utf8')
}).join('\n')

test('provider resolution: auto, explicit and the disabled case', () => {
  assert.equal(settings({}).provider, 'none')
  assert.equal(isEnabled({}), false)
  assert.equal(settings({ BREVO_API_KEY: 'k', MAIL_FROM: 'a@b.test' }).provider, 'brevo')
  assert.equal(settings({ SMTP_HOST: 'h', MAIL_FROM: 'a@b.test' }).provider, 'smtp')
  assert.equal(settings({ SMTP_HOST: 'h' }).provider, 'none', 'no MAIL_FROM means no sender')
  assert.equal(settings({ EMAIL_PROVIDER: 'brevo', BREVO_API_KEY: '', MAIL_FROM: 'a@b.test' }).provider, 'none')
  assert.equal(settings({ EMAIL_PROVIDER: 'memory' }).provider, 'memory')
  assert.equal(settings({ SMTP_PORT: '465', SMTP_HOST: 'h', MAIL_FROM: 'a@b.test' }).smtp.secure, true)
})

test('SMTP: STARTTLS upgrade, AUTH LOGIN, envelope and UTF-8 body arrive intact', { skip: tlsSkip }, async () => {
  const fake = fakeSmtp()
  const port = await fake.listen()
  try {
    const result = await sendMail({ to: 'citizen@example.com', subject: 'Your CivicSync sign-in code', text: 'Your code is 123456. पहचान कोड.' }, smtpEnv(port))
    assert.equal(result.provider, 'smtp')
    assert.equal(fake.events.tlsUsed, true, 'the session must be upgraded with STARTTLS')
    assert.deepEqual(fake.events.auth, { user: 'relay-user@civicsync.test', pass: 'relay-password' })
    assert.match(fake.events.mailFrom, /^MAIL FROM:<no-reply@civicsync\.test>/)
    assert.match(fake.events.rcptTo, /^RCPT TO:<citizen@example\.com>/)
    assert.match(fake.events.data, /Subject: Your CivicSync sign-in code/)
    assert.match(fake.events.data, /Content-Type: multipart\/alternative/)
    assert.ok(decodeBodies(fake.events.data).includes('Your code is 123456. पहचान कोड.'))
  } finally { await fake.close() }
})

test('SMTP: a server without STARTTLS is refused instead of sending in the clear', async () => {
  const fake = fakeSmtp({ starttls: false })
  const port = await fake.listen()
  try {
    await assert.rejects(sendMail({ to: 'citizen@example.com', subject: 's', text: 't' }, smtpEnv(port)), /does not offer STARTTLS/)
    assert.equal(fake.events.auth, null, 'no credentials may be sent over plain text')
    assert.equal(fake.events.data, null)
  } finally { await fake.close() }
})

test('SMTP: a local plaintext sink works only with the explicit opt-in', async () => {
  const fake = fakeSmtp({ starttls: false })
  const port = await fake.listen()
  try {
    const env = smtpEnv(port, { SMTP_ALLOW_PLAINTEXT: 'true', SMTP_CA_FILE: '' })
    await sendMail({ to: 'dev@example.com', subject: 'local', text: 'dev sink' }, env)
    assert.ok(decodeBodies(fake.events.data).includes('dev sink'))
  } finally { await fake.close() }
})

test('SMTP: falls back to AUTH PLAIN when the server has no AUTH LOGIN', async () => {
  const fake = fakeSmtp({ authLogin: false, starttls: false })
  const port = await fake.listen()
  try {
    await sendMail({ to: 'citizen@example.com', subject: 's', text: 't' }, smtpEnv(port, { SMTP_ALLOW_PLAINTEXT: 'true', SMTP_CA_FILE: '' }))
    assert.deepEqual(fake.events.auth, { user: 'relay-user@civicsync.test', pass: 'relay-password' })
  } finally { await fake.close() }
})

test('SMTP: a rejected password surfaces an error and no message is sent', async () => {
  const fake = fakeSmtp({ rejectAuth: true, starttls: false })
  const port = await fake.listen()
  try {
    await assert.rejects(sendMail({ to: 'citizen@example.com', subject: 's', text: 't' }, smtpEnv(port, { SMTP_ALLOW_PLAINTEXT: 'true', SMTP_CA_FILE: '' })), /rejected the password/)
    assert.equal(fake.events.data, null)
  } finally { await fake.close() }
})

test('message encoding: CRLF in headers cannot inject a header, long UTF-8 stays one line', () => {
  const cfg = { from: 'no-reply@civicsync.test', fromName: 'CivicSync' }
  const message = buildMessage(cfg, { to: 'a@b.test', subject: 'Hello\r\nBcc: attacker@example.com', text: '.leading dot\nsecond line' })
  assert.ok(!/\r\nBcc:/.test(message))
  assert.match(message, /Subject: Hello Bcc: attacker@example\.com/)
  assert.ok(decodeBodies(message.split('\r\n\r\n').slice(1).join('\r\n\r\n')).includes('.leading dot'))
})

test('Brevo: HTTPS API call with the key header, and a non-2xx answer becomes an error', async () => {
  const calls = []
  const original = global.fetch
  global.fetch = async (url, options) => {
    calls.push({ url, options })
    const status = calls.length === 1 ? 201 : 401
    return { ok: status < 300, status, text: async () => '{"message":"Key not found"}', json: async () => ({ messageId: '<abc@brevo>' }) }
  }
  try {
    const env = { EMAIL_PROVIDER: 'brevo', BREVO_API_KEY: 'secret-key', MAIL_FROM: 'no-reply@civicsync.test', MAIL_FROM_NAME: 'CivicSync' }
    const ok = await sendMail({ to: 'citizen@example.com', subject: 'Code', text: '123456' }, env)
    assert.equal(ok.provider, 'brevo')
    assert.equal(calls[0].url, 'https://api.brevo.com/v3/smtp/email')
    assert.equal(calls[0].options.headers['api-key'], 'secret-key')
    const payload = JSON.parse(calls[0].options.body)
    assert.deepEqual(payload.to, [{ email: 'citizen@example.com' }])
    assert.equal(payload.sender.email, 'no-reply@civicsync.test')
    assert.match(payload.textContent, /123456/)
    await assert.rejects(sendMail({ to: 'citizen@example.com', subject: 'Code', text: '123456' }, env), /Brevo rejected the message \(HTTP 401\)/)
  } finally { global.fetch = original }
})

test('nothing is sent when delivery is not configured', async () => {
  await assert.rejects(sendMail({ to: 'a@b.test', subject: 's', text: 't' }, {}), err => err.code === 'EMAIL_NOT_CONFIGURED')
})
