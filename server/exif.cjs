// Reads capture metadata from the ORIGINAL uploaded bytes, before Sharp re-encodes them.
// Dependency-free on purpose: JPEG APP1 Exif and PNG eXIf/text chunks only.
// Nothing here decides anything. Every finding becomes a human-review reason.
'use strict'

const MAX_IFD_ENTRIES = 512
const MAX_STRING = 512

function u16(buf, off, le) { return le ? buf.readUInt16LE(off) : buf.readUInt16BE(off) }
function u32(buf, off, le) { return le ? buf.readUInt32LE(off) : buf.readUInt32BE(off) }

function readAscii(buf, off, count) {
  if (count <= 0 || off < 0 || off + count > buf.length) return null
  const raw = buf.subarray(off, off + Math.min(count, MAX_STRING)).toString('latin1')
  const clean = raw.replace(/\0.*$/, '').replace(/[^\x20-\x7e]+/g, ' ').trim()
  return clean || null
}

function entryBytes(buf, tiff, entryOff, le) {
  const type = u16(buf, entryOff + 2, le)
  const count = u32(buf, entryOff + 4, le)
  const sizes = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 9: 4, 10: 8 }
  const unit = sizes[type]
  if (!unit || count < 0 || count > 1e6) return null
  const total = unit * count
  const valueOff = total <= 4 ? entryOff + 8 : tiff + u32(buf, entryOff + 8, le)
  if (valueOff < 0 || valueOff + total > buf.length) return null
  return { type, count, off: valueOff, total }
}

function readIfd(buf, tiff, offset, le) {
  const map = new Map()
  if (!Number.isInteger(offset) || offset <= 0 || tiff + offset + 2 > buf.length) return map
  const at = tiff + offset
  let n = u16(buf, at, le)
  if (n > MAX_IFD_ENTRIES) n = MAX_IFD_ENTRIES
  for (let i = 0; i < n; i++) {
    const e = at + 2 + i * 12
    if (e + 12 > buf.length) break
    const tag = u16(buf, e, le)
    const bytes = entryBytes(buf, tiff, e, le)
    if (bytes) map.set(tag, bytes)
  }
  return map
}

function ascii(buf, entry) {
  if (!entry || entry.type !== 2) return null
  return readAscii(buf, entry.off, entry.count)
}

function rationals(buf, entry, le) {
  if (!entry || entry.type !== 5 || entry.count < 1) return null
  const out = []
  for (let i = 0; i < entry.count; i++) {
    const p = entry.off + i * 8
    if (p + 8 > buf.length) return null
    const num = u32(buf, p, le), den = u32(buf, p + 4, le)
    if (!den) return null
    out.push(num / den)
  }
  return out
}

function dmsToDegrees(parts) {
  if (!Array.isArray(parts) || parts.length < 3) return null
  const [d, m, s] = parts
  if (![d, m, s].every(Number.isFinite)) return null
  const deg = d + m / 60 + s / 3600
  return Number.isFinite(deg) ? deg : null
}

// EXIF stores no timezone. Read the wall clock as UTC; callers compare with tolerance.
function parseExifDate(text) {
  if (typeof text !== 'string') return null
  const m = /^(\d{4})[:\-](\d{2})[:\-](\d{2})[ T](\d{2}):(\d{2}):(\d{2})/.exec(text.trim())
  if (!m) return null
  const [y, mo, d, h, mi, s] = m.slice(1).map(Number)
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || s > 60) return null
  const ms = Date.UTC(y, mo - 1, d, h, mi, s)
  return Number.isFinite(ms) ? ms : null
}

