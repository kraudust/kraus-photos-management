// Saved places with their usual mileage.
import { Hono } from 'hono'
import type { Location } from '../shared/types.ts'
import { type App, Conflict, type Ctx, log, NotFound, now, save } from './core.ts'
import { asObject, locationInput, version } from './validate.ts'

export const locations = new Hono<App>()

async function read(c: Ctx, id: string) {
  const r = await c.env.DB.prepare('SELECT id, name, miles_x100 AS milesX100, address, version FROM locations WHERE id = ? AND deleted_at IS NULL').bind(id).first<Location>()
  if (!r) throw new NotFound('That location was not found. It may have been deleted.')
  return r
}
export async function nameIsFree(c: Ctx, name: string, exceptId = '') {
  const other = await c.env.DB.prepare('SELECT name FROM locations WHERE name = ? COLLATE NOCASE AND id <> ? AND deleted_at IS NULL').bind(name, exceptId).first<{ name: string }>()
  if (other) throw new Conflict(`There is already a location called ${other.name}.`)
}

locations.post('/locations', async c => {
  const x: Location = { id: crypto.randomUUID(), ...locationInput(await c.req.json()), version: 1 }
  await nameIsFree(c, x.name)
  await save(c, c.env.DB.prepare('INSERT INTO locations (id, name, miles_x100, address, created_at) VALUES (?, ?, ?, ?, ?)').bind(x.id, x.name, x.milesX100, x.address, now()),
    { action: 'added', kind: 'location', id: x.id, label: x.name, after: x })
  return c.json(x, 201)
})

/** Renaming a location also renames it on its shoots and trips. Miles already logged stay as they were. */
locations.put('/locations/:id', async c => {
  const body = asObject(await c.req.json())
  const input = locationInput(body)
  const v = version(body.version)
  const before = await read(c, c.req.param('id'))
  await nameIsFree(c, input.name, before.id)
  const after: Location = { id: before.id, ...input, version: v + 1 }
  const rename = before.name === after.name ? [] : ['shoots', 'trips'].map(t =>
    c.env.DB.prepare(`UPDATE ${t} SET place = ?1, version = version + 1 WHERE place = ?2 COLLATE NOCASE AND EXISTS (SELECT 1 FROM locations WHERE id = ?3 AND name = ?1)`)
      .bind(after.name, before.name, after.id))
  await save(c, c.env.DB.prepare('UPDATE locations SET name = ?, miles_x100 = ?, address = ?, version = version + 1 WHERE id = ? AND version = ? AND deleted_at IS NULL')
    .bind(after.name, after.milesX100, after.address, after.id, v), { action: 'edited', kind: 'location', id: after.id, label: after.name, before, after }, rename)
  return c.json(after)
})

locations.delete('/locations/:id', async c => {
  const before = await read(c, c.req.param('id'))
  await c.env.DB.batch([
    c.env.DB.prepare('UPDATE locations SET deleted_at = ?, version = version + 1 WHERE id = ? AND deleted_at IS NULL').bind(now(), before.id),
    log(c, { action: 'deleted', kind: 'location', id: before.id, label: before.name, before }),
  ])
  return c.body(null, 204)
})
