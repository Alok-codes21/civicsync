const { test } = require('node:test')
const assert = require('node:assert/strict')
const { spawnSync } = require('node:child_process')
const fs = require('node:fs'), os = require('node:os'), path = require('node:path')

test('backup of an uninitialized database gives actionable guidance without creating files', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'civicsync-backup-missing-'))
  try {
    const source = path.join(dir, 'missing.db'), destination = path.join(dir, 'backup.db')
    const result = spawnSync(process.execPath, [path.join(__dirname, '..', 'scripts', 'backup-db.cjs'), destination], {
      env: { ...process.env, DB_PATH: source }, encoding: 'utf8', timeout: 10000,
    })
    assert.equal(result.status, 1)
    assert.match(result.stderr, /Backup failed: cannot open source database/)
    assert.match(result.stderr, /Start the API once.*DB_PATH/)
    assert.doesNotMatch(result.stderr, /\n\s+at /)
    assert.equal(fs.existsSync(source), false)
    assert.equal(fs.existsSync(destination), false)
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
})
