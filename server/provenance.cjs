// Inspects the ORIGINAL uploaded bytes before Sharp strips metadata.
// No provenance validator is bundled: C2PA stays unsupported. What we can read honestly is
// the capture metadata the camera or editor left behind. Every finding is a review reason,
// never a decision, and a missing tag proves nothing on its own.
'use strict'
const exif = require('./exif.cjs')

const EDITOR_PATTERNS = [
  /photoshop/i, /gimp/i, /snapseed/i, /picsart/i, /lightroom/i, /canva/i, /inshot/i,
  /remini/i, /faceapp/i, /paint\.net/i, /affinity/i, /pixlr/i, /fotor/i, /befunky/i,
  /pixelmator/i, /luminar/i, /vsco/i, /picsay/i, /photo ?editor/i, /image ?editor/i
]
const GENERATOR_PATTERNS = [
  /stable ?diffusion/i, /comfyui/i, /midjourney/i, /dall[\s-]?e/i, /firefly/i, /imagen/i,
  /flux/i, /sdxl/i, /novelai/i, /leonardo/i, /playground ?ai/i, /grok/i, /nano ?banana/i,
  /invokeai/i, /automatic1111/i
]
const GENERATOR_PARAM_TAGS = ['parameters', 'prompt', 'workflow', 'sd-metadata', 'invokeai', 'dream']
const OLD_PHOTO_MS = 7 * 86400000
const CLOCK_TOLERANCE_MS = 24 * 3600000
const GPS_TOLERANCE_METRES = 150

function metresBetween(a, b) {
  if (!a || !b || !Number.isFinite(a.lat) || !Number.isFinite(b.lat)) return null
  const R = 6371000, toRad = x => x * Math.PI / 180
  const dLat = toRad(b.lat - a.lat), dLon = toRad(b.lon - a.lon)
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLon / 2) ** 2
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)))
}

function inspect(bytes, context) {
  const meta = exif.read(bytes)
  const ctx = context || {}
  const now = Number.isFinite(ctx.now) ? ctx.now : Date.now()
  const signals = []
  let editingSoftware = null, generatorMetadata = null, distanceMetres = null

  if (!meta.present) signals.push('EXIF_METADATA_ABSENT')
  if (meta.software && EDITOR_PATTERNS.some(re => re.test(meta.software))) {
    editingSoftware = meta.software
    signals.push('EXIF_EDITING_SOFTWARE')
  }
  if (meta.software && GENERATOR_PATTERNS.some(re => re.test(meta.software))) {
    generatorMetadata = meta.software
    signals.push('EXIF_GENERATOR_SOFTWARE')
  }
  for (const chunk of meta.textChunks || []) {
    if (GENERATOR_PARAM_TAGS.includes(chunk.keyword) && chunk.text.trim()) {
      generatorMetadata = chunk.keyword
      if (!signals.includes('EXIF_GENERATOR_METADATA')) signals.push('EXIF_GENERATOR_METADATA')
    }
    if (chunk.keyword === 'software' && chunk.text.trim()) {
      const text = chunk.text.trim().slice(0, 80)
      if (EDITOR_PATTERNS.some(re => re.test(text)) && !signals.includes('EXIF_EDITING_SOFTWARE')) {
        editingSoftware = text
        signals.push('EXIF_EDITING_SOFTWARE')
      }
      if (GENERATOR_PATTERNS.some(re => re.test(text)) && !signals.includes('EXIF_GENERATOR_SOFTWARE')) {
        generatorMetadata = text
        signals.push('EXIF_GENERATOR_SOFTWARE')
      }
    }
  }

  const shot = meta.dateTimeOriginal || meta.dateTime
  if (shot != null) {
    if (shot > now + CLOCK_TOLERANCE_MS) signals.push('EXIF_CAPTURE_TIME_FUTURE')
    else if (now - shot > OLD_PHOTO_MS) signals.push('EXIF_CAPTURE_TIME_OLD')
    if (Number.isFinite(ctx.declaredCapturedTs) && Math.abs(shot - ctx.declaredCapturedTs) > CLOCK_TOLERANCE_MS) {
      signals.push('EXIF_CAPTURE_TIME_MISMATCH')
    }
  }
  if (meta.gps && Number.isFinite(ctx.complaintLat) && Number.isFinite(ctx.complaintLon)) {
    distanceMetres = Math.round(metresBetween(meta.gps, { lat: ctx.complaintLat, lon: ctx.complaintLon }))
    if (distanceMetres > GPS_TOLERANCE_METRES) signals.push('EXIF_GPS_MISMATCH')
  }

  return {
    status: 'unsupported',
    signerSummary: null,
    actionSummary: null,
    validated: false,
    exif: {
      present: Boolean(meta.present),
      make: meta.make || null,
      model: meta.model || null,
      software: meta.software || null,
      captureTimePresent: shot != null,
      gpsPresent: Boolean(meta.gps)
    },
    editingSoftware,
    generatorMetadata,
    distanceMetres,
    signals
  }
}

async function inspectOriginal(bytes, context) { return inspect(bytes, context) }

module.exports = { inspectOriginal, inspect, metresBetween }
