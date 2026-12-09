// Session storage: the token lives in localStorage so a signed-in citizen stays
// signed in across tabs, reloads and browser restarts. A token written by an older
// build to sessionStorage is migrated once. Blocked storage must never crash.
const assert = require('node:assert/strict')
const mem = () => {
  const data = new Map()
  return { data, api: { getItem: k => (data.has(k) ? data.get(k) : null), setItem: (k, v) => data.set(k, String(v)), removeItem: k => data.delete(k) } }
}
const blocked = { getItem: () => { throw new Error('Disabled') }, setItem: () => { throw new Error('Disabled') }, removeItem: () => { throw new Error('Disabled') } }

;(async () => {
  global.localStorage = blocked
  global.sessionStorage = blocked
  const offline = await import('../src/api.js?blocked')
  assert.equal(offline.storageUnavailable, true)
  assert.doesNotThrow(() => offline.setToken('test-session'))
  assert.equal(offline.getToken(), 'test-session')
  offline.setToken('')
  assert.equal(offline.getToken(), '')

  const local = mem()
  const session = mem()
  session.data.set('civicsync.token', 'legacy-token')
  global.localStorage = local.api
  global.sessionStorage = session.api
  const api = await import('../src/api.js?migrate')
  assert.equal(api.getToken(), 'legacy-token', 'a sessionStorage token from the previous build is still used')
  assert.equal(local.data.get('civicsync.token'), 'legacy-token', 'and is moved into localStorage')
  assert.equal(session.data.has('civicsync.token'), false, 'the old sessionStorage copy is removed')
  api.setToken('fresh-token')
  assert.equal(local.data.get('civicsync.token'), 'fresh-token')
  assert.equal(api.getToken(), 'fresh-token')
  api.setToken('')
  assert.equal(local.data.has('civicsync.token'), false, 'signing out clears the stored session')
  console.log('PASS session persists in localStorage, legacy token migrates, blocked storage never crashes')
})().catch(e => { console.error(e); process.exitCode = 1 })
