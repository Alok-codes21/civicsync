/* Reverse geocoding for the complaint form's address field.

   Turns the browser's coordinates into a full postal address (street, area, city,
   pincode) so a citizen does not have to type it. Uses OpenStreetMap's Nominatim,
   whose usage policy requires an identifying User-Agent and at most one request
   per second, so calls are queued through a single-flight slot. Every failure is
   silent: the endpoint answers { address: "" } and the form keeps whatever the
   citizen typed. No error is ever surfaced in the UI.

   Results are cached for an hour by rounded coordinates (about 100 m), which also
   keeps repeat lookups off the upstream service. */

const NOMINATIM = 'https://nominatim.openstreetmap.org/reverse'
const CONTACT = process.env.GEOCODE_CONTACT || process.env.SMTP_FROM || 'zoneoutalok@gmail.com'
const USER_AGENT = `CivicSync-demo/2.0 (civic complaint demo; contact: ${CONTACT})`
const MIN_INTERVAL_MS = 1100
const CACHE_TTL_MS = 60 * 60 * 1000
const CACHE_MAX = 500
const UPSTREAM_TIMEOUT_MS = 6000

const cache = new Map() // "lat,lon" -> { at, address }
let lastCallAt = 0
let queue = Promise.resolve()

const round = (n) => Math.round(n * 1000) / 1000
const key = (lat, lon) => `${round(lat)},${round(lon)}`

/* Build one readable line: house number and road first, then the neighbourhood or
   suburb, then city, then pincode. Whatever the place is missing is skipped. */

/* One readable line: street, then neighbourhood or suburb, then city, then pincode.
   A missing street drops out rather than being invented. */
function composeAddress({ street, area, city, postcode }) {
  const parts = [street, area, city, postcode].map((p) => (p ? String(p).trim() : '')).filter(Boolean)
  const seen = new Set()
  const unique = parts.filter((p) => {
    const k = p.toLowerCase()
    if (seen.has(k)) return false
    seen.add(k)
    return true
  })
  return unique.join(', ').slice(0, 180)
}

function formatAddress(a) {
  if (!a) return ''
  const road = [a.house_number, a.road].filter(Boolean).join(' ')
  const area = a.neighbourhood || a.suburb || a.quarter || a.city_district || a.hamlet || ''
  const city = a.city || a.town || a.village || a.municipality || ''
  const parts = [road, area, city, a.postcode].filter(Boolean)
  const seen = new Set()
  const unique = parts.filter((p) => {
    const k = String(p).toLowerCase()
    if (seen.has(k)) return false
    seen.add(k)
    return true
  })
  return unique.join(', ').slice(0, 180)
}

function remember(k, address) {
  if (cache.size >= CACHE_MAX) {
    const oldest = cache.keys().next().value
    if (oldest !== undefined) cache.delete(oldest)
  }
  cache.set(k, { at: Date.now(), address })
}

/* One upstream lookup at a time, never closer together than MIN_INTERVAL_MS. */
function schedule(task) {
  const run = queue.then(async () => {
    const wait = MIN_INTERVAL_MS - (Date.now() - lastCallAt)
    if (wait > 0) await new Promise((r) => setTimeout(r, wait))
    lastCallAt = Date.now()
    return task()
  })
  queue = run.catch(() => {})
  return run
}

async function lookupNominatim(lat, lon, lang) {
  const url = `${NOMINATIM}?format=jsonv2&addressdetails=1&zoom=18&lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lon)}&accept-language=${lang === 'hi' ? 'hi,en' : 'en'}`
  const res = await fetch(url, {
    headers: { 'User-Agent': USER_AGENT, 'Accept': 'application/json', 'Accept-Language': lang === 'hi' ? 'hi,en' : 'en' },
    signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
  })
  if (!res.ok) return ''
  const body = await res.json().catch(() => null)
  if (!body || body.error) return ''
  return formatAddress(body.address)
}

/* Photon (also OpenStreetMap data) carries the local street and suburb that
   Nominatim often lacks, so it is the primary source. Its `name` field is a point of
   interest ("BR Irrigation"), which must never reach the form, so only street,
   neighbourhood, suburb, city and postcode are read. */
async function lookupPhoton(lat, lon, lang) {
  const url = `https://photon.komoot.io/reverse?lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lon)}&lang=${lang === 'hi' ? 'hi' : 'en'}`
  const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT, 'Accept': 'application/json' }, signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS) })
  if (!res.ok) return ''
  const body = await res.json().catch(() => null)
  const props = body && body.features && body.features[0] && body.features[0].properties
  if (!props) return ''
  return composeAddress({
    street: props.street,
    area: props.suburb || props.locality || props.district || props.city_district,
    city: props.city || props.county,
    postcode: props.postcode,
  })
}

async function lookup(lat, lon, lang) {
  try {
    const first = await lookupPhoton(lat, lon, lang)
    if (first) return first
  } catch (err) {
    console.error(`photon lookup failed: ${err.message}`)
  }
  try {
    return await lookupNominatim(lat, lon, lang)
  } catch (err) {
    console.error(`nominatim lookup failed: ${err.message}`)
    return ''
  }
}

function mount({ app }) {
  app.get('/api/geocode/reverse', async (req, res) => {
    const lat = Number(req.query.lat)
    const lon = Number(req.query.lon)
    const lang = req.query.lang === 'hi' ? 'hi' : 'en'
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
      return res.status(400).json({ address: '' })
    }
    const k = key(lat, lon) + (lang === 'hi' ? ':hi' : ':en')
    const hit = cache.get(k)
    if (hit && Date.now() - hit.at < CACHE_TTL_MS) return res.json({ address: hit.address, cached: true })
    let address = ''
    try {
      address = await schedule(() => lookup(lat, lon, lang))
    } catch (err) {
      /* Silent by design: the form stays usable with a typed address. */
      console.error(`reverse geocode failed: ${err.message}`)
      address = ''
    }
    if (address) remember(k, address)
    return res.json({ address })
  })
}

module.exports = { mount, formatAddress, isConfigured: () => process.env.GEOCODE_DISABLED !== '1' }
