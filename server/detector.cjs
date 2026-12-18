// Optional local ONNX inference over a small ensemble. Never downloads or sends a citizen
// image to a service, and never decides a complaint: every result is a human-review flag.
const fs = require('fs'), path = require('path'), crypto = require('crypto'), sharp = require('sharp')
const registry = require('../docs/detector-models.json')
const modelsDir = path.join(__dirname, '..', 'models')
const AGREEMENT = registry.agreementRequired || 2

const sessions = new Map()      // id -> onnxruntime session
const failed = new Map()        // id -> reason
let loadPromise = null, busy = false

function modelPath(m) {
  if (m.id === 'capcheck_cifake_vit' && process.env.AI_MODEL_PATH) return process.env.AI_MODEL_PATH
  return path.join(modelsDir, m.file)
}
function disabled() { return process.env.AI_DETECTOR === 'off' }
// AI_MODEL_PATH keeps its old meaning: pin one model file. Everything else uses the registry.
function pinned() { return Boolean(process.env.AI_MODEL_PATH) }
function enabled() {
  if (disabled()) return false
  if (pinned()) return true
  return registry.models.some(m => fs.existsSync(modelPath(m)))
}
function status() {
  if (!enabled()) return 'not_connected'
  if (sessions.size) return 'local_experimental_unvalidated'
  if (failed.size) return 'unavailable_model_load_failed'
  return 'local_experimental_unvalidated'
}
function modelList() { return pinned() ? [registry.models[0]] : registry.models }
function summary() {
  return {
    ensemble: 'agreement_of_' + AGREEMENT,
    models: registry.models.map(m => ({ id: m.id, file: m.file, loaded: sessions.has(m.id), failed: failed.get(m.id) || null, threshold: m.threshold, licence: m.licence || m.license }))
  }
}

function verify(m) {
  const file = modelPath(m)
  if (!fs.existsSync(file)) return 'missing_weights'
  const hash = crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
  return hash === m.sha256 ? null : 'checksum_mismatch'
}

async function load() {
  if (!enabled()) return null
  if (!loadPromise) {
    loadPromise = (async () => {
      for (const m of modelList()) {
        const problem = verify(m)
        if (problem) { failed.set(m.id, problem); continue }
        try {
          const ort = require('onnxruntime-node')
          sessions.set(m.id, await ort.InferenceSession.create(modelPath(m), { executionProviders: ['cpu'], intraOpNumThreads: 2 }))
        } catch { failed.set(m.id, 'session_create_failed') }
      }
      return sessions.size ? sessions : null
    })()
  }
  return loadPromise
}

async function tensorFor(bytes, m) {
  const { size, mean, std, shorterSide, jpegQuality } = m.input
  let source = bytes
  if (shorterSide) {
    // MetaProof's documented preprocessing: shorter side resize, JPEG round trip, then crop.
    source = await sharp(bytes, { limitInputPixels: 16000000 }).rotate()
      .resize({ width: shorterSide, height: shorterSide, fit: 'inside', kernel: 'cubic' })
      .jpeg({ quality: jpegQuality || 90 }).toBuffer()
  }
  const { data, info } = await sharp(source, { limitInputPixels: 16000000 }).rotate()
    .flatten({ background: '#ffffff' })
    .resize(size, size, { fit: 'cover', kernel: 'cubic' })
    .removeAlpha().toColourspace('srgb').raw().toBuffer({ resolveWithObject: true })
  if (info.channels !== 3) throw new Error('Expected RGB')
  const out = new Float32Array(3 * size * size)
  for (let i = 0; i < size * size; i++) {
    for (let c = 0; c < 3; c++) {
      out[c * size * size + i] = (data[i * 3 + c] / 255 - mean[c]) / std[c]
    }
  }
  return out
}

function scoreFromLogits(logits, aiIndex) {
  if (!Array.isArray(logits) || logits.length < 2 || !logits.every(Number.isFinite)) throw new Error('Invalid logits')
  const max = Math.max(...logits)
  const ex = logits.map(x => Math.exp(x - max))
  const sum = ex.reduce((a, b) => a + b, 0)
  const p = ex[aiIndex] / sum
  if (!Number.isFinite(p)) throw new Error('Invalid score')
  return p
}

// Pure agreement rule, kept separate so it can be tested without loading weights.
function decide(votes, required) {
  const need = Number.isSafeInteger(required) ? required : AGREEMENT
  const flagging = (votes || []).filter(v => v && v.flagged)
  return { flagged: flagging.length >= need, agreement: flagging.length, required: need, used: (votes || []).length }
}

function scoreOf(m, result) {
  const spec = m.output
  if (spec.kind === 'probability') {
    const t = result[spec.name]
    if (!t || !t.data || !t.data.length) throw new Error('Missing ' + spec.name)
    const p = Number(t.data[0])
    if (!Number.isFinite(p) || p < 0 || p > 1) throw new Error('Invalid probability')
    return p
  }
  const t = result.logits || result[Object.keys(result)[0]]
  return scoreFromLogits(Array.from(t.data), spec.aiIndex)
}

async function runModel(m, session, bytes) {
  const ort = require('onnxruntime-node')
  const size = m.input.size
  const input = await tensorFor(bytes, m)
  const feeds = { [m.input.name]: new ort.Tensor('float32', input, [1, 3, size, size]) }
  const result = await session.run(feeds)
  const score = scoreOf(m, result)
  return { id: m.id, aiClassScore: score, threshold: m.threshold, flagged: score >= m.threshold }
}

const LIMITS = [
  'Trained on older generators; 2026 generators are not reliably caught',
  'Compression, framing and domain bias',
  'False positives and false negatives',
  'Not proof of image authenticity'
]

async function predict(bytes) {
  if (!enabled()) return { available: false, reason: 'AI_DETECTOR_UNAVAILABLE' }
  if (busy) return { available: false, reason: 'AI_DETECTOR_BUSY_REVIEW_REQUIRED' }
  busy = true
  try {
    const loaded = await load()
    if (!loaded || !sessions.size) return { available: false, reason: 'AI_DETECTOR_UNAVAILABLE' }
    const votes = []
    for (const m of modelList()) {
      const session = sessions.get(m.id)
      if (!session) continue
      try { votes.push(await runModel(m, session, bytes)) } catch { failed.set(m.id, 'inference_failed') }
    }
    if (!votes.length) return { available: false, reason: 'AI_DETECTOR_UNAVAILABLE' }
    const verdict = decide(votes, AGREEMENT)
    const ensembleFlagged = verdict.flagged
    return {
      available: true,
      model: votes.length > 1 ? 'ensemble_' + votes.length + '_local' : votes[0].id,
      revision: registry.models.filter(m => votes.some(v => v.id === m.id)).map(m => m.revision),
      // Highest single score, kept for callers that expect one number. The decision below
      // uses agreement between models, not this value.
      aiClassScore: Math.max(...votes.map(v => v.aiClassScore)),
      ensemble: { ...verdict, votes },
      calibrated: false,
      accuracyOnCivicPhotos: null,
      decision: 'human_review',
      reason: ensembleFlagged ? 'AI_IMAGE_ENSEMBLE_FLAGGED' : 'AI_MODEL_SCORE_UNVALIDATED',
      limits: LIMITS
    }
  } catch {
    return { available: false, reason: 'AI_DETECTOR_UNAVAILABLE' }
  } finally { busy = false }
}

module.exports = { load, predict, status, summary, enabled, registry, decide, scoreFromLogits }