function tiffBlock(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length < 12) return null
  // JPEG: walk segments to the APP1 Exif marker.
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    let off = 2
    while (off + 4 <= bytes.length) {
      if (bytes[off] !== 0xff) { off++; continue }
      const marker = bytes[off + 1]
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { off += 2; continue }
      if (marker === 0xda || marker === 0xd9) break
      const len = bytes.readUInt16BE(off + 2)
      if (len < 2 || off + 2 + len > bytes.length) break
      if (marker === 0xe1 && len >= 8 && bytes.subarray(off + 4, off + 8).toString('latin1') === 'Exif') {
        return { start: off + 10, kind: 'jpeg' }
      }
      off += 2 + len
    }
    return null
  }
  // PNG: chunks, looking for eXIf.
  if (bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) {
    let off = 8
    while (off + 8 <= bytes.length) {
      const len = bytes.readUInt32BE(off)
      const type = bytes.subarray(off + 4, off + 8).toString('latin1')
      const dataStart = off + 8
      if (dataStart + len > bytes.length) break
      if (type === 'eXIf') return { start: dataStart, kind: 'png' }
      if (type === 'IEND') break
      off = dataStart + len + 4
    }
    return null
  }
  return null
}

function pngTextChunks(bytes) {
  const out = []
  if (!Buffer.isBuffer(bytes) || bytes.length < 16) return out
  if (!bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return out
  let off = 8
  while (off + 8 <= bytes.length && out.length < 32) {
    const len = bytes.readUInt32BE(off)
    const type = bytes.subarray(off + 4, off + 8).toString('latin1')
    const dataStart = off + 8
    if (len > 1e6 || dataStart + len > bytes.length) break
    if (type === 'tEXt' || type === 'iTXt' || type === 'zTXt') {
      const data = bytes.subarray(dataStart, dataStart + len)
      const sep = data.indexOf(0)
      const keyword = sep > 0 ? data.subarray(0, sep).toString('latin1').trim() : ''
      const rest = sep > 0 ? data.subarray(sep + 1).toString('latin1') : ''
      if (keyword) out.push({ keyword: keyword.toLowerCase(), text: rest.replace(/\0/g, ' ').slice(0, 400) })
    }
    if (type === 'IEND') break
    off = dataStart + len + 4
  }
  return out
}

function read(bytes) {
  const empty = { present: false, kind: null, make: null, model: null, software: null, dateTime: null, dateTimeOriginal: null, gps: null }
  try {
    const block = tiffBlock(bytes)
    const text = pngTextChunks(bytes)
    if (!block) return { ...empty, textChunks: text }
    const tiff = block.start
    if (tiff + 8 > bytes.length) return { ...empty, textChunks: text }
    const order = bytes.subarray(tiff, tiff + 2).toString('latin1')
    if (order !== 'II' && order !== 'MM') return { ...empty, textChunks: text }
    const le = order === 'II'
    if (u16(bytes, tiff + 2, le) !== 42) return { ...empty, textChunks: text }
    const ifd0 = readIfd(bytes, tiff, u32(bytes, tiff + 4, le), le)
    const exifPtr = ifd0.get(0x8769), gpsPtr = ifd0.get(0x8825)
    const exifIfd = exifPtr ? readIfd(bytes, tiff, u32(bytes, exifPtr.off, le), le) : new Map()
    const gpsIfd = gpsPtr ? readIfd(bytes, tiff, u32(bytes, gpsPtr.off, le), le) : new Map()
    let gps = null
    if (gpsIfd.size) {
      const lat = dmsToDegrees(rationals(bytes, gpsIfd.get(2), le))
      const lon = dmsToDegrees(rationals(bytes, gpsIfd.get(4), le))
      const latRef = ascii(bytes, gpsIfd.get(1)), lonRef = ascii(bytes, gpsIfd.get(3))
      if (lat != null && lon != null) {
        gps = {
          lat: /^S/i.test(latRef || '') ? -lat : lat,
          lon: /^W/i.test(lonRef || '') ? -lon : lon
        }
      }
    }
    return {
      present: ifd0.size > 0 || exifIfd.size > 0,
      kind: block.kind,
      make: ascii(bytes, ifd0.get(0x010f)),
      model: ascii(bytes, ifd0.get(0x0110)),
      software: ascii(bytes, ifd0.get(0x0131)),
      dateTime: parseExifDate(ascii(bytes, ifd0.get(0x0132))),
      dateTimeOriginal: parseExifDate(ascii(bytes, exifIfd.get(0x9003)) || ascii(bytes, exifIfd.get(0x9004))),
      gps,
      textChunks: text
    }
  } catch {
    return { ...empty, textChunks: [] }
  }
}

module.exports = { read, parseExifDate, dmsToDegrees }
