import { applyD1Migrations, env, SELF } from 'cloudflare:test'
import { beforeEach, describe, expect, it } from 'vitest'
import type { Change, Contact, Contract, Data, Deleted, Expense, Location, Payment, Shoot, TimeEntry, Timer, Trip } from '../shared/types.ts'
import { backupFiles, readBackup } from '../shared/exports.ts'
import { unzip, zip } from '../shared/zip.ts'
import worker, { purge } from '../worker/index.ts'

const url = 'http://localhost/api'
async function call<T = { error: string }>(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
  const raw = body instanceof Uint8Array
  const r = await SELF.fetch(url + path, { method, headers, body: body === undefined ? undefined : raw ? body as Uint8Array<ArrayBuffer> : JSON.stringify(body) })
  const text = await r.text()
  return { status: r.status, body: (text && r.headers.get('content-type')?.includes('json') ? JSON.parse(text) : text) as T, headers: r.headers }
}
const data = async () => (await call<Data>('GET', '/data')).body
const ada = { first: 'Ada', last: 'Okafor', email: 'ada@example.com', phone: '(520) 555-0112', notes: '', onEmailList: true }
const family = { name: 'Okafor family', type: 'Family', date: '2027-04-25', dueDate: '2027-05-16', place: 'Desert preserve', priceCents: 45000 }
const pdf = (s = '%PDF-1.7 hello') => new TextEncoder().encode(s)
const addContact = async (o = {}) => (await call<Contact>('POST', '/contacts', { ...ada, ...o })).body
const addShoot = async (contactId: string, o = {}) => (await call<Shoot>('POST', '/shoots', { ...family, contactId, ...o })).body
const attach = (id: string, body = pdf(), name = 'Contract.pdf') =>
  call<Contract>('POST', `/shoots/${id}/contracts`, body, { 'x-file-name': encodeURIComponent(name) })
const longAgo = (table: string, id: string) =>
  env.DB.prepare(`UPDATE ${table} SET deleted_at = '2020-01-01T00:00:00.000Z' WHERE id = ?`).bind(id).run()

// Signing in online. Stands in for Cloudflare: its public keys, and the pass it adds to each request.
const RSA = { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }
const team = 'https://test-team.cloudflareaccess.com'
const cloudflare = await crypto.subtle.generateKey(RSA, true, ['sign', 'verify']) as CryptoKeyPair
const b64 = (x: string | ArrayBuffer) => btoa(typeof x === 'string' ? x : String.fromCharCode(...new Uint8Array(x))).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')
async function signed(claims: object = {}, key = cloudflare.privateKey, kid = 'k1') {
  const at = Math.floor(Date.now() / 1000)
  const body = `${b64(JSON.stringify({ alg: 'RS256', kid, typ: 'JWT' }))}.${b64(JSON.stringify({ aud: ['app-tag'], email: 'ada@example.com', exp: at + 600, iat: at, nbf: at, iss: team, type: 'app', sub: 'u1', ...claims }))}`
  return `${body}.${b64(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(body)))}`
}
const onlineEnv = { ...env, LOCAL_USER: undefined, ACCESS_TEAM: 'test-team.cloudflareaccess.com', ACCESS_AUD: 'app-tag', PEOPLE: 'ada@example.com=Ada, ben@example.com=Ben' }
const online = (pass: string | undefined, method: string, path: string, body?: string, o: object = {}) =>
  worker.fetch(new Request('https://app.example/api' + path, { method, body, headers: pass === undefined ? {} : { 'cf-access-jwt-assertion': pass } }) as never, { ...onlineEnv, ...o } as never, {} as never)
const realFetch = globalThis.fetch
beforeEach(() => {
  globalThis.fetch = (async (u: string, o?: RequestInit) => u === `${team}/cdn-cgi/access/certs`
    ? Response.json({ keys: [{ ...await crypto.subtle.exportKey('jwk', cloudflare.publicKey) as object, kid: 'k1', alg: 'RS256', use: 'sig' }] }) : realFetch(u, o)) as typeof fetch
  return () => { globalThis.fetch = realFetch }
})

beforeEach(async () => {
  await applyD1Migrations(env.DB, env.TEST_MIGRATIONS)
  await env.DB.batch(['timers', 'payments', 'expenses', 'trips', 'locations', 'time_entries', 'filed_quarters', 'backups', 'contracts', 'shoots', 'contacts', 'changes'].map(t => env.DB.prepare(`DELETE FROM ${t}`)))
})

