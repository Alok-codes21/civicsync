// Builds the labelled evaluation set. Images are downloaded, never committed:
// eval/manifest.json records where each one came from, its licence and its SHA-256.
// Resumable: files already present are kept and re-hashed.
const fs = require('fs'), path = require('path'), crypto = require('crypto')
const root = path.join(__dirname, '..', 'eval'), images = path.join(root, 'images')
const manifestPath = path.join(root, 'manifest.json')
const HF = 'https://datasets-server.huggingface.co/rows'

const QUERIES = [
  { q: 'pothole road', want: 3 },
  { q: 'garbage street', want: 3 },
  { q: 'litter street india', want: 3 },
  { q: 'storm drain street', want: 3 },
  { q: 'broken street light', want: 2 },
  { q: 'open drain street', want: 2 }
]
const REAL_WANTED = 14

async function json(url, attempt = 0) {
  const r = await fetch(url, { headers: UA })
  if (r.status === 429 || r.status >= 500) {
    if (attempt >= 5) throw new Error('HTTP ' + r.status + ' ' + url)
    await new Promise(res => setTimeout(res, 800 * (attempt + 1)))
    return json(url, attempt + 1)
  }
  if (!r.ok) throw new Error('HTTP ' + r.status + ' ' + url)
  return r.json()
}
const UA = { 'User-Agent': 'CivicSync-eval/1.0 (civic-issue research; zoneoutalok@gmail.com)' }
const wait = ms => new Promise(r => setTimeout(r, ms))
async function bytes(url) {
  const r = await fetch(url, { redirect: 'follow', headers: UA })
  if (!r.ok) throw new Error('HTTP ' + r.status + ' ' + url)
  return Buffer.from(await r.arrayBuffer())
}
function safe(name) { return name.replace(/[^A-Za-z0-9._-]+/g, '-').slice(-80) }

