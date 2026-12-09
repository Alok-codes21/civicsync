/* Google sign-in: PKCE + state handling, ID-token verification, citizen-only
   account resolution, and the one-time login-code exchange. A local fake Google
   (JWKS + token endpoint) signs real RS256 tokens so the checks are exercised. */
process.env.AI_DETECTOR = 'off'
process.env.DEMO_MODE = 'false'
process.env.DB_PATH = ':memory:'
process.env.EMAIL_PROVIDER = 'memory'
const http = require('http')
const crypto = require('crypto')
const assert = require('node:assert/strict')
const { test, before, after, beforeEach } = require('node:test')

const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 })
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'test-key-1', alg: 'RS256', use: 'sig' }
const CLIENT_ID = 'civicsync-test.apps.googleusercontent.com'
const REDIRECT = 'http://127.0.0.1:3999/api/auth/google/callback'
const FRONTEND = 'http://127.0.0.1:5173'
const RETURN_TO = FRONTEND + '/auth/done'

const b64 = obj => Buffer.from(JSON.stringify(obj)).toString('base64url')
function signIdToken(claims, { kid = 'test-key-1', alg = 'RS256', key = privateKey, tamper = false } = {}) {
  const head = b64({ alg, kid, typ: 'JWT' })
  const payload = b64(claims)
  const signature = crypto.sign('RSA-SHA256', Buffer.from(`${head}.${payload}`), key).toString('base64url')
  return tamper ? `${head}.${payload}.${signature.slice(0, -4)}AAAA` : `${head}.${payload}.${signature}`
}

let tokenResponder = () => ({ json: {} })
const tokenRequests = []
const oauth = http.createServer((req, res) => {
  if (req.url.startsWith('/jwks')) return res.end(JSON.stringify({ keys: [jwk] }))
  if (req.url.startsWith('/token')) {
    let body = ''
    req.on('data', c => { body += c })
    req.on('end', () => {
      const params = new URLSearchParams(body)
      tokenRequests.push(params)
      const out = tokenResponder(params)
      res.setHeader('content-type', 'application/json')
      res.statusCode = out.status || 200
      res.end(JSON.stringify(out.json))
    })
    return
  }
  res.statusCode = 404
  res.end('{}')
})

let app, db, stop, server, base
before(async () => {
  await new Promise(r => oauth.listen(0, '127.0.0.1', r))
  const port = oauth.address().port
  process.env.GOOGLE_CLIENT_ID = CLIENT_ID
  process.env.GOOGLE_CLIENT_SECRET = 'test-client-secret'
  process.env.GOOGLE_REDIRECT_URI = REDIRECT
  process.env.AUTH_REDIRECT_ORIGINS = FRONTEND
  process.env.GOOGLE_TOKEN_URL = `http://127.0.0.1:${port}/token`
  process.env.GOOGLE_JWKS_URL = `http://127.0.0.1:${port}/jwks`
  ;({ app, db, stop } = require('../server/index.cjs'))
  server = app.listen(0)
  base = 'http://127.0.0.1:' + server.address().port
})
after(async () => {
  await new Promise(r => server.close(r))
  await new Promise(r => oauth.close(r))
  stop()
})
beforeEach(() => {
  tokenRequests.length = 0
  db.prepare('DELETE FROM users').run()
  db.prepare('DELETE FROM tokens').run()
  db.prepare('DELETE FROM oauth_states').run()
  db.prepare('DELETE FROM login_codes').run()
  tokenResponder = () => ({ json: {} })
})