describe('access', () => {
  it('refuses everyone when no local user is set', async () => {
    const r = await worker.fetch(new Request(url + '/data') as never, { ...env, LOCAL_USER: undefined } as never, {} as never)
    expect(r.status).toBe(403)
  })
  it('lets in the people on the list, by name', async () => {
    for (const [email, name] of [['ada@example.com', 'Ada'], ['BEN@example.com', 'Ben']]) {
      const r = await online(await signed({ email }), 'POST', '/contacts', JSON.stringify({ ...ada, allowDuplicate: true }))
      expect(r.status).toBe(201)
      expect((await env.DB.prepare('SELECT who FROM changes ORDER BY id DESC LIMIT 1').first<{ who: string }>())!.who).toBe(name)
    }
  })
  it('refuses anyone else, and any pass that is not right', async () => {
    const good = await signed(), [h, b, sig] = good.split('.') as [string, string, string]
    const none = btoa('{"alg":"none","typ":"JWT","kid":"k1"}').replaceAll('=', '')
    const other = await crypto.subtle.generateKey(RSA, true, ['sign', 'verify']) as CryptoKeyPair
    const soon = Math.floor(Date.now() / 1000)
    const bad = {
      'no pass': undefined, nonsense: 'x', 'empty parts': '..', unsigned: `${none}.${b}.`, 'changed after signing': `${h}.${(await signed({ email: 'x@example.com' })).split('.')[1]}.${sig}`,
      'someone else': await signed({ email: 'stranger@example.com' }), 'email that contains ours': await signed({ email: 'ada@example.com.evil.example' }),
      expired: await signed({ exp: soon - 5 }), 'never expires': await signed({ exp: undefined }), 'another app': await signed({ aud: ['other'] }), 'no app': await signed({ aud: undefined }),
      'another team': await signed({ iss: 'https://evil.cloudflareaccess.com' }), 'a different kind': await signed({ type: 'org' }),
      'nobody named': await signed({ email: undefined }), 'signed by someone else': await signed({}, other.privateKey), 'unknown key': await signed({}, other.privateKey, 'k2'),
    }
    for (const [why, pass] of Object.entries(bad)) expect([why, (await online(pass, 'GET', '/data')).status]).toEqual([why, 403])
    expect((await online(good, 'GET', '/data')).status).toBe(200)
  })
  it('stays closed when a setting is missing, and ignores the local user online', async () => {
    const pass = await signed()
    for (const missing of ['ACCESS_TEAM', 'ACCESS_AUD', 'PEOPLE']) expect((await online(pass, 'GET', '/data', undefined, { [missing]: undefined })).status).toBe(403)
    expect((await online(undefined, 'GET', '/data', undefined, { LOCAL_USER: 'Tester' })).status).toBe(403)
  })
  it('refuses changes sent from another website, even when signed in', async () => {
    const send = async (origin: string) => (await worker.fetch(new Request('https://app.example/api/contacts', { method: 'POST', body: JSON.stringify(ada), headers: { origin, 'cf-access-jwt-assertion': await signed() } }) as never, onlineEnv as never, {} as never)).status
    expect([await send('https://evil.example'), await send('https://app.example')]).toEqual([403, 201])
  })
  it('refuses changes sent from another website', async () => {
    expect((await call('POST', '/contacts', ada, { origin: 'https://evil.example' })).status).toBe(403)
    expect((await call('POST', '/contacts', ada, { origin: 'http://localhost' })).status).toBe(201)
  })
})

describe('contacts', () => {
  it('saves phone numbers in one format', async () => {
    expect(await addContact({ phone: '3272732834' })).toMatchObject({ phone: '(327) 273-2834' })
  })
  it('adds, tidies and edits', async () => {
    const c = await addContact({ first: '  Ada ', email: 'ada@example.com; two@example.com' })
    expect(c).toMatchObject({ first: 'Ada', email: 'ada@example.com, two@example.com', version: 1 })
    const e = await call<Contact>('PUT', `/contacts/${c.id}`, { ...c, onEmailList: false, notes: "O'Neil <b>" })
    expect(e.body).toMatchObject({ onEmailList: false, notes: "O'Neil <b>", version: 2 })
    expect((await data()).contacts).toEqual([e.body])
  })
  it('explains what is wrong', async () => {
    expect((await call('POST', '/contacts', { ...ada, first: ' ' })).body.error).toBe('First name is required.')
    expect((await call('POST', '/contacts', { ...ada, email: 'nope' })).status).toBe(400)
    expect((await call('POST', '/contacts', [])).status).toBe(400)
    expect((await SELF.fetch(url + '/contacts', { method: 'POST', body: '{' })).status).toBe(400)
  })
  it('warns about the same name or email, and lets you add it anyway', async () => {
    const c = await addContact()
    const same = await call<{ duplicates: Contact[] }>('POST', '/contacts', { ...ada, first: 'Ben', email: 'ADA@example.com' })
    expect(same.status).toBe(409)
    expect(same.body.duplicates).toEqual([c])
    expect((await call('POST', '/contacts', { ...ada, email: '', last: 'okafor' })).status).toBe(409)
    expect((await call('POST', '/contacts', { ...ada, allowDuplicate: true })).status).toBe(201)
  })
  it('does not call a contact a duplicate of itself', async () => {
    const c = await addContact()
    expect((await call('PUT', `/contacts/${c.id}`, { ...c, notes: 'x' })).status).toBe(200)
  })
  it('stops a second person overwriting a newer edit', async () => {
    const c = await addContact()
    await call('PUT', `/contacts/${c.id}`, { ...c, notes: 'first' })
    expect((await call('PUT', `/contacts/${c.id}`, { ...c, notes: 'second' })).status).toBe(409)
    expect((await data()).contacts[0]!.notes).toBe('first')
    const { results } = await env.DB.prepare("SELECT 1 FROM changes WHERE action = 'edited'").all()
    expect(results).toHaveLength(1)
  })
  it('cannot be deleted while it has shoots', async () => {
    const c = await addContact()
    const s = await addShoot(c.id)
    expect((await call('DELETE', `/contacts/${c.id}`)).status).toBe(409)
    await call('DELETE', `/shoots/${s.id}`)
    expect((await call('DELETE', `/contacts/${c.id}`)).status).toBe(204)
  })
})

