// Explicit setup only. The API never downloads model weights during a request.
// Downloads every model in docs/detector-models.json, verifying each SHA-256.
const fs = require('fs'), path = require('path'), crypto = require('crypto')
const registry = require('../docs/detector-models.json')
const dir = path.join(__dirname, '..', 'models')

function sha(file) { return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex') }

async function fetchModel(m) {
  const target = path.resolve(process.argv[2] && m.id === registry.models[0].id ? process.argv[2] : path.join(dir, m.file))
  if (fs.existsSync(target) && sha(target) === m.sha256) {
    console.log('Present and verified:', m.id, '->', target)
    return true
  }
  const url = `https://huggingface.co/${m.repo}/resolve/${m.revision}/${m.sourceFile}`
  const r = await fetch(url)
  if (!r.ok) throw new Error(m.id + ': download failed ' + r.status)
  const body = Buffer.from(await r.arrayBuffer())
  if (body.length !== m.sizeBytes || crypto.createHash('sha256').update(body).digest('hex') !== m.sha256) {
    throw new Error(m.id + ': checksum mismatch')
  }
  fs.mkdirSync(path.dirname(target), { recursive: true })
  const tmp = target + '.part'
  fs.writeFileSync(tmp, body)
  fs.renameSync(tmp, target)
  console.log('Saved and verified:', m.id, '->', target, '(' + body.length + ' bytes, ' + m.license + ')')
  return true
}

async function main() {
  const results = []
  for (const m of registry.models) {
    try { await fetchModel(m); results.push({ id: m.id, ok: true }) }
    catch (e) { console.error(e.message); results.push({ id: m.id, ok: false, error: e.message }) }
  }
  const ok = results.filter(r => r.ok).length
  console.log(`\n${ok}/${results.length} detectors ready. The ensemble flags for human review only; it never rejects a complaint.`)
  console.log('See docs/detector-models.json for sources, licences and thresholds.')
  if (ok === 0) process.exitCode = 1
}
main().catch(e => { console.error(e.message); process.exitCode = 1 })
