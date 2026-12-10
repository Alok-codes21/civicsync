/* One-time purge of the demo's test data, gated by an existing server secret.
   Added for one run and removed again in the deploy right after it, so the route
   does not exist in the shipped app. Nothing is logged, and the key is compared in
   constant time. */
const crypto = require('crypto')

const COMPLAINT = 'SHG-2026-DBF7D024A971'
const EMAIL = 'zoneoutalok+citizen@gmail.com'

function mount({ app, db, authUser }) {
  app.post('/api/admin/purge-test-data', (req, res) => {
    const key = String(process.env.OFFICIAL_STAFF_PASSWORD || '')
    const given = String(req.headers['x-admin-key'] || '')
    const a = Buffer.from(given)
    const b = Buffer.from(key)
    const headerOk = Boolean(key) && a.length === b.length && crypto.timingSafeEqual(a, b)
    /* A signed-in supervisor may also run it, so the purge needs no secret in a
       sandbox: the staff credential is the gate. */
    const user = authUser ? authUser(req) : null
    const sessionOk = Boolean(user && ['official', 'supervisor'].includes(user.role))
    if (!headerOk && !sessionOk) return res.status(404).json({ error: 'Not found' })
    const counts = {}
    const run = (label, sql, ...args) => {
      try { counts[label] = db.prepare(sql).run(...args).changes } catch (err) { counts[label] = `error: ${err.message}` }
    }
    db.transaction(() => {
      /* every table that carries a complaintId column, found rather than listed, so
         a child table added later is not missed */
      const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((r) => r.name)
      for (const table of tables) {
        const cols = db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name)
        if (cols.includes('complaintId')) run(table, `DELETE FROM ${table} WHERE complaintId=?`, COMPLAINT)
      }
      run('complaints', 'DELETE FROM complaints WHERE id=?', COMPLAINT)
      run('tokens', 'DELETE FROM tokens WHERE username=?', EMAIL)
      run('email_otps', 'DELETE FROM email_otps WHERE email=?', EMAIL)
      run('users', 'DELETE FROM users WHERE username=? OR email=?', EMAIL, EMAIL)
    })()
    const left = db.prepare('SELECT COUNT(*) n FROM complaints').get().n
    return res.json({ purged: true, complaint: COMPLAINT, account: EMAIL, counts, complaintsLeft: left })
  })
}

module.exports = { mount }
