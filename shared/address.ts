// One format for addresses: "1700 W Washington St, Phoenix, AZ 85007", or a GPS point as "32.32777, -110.79836".

const STATES: Record<string, string> = Object.fromEntries(
  `Alabama AL,Alaska AK,Arizona AZ,Arkansas AR,California CA,Colorado CO,Connecticut CT,Delaware DE,District of Columbia DC,Florida FL,Georgia GA,Hawaii HI,Idaho ID,Illinois IL,Indiana IN,Iowa IA,Kansas KS,Kentucky KY,Louisiana LA,Maine ME,Maryland MD,Massachusetts MA,Michigan MI,Minnesota MN,Mississippi MS,Missouri MO,Montana MT,Nebraska NE,Nevada NV,New Hampshire NH,New Jersey NJ,New Mexico NM,New York NY,North Carolina NC,North Dakota ND,Ohio OH,Oklahoma OK,Oregon OR,Pennsylvania PA,Rhode Island RI,South Carolina SC,South Dakota SD,Tennessee TN,Texas TX,Utah UT,Vermont VT,Virginia VA,Washington WA,West Virginia WV,Wisconsin WI,Wyoming WY`
    .split(',').flatMap(s => [[s.slice(0, -3).toLowerCase(), s.slice(-2)], [s.slice(-2).toLowerCase(), s.slice(-2)]]))
const DIRECTIONS: Record<string, string> = { north: 'N', south: 'S', east: 'E', west: 'W', northeast: 'NE', northwest: 'NW', southeast: 'SE', southwest: 'SW', n: 'N', s: 'S', e: 'E', w: 'W', ne: 'NE', nw: 'NW', se: 'SE', sw: 'SW' }
const ENDINGS: Record<string, string> = {
  street: 'St', avenue: 'Ave', av: 'Ave', road: 'Rd', drive: 'Dr', boulevard: 'Blvd', lane: 'Ln', court: 'Ct', place: 'Pl', circle: 'Cir', parkway: 'Pkwy', highway: 'Hwy', trail: 'Trl', terrace: 'Ter', way: 'Way', loop: 'Loop',
}