async function begin(returnTo = RETURN_TO) {
  const query = `format=json${returnTo ? `&return_to=${encodeURIComponent(returnTo)}` : ''}`
  const r = await fetch(`${base}/api/auth/google/start?${query}`)
  const body = await r.json()
  if (r.status !== 200) return { status: r.status, body }
  const url = new URL(body.authUrl)
  return {
    status: r.status,
    body,
    url,
    state: url.searchParams.get('state'),
    nonce: url.searchParams.get('nonce'),
    challenge: url.searchParams.get('code_challenge'),
  }
}
const callback = (query) => fetch(`${base}/api/auth/google/callback?${query}`, { redirect: 'manual' })
const claims = (nonce, extra = {}) => {
  const now = Math.floor(Date.now() / 1000)
  return { iss: 'https://accounts.google.com', aud: CLIENT_ID, sub: 'google-sub-1', email: 'citizen@example.com', email_verified: true, name: 'Citizen One', iat: now, exp: now + 3600, nonce, ...extra }
}
let lastNonce = null
// Answers the token endpoint with a signed token whose nonce matches this attempt
const answerWith = (extra = {}, opts = {}) => { tokenResponder = () => ({ json: { id_token: signIdToken(claims(lastNonce, extra), opts) } }) }
async function fullSignIn(extra = {}) {
  const flow = await begin()
  lastNonce = flow.nonce
  answerWith(extra)
  const res = await callback(`code=auth-code&state=${flow.state}`)
  return { flow, res }
}
function locationCode(res) {
  const location = res.headers.get('location') || ''
  const match = /#code=([0-9a-f]{48})/.exec(location)
  return match && match[1]
}
const exchange = (code) => fetch(`${base}/api/auth/google/exchange`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code }) })

test('start builds a Google authorization URL with PKCE, state and nonce', async () => {
  const flow = await begin()
  assert.equal(flow.status, 200)
  assert.match(flow.body.authUrl, /^https:\/\/accounts\.google\.com\/o\/oauth2\/v2\/auth\?/)
  assert.equal(flow.url.searchParams.get('client_id'), CLIENT_ID)
  assert.equal(flow.url.searchParams.get('redirect_uri'), REDIRECT)
  assert.equal(flow.url.searchParams.get('response_type'), 'code')
  assert.equal(flow.url.searchParams.get('scope'), 'openid email profile')
  assert.equal(flow.url.searchParams.get('code_challenge_method'), 'S256')
  assert.match(flow.state, /^[0-9a-f]{48}$/)
  assert.match(flow.challenge, /^[A-Za-z0-9_-]{43}$/)
  assert.ok(flow.url.searchParams.get('nonce'))
  const stored = db.prepare('SELECT * FROM oauth_states WHERE state=?').get(flow.state)
  assert.equal(crypto.createHash('sha256').update(stored.verifier).digest('base64url'), flow.challenge)
})

test('without format=json the start endpoint redirects the browser to Google', async () => {
  const r = await fetch(`${base}/api/auth/google/start`, { redirect: 'manual' })
  assert.equal(r.status, 302)
  assert.match(r.headers.get('location'), /^https:\/\/accounts\.google\.com\/o\/oauth2\/v2\/auth\?/)
})

test('full flow: Google account becomes a citizen session, PKCE verifier is sent', async () => {
  const { flow, res } = await fullSignIn()
  assert.equal(res.status, 302)
  assert.ok((res.headers.get('location') || '').startsWith(RETURN_TO + '#code='))
  const loginCode = locationCode(res)
  assert.ok(loginCode)
  const sent = tokenRequests[0]
  assert.equal(sent.get('grant_type'), 'authorization_code')
  assert.equal(sent.get('code'), 'auth-code')
  assert.equal(sent.get('client_id'), CLIENT_ID)
  assert.equal(crypto.createHash('sha256').update(sent.get('code_verifier')).digest('base64url'), flow.challenge)
  const first = await exchange(loginCode)
  assert.equal(first.status, 200)
  const session = await first.json()
  assert.equal(session.user.role, 'citizen')
  assert.equal(session.user.email, 'citizen@example.com')
  const me = await fetch(`${base}/api/me`, { headers: { Authorization: 'Bearer ' + session.token } })
  assert.equal(me.status, 200)
  assert.equal((await me.json()).user.username, session.user.username)
  const row = db.prepare('SELECT * FROM users').get()
  assert.equal(row.google_sub, 'google-sub-1')
  assert.equal(row.created_via, 'google')
  assert.equal(row.email_verified, 1)
  assert.equal(row.passhash, 'no-password')
  assert.equal((await exchange(loginCode)).status, 400) // single use
})

