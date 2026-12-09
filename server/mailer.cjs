/* Outbound email for one-time sign-in codes. No dependencies.

   Providers, chosen by EMAIL_PROVIDER (default 'auto'):
     brevo  - Brevo transactional HTTP API over HTTPS. Works on hosts that block
              outbound SMTP ports (Render free web services block 25/465/587).
     smtp   - direct SMTP: implicit TLS on 465, or STARTTLS on 587 (e.g. a Gmail
              app password on a local machine).
     memory - test-only sink; nothing leaves the process.
     none   - no delivery configured; the OTP endpoints answer 503 instead of
              pretending a code was sent.

   The SMTP client is deliberately small: EHLO, optional STARTTLS, AUTH LOGIN
   (with AUTH PLAIN fallback), MAIL/RCPT/DATA. Bodies are base64 encoded, so
   arbitrary UTF-8 text cannot break the DATA terminator. */
const crypto = require('crypto')
const fs = require('fs')
const net = require('net')
const os = require('os')
const tls = require('tls')

const outbox = [] // memory provider only

function settings(env = process.env) {
  const from = String(env.MAIL_FROM || '').trim()
  const fromName = String(env.MAIL_FROM_NAME || 'CivicSync').trim()
  const requested = String(env.EMAIL_PROVIDER || 'auto').trim().toLowerCase()
  const smtpPort = Number(env.SMTP_PORT || 587)
  const smtp = {
    host: String(env.SMTP_HOST || '').trim(),
    port: Number.isInteger(smtpPort) && smtpPort > 0 ? smtpPort : 587,
    user: String(env.SMTP_USER || '').trim(),
    pass: String(env.SMTP_PASS || ''),
    secure: String(env.SMTP_SECURE || '').toLowerCase() === 'true' || smtpPort === 465,
    caFile: String(env.SMTP_CA_FILE || '').trim(),
    // Only for a local development sink (MailHog, Mailpit) that cannot do STARTTLS.
    // Without this the client refuses to send a password or code in the clear.
    allowPlaintext: String(env.SMTP_ALLOW_PLAINTEXT || '').toLowerCase() === 'true',
    timeoutMs: Number(env.SMTP_TIMEOUT_MS) > 0 ? Number(env.SMTP_TIMEOUT_MS) : 20000,
  }
  const brevoKey = String(env.BREVO_API_KEY || '').trim()
  let provider = requested
  if (provider === 'auto') provider = brevoKey ? 'brevo' : smtp.host ? 'smtp' : 'none'
  if (provider === 'brevo' && !brevoKey) provider = 'none'
  if (provider === 'smtp' && !smtp.host) provider = 'none'
  if (provider !== 'none' && provider !== 'memory' && !from) provider = 'none'
  return { provider, from, fromName, brevoKey, smtp }
}

const isEnabled = (env = process.env) => settings(env).provider !== 'none'

function oneLine(value) {
  return String(value == null ? '' : value).replace(/[\r\n]+/g, ' ').trim()
}
// RFC 2047 for headers that contain non-ASCII text (Hindi subjects, names).
function headerText(value) {
  const text = oneLine(value)
  return /^[\x20-\x7e]*$/.test(text) ? text : `=?UTF-8?B?${Buffer.from(text, 'utf8').toString('base64')}?=`
}
const wrap76 = b64 => b64.replace(/(.{76})/g, '$1\r\n')

function buildMessage(cfg, msg) {
  const boundary = `civicsync-${crypto.randomBytes(12).toString('hex')}`
  const part = (type, body) => `--${boundary}\r\nContent-Type: ${type}; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${wrap76(Buffer.from(body, 'utf8').toString('base64'))}`
  const headers = [
    `Date: ${new Date().toUTCString()}`,
    `From: ${cfg.fromName ? `${headerText(cfg.fromName)} ` : ''}<${oneLine(cfg.from)}>`,
    `To: <${oneLine(msg.to)}>`,
    `Subject: ${headerText(msg.subject)}`,
    `Message-ID: <${crypto.randomUUID()}@${oneLine(cfg.from).split('@')[1] || 'civicsync.local'}>`,
    'MIME-Version: 1.0',
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
  ]
  const parts = [part('text/plain', msg.text)]
  if (msg.html) parts.push(part('text/html', msg.html))
  parts.push(`--${boundary}--`)
  return `${headers.join('\r\n')}\r\n\r\n${parts.join('\r\n')}\r\n`
}