describe('shoots', () => {
  it('adds one for an existing client', async () => {
    const c = await addContact()
    const s = await addShoot(c.id)
    expect((await data()).shoots).toEqual([{ ...family, id: s.id, contactId: c.id, status: 'Booked', timeUnknown: false, noMileage: false, cancelled: false, version: 1 }])
  })
  it('adds the client at the same time', async () => {
    const r = await call<Shoot>('POST', '/shoots', { ...family, newContact: ada })
    const d = await data()
    expect(r.status).toBe(201)
    expect(d.contacts[0]).toMatchObject({ id: r.body.contactId, first: 'Ada' })
  })
  it('adds neither when the client looks like a duplicate or the shoot is wrong', async () => {
    await addContact()
    expect((await call('POST', '/shoots', { ...family, newContact: ada })).status).toBe(409)
    expect((await call('POST', '/shoots', { ...family, date: '2027-02-30', newContact: { ...ada, first: 'Zed', email: '' } })).status).toBe(400)
    const d = await data()
    expect([d.contacts.length, d.shoots.length]).toEqual([1, 0])
  })
  it('rejects bad values', async () => {
    const { id: contactId } = await addContact()
    for (const bad of [{ priceCents: 10.5 }, { priceCents: -1 }, { priceCents: '450' }, { type: 'Nope' }, { status: 'Nope' }, { name: '' }, { contactId: 'nobody' }, { contactId: '' }])
      expect([400, 404]).toContain((await call('POST', '/shoots', { ...family, contactId, ...bad })).status)
    expect((await data()).shoots).toHaveLength(0)
  })
  it('edits everything, including the client', async () => {
    const a = await addContact()
    const b = await addContact({ first: 'Nina', last: 'Petrov', email: '' })
    const s = await addShoot(a.id)
    const next = { ...s, contactId: b.id, name: 'Petrov couple', type: 'Couple', priceCents: 35000, date: '2027-05-01', place: '', status: 'Shot' }
    expect((await call<Shoot>('PUT', `/shoots/${s.id}`, next)).body).toEqual({ ...next, version: 2 })
    expect((await call('PUT', `/shoots/${s.id}`, next)).status).toBe(409)
  })
  it('changes status, and keeps a history of who did it', async () => {
    const s = await addShoot((await addContact()).id)
    await call('PUT', `/shoots/${s.id}/status`, { status: 'Editing' })
    expect((await data()).shoots[0]).toMatchObject({ status: 'Editing', version: 2 })
    const [latest] = (await call<Change[]>('GET', '/changes')).body
    expect(latest).toMatchObject({ who: 'Tester', action: 'edited', kind: 'shoot', label: 'Okafor family', fields: ['status'] })
  })
})

it('saves a due date, which can be changed or left blank but not come before the shoot', async () => {
  const s = await newShoot()
  expect(s.dueDate).toBe('2027-05-16')
  expect((await call<Shoot>('PUT', `/shoots/${s.id}`, { ...s, dueDate: '2027-06-01' })).body).toMatchObject({ dueDate: '2027-06-01', version: 2 })
  for (const dueDate of ['2027-04-24', 'soon']) expect((await call('PUT', `/shoots/${s.id}`, { ...s, version: 2, dueDate })).status).toBe(400)
  expect((await call<Shoot>('PUT', `/shoots/${s.id}`, { ...s, version: 2, dueDate: '' })).body.dueDate).toBe('')
})

describe('contracts', () => {
  it('gives back exactly the file that was attached', async () => {
    const s = await addShoot((await addContact()).id)
    const bytes = new Uint8Array(3_000_000).map((_, i) => i % 251)
    bytes.set(pdf())
    const k = await attach(s.id, bytes, "Zoë's contract (1).pdf")
    expect(k.body).toMatchObject({ name: "Zoë's contract (1).pdf", size: 3_000_000, shootId: s.id })
    const r = await SELF.fetch(`${url}/contracts/${k.body.id}?download=1`)
    expect(r.headers.get('content-disposition')).toBe("attachment; filename*=UTF-8''Zo%C3%AB%27s%20contract%20%281%29.pdf")
    expect(r.headers.get('x-content-type-options')).toBe('nosniff')
    expect(new Uint8Array(await r.arrayBuffer())).toEqual(bytes)
  })
  it('only takes PDFs up to 20 MB', async () => {
    const s = await addShoot((await addContact()).id)
    expect((await attach(s.id, pdf('just some words'))).status).toBe(400)
    const big = new Uint8Array(20 * 1024 * 1024 + 1)
    big.set(pdf())
    expect((await attach(s.id, big)).status).toBe(400)
    expect((await attach('nothing')).status).toBe(404)
    expect((await env.FILES.list()).objects.filter(o => o.size > 3_000_000)).toHaveLength(0)
    expect((await data()).contracts).toHaveLength(0)
  })
  it('can be removed and restored', async () => {
    const s = await addShoot((await addContact()).id)
    const { body: k } = await attach(s.id)
    await call('DELETE', `/contracts/${k.id}`)
    expect((await call('GET', `/contracts/${k.id}`)).status).toBe(404)
    await call('POST', `/deleted/contract/${k.id}/restore`)
    expect((await call('GET', `/contracts/${k.id}`)).status).toBe(200)
  })
})

