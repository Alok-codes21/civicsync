process.env.DEMO_MODE = 'true'
process.env.DB_PATH = ':memory:'
process.env.AI_DETECTOR = 'off'
delete process.env.DEMO_ROUTES

const { test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const { app, db, stop } = require('../server/index.cjs')
const server = app.listen(0)
const base = 'http://127.0.0.1:' + server.address().port
let token
const payload = {
  title: 'Offline road report',
  description: 'Pothole reported at the assisted intake desk',
  category: 'Roads & Potholes',
  ward: 'Arthala',
  hazards: ['unsafe_road', 'blocked_access']
}
const reorder = value => Object.fromEntries(Object.entries(value).reverse())
async function submit(key, body) {
  const response = await fetch(base + '/api/complaints', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token, 'Idempotency-Key': key },
    body: JSON.stringify(body)
  })
  return { status: response.status, body: await response.json() }
}
before(async () => {
  const response = await fetch(base + '/api/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'alok', password: 'demo123' })
  })
  assert.equal(response.status, 200)
  token = (await response.json()).token
})
after(async () => { await new Promise(resolve => server.close(resolve)); stop() })

test('idempotent intake replays reordered JSON without another complaint or audit event', async () => {
  const first = await submit('reordered-json', payload)
  assert.equal(first.status, 201, JSON.stringify(first.body))
  const complaints = db.prepare('SELECT count(*) n FROM complaints').get().n
  const audits = db.prepare('SELECT count(*) n FROM audit').get().n
  const retry = await submit('reordered-json', reorder(payload))
  assert.equal(retry.status, 200, JSON.stringify(retry.body))
  assert.equal(retry.body.replayed, true)
  assert.equal(retry.body.acknowledgementNumber, first.body.acknowledgementNumber)
  assert.equal(db.prepare('SELECT count(*) n FROM complaints').get().n, complaints)
  assert.equal(db.prepare('SELECT count(*) n FROM audit').get().n, audits)
})

test('idempotency ignores nested object order but preserves values and array order', async () => {
  const body = { ...payload, clientContext: { desk: 'north', device: { name: 'intake', version: 1 } } }
  const first = await submit('nested-json', body)
  assert.equal(first.status, 201)
  const reordered = { ...reorder(body), clientContext: { device: { version: 1, name: 'intake' }, desk: 'north' } }
  const retry = await submit('nested-json', reordered)
  assert.equal(retry.status, 200, JSON.stringify(retry.body))
  assert.equal(retry.body.acknowledgementNumber, first.body.acknowledgementNumber)
  for (const changed of [
    { ...body, description: 'A different report' },
    { ...body, hazards: [...body.hazards].reverse() },
    { ...body, clientContext: { ...body.clientContext, device: { name: 'intake', version: '1' } } }
  ]) {
    const conflict = await submit('nested-json', changed)
    assert.equal(conflict.status, 409, JSON.stringify(conflict.body))
  }
})

test('legacy raw JSON digests still replay and upgrade on an original-order retry', async () => {
  const first = await submit('legacy-json', payload)
  assert.equal(first.status, 201)
  const legacyDigest = crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex')
  db.prepare('UPDATE intake_keys SET digest=? WHERE actor=? AND key=?').run(legacyDigest, 'alok', 'legacy-json')
  const original = await submit('legacy-json', payload)
  assert.equal(original.status, 200, JSON.stringify(original.body))
  assert.equal(original.body.replayed, true)
  const retry = await submit('legacy-json', reorder(payload))
  assert.equal(retry.status, 200, JSON.stringify(retry.body))
  assert.equal(retry.body.acknowledgementNumber, first.body.acknowledgementNumber)
})