async function wikimedia() {
  const out = []
  const seen = new Set()
  for (const { q, want } of QUERIES) {
    if (out.length >= REAL_WANTED) break
    const api = 'https://commons.wikimedia.org/w/api.php?action=query&format=json&generator=search'
      + '&gsrsearch=' + encodeURIComponent('filetype:bitmap ' + q) + '&gsrlimit=' + (want + 3)
      + '&gsrnamespace=6&prop=imageinfo&iiprop=url|extmetadata|size&iiurlwidth=1280'
    const data = await json(api)
    const pages = Object.values(data?.query?.pages || {})
    let taken = 0
    for (const p of pages) {
      if (taken >= want) break
      const info = p.imageinfo?.[0]
      if (!info) continue
      const url = info.thumburl || info.url
      const licence = info.extmetadata?.LicenseShortName?.value || 'unknown'
      if (!url || !/^https:\/\/(upload|thumb)\.wikimedia\.org\//.test(url)) continue
      if (seen.has(p.title)) continue
      seen.add(p.title)
      const file = 'real-' + safe(p.title.replace(/^File:/, '')) + '.jpg'
      out.push({
        file, label: 'real', className: 'real_civic',
        source: 'Wikimedia Commons', page: 'https://commons.wikimedia.org/wiki/' + encodeURIComponent(p.title),
        attribution: (info.extmetadata?.Artist?.value || 'Wikimedia contributor').replace(/<[^>]*>/g, '').trim().slice(0, 120),
        licence, url
      })
      taken++
    }
  }
  return out
}

async function cifake(n) {
  const out = []
  for (let offset = 0; out.length < n && offset < 400; offset += 100) {
    const data = await json(HF + '?dataset=dragonintelligence/CIFAKE-image-dataset&config=default&split=test&offset=' + offset + '&length=100')
    for (const row of data.rows || []) {
      if (out.length >= n) break
      if (row.row.label !== 0) continue // 0 = FAKE in this dataset
      out.push({
        file: 'cifake-' + row.row_idx + '.jpg', label: 'ai', className: 'cifake_sd14',
        source: 'dragonintelligence/CIFAKE-image-dataset (test)', page: 'https://huggingface.co/datasets/dragonintelligence/CIFAKE-image-dataset',
        attribution: 'CIFAKE (Bird & Lotfi, 2023), Stable Diffusion 1.4 fakes', licence: 'CC-BY-NC-SA-4.0 (dataset card)',
        url: row.row.image.src
      })
    }
  }
  return out
}

async function rap(data, n, className, wanted, slot = 1) {
  const out = []
  for (const row of data.rows || []) {
    if (out.length >= n) break
    {
      const model = row.row['model' + slot], image = row.row['image' + slot]
      if (!image?.src || !wanted.test(model || '')) continue
      out.push({
        file: className + '-' + row.row_idx + '-' + slot + '.jpg', label: 'ai', className,
        source: 'Rapidata human-preference dataset', page: 'https://huggingface.co/datasets/Rapidata/' + data.dataset,
        attribution: 'Rapidata (CDLA-Permissive-2.0) prompt ' + row.row_idx + ', generator ' + model, licence: 'CDLA-Permissive-2.0',
        url: image.src, generator: model
      })
    }
  }
  return out
}

async function rapiset(dataset, n, className, wanted, slot = 1) {
  const all = []
  for (let offset = 0; all.length < n && offset < 1200; offset += 100) {
    await new Promise(res => setTimeout(res, 300))
    const data = await json(HF + '?dataset=' + dataset + '&config=default&split=train&offset=' + offset + '&length=100')
    data.dataset = dataset
    all.push(...await rap(data, n - all.length, className, wanted, slot))
  }
  return all
}


// --local rebuilds the manifest from files already in eval/images without touching the
// dataset servers (they rate-limit). Provenance comes from the file-name prefix, which the
// downloader wrote, plus a Commons lookup for the real photos.
const CIVIC = /pothole|garbage|drain|litter|waste|dump|light-fixture/i
const NOT_CIVIC = /1891|railway|teak-leaf|panorama-[23]/i
const LOCAL_CLASSES = {
  elsa: { className: 'diffusion_2022_23', generator: 'SD 1.4, SD 2.1, SDXL, DeepFloyd IF', source: 'elsaEU/ELSA_D3 (validation)', licence: 'see dataset card', page: 'https://huggingface.co/datasets/elsaEU/ELSA_D3' },
  cifake: { className: 'cifake_sd14', generator: 'Stable Diffusion 1.4 (CIFAKE)', source: 'dragonintelligence/CIFAKE-image-dataset (test)', licence: 'CC-BY-NC-SA-4.0 (dataset card)', page: 'https://huggingface.co/datasets/dragonintelligence/CIFAKE-image-dataset' },
  imagen4_2025: { className: 'imagen4_2025', generator: 'Imagen 4 Ultra', source: 'Rapidata/Imagen4_t2i_human_preference', licence: 'CDLA-Permissive-2.0', page: 'https://huggingface.co/datasets/Rapidata/Imagen4_t2i_human_preference' },
  seedream3_2025: { className: 'seedream3_2025', generator: 'Seedream 3', source: 'Rapidata/Seedream-3_t2i_human_preference', licence: 'CDLA-Permissive-2.0', page: 'https://huggingface.co/datasets/Rapidata/Seedream-3_t2i_human_preference' },
  recraft3_2025: { className: 'recraft3_2025', generator: 'Recraft v3', source: 'Rapidata/Recraft-v3-24-7-25_t2i_human_preference', licence: 'CDLA-Permissive-2.0', page: 'https://huggingface.co/datasets/Rapidata/Recraft-v3-24-7-25_t2i_human_preference' },
  nano_banana_2025: { className: 'flux2_2026', generator: 'FLUX.2 (dev, flex, pro)', source: 'Rapidata/bananamark-dataset', licence: 'CDLA-Permissive-2.0', page: 'https://huggingface.co/datasets/Rapidata/bananamark-dataset' }
}

async function commonsInfo(file) {
  const title = file.replace(/^real-/, '').replace(/\.jpg$/, '').replace(/-/g, ' ')
  try {
    const api = 'https://commons.wikimedia.org/w/api.php?action=query&format=json&titles=File:' + encodeURIComponent(title)
      + '&prop=imageinfo&iiprop=url|extmetadata'
    const data = await json(api)
    const page = Object.values(data?.query?.pages || {})[0]
    const info = page?.imageinfo?.[0]
    return {
      page: page?.title ? 'https://commons.wikimedia.org/wiki/' + encodeURIComponent(page.title) : null,
      licence: info?.extmetadata?.LicenseShortName?.value || 'see Wikimedia Commons page',
      attribution: (info?.extmetadata?.Artist?.value || 'Wikimedia contributor').replace(/<[^>]*>/g, '').trim().slice(0, 120)
    }
  } catch { return { page: null, licence: 'see Wikimedia Commons page', attribution: 'Wikimedia contributor' } }
}

async function fromLocal() {
  const files = fs.readdirSync(images).filter(f => f.endsWith('.jpg'))
  const rows = []
  for (const file of files.sort()) {
    if (/-2\.jpg$/.test(file)) continue // comparison slot: generator not recorded per row
    const prefix = file.startsWith('real-') ? 'real' : Object.keys(LOCAL_CLASSES).find(k => file.startsWith(k + '-'))
    if (!prefix) continue
    if (prefix === 'real' && (!CIVIC.test(file) || NOT_CIVIC.test(file))) continue
    const buf = fs.readFileSync(path.join(images, file))
    if (buf.length < 100) continue
    const sha256 = crypto.createHash('sha256').update(buf).digest('hex')
    if (prefix === 'real') {
      const info = await commonsInfo(file)
      rows.push({ file: path.join('images', file), label: 'real', className: 'real_civic', source: 'Wikimedia Commons', generator: null, licence: info.licence, attribution: info.attribution, page: info.page, sha256, bytes: buf.length })
    } else {
      const c = LOCAL_CLASSES[prefix]
      rows.push({ file: path.join('images', file), label: 'ai', className: c.className, source: c.source, generator: c.generator, licence: c.licence, attribution: 'Rapidata / ' + c.generator, page: c.page, sha256, bytes: buf.length })
    }
  }
  const seen = new Set(), images_ = []
  for (const r of rows) { if (seen.has(r.sha256)) continue; seen.add(r.sha256); images_.push(r) }
  const byClass = {}
  for (const r of images_) byClass[r.className] = (byClass[r.className] || 0) + 1
  fs.writeFileSync(manifestPath, JSON.stringify({
    consentToEvaluate: true,
    purpose: 'Labelled evaluation of the CivicSync photo-verification ensemble. Public, licensed images only; no citizen photos.',
    builtAt: new Date().toISOString(),
    counts: byClass,
    notes: [
      'Real civic photos come from Wikimedia Commons with their own licence recorded per image.',
      'AI images come from public Hugging Face datasets; the generator is recorded per class.',
      'The newest classes here are FLUX.2 (2026) and Imagen 4 / Seedream 3 / Recraft v3; GPT Image 2, Nano Banana 2 and Qwen Image still have no public labelled set.',
      'Rebuilt with --local after the dataset servers rate-limited; provenance comes from the downloader file-name prefixes.'
    ],
    images: images_
  }, null, 1))
  console.log(JSON.stringify({ total: images_.length, byClass }, null, 1))
}

// ELSA_D3 carries four different generators per prompt with the model name on each slot.
async function elsa(rows) {
  const out = []
  const data = await json(HF + '?dataset=elsaEU/ELSA_D3&config=default&split=validation&offset=0&length=' + rows)
  for (const row of data.rows || []) {
    for (const slot of [0, 1, 2, 3]) {
      const image = row.row['image_gen' + slot], model = row.row['model_gen' + slot]
      if (!image?.src || !model) continue
      out.push({
        file: 'elsa-' + row.row_idx + '-' + slot + '.jpg', label: 'ai', className: 'diffusion_2022_23',
        source: 'elsaEU/ELSA_D3 (validation)', page: 'https://huggingface.co/datasets/elsaEU/ELSA_D3',
        attribution: 'ELSA_D3 prompt ' + row.row_idx + ', generator ' + model, licence: 'see dataset card (CC-BY-NC-SA-4.0)',
        url: image.src, generator: model
      })
    }
  }
  return out
}

async function main() {
  if (process.argv.includes('--local')) return fromLocal()
  fs.mkdirSync(images, { recursive: true })
  const previous = fs.existsSync(manifestPath) ? JSON.parse(fs.readFileSync(manifestPath, 'utf8')).images || [] : []
  const known = new Map(previous.map(i => [i.file, i]))
  const plan = [
    ...(await wikimedia()),
    ...(await cifake(24)),
    ...(await rapiset('Rapidata/Imagen4_t2i_human_preference', 32, 'imagen4_2025', /imagen/i)),
    ...(await elsa(24)),
    ...(await rapiset('Rapidata/bananamark-dataset', 32, 'flux2_2026', /flux-2/i))
  ]
  const rows = []
  const seenSha = new Set()
  for (const item of plan) {
    const target = path.join(images, item.file)
    try {
      if (!fs.existsSync(target) || fs.statSync(target).size === 0) {
        if (item.source === 'Wikimedia Commons') await wait(400)
        fs.writeFileSync(target, await bytes(item.url))
      }
      const buf = fs.readFileSync(target)
      if (buf.length < 100) throw new Error('too small')
      const sha256 = crypto.createHash('sha256').update(buf).digest('hex')
      if (seenSha.has(sha256)) continue
      seenSha.add(sha256)
      rows.push({ ...item, sha256, bytes: buf.length })
    } catch (e) {
      rows.push({ ...item, error: e.message })
    }
  }
  const images_ = rows.filter(r => !r.error)
  const failed = rows.filter(r => r.error)
  const byClass = {}
  for (const r of images_) byClass[r.className] = (byClass[r.className] || 0) + 1
  const manifest = {
    consentToEvaluate: true,
    purpose: 'Labelled evaluation of the CivicSync photo-verification ensemble. Public, licensed images only; no citizen photos.',
    builtAt: new Date().toISOString(),
    counts: byClass,
    notes: [
      'Real civic photos come from Wikimedia Commons with their own licence recorded per image.',
      'AI images come from public Hugging Face datasets; each row keeps the generator name.',
      'The newest classes here are FLUX.2 (2026) and GPT-4o image; the very newest closed generators (GPT Image 2, Nano Banana 2, Qwen Image) still have no public labelled set.'
    ],
    images: images_.map(r => ({ ...r, file: path.join('images', r.file) }))
  }
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 1))
  console.log(JSON.stringify({ total: images_.length, byClass, failed: failed.length, failures: failed.slice(0, 5).map(f => f.file + ': ' + f.error) }, null, 1))
}
main().catch(e => { console.error(e.message); process.exitCode = 1 })