describe('deleted items', () => {
  it('restores a shoot with its client and contract', async () => {
    const c = await addContact()
    const s = await addShoot(c.id)
    const { body: k } = await attach(s.id)
    await call('DELETE', `/shoots/${s.id}`)
    expect((await call('GET', `/contracts/${k.id}`)).status).toBe(404)
    await call('DELETE', `/contacts/${c.id}`)
    expect((await call<Deleted[]>('GET', '/deleted')).body.map(d => d.kind).sort()).toEqual(['contact', 'shoot'])
    expect((await call('POST', `/deleted/shoot/${s.id}/restore`)).status).toBe(204)
    const d = await data()
    expect([d.contacts.length, d.shoots.length]).toEqual([1, 1])
    expect((await call('GET', `/contracts/${k.id}`)).status).toBe(200)
  })
  it('are gone for good after 30 days, files included', async () => {
    const c = await addContact()
    const s = await addShoot(c.id)
    const { body: k } = await attach(s.id)
    const kept = await addShoot(c.id, { name: 'Kept' })
    const { body: keptFile } = await attach(kept.id)
    await call('DELETE', `/shoots/${s.id}`)
    await purge(env)
    expect(await env.FILES.head(`contracts/${k.id}.pdf`)).not.toBeNull()
    await longAgo('shoots', s.id)
    expect((await call('POST', `/deleted/shoot/${s.id}/restore`)).status).toBe(404)
    await purge(env)
    expect(await env.FILES.head(`contracts/${k.id}.pdf`)).toBeNull()
    expect(await env.FILES.head(`contracts/${keptFile.id}.pdf`)).not.toBeNull()
    expect((await data()).shoots.map(x => x.name)).toEqual(['Kept'])
    expect((await env.DB.prepare('SELECT count(*) AS n FROM shoots').first<{ n: number }>())!.n).toBe(1)
  })
})

it('changes a default price without touching existing shoots', async () => {
  const s = await addShoot((await addContact()).id)
  await call('PUT', '/types/Family', { priceCents: 50000, deliveryWeeks: 5 })
  const d = await data()
  expect(d.types.find(t => t.name === 'Family')!).toMatchObject({ priceCents: 50000, deliveryWeeks: 5 })
  for (const deliveryWeeks of [0, 1.5, 200, undefined]) expect((await call('PUT', '/types/Family', { priceCents: 50000, deliveryWeeks })).status).toBe(400)
  expect(d.shoots.find(x => x.id === s.id)!.priceCents).toBe(45000)
  await call('PUT', '/types/Family', { priceCents: 45000, deliveryWeeks: 3 })
})

it('adds a shoot type that new shoots can use', async () => {
  const type = { name: ' Newborn 50/50% ', priceCents: 12300, deliveryWeeks: 4 }
  expect(await call('POST', '/types', type)).toMatchObject({ status: 201, body: { ...type, name: 'Newborn 50/50%' } })
  expect((await data()).types.find(t => t.name.startsWith('Newborn'))).toEqual({ ...type, name: 'Newborn 50/50%' })
  const contact = await addContact()
  expect((await addShoot(contact.id, { type: 'Newborn 50/50%' })).type).toBe('Newborn 50/50%')
  expect((await call('PUT', '/types/' + encodeURIComponent('Newborn 50/50%'), { priceCents: 20000, deliveryWeeks: 6 })).status).toBe(200)
  expect((await data()).types.find(t => t.name.startsWith('Newborn'))).toMatchObject({ priceCents: 20000, deliveryWeeks: 6 })
  for (const name of ['newborn 50/50%', 'FAMILY']) expect((await call('POST', '/types', { ...type, name })).status).toBe(409)
  for (const o of [{ name: ' ' }, { name: 'x'.repeat(51) }, { priceCents: -1 }, { deliveryWeeks: 0 }]) expect((await call('POST', '/types', { ...type, name: 'Other', ...o })).status).toBe(400)
  await env.DB.batch([env.DB.prepare('DELETE FROM shoots'), env.DB.prepare("DELETE FROM shoot_types WHERE name LIKE 'Newborn%'")])
})

it('has Portrait in place of Senior, and lists types by name', async () => {
  expect((await data()).types.map(t => t.name)).toEqual(['Couple', 'Family', 'Mini', 'Portrait', 'Wedding'])
})

const newShoot = async (o: Partial<Shoot> & { newLocation?: object } = {}) => addShoot((await addContact({ allowDuplicate: true })).id, { ...(o.date && { dueDate: '' }), ...o })
const addPay = (shootId: string, date: string, amountCents: number) => call<Payment>('POST', '/payments', { shootId, date, amountCents, note: '' })
const file = async (quarter: string, collectedCents: number, tipsCents = 0, o = {}) =>
  call('POST', '/filed', { quarter, filedOn: '2026-10-13', collectedCents, tipsCents, grossCents: 45000, taxCents: 3870, ...o })

