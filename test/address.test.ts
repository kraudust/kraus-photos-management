import { describe, expect, it } from 'vitest'
import { fromCensus, fromPhoton, mergeSuggestions, readAddress } from '../shared/address.ts'

const read = (t: string) => { const a = readAddress(t); return 'ok' in a ? a.ok : null }
describe('addresses', () => {
  it.each([
    '1700 W Washington St, Phoenix, AZ 85007', '1700 west washington street, phoenix, arizona 85007', '1700 W WASHINGTON ST, PHOENIX, AZ, 85007',
    '1700 W. Washington St., Phoenix AZ 85007-1234', '1700 W Washington St Phoenix AZ 85007', '1700 w washington st. phoenix, az 85007', '  1700 West Washington Street,  Phoenix, AZ 85007, USA ',
  ])('writes "%s" one way', t => expect(read(t)).toBe('1700 W Washington St, Phoenix, AZ 85007'))
  it.each([
    ['100 north street, las cruces, new mexico 88001', '100 North St, Las Cruces, NM 88001'], ['5 E MCDOWELL RD, MESA, AZ 85201', '5 E McDowell Rd, Mesa, AZ 85201'],
    ['12 n 22nd avenue, apt 4, tucson, az 85701', '12 N 22nd Ave, Apt 4, Tucson, AZ 85701'], ['8 Avenida del Sol, Tucson, AZ 85701', '8 Avenida del Sol, Tucson, AZ 85701'],
    ['7 park place drive green valley az 85614', '7 Park Place Dr, Green Valley, AZ 85614'], ['3 Main St Las Cruces New Mexico 88001', '3 Main St, Las Cruces, NM 88001'],
    ['1 Capitol St, Charleston, West Virginia 25301', '1 Capitol St, Charleston, WV 25301'], ["9 st mary's road, coeur d'alene, id 83814", "9 St Mary's Rd, Coeur D'Alene, ID 83814"],
  ])('tidies %s', (t, want) => { expect(read(t)).toBe(want); expect(read(want)).toBe(want) })
  it.each(['32.32777, -110.79836', '(32.32777,-110.79836)', '32.32777 -110.79836', '32.32777° N, 110.79836° W', '32°19\'39.97"N 110°47\'54.1"W'])('reads the point %s', t => expect(read(t)).toBe('32.32777, -110.79836'))
  it.each(['', 'Phoenix', '1700 W Washington St', '1700 W Washington St, Phoenix, AZ', '123 456', '95.1, -110.2', '1700 Washington Phoenix AZ 85007'])('refuses "%s"', t => expect(read(t)).toBeNull())
  it('catches a missing minus sign', () => expect(readAddress('32.32777, 110.79836')).toEqual({ problem: 'Longitudes in the US are negative. Did you mean 32.32777, -110.79836?' }))
})

it('turns both services into one list', () => {
  const place = (properties: object, coordinates: [number, number] = [-110.7983568, 32.3277728]) => ({ geometry: { coordinates }, properties: { countrycode: 'US', state: 'Arizona', ...properties } })
  const photon = fromPhoton({ features: [
    place({ name: 'Elsewhere Park', state: 'Texas', type: 'other' }),
    place({ name: 'State Capitol', housenumber: '1700', street: 'West Washington Street', city: 'Phoenix', postcode: '85007', type: 'house' }),
    place({ name: 'Sabino Canyon Recreation Area', type: 'other', osm_key: 'boundary' }), place({ name: 'Main Street', type: 'street', osm_key: 'highway', osm_value: 'residential' }),
    place({ name: 'Tucson', type: 'city', osm_key: 'place' }), place({ name: 'Elsewhere', countrycode: 'MX' }),
  ] })
  const census = fromCensus({ result: { addressMatches: [{ matchedAddress: '1700 W WASHINGTON ST, PHOENIX, AZ, 85007' }] } })
  expect(mergeSuggestions(census, photon)).toEqual([{ name: 'State Capitol', value: '1700 W Washington St, Phoenix, AZ 85007' }, { name: 'Sabino Canyon Recreation Area', value: '32.32777, -110.79836', where: 'Arizona' }])
})
