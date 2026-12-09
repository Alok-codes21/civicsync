/* A demo anyone can reach must not ship staff authority.

   This repository is public and every earlier version documented demo123 as the password
   for the demo officer, reviewer and supervisor. On a deployment that other people can
   open, PUBLIC_DEMO=true stops those staff accounts being created at all, so nobody can
   sign in as municipal staff with a password read from the repository. A hosted
   deployment seeds nothing whatsoever and starts on an empty database. Local demos are
   unchanged. */
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { spawnSync } = require('node:child_process')
const path = require('node:path')

const INDEX = path.resolve(__dirname, '../server/index.cjs')
const script = `
process.env.DB_PATH = ':memory:'
process.env.AI_DETECTOR = 'off'
const { app, stop } = require(${JSON.stringify(INDEX)})
const server = app.listen(0, async () => {
  const base = 'http://127.0.0.1:' + server.address().port
  const login = async (username, password) => {
    const r = await fetch(base + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password }) })
    return { status: r.status, body: await r.json().catch(() => ({})) }
  }
  const out = {
    supervisor: await login('supervisor', 'demo123'),
    officer: await login('verma', 'demo123'),
    reviewer: await login('reviewer', 'demo123'),
    assisted: await login('assisted', 'demo123'),
    citizen: await login('alok', 'demo123'),
  }
  const r = await fetch(base + '/api/work-queue', { headers: out.citizen.body.token ? { Authorization: 'Bearer ' + out.citizen.body.token } : {} })
  out.citizenWorkQueue = r.status
  out.anonWorkQueue = (await fetch(base + '/api/work-queue')).status
  console.log(JSON.stringify(out))
  server.close(); stop()
})
`

function probe(env) {
  const child = spawnSync(process.execPath, ['-e', script], {
    env: { ...process.env, DEMO_MODE: 'true', DEMO_CITIZEN_PASSWORD: 'demo123', ...env },
    encoding: 'utf8',
    timeout: 60000,
  })
  assert.equal(child.status, 0, child.stderr || child.stdout)
  return JSON.parse(child.stdout.trim().split('\n').pop())
}

test('PUBLIC_DEMO creates no staff account, so the published password opens nothing', () => {
  const out = probe({ PUBLIC_DEMO: 'true' })
  assert.equal(out.supervisor.status, 401, 'no demo supervisor on a public demo')
  assert.equal(out.officer.status, 401)
  assert.equal(out.reviewer.status, 401)
  assert.equal(out.assisted.status, 401)
  assert.equal(out.citizen.status, 401, 'a hosted deployment seeds no sample account at all, citizen included')
  assert.equal(out.anonWorkQueue, 403, 'staff queue refuses no token')
  assert.equal(out.citizenWorkQueue, 403, 'staff queue refuses a citizen token')
})

test('a hosted deployment (RENDER=true) is closed without any extra setting', () => {
  const out = probe({ PUBLIC_DEMO: '', RENDER: 'true' })
  assert.equal(out.supervisor.status, 401)
  assert.equal(out.officer.status, 401)
  assert.equal(out.citizen.status, 401, 'nothing is seeded on a hosted deployment, so the database starts empty')
})

test('a local demo (no PUBLIC_DEMO, not hosted) keeps the documented sample accounts', () => {
  const out = probe({ PUBLIC_DEMO: '', RENDER: '' })
  assert.equal(out.supervisor.status, 200)
  assert.equal(out.supervisor.body.user.role, 'supervisor')
  assert.equal(out.citizen.status, 200)
})