describe('payments, expenses and mileage', () => {
  it('takes refunds, but never more than was paid, and carries them through a backup', async () => {
    const s = await addShoot((await addContact()).id)
    const pay = { shootId: s.id, date: '2026-10-24', note: '' }
    const p = (await call<Payment>('POST', '/payments', { ...pay, amountCents: 14661 })).body
    expect((await call('POST', '/payments', { ...pay, amountCents: -14662 })).status).toBe(400)
    expect((await call('POST', '/payments', { ...pay, amountCents: -9661 })).status).toBe(201)
    expect((await call('DELETE', `/payments/${p.id}`)).status).toBe(400)
    expect((await call<Shoot>('PUT', `/shoots/${s.id}/cancelled`, { cancelled: true })).body).toMatchObject({ cancelled: true, version: 2 })
    expect((await call('PUT', `/shoots/${s.id}/cancelled`, {})).status).toBe(400)
    const before = await data()
    expect(before.shoots[0]!.cancelled).toBe(true)
    await env.DB.batch(['payments', 'shoots', 'contacts'].map(t => env.DB.prepare(`DELETE FROM ${t}`)))
    expect((await call('POST', '/restore', before)).status).toBe(201)
    expect(await data()).toMatchObject({ shoots: before.shoots, payments: before.payments })
  })
  it('saves, edits, deletes and restores each kind', async () => {
    const s = await newShoot()
    const p = (await addPay(s.id, '2026-08-15', 5000)).body
    const e = (await call<Expense>('POST', '/expenses', { shootId: null, date: '2026-08-01', what: 'Battery', category: 'Equipment', amountCents: 8600 })).body
    const t = (await call<Trip>('POST', '/trips', { shootId: s.id, date: '2026-08-15', place: 'Canyon', milesX100: 3360 })).body
    const h = (await call<TimeEntry>('POST', '/time', { shootId: s.id, date: '2026-08-15', type: 'Photoshoot', minutes: 100 })).body
    expect(h).toMatchObject({ person: 'Tester', source: 'Typed in' })
    const d = await data()
    expect([d.payments, d.expenses, d.trips, d.time]).toEqual([[p], [e], [t], [h]])
    for (const [path, row, change] of [['payments', p, { amountCents: 6000 }], ['expenses', e, { shootId: s.id }], ['trips', t, { shootId: null }], ['time', h, { minutes: 30 }]] as const) {
      expect((await call('PUT', `/${path}/${row.id}`, { ...row, ...change })).body).toEqual({ ...row, ...change, version: 2 })
      expect((await call('PUT', `/${path}/${row.id}`, { ...row, ...change })).status).toBe(409)
      expect((await call('DELETE', `/${path}/${row.id}`)).status).toBe(204)
    }
    const gone = (await call<Deleted[]>('GET', '/deleted')).body
    expect(gone.map(g => g.label).sort()).toEqual(['$60.00 for Okafor family', '30 min of photoshoot for Okafor family', 'Battery, $86.00', 'Canyon, 33.6 miles'])
    for (const g of gone) expect((await call('POST', `/deleted/${g.kind}/${g.id}/restore`)).status).toBe(204)
    const back = await data()
    expect([back.payments.length, back.expenses.length, back.trips.length, back.time.length]).toEqual([1, 1, 1, 1])
  })
  it('rejects bad values', async () => {
    const s = await newShoot()
    const pay = { shootId: s.id, date: '2026-08-15', amountCents: 100 }
    for (const [path, body] of [
      ['payments', { ...pay, amountCents: 0 }], ['payments', { ...pay, amountCents: 1.5 }], ['payments', { ...pay, shootId: null }], ['payments', { ...pay, shootId: 'x' }], ['payments', { ...pay, date: '2026-02-30' }],
      ['expenses', { ...pay, what: 'x', category: 'Nope' }], ['trips', { ...pay, place: 'x', milesX100: -1 }], ['trips', { ...pay, place: 'x', milesX100: 100, date: '2020-12-31' }],
      ['time', { ...pay, type: 'Nope', minutes: 5 }], ['time', { ...pay, type: 'Editing', minutes: 2000 }],
    ] as const) expect([400, 404], path + JSON.stringify(body)).toContain((await call('POST', '/' + path, body)).status)
  })
  it('keeps a shoot that still has anything on it', async () => {
    const s = await newShoot()
    const p = (await addPay(s.id, '2026-08-15', 5000)).body
    expect((await call('DELETE', `/shoots/${s.id}`)).status).toBe(409)
    await call('DELETE', `/payments/${p.id}`)
    expect((await call('DELETE', `/shoots/${s.id}`)).status).toBe(204)
    // the payment waits for its shoot
    expect((await call('POST', `/deleted/payment/${p.id}/restore`)).status).toBe(404)
    await env.DB.batch(['shoots', 'payments'].map(t => env.DB.prepare(`UPDATE ${t} SET deleted_at = '2020-01-01'`)))
    await purge(env)
    expect((await env.DB.prepare('SELECT (SELECT count(*) FROM payments) + (SELECT count(*) FROM shoots) AS n').first<{ n: number }>())!.n).toBe(0)
  })
})