test('a second sign-in with the same Google subject reuses the account', async () => {
  const first = await fullSignIn()
  const firstUser = (await (await exchange(locationCode(first.res))).json()).user.username
  const second = await fullSignIn()
  assert.equal((await (await exchange(locationCode(second.res))).json()).user.username, firstUser)
  assert.equal(db.prepare('SELECT COUNT(*) n FROM users').get().n, 1)
})

test('an existing citizen with the same email is linked, not duplicated', async () => {
  db.prepare("INSERT INTO users(username,passhash,name,role,email) VALUES ('old_citizen','scrypt:x:y','Old Citizen','citizen','citizen@example.com')").run()
  const { res } = await fullSignIn()
  assert.equal((await (await exchange(locationCode(res))).json()).user.username, 'old_citizen')
  assert.equal(db.prepare('SELECT COUNT(*) n FROM users').get().n, 1)
  assert.equal(db.prepare("SELECT google_sub FROM users WHERE username='old_citizen'").get().google_sub, 'google-sub-1')
})

test('a staff email is refused and never linked', async () => {
  db.prepare("INSERT INTO users(username,passhash,name,role,email) VALUES ('boss','scrypt:x:y','Boss','supervisor','citizen@example.com')").run()
  const { res } = await fullSignIn()
  assert.equal(res.status, 302)
  assert.match(decodeURIComponent(res.headers.get('location') || ''), /#error=.*staff account/)
  assert.equal(db.prepare("SELECT google_sub FROM users WHERE username='boss'").get().google_sub, null)
  assert.equal(db.prepare('SELECT COUNT(*) n FROM users').get().n, 1)
  assert.equal(db.prepare('SELECT COUNT(*) n FROM tokens').get().n, 0)
})

test('JSON mode returns a session directly when no return_to is given', async () => {
  const flow = await begin('')
  lastNonce = flow.nonce
  answerWith()
  const res = await callback(`code=auth-code&state=${flow.state}`)
  assert.equal(res.status, 200)
  const body = await res.json()
  assert.equal(body.user.role, 'citizen')
  assert.match(body.token, /^[0-9a-f]{48}$/)
})

test('a tampered ID-token signature is rejected and creates nothing', async () => {
  const flow = await begin()
  lastNonce = flow.nonce
  tokenResponder = () => ({ json: { id_token: signIdToken(claims(lastNonce), { tamper: true }) } })
  const res = await callback(`code=auth-code&state=${flow.state}`)
  assert.equal(res.status, 302)
  assert.match(res.headers.get('location'), /#error=/)
  assert.equal(db.prepare('SELECT COUNT(*) n FROM users').get().n, 0)
})

test('a token signed by a different key is rejected', async () => {
  const other = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 })
  const flow = await begin()
  lastNonce = flow.nonce
  tokenResponder = () => ({ json: { id_token: signIdToken(claims(lastNonce), { key: other.privateKey }) } })
  const res = await callback(`code=auth-code&state=${flow.state}`)
  assert.match(res.headers.get('location'), /#error=/)
  assert.equal(db.prepare('SELECT COUNT(*) n FROM users').get().n, 0)
})

test('unsigned (alg none) tokens are rejected', async () => {
  const flow = await begin()
  lastNonce = flow.nonce
  const head = b64({ alg: 'none', typ: 'JWT' })
  tokenResponder = () => ({ json: { id_token: `${head}.${b64(claims(lastNonce))}.` } })
  const res = await callback(`code=auth-code&state=${flow.state}`)
  assert.match(res.headers.get('location'), /#error=/)
  assert.equal(db.prepare('SELECT COUNT(*) n FROM users').get().n, 0)
})

test('claims checks: audience, issuer, nonce, expiry and verified email', async () => {
  const cases = [
    { aud: 'someone-else.apps.googleusercontent.com' },
    { iss: 'https://evil.example.com' },
    { nonce: 'not-this-one' },
    { exp: Math.floor(Date.now() / 1000) - 3600 },
    { email_verified: false },
  ]
  for (const override of cases) {
    db.prepare('DELETE FROM users').run()
    const flow = await begin()
    lastNonce = flow.nonce
    tokenResponder = () => ({ json: { id_token: signIdToken(claims(lastNonce, override)) } })
    const res = await callback(`code=auth-code&state=${flow.state}`)
    assert.match(res.headers.get('location') || '', /#error=/, JSON.stringify(override))
    assert.equal(db.prepare('SELECT COUNT(*) n FROM users').get().n, 0, JSON.stringify(override))
  }
})

test('a state can be used once and only while it is fresh', async () => {
  const flow = await begin()
  lastNonce = flow.nonce
  answerWith()
  assert.equal((await callback(`code=auth-code&state=${flow.state}`)).status, 302)
  // a used state row is gone, so there is no trusted return address: plain 400
  const replay = await callback(`code=auth-code&state=${flow.state}`)
  assert.equal(replay.status, 400)
  assert.match((await replay.json()).error, /already used/)
  const stale = await begin()
  db.prepare('UPDATE oauth_states SET createdTs=? WHERE state=?').run(Date.now() - 11 * 60 * 1000, stale.state)
  const expired = await callback(`code=auth-code&state=${stale.state}`)
  assert.match(decodeURIComponent(expired.headers.get('location') || ''), /#error=.*expired/)
})

test('an unlisted return_to is refused, so the endpoint is not an open redirect', async () => {
  const bad = await begin('https://evil.example.com/steal')
  assert.equal(bad.status, 400)
  const withHash = await fetch(`${base}/api/auth/google/start?format=json&return_to=${encodeURIComponent(RETURN_TO + '#x')}`)
  assert.equal(withHash.status, 400)
  assert.equal(db.prepare('SELECT COUNT(*) n FROM oauth_states').get().n, 0)
})

test('a Google error or a rejected code produces a clean error, never a session', async () => {
  const flow = await begin()
  const cancelled = await callback(`error=access_denied&state=${flow.state}`)
  assert.match(decodeURIComponent(cancelled.headers.get('location') || ''), /#error=.*cancelled/)
  const flow2 = await begin()
  tokenResponder = () => ({ status: 400, json: { error: 'invalid_grant' } })
  const rejected = await callback(`code=bad&state=${flow2.state}`)
  assert.match(rejected.headers.get('location') || '', /#error=/)
  assert.equal(db.prepare('SELECT COUNT(*) n FROM tokens').get().n, 0)
})

test('login codes expire and malformed codes are rejected', async () => {
  const { res } = await fullSignIn()
  const code = locationCode(res)
  db.prepare('UPDATE login_codes SET createdTs=? WHERE code=?').run(Date.now() - 3 * 60 * 1000, crypto.createHash('sha256').update(code).digest('hex'))
  assert.equal((await exchange(code)).status, 400)
  for (const body of [{}, { code: 'nope' }, { code: 42 }, { code: 'a'.repeat(48) }]) {
    const r = await fetch(`${base}/api/auth/google/exchange`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    assert.equal(r.status, 400, JSON.stringify(body))
  }
})

test('with Google not configured the endpoints answer 503 instead of failing open', async () => {
  const id = process.env.GOOGLE_CLIENT_ID
  delete process.env.GOOGLE_CLIENT_ID
  try {
    assert.equal((await fetch(`${base}/api/auth/google/start`)).status, 503)
    assert.equal((await callback('code=x&state=y')).status, 503)
    const providers = await (await fetch(`${base}/api/auth/providers`)).json()
    assert.equal(providers.google.enabled, false)
    assert.equal(providers.google.clientId, null)
  } finally {
    process.env.GOOGLE_CLIENT_ID = id
  }
})