const cap = (w: string) => {
  const l = w.toLowerCase()
  if (/^\d/.test(l)) return l
  if (/^(us|sr|po)$/.test(l)) return l.toUpperCase()
  return l.replace(/(^|[-'’])(\p{L})/gu, (_, a: string, b: string) => a + b.toUpperCase()).replace(/['’]S$/, "'s").replace(/^Mc(\p{L})/u, (_, b: string) => 'Mc' + b.toUpperCase())
}
/** Leaves words alone when someone already mixed capitals and small letters. */
const caps = (s: string) => s.trim().split(/\s+/).map((w, i) => {
  const mixed = s !== s.toLowerCase() && s !== s.toUpperCase()
  if (mixed && (w !== w.toLowerCase() || (i > 0 && /^(de|del|la|las|los|el|y|of|the|at)$/.test(w)))) return w
  return cap(w)
}).join(' ')

export function formatStreet(text: string) {
  const [first = '', ...rest] = text.trim().replace(/\s+/g, ' ').split(/\s*,\s*/)
  const w = caps(first).split(' ')
  const at = /^\d/.test(w[0]!) ? 1 : 0
  const bare = (i: number) => w[i]?.toLowerCase().replace(/\.$/, '') ?? ''
  // a direction only counts beside a street name, so "100 North St" keeps its name
  if (w.length - at > 2 && DIRECTIONS[bare(at)]) w[at] = DIRECTIONS[bare(at)]!
  let end = w.length - 1
  if (end - at > 1 && DIRECTIONS[bare(end)]) { w[end] = DIRECTIONS[bare(end)]!; end-- }
  if (end > at) w[end] = ENDINGS[bare(end)] ?? w[end]!.replace(/^(St|Ave|Rd|Dr|Blvd|Ln|Ct|Pl|Cir|Pkwy|Hwy|Trl|Ter)\.$/, '$1')
  return [w.join(' '), ...rest.map(caps)].filter(Boolean).join(', ')
}

export const formatAddress = (a: { street: string; city: string; state: string; zip: string }) =>
  `${formatStreet(a.street)}, ${caps(a.city)}, ${STATES[a.state.toLowerCase()] ?? a.state} ${a.zip.slice(0, 5)}`
export const formatPoint = (lat: number, lon: number) => `${lat.toFixed(5)}, ${lon.toFixed(5)}`

export const ADDRESS_HELP = 'Enter a full address, such as 1700 W Washington St, Phoenix, AZ 85007, or a GPS point, such as 32.32777, -110.79836.'
const PART = String.raw`([-+\u2212]?\d{1,3}(?:\.\d+)?)(?:\s*[°º]\s*(?:(\d{1,2}(?:\.\d+)?)\s*['’′]\s*)?(?:(\d{1,2}(?:\.\d+)?)\s*(?:"|”|″|'')\s*)?)?\s*([NSEW])?`
const POINT = new RegExp(String.raw`^\(?\s*${PART}\s*[,\s]\s*${PART}\s*\)?$`, 'i')
const ADDRESS = new RegExp(String.raw`^(.+),(?!\s*West Virginia)\s*([^,\d]+?)[,\s]+(${Object.keys(STATES).join('|')})\.?[,\s]+(\d{5})(?:-\d{4})?$`, 'i')

/** Without a comma after the street, a word like Ave shows where the street ends. */
const STREET_END = new RegExp(String.raw`^(\d+\s+(?:[^\s,]+\s+)+(?:${[...Object.keys(ENDINGS), ...Object.values(ENDINGS)].join('|')}))\.?\s+(?=[^,\d]+[,\s]+\S+[,\s]+\d{5}(?:-\d{4})?$)`, 'i')

/** Tidies a typed address or GPS point, or says what's wrong with it. */
export function readAddress(text: string): { ok: string } | { problem: string } {
  const t = text.trim().replace(/\s+/g, ' ').replace(/,?\s*(USA|United States(?: of America)?)\.?$/i, '')
  const p = POINT.exec(t)
  if (p && (/[.°º]/.test(p[1]! + t) && /\d[.°º]\d*.*[,\s].*\d[.°º]/.test(t))) {
    const read = (i: number) => {
      const n = Number(p[i]!.replace('\u2212', '-'))
      const size = Math.abs(n) + Number(p[i + 1] ?? 0) / 60 + Number(p[i + 2] ?? 0) / 3600
      return n < 0 || p[i]!.startsWith('-') || /[SW]/i.test(p[i + 3] ?? '') ? -size : size
    }
    const lat = read(1), lon = read(5)
    if (Math.abs(lat) > 90 || Math.abs(lon) > 180 || /[EW]/i.test(p[4] ?? '') || /[NS]/i.test(p[8] ?? '')) return { problem: 'Put latitude first, then longitude, such as 32.32777, -110.79836.' }
    if (lat > 24 && lat < 50 && lon > 66 && lon < 125) return { problem: `Longitudes in the US are negative. Did you mean ${formatPoint(lat, -lon)}?` }
    return { ok: formatPoint(lat, lon) }
  }
  const a = ADDRESS.exec(t) ?? ADDRESS.exec(t.replace(STREET_END, '$1, '))
  return a ? { ok: formatAddress({ street: a[1]!, city: a[2]!, state: a[3]!, zip: a[4]! }) } : { problem: ADDRESS_HELP }
}

/** value is what gets saved. name is set for parks and other named places, and where says which town a GPS point is in. */
export interface Suggestion { value: string; name: string; where?: string }

interface Photon { features?: { geometry: { coordinates: [number, number] }; properties: Record<string, string | undefined> }[] }
/** OpenStreetMap places, Arizona first. One without a full street address gives its GPS point instead. */
export const fromPhoton = (r: Photon): Suggestion[] => [...(r.features ?? [])].sort((a, b) => Number(b.properties.state === 'Arizona') - Number(a.properties.state === 'Arizona')).flatMap(({ geometry, properties: p }) => {
  if (p.countrycode !== 'US') return []
  const name = p.name ?? ''
  if (p.housenumber && p.street && p.city && p.state && p.postcode && STATES[p.state.toLowerCase()])
    return [{ name, value: formatAddress({ street: `${p.housenumber} ${p.street}`, city: p.city, state: p.state, zip: p.postcode }) }]
  const road = p.osm_key === 'highway' && !/^(path|footway|trailhead|track)$/.test(p.osm_value ?? '')
  if (!name || road || p.osm_key === 'place' || /^(city|district|county|state|country)$/.test(p.type ?? '')) return []
  return [{ name, value: formatPoint(geometry.coordinates[1], geometry.coordinates[0]), where: [p.city, p.state].filter(Boolean).join(', ') }]
})

interface Census { result?: { addressMatches?: { matchedAddress: string }[] } }
export const fromCensus = (r: Census): Suggestion[] => (r.result?.addressMatches ?? []).flatMap(m => {
  const a = readAddress(m.matchedAddress)
  return 'ok' in a ? [{ name: '', value: a.ok }] : []
})

/** The same address can come from both places. Keeps the first, with a name if either had one. */
export function mergeSuggestions(...lists: Suggestion[][]) {
  const out = new Map<string, Suggestion>()
  for (const s of lists.flat()) {
    const old = out.get(s.value.toLowerCase())
    if (!old) out.set(s.value.toLowerCase(), { ...s })
    else if (!old.name) old.name = s.name
  }
  return [...out.values()].slice(0, 6)
}