describe('timer', () => {
  const today = () => new Date().toISOString().slice(0, 10)
  const ago = (minutes: number) => env.DB.prepare('UPDATE timers SET started_at = ?').bind(new Date(Date.now() - minutes * 6e4).toISOString()).run()
  const start = (body: object) => call<{ timer: Timer; saved: TimeEntry | null; error: string }>('POST', '/timer/start', { running: null, date: today(), ...body })
  it('keeps running on the server, and saves the time when stopped', async () => {
    const s = await newShoot()
    await start({ shootId: s.id, type: 'Editing' })
    await ago(95)
    const t = (await data()).timer!
    expect(t).toMatchObject({ shootId: s.id, type: 'Editing' })
    expect((await call('DELETE', `/shoots/${s.id}`)).status).toBe(409)
    const r = await call<TimeEntry>('POST', '/timer/stop', { running: t.startedAt, date: today() })
    expect(r.body).toMatchObject({ shootId: s.id, type: 'Editing', minutes: 95, source: 'Timer', person: 'Tester' })
    const d = await data()
    expect([d.timer, d.time]).toEqual([null, [r.body]])
    expect((await call('POST', '/timer/stop', { running: t.startedAt, date: today() })).status).toBe(409)
    expect((await data()).time).toHaveLength(1)
  })
  it('saves the old time when switching', async () => {
    const s = await newShoot()
    await start({ shootId: s.id, type: 'Editing' })
    await ago(20)
    expect((await start({ shootId: null, type: 'Overhead' })).status).toBe(409)
    const r = await start({ shootId: null, type: 'Overhead', running: (await data()).timer!.startedAt })
    expect(r.body.saved).toMatchObject({ minutes: 20, type: 'Editing' })
    expect((await data()).timer).toEqual(r.body.timer)
    expect((await call('POST', '/timer/discard', { running: r.body.timer.startedAt })).status).toBe(204)
    expect((await data()).time).toHaveLength(1)
  })
  it('asks for the real time when it was left running for more than a day', async () => {
    await start({ shootId: null, type: 'Editing' })
    await ago(1500)
    const t = (await data()).timer!, date = t.startedAt.slice(0, 10)
    expect((await call('POST', '/timer/stop', { running: t.startedAt, date })).status).toBe(400)
    expect((await call('POST', '/timer/stop', { running: t.startedAt, date: '2020-01-01', minutes: 90 })).status).toBe(400)
    expect((await call<TimeEntry>('POST', '/timer/stop', { running: t.startedAt, date, minutes: 90 })).body.minutes).toBe(90)
  })
})

describe('a filed quarter', () => {
  // a $450 shoot, paid with a $50 deposit in Q3 and a $450 payment in Q4 that includes an $11.30 tip
  const setup = async () => {
    const s = await newShoot({ date: '2026-10-05' })
    const deposit = (await addPay(s.id, '2026-09-10', 5000)).body
    const rest = (await addPay(s.id, '2026-10-05', 45000)).body
    return { s, deposit, rest }
  }
  it('can only be filed once it is over, with the numbers on screen', async () => {
    await setup()
    expect((await file('2026-Q3', 4999)).status).toBe(409)
    expect((await file('2026-Q3', 5000, 0, { filedOn: '2026-09-30' })).status).toBe(400)
    expect((await file('2099-Q1', 0, 0, { filedOn: '2099-04-10' })).status).toBe(400)
    expect((await file('2026-Q3', 5000)).status).toBe(201)
    expect((await file('2026-Q3', 5000)).status).toBe(409)
    expect((await data()).filed).toEqual([{ quarter: '2026-Q3', filedOn: '2026-10-13', collectedCents: 5000, tipsCents: 0, grossCents: 45000, taxCents: 3870 }])
  })
  it('blocks every way its payments could change, and nothing else', async () => {
    const { s, deposit, rest } = await setup()
    const other = await newShoot({ date: '2026-10-05', name: 'Other' })
    await file('2026-Q3', 5000)
    const now = (await data()).shoots.find(x => x.id === s.id)!
    expect((await addPay(s.id, '2026-09-30', 100)).status).toBe(409)
    expect((await call('PUT', `/payments/${deposit.id}`, { ...deposit, amountCents: 5001 })).status).toBe(409)
    expect((await call('PUT', `/payments/${deposit.id}`, { ...deposit, date: '2026-10-01' })).status).toBe(409)
    expect((await call('PUT', `/payments/${deposit.id}`, { ...deposit, shootId: other.id })).status).toBe(409)
    expect((await call('PUT', `/payments/${rest.id}`, { ...rest, date: '2026-09-11' })).status).toBe(409)
    expect((await call('DELETE', `/payments/${deposit.id}`)).status).toBe(409)
    // a price below the deposit would turn part of it into a tip
    expect((await call('PUT', `/shoots/${s.id}`, { ...now, priceCents: 1000 })).status).toBe(409)
    // these leave the filed quarter alone
    expect((await call('PUT', `/shoots/${s.id}`, { ...now, priceCents: 46000 })).status).toBe(200)
    expect((await call('PUT', `/payments/${deposit.id}`, { ...deposit, note: 'cash' })).status).toBe(200)
    expect((await call('DELETE', `/payments/${rest.id}`)).status).toBe(204)
    expect((await call('POST', `/deleted/payment/${rest.id}/restore`)).status).toBe(204)
    expect((await call('DELETE', '/filed/2026-Q3')).status).toBe(204)
    expect((await call('DELETE', `/payments/${deposit.id}`)).status).toBe(204)
    await file('2026-Q3', 0)
    expect((await call('POST', `/deleted/payment/${deposit.id}/restore`)).status).toBe(409)
  })
  it('blocks a tax rate that would change it', async () => {
    const s = await newShoot({ date: '2026-08-15' })
    await addPay(s.id, '2026-08-15', 48870)
    await file('2026-Q3', 48870)
    expect((await call('POST', '/tax-rates', { startsOn: '2026-08-01', stateBp: 610, cityBp: 350 })).status).toBe(409)
    expect((await call('POST', '/tax-rates', { startsOn: '2027-07-01', stateBp: 610, cityBp: 350 })).status).toBe(201)
    expect((await call('DELETE', '/tax-rates/2000-01-01')).status).toBe(409)
    expect((await call('DELETE', '/tax-rates/2027-07-01')).status).toBe(204)
  })
})

