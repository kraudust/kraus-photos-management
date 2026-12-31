// Address suggestions from two free public services. Only the text typed in the address box is sent to them.
import { Hono } from 'hono'
import { fromCensus, fromPhoton, mergeSuggestions, type Suggestion } from '../shared/address.ts'
import type { App } from './core.ts'
import { asObject, text } from './validate.ts'

export const addresses = new Hono<App>()

/** Middle of Arizona, so nearby places come first. */
const NEAR = { lat: '33.3', lon: '-111.5', zoom: '7' }

async function get<T>(url: string, params: Record<string, string>): Promise<T> {
  const r = await fetch(`${url}?${new URLSearchParams(params)}`, { headers: { 'user-agent': 'photography-app', accept: 'application/json' }, signal: AbortSignal.timeout(5000) })
  if (!r.ok) throw new Error(String(r.status))
  return r.json()
}

addresses.post('/address-search', async c => {
  const q = text(asObject(await c.req.json()), 'q', 'Address', 200)
  if (q.length < 4) return c.json({ found: [], down: false })
  const street = /^\d+\s+\S+\s+\S+/.test(q)
  const asks: Promise<Suggestion[]>[] = [
    // the Census Bureau knows the most street addresses, but needs a whole one
    ...(street ? [get<Parameters<typeof fromCensus>[0]>('https://geocoding.geo.census.gov/geocoder/locations/onelineaddress', { address: q, benchmark: 'Public_AR_Current', format: 'json' }).then(fromCensus)] : []),
    get<Parameters<typeof fromPhoton>[0]>('https://photon.komoot.io/api/', { q, limit: '10', lang: 'en', ...NEAR }).then(fromPhoton),
  ]
  const got = await Promise.allSettled(asks)
  return c.json({ found: mergeSuggestions(...got.map(r => (r.status === 'fulfilled' ? r.value : []))), down: got.every(r => r.status === 'rejected') })
})