/* ---------- minimal SMTP session ---------- */
class SmtpSession {
  constructor(socket, timeoutMs) {
    this.socket = socket
    this.timeoutMs = timeoutMs
    this.buf = ''
    this.lines = []
    this.replies = []
    this.waiters = []
    this.error = null
    socket.setEncoding('utf8')
    socket.on('data', d => {
      this.buf += d
      if (this.buf.length > 65536) return this.fail(new Error('SMTP reply too large'))
      this.pump()
    })
    socket.on('error', e => this.fail(e))
    socket.on('close', () => this.fail(new Error('SMTP connection closed unexpectedly')))
  }
  pump() {
    let pos
    while ((pos = this.buf.search(/\r?\n/)) !== -1) {
      const line = this.buf.slice(0, pos)
      this.buf = this.buf.slice(pos + (this.buf[pos] === '\r' ? 2 : 1))
      this.lines.push(line)
      if (/^\d{3} /.test(line)) { // a final reply line ends a (possibly multi-line) reply
        const reply = { code: Number(line.slice(0, 3)), lines: this.lines }
        this.lines = []
        const waiter = this.waiters.shift()
        if (waiter) waiter.resolve(reply)
        else this.replies.push(reply)
      }
    }
  }
  fail(err) {
    if (!this.error) this.error = err
    while (this.waiters.length) this.waiters.shift().reject(this.error)
  }
  read() {
    if (this.replies.length) return Promise.resolve(this.replies.shift())
    if (this.error) return Promise.reject(this.error)
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('SMTP reply timed out')), this.timeoutMs)
      if (timer.unref) timer.unref()
      this.waiters.push({ resolve: v => { clearTimeout(timer); resolve(v) }, reject: e => { clearTimeout(timer); reject(e) } })
    })
  }
  write(text) { this.socket.write(text) }
  async command(line, expect) {
    this.write(`${line}\r\n`)
    const reply = await this.read()
    const wanted = Array.isArray(expect) ? expect : [expect]
    if (!wanted.includes(reply.code)) throw Object.assign(new Error(`SMTP ${line.split(' ')[0]} failed: ${reply.lines.join(' ').slice(0, 200)}`), { smtpCode: reply.code })
    return reply
  }
  retire() { for (const ev of ['data', 'error', 'close']) this.socket.removeAllListeners(ev) }
  destroy() { try { this.socket.destroy() } catch { /* already closed */ } }
}

function tlsOptions(cfg) {
  const options = { servername: cfg.smtp.host }
  if (cfg.smtp.caFile) options.ca = fs.readFileSync(cfg.smtp.caFile) // private CA only
  return options
}

function openSocket(cfg) {
  return new Promise((resolve, reject) => {
    const socket = cfg.smtp.secure
      ? tls.connect({ host: cfg.smtp.host, port: cfg.smtp.port, ...tlsOptions(cfg) })
      : net.connect({ host: cfg.smtp.host, port: cfg.smtp.port })
    const fail = err => { socket.destroy(); reject(err) }
    socket.setTimeout(cfg.smtp.timeoutMs, () => fail(new Error('SMTP connection timed out')))
    socket.once('error', fail)
    socket.once(cfg.smtp.secure ? 'secureConnect' : 'connect', () => { socket.removeListener('error', fail); resolve(socket) })
  })
}

async function authenticate(session, cfg) {
  if (!cfg.smtp.user) return // open relay or IP-authenticated host
  session.write('AUTH LOGIN\r\n')
  const first = await session.read()
  if (first.code !== 334) { // server without AUTH LOGIN: fall back to PLAIN
    const plain = Buffer.from(`\0${cfg.smtp.user}\0${cfg.smtp.pass}`, 'utf8').toString('base64')
    await session.command(`AUTH PLAIN ${plain}`, 235)
    return
  }
  session.write(`${Buffer.from(cfg.smtp.user, 'utf8').toString('base64')}\r\n`)
  const second = await session.read()
  if (second.code !== 334) throw Object.assign(new Error(`SMTP AUTH rejected the username (${second.code})`), { smtpCode: second.code })
  session.write(`${Buffer.from(cfg.smtp.pass, 'utf8').toString('base64')}\r\n`)
  const third = await session.read()
  if (third.code !== 235) throw Object.assign(new Error(`SMTP AUTH rejected the password (${third.code})`), { smtpCode: third.code })
}

