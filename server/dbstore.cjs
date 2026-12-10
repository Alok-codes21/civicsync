/* Durable home for the database on a host whose filesystem does not survive a restart.

   Render's free web services lose every filesystem change on each deploy, restart and
   spin-down, so the SQLite file would otherwise come back empty: accounts, complaints,
   events and sessions would all vanish. With DATABASE_URL set, this module keeps one
   snapshot of the database in Postgres (a free Render Postgres in the same workspace,
   reached over the private network), restores it on boot, and rewrites it after every
   request that changes something and on shutdown. Without DATABASE_URL the app runs
   exactly as before, on the local file.

   Why a snapshot rather than a Postgres-backed data layer: every query in this app is
   written against a synchronous SQLite API. Swapping the engine means making all of it
   async, which is a much larger change than keeping the durable copy here. The trade-off
   is explicit: a hard crash in the moment between a write and its snapshot can lose that
   write. Mutating requests snapshot before they answer, so a normal deploy, restart or
   spin-down loses nothing. */
const { execFileSync } = require('child_process')
const fs = require('fs')
const path = require('path')

const SNAPSHOT_DDL = `CREATE TABLE IF NOT EXISTS app_snapshot (
  id INTEGER PRIMARY KEY,
  data BYTEA NOT NULL,
  bytes INTEGER NOT NULL,
  saved_at TIMESTAMPTZ NOT NULL DEFAULT now()
)`

function connectionString() {
  return String(process.env.DATABASE_URL || '').trim()
}
function isEnabled() {
  return Boolean(connectionString())
}

function clientOptions() {
  const url = connectionString()
  // Render's internal URL needs no TLS; an external URL carries sslmode and pg honours it.
  return { connectionString: url, connectionTimeoutMillis: 8000 }
}

let pool = null
function getPool() {
  if (!pool) {
    const { Pool } = require('pg')
    pool = new Pool({ ...clientOptions(), max: 2, idleTimeoutMillis: 10000 })
    pool.on('error', (err) => console.error(`snapshot pool error: ${err.message}`))
  }
  return pool
}

/* One flush at a time, in call order: a slow snapshot must never overwrite a newer one. */
let queue = Promise.resolve()
function flush(db) {
  if (!isEnabled()) return Promise.resolve({ skipped: true })
  const run = queue.then(async () => {
    const data = db.serialize()
    const client = await getPool().connect()
    try {
      await client.query(SNAPSHOT_DDL)
      await client.query(
        `INSERT INTO app_snapshot (id,data,bytes) VALUES (1,$1,$2)
         ON CONFLICT (id) DO UPDATE SET data=EXCLUDED.data, bytes=EXCLUDED.bytes, saved_at=now()`,
        [data, data.length],
      )
    } finally {
      client.release()
    }
    return { bytes: data.length }
  })
  queue = run.catch(() => {}) // a failed snapshot must not poison the queue
  return run
}

async function restore(dbPath) {
  const client = await getPool().connect()
  try {
    await client.query(SNAPSHOT_DDL)
    const result = await client.query('SELECT data FROM app_snapshot WHERE id=1')
    if (!result.rows.length) return { restored: false, bytes: 0 }
    const data = result.rows[0].data
    fs.mkdirSync(path.dirname(dbPath), { recursive: true })
    fs.writeFileSync(dbPath, data)
    return { restored: true, bytes: data.length }
  } finally {
    client.release()
  }
}

/* Boot is synchronous everywhere else, so the restore runs in a short-lived child
   process and its result comes back through stdout. */
function restoreSync(dbPath) {
  if (!isEnabled()) return { restored: false, bytes: 0 }
  try {
    const out = execFileSync(process.execPath, [__filename, 'restore', dbPath], {
      encoding: 'utf8',
      timeout: 30000,
      stdio: ['ignore', 'pipe', 'inherit'],
    })
    const match = /restored (\d+)/.exec(out)
    const bytes = match ? Number(match[1]) : 0
    return { restored: bytes > 0, bytes }
  } catch (err) {
    console.error(`snapshot restore failed: ${err.message}`)
    return { restored: false, bytes: 0, failed: true }
  }
}

/* Shutdown gets about three seconds before the host kills the process, so this path
   writes the snapshot without waiting on a pool that may already be closing. */
function installGracefulExit(db) {
  if (!isEnabled()) return
  let exiting = false
  for (const signal of ['SIGTERM', 'SIGINT']) {
    process.on(signal, () => {
      if (exiting) return
      exiting = true
      const done = () => process.exit(0)
      const timer = setTimeout(done, 2500)
      if (timer.unref) timer.unref()
      flush(db).then(() => { clearTimeout(timer); done() }).catch((err) => {
        console.error(`final snapshot failed: ${err.message}`)
        clearTimeout(timer)
        done()
      })
    })
  }
}

module.exports = { isEnabled, restore, restoreSync, flush, installGracefulExit }

/* Child entry point: `node server/dbstore.cjs restore <dbPath>` */
if (require.main === module) {
  const [command, dbPath] = process.argv.slice(2)
  if (command !== 'restore' || !dbPath) {
    console.error('usage: node server/dbstore.cjs restore <dbPath>')
    process.exit(2)
  }
  restore(dbPath)
    .then((result) => {
      console.log(`restored ${result.bytes}`)
      process.exit(0)
    })
    .catch((err) => {
      console.error(`snapshot restore failed: ${err.message}`)
      process.exit(1)
    })
}