it('adds and removes mileage rates', async () => {
  expect((await call('POST', '/mileage-rates', { startsOn: '2028-01-01', tenthCents: 780 })).status).toBe(201)
  expect((await call('POST', '/mileage-rates', { startsOn: '2028-01-01', tenthCents: 790 })).status).toBe(409)
  expect((await data()).mileageRates.at(-1)).toEqual({ startsOn: '2028-01-01', tenthCents: 780 })
  expect((await call('DELETE', '/mileage-rates/2028-01-01')).status).toBe(204)
  expect((await call('DELETE', '/mileage-rates/2021-01-01')).status).toBe(409)
})

it('sends every record, however many there are', async () => {
  const s = await newShoot()
  await env.DB.prepare(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 3500)
    INSERT INTO time_entries (id, shoot_id, date, type, minutes, person, source, created_at) SELECT 'n' || i, ?, '2026-08-15', 'Editing', i % 60 + 1, 'A "quoted" name', 'Timer', 'x' FROM n`).bind(s.id).run()
  const d = await data()
  expect(new Set(d.time.map(t => t.id)).size).toBe(3500)
  expect(d.time[0]!.person).toBe('A "quoted" name')
})

describe('locations', () => {
  const add = (o = {}) => call<Location>('POST', '/locations', { name: 'Canyon', milesX100: 3360, address: '32.3, -110.8', ...o })
  it('adds, edits, deletes and restores', async () => {
    const l = (await add()).body
    expect((await add({ name: 'CANYON' })).status).toBe(409)
    for (const bad of [{ name: ' ' }, { name: 'x', milesX100: 0 }, { name: 'x', milesX100: null }, { name: 'x', address: '' }, { name: 'x', address: 'over there' }, { name: 'x', milesX100: 'far' }]) expect((await add(bad)).status).toBe(400)
    const e = (await call<Location>('PUT', `/locations/${l.id}`, { ...l, milesX100: 3400 })).body
    expect(e).toEqual({ ...l, milesX100: 3400, version: 2 })
    expect((await call('PUT', `/locations/${l.id}`, { ...l, name: 'Gorge' })).status).toBe(409)
    expect((await call('DELETE', `/locations/${l.id}`)).status).toBe(204)
    expect((await data()).locations).toEqual([])
    const again = (await add()).body
    expect((await call('POST', `/deleted/location/${l.id}/restore`)).status).toBe(409)
    await call('DELETE', `/locations/${again.id}`)
    expect((await call('POST', `/deleted/location/${l.id}/restore`)).status).toBe(204)
    expect((await data()).locations).toMatchObject([{ id: l.id, milesX100: 3400 }])
    await call('DELETE', `/locations/${l.id}`)
    await longAgo('locations', l.id)
    await purge(env as never)
    expect(await env.DB.prepare('SELECT 1 FROM locations WHERE id = ?').bind(l.id).first()).toBeNull()
  })
  it('renaming carries over to shoots and mileage, and leaves logged miles alone', async () => {
    const l = (await add()).body
    const s = await newShoot({ place: 'canyon' })
    await call('POST', '/trips', { shootId: s.id, date: '2026-08-15', place: 'Canyon', milesX100: 3360 })
    expect((await call('PUT', `/locations/${l.id}`, { ...l, version: 9, name: 'Lost' })).status).toBe(409)
    expect((await data()).shoots[0]!.place).toBe('canyon')
    await call('PUT', `/locations/${l.id}`, { ...l, name: 'Bear Canyon', milesX100: 4000 })
    const d = await data()
    expect([d.shoots[0]!.place, d.trips[0]!.place, d.trips[0]!.milesX100]).toEqual(['Bear Canyon', 'Bear Canyon', 3360])
  })
  it('saves a new place from a shoot or trip, and only fills in missing miles', async () => {
    const s = await newShoot({ place: '' })
    expect((await call('PUT', `/shoots/${s.id}`, { ...s, place: 'Gorge', newLocation: { milesX100: null } })).status).toBe(400)
    expect((await call('PUT', `/shoots/${s.id}`, { ...s, place: 'Gorge', newLocation: { milesX100: 1250, address: '1700 west washington street, phoenix, arizona 85007' } })).body).toMatchObject({ place: 'Gorge', name: s.name, version: 2 })
    expect((await data()).locations).toMatchObject([{ name: 'Gorge', milesX100: 1250, address: '1700 W Washington St, Phoenix, AZ 85007' }])
    expect((await call('PUT', `/shoots/${s.id}`, { ...s, version: 2, place: 'Mesa', newLocation: { milesX100: 1250 } })).status).toBe(400)
    await env.DB.prepare("UPDATE locations SET name = 'Canyon', miles_x100 = NULL, address = ''").run()
    expect((await data()).locations).toMatchObject([{ name: 'Canyon', milesX100: null }])
    const trip = (o: object) => call<Trip>('POST', '/trips', { shootId: s.id, date: '2026-08-15', place: 'canyon', milesX100: 3360, ...o })
    await trip({ newLocation: { address: '32.3, -110.8' } })
    const t = (await trip({ milesX100: 9900, newLocation: { address: '32.3, -110.8' } })).body
    await trip({ place: 'Post office' })
    expect((await data()).locations).toMatchObject([{ name: 'Canyon', milesX100: 3360, address: '32.30000, -110.80000', version: 2 }])
    expect((await call('PUT', `/trips/${t.id}`, { ...t, version: 9, place: 'Stale', newLocation: { address: '32.3, -110.8' } })).status).toBe(409)
    expect((await data()).locations).toHaveLength(1)
    expect((await call('POST', '/shoots', { ...family, contactId: s.contactId, place: 'X', newLocation: { milesX100: -1 } })).status).toBe(400)
  })
  it('marks several shoots as no mileage, and back', async () => {
    const a = await newShoot(), b = await newShoot()
    const flags = async () => (await data()).shoots.map(s => s.noMileage)
    expect((await call('POST', '/shoots/no-mileage', { ids: [a.id, b.id], noMileage: true })).status).toBe(204)
    expect(await flags()).toEqual([true, true])
    await call('POST', '/shoots/no-mileage', { ids: [a.id], noMileage: false })
    expect((await flags()).sort()).toEqual([false, true])
    for (const bad of [{ ids: [], noMileage: true }, { ids: [a.id] }]) expect((await call('POST', '/shoots/no-mileage', bad)).status).toBe(400)
    expect((await call('POST', '/shoots/no-mileage', { ids: ['x'], noMileage: true })).status).toBe(404)
  })
})

describe('backup and restore', () => {
  const wipe = () => env.DB.batch(['timers', 'payments', 'expenses', 'trips', 'locations', 'time_entries', 'filed_quarters', 'contracts', 'shoots', 'contacts'].map(t => env.DB.prepare(`DELETE FROM ${t}`)))
  it('the backup token can read, and nothing else', async () => {
    const s = await newShoot()
    const { body: k } = await attach(s.id)
    const pass = await signed({ email: undefined, common_name: 'abc.access', sub: '' })
    const as = async (method: string, path: string, body?: string) => (await online(pass, method, path, body)).status
    expect(await as('GET', '/data')).toBe(200)
    expect(await as('GET', `/contracts/${k.id}`)).toBe(200)
    expect(await as('POST', '/backups', '{}')).toBe(201)
    expect((await data()).lastBackup).toMatchObject({ kind: 'Daily', who: 'Daily backup' })
    for (const [m, p] of [['GET', '/deleted'], ['DELETE', `/contracts/${k.id}`], ['POST', '/contacts'], ['POST', '/restore'], ['PUT', '/restore/contracts/x']] as const) expect(await as(m, p, m === 'GET' ? undefined : '{}')).toBe(403)
  })
  it('brings back every record and contract', async () => {
    const s = await newShoot({ date: '2026-08-15' })
    await addPay(s.id, '2026-08-15', 50000)
    await call('POST', '/expenses', { shootId: null, date: '2026-08-01', what: 'Battery', category: 'Equipment', amountCents: 8600 })
    await call('POST', '/trips', { shootId: s.id, date: '2026-08-15', place: 'Canyon', milesX100: 3360, newLocation: { address: '32.3, -110.8' } })
    await env.DB.prepare("INSERT INTO locations (id, name, address, created_at) VALUES ('old', 'No miles yet', '1 Main St', '2026-01-01')").run()
    await call('POST', '/shoots/no-mileage', { ids: [s.id], noMileage: true })
    await call('POST', '/time', { shootId: s.id, date: '2026-08-15', type: 'Editing', minutes: 100 })
    await attach(s.id, pdf('%PDF-1 one'), 'Zoë/contract.pdf')
    await attach(s.id, pdf('%PDF-1 second'), 'Zoëcontract.pdf')
    await file('2026-Q3', 48870, 1130)
    const before = await data()
    const files = await backupFiles(before, async k => new Uint8Array(await (await SELF.fetch(`${url}/contracts/${k.id}`)).arrayBuffer()), '2026-12-31')
    const opened = await unzip(new Uint8Array(await new Blob(zip(files)).arrayBuffer()))
    expect([...opened.keys()].filter(n => n.includes('/contracts/'))).toEqual(['photography-backup-2026-12-31/contracts/Okafor family - Zoëcontract.pdf', 'photography-backup-2026-12-31/contracts/Okafor family - Zoëcontract 2.pdf'])
    const b = readBackup(opened)

    expect((await call('POST', '/restore', b.records)).status).toBe(409)
    await wipe()
    for (const o of (await env.FILES.list()).objects) await env.FILES.delete(o.key)
    expect((await call('POST', '/restore', b.records)).status).toBe(400)
    for (const p of b.pdfs) expect((await call('PUT', `/restore/contracts/${p.id}`, p.data)).status).toBe(204)
    expect((await call('POST', '/restore', { ...b.records, payments: [{ ...b.records.payments[0], shootId: 'missing' }] })).status).toBe(400)
    expect((await call('POST', '/restore', { ...b.records, payments: [{ ...b.records.payments[0], amountCents: 'lots' }] })).status).toBe(400)
    expect((await data()).contacts).toHaveLength(0)
    expect((await call('POST', '/restore', b.records)).status).toBe(201)
    expect(await data()).toEqual(before)
    expect((await call<string>('GET', `/contracts/${b.pdfs[1]!.id}`)).body).toBe('%PDF-1 second')
  })
})