async function smtpSend(cfg, msg) {
  const helo = (os.hostname() || 'localhost').replace(/[^A-Za-z0-9.-]/g, '') || 'localhost'
  let session = new SmtpSession(await openSocket(cfg), cfg.smtp.timeoutMs)
  try {
    const greeting = await session.read()
    if (greeting.code !== 220) throw Object.assign(new Error(`SMTP server refused the connection (${greeting.code})`), { smtpCode: greeting.code })
    const ehlo = await session.command(`EHLO ${helo}`, 250)
    if (!cfg.smtp.secure) {
      const offersStartTls = /STARTTLS/i.test(ehlo.lines.join(' '))
      // Never downgrade silently: a server without STARTTLS is refused unless the
      // operator explicitly points at a local development sink.
      if (!offersStartTls && !cfg.smtp.allowPlaintext)
        throw Object.assign(new Error('SMTP server does not offer STARTTLS; set SMTP_ALLOW_PLAINTEXT=true only for a local development mail sink'), { code: 'SMTP_NO_TLS' })
      if (offersStartTls) {
        await session.command('STARTTLS', 220)
        const options = { socket: session.socket, ...tlsOptions(cfg) }
        const secureSocket = await new Promise((resolve, reject) => {
          const s = tls.connect(options, () => resolve(s))
          s.once('error', reject)
        })
        session.retire()
        session = new SmtpSession(secureSocket, cfg.smtp.timeoutMs)
        await session.command(`EHLO ${helo}`, 250)
      }
    }
    await authenticate(session, cfg)
    await session.command(`MAIL FROM:<${oneLine(cfg.from)}>`, 250)
    await session.command(`RCPT TO:<${oneLine(msg.to)}>`, [250, 251])
    await session.command('DATA', 354)
    session.write(`${buildMessage(cfg, msg)}\r\n.\r\n`)
    const stored = await session.read()
    if (stored.code !== 250) throw Object.assign(new Error(`SMTP server rejected the message (${stored.code})`), { smtpCode: stored.code })
    await session.command('QUIT', 221).catch(() => {})
    return { provider: 'smtp' }
  } finally {
    session.destroy()
  }
}

async function brevoSend(cfg, msg) {
  const res = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: { 'api-key': cfg.brevoKey, accept: 'application/json', 'content-type': 'application/json' },
    body: JSON.stringify({
      sender: { email: cfg.from, name: cfg.fromName || 'CivicSync' },
      to: [{ email: msg.to }],
      subject: msg.subject,
      textContent: msg.text,
      ...(msg.html ? { htmlContent: msg.html } : {}),
    }),
    signal: AbortSignal.timeout(15000),
  })
  if (!res.ok) {
    const body = await res.text().catch(() => '')
    throw Object.assign(new Error(`Brevo rejected the message (HTTP ${res.status})`), { httpStatus: res.status, providerBody: body.slice(0, 200) })
  }
  const data = await res.json().catch(() => ({}))
  return { provider: 'brevo', messageId: data && data.messageId }
}

async function sendMail(msg, env = process.env) {
  const cfg = settings(env)
  if (cfg.provider === 'none') throw Object.assign(new Error('Email delivery is not configured'), { code: 'EMAIL_NOT_CONFIGURED' })
  if (!msg || typeof msg.to !== 'string' || !msg.to) throw new Error('sendMail needs a recipient address')
  if (cfg.provider === 'memory') {
    outbox.push({ to: msg.to, subject: msg.subject, text: msg.text, from: cfg.from, at: Date.now() })
    return { provider: 'memory' }
  }
  if (cfg.provider === 'brevo') return brevoSend(cfg, msg)
  if (cfg.provider === 'smtp') return smtpSend(cfg, msg)
  throw new Error(`Unknown EMAIL_PROVIDER: ${cfg.provider}`)
}

module.exports = { settings, isEnabled, sendMail, buildMessage, _outbox: outbox }
