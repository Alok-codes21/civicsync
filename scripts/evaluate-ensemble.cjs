// Runs the app's own detector over the labelled eval set and reports what it actually scores.
// Chunked and resumable so it can run inside short shell windows:
//   node scripts/evaluate-ensemble.cjs --limit 45 --offset 0
// Results merge by image SHA-256 into eval/results.json.
const fs = require('fs'), path = require('path'), crypto = require('crypto')
const root = path.join(__dirname, '..', 'eval')
const args = process.argv.slice(2)
const opt = (name, fallback) => { const i = args.indexOf('--' + name); return i >= 0 ? args[i + 1] : fallback }
const limit = Number(opt('limit', 10000)), offset = Number(opt('offset', 0))
const outPath = opt('out', path.join(root, 'results.json'))

function summarise(rows) {
  const byClass = {}
  for (const r of rows) {
    const c = byClass[r.className] || (byClass[r.className] = { label: r.label, n: 0, flagged: 0, models: {} })
    c.n++
    if (r.flagged) c.flagged++
    for (const [id, score] of Object.entries(r.scores || {})) {
      const m = c.models[id] || (c.models[id] = { n: 0, flagged: 0 })
      m.n++
      if (score >= (r.thresholds?.[id] ?? 0.5)) m.flagged++
    }
  }
  const rate = x => x.n ? Number((x.flagged / x.n).toFixed(3)) : null
  const out = { images: rows.length, perClass: {}, perModel: {} }
  for (const [name, c] of Object.entries(byClass)) {
    out.perClass[name] = { label: c.label, n: c.n, ensembleFlagRate: rate(c) }
    for (const [id, m] of Object.entries(c.models)) {
      out.perModel[id] = out.perModel[id] || {}
      out.perModel[id][name] = rate(m)
    }
  }
  const real = rows.filter(r => r.label === 'real'), ai = rows.filter(r => r.label === 'ai')
  const fp = real.filter(r => r.flagged).length
  out.realCivicFalsePositive = { n: real.length, flagged: fp, rate: real.length ? Number((fp / real.length).toFixed(3)) : null }
  out.aiDetection = { n: ai.length, flagged: ai.filter(r => r.flagged).length, rate: ai.length ? Number((ai.filter(r => r.flagged).length / ai.length).toFixed(3)) : null }
  out.agreementHistogram = rows.reduce((acc, r) => { acc[r.agreement] = (acc[r.agreement] || 0) + 1; return acc }, {})
  out.productionDecision = 'human_review_only'
  out.limits = [
    'Labelled from public datasets, not from citizen uploads',
    'Class mix reflects what public datasets offer, not the real complaint stream',
    '2026 closed generators are absent; nano_banana_2025 is the newest class available',
    'No automatic rejection: agreement only raises review priority'
  ]
  return out
}

async function main() {
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'))
  const detector = require('../server/detector.cjs')
  const done = fs.existsSync(outPath) ? JSON.parse(fs.readFileSync(outPath, 'utf8')) : { rows: [] }
  const seen = new Set(done.rows.map(r => r.sha256))
  const queue = manifest.images.filter(i => !seen.has(i.sha256)).slice(offset, offset + limit)
  for (const item of queue) {
    const file = path.join(root, item.file)
    const bytes = fs.readFileSync(file)
    const sha256 = crypto.createHash('sha256').update(bytes).digest('hex')
    const r = await detector.predict(bytes)
    const scores = {}, thresholds = {}
    for (const v of r.ensemble?.votes || []) { scores[v.id] = Number(v.aiClassScore.toFixed(4)); thresholds[v.id] = v.threshold }
    done.rows.push({
      file: item.file, className: item.className, label: item.label, sha256,
      available: r.available, flagged: Boolean(r.ensemble?.flagged), agreement: r.ensemble?.agreement ?? null,
      scores, thresholds
    })
    process.stdout.write('.')
    if (done.rows.length % 10 === 0) fs.writeFileSync(outPath, JSON.stringify(done, null, 1))
  }
  fs.writeFileSync(outPath, JSON.stringify(done, null, 1))
  const remaining = manifest.images.filter(i => !done.rows.some(r => r.sha256 === i.sha256)).length
  console.log('\n' + JSON.stringify({ processed: done.rows.length, remaining, summary: summarise(done.rows) }, null, 1))
}
main().catch(e => { console.error(e.message); process.exitCode = 1 })
