// Saves one backup zip to this Mac. The daily job runs this every hour, and it stops early if today's is done.
//   node backup.mjs [--if-needed] [--url https://...] [--to folder]
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, openSync, readdirSync, renameSync, rmSync, statSync, writeSync, closeSync, copyFileSync, fsyncSync, chmodSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { backupFiles } from '../shared/exports.ts'
import type { Data } from '../shared/types.ts'
import { zip } from '../shared/zip.ts'

const KEEP_DAILY = 30
const arg = (name: string) => {
  const i = process.argv.indexOf('--' + name)
  return i > 0 ? process.argv[i + 1] : undefined
}
const url = (arg('url') ?? 'http://localhost:5180').replace(/\/$/, '')
const folder = arg('to') ?? join(homedir(), 'kraus_photos_management_backups')
const now = new Date()
const day = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
const daily = join(folder, 'Daily'), monthly = join(folder, 'Monthly')
const target = join(daily, `photography-backup-${day}.zip`)

/** Cloudflare's service token for backups. It lives in the Mac's Keychain, never in a file. The copy on this Mac doesn't need one. */
function token(): Record<string, string> {
  const find = (...more: string[]) => execFileSync('/usr/bin/security', ['find-generic-password', '-s', 'photography-backup', ...more], { stdio: ['ignore', 'pipe', 'ignore'] }).toString()
  let id: string | undefined, secret: string
  try {
    id = /"acct"<blob>="([^"]+)"/.exec(find())?.[1]
    secret = find('-w').trim()
  } catch {
    throw new Error("The backup token isn't in this Mac's Keychain.")
  }
  if (!id || !secret) throw new Error("The backup token in this Mac's Keychain is incomplete.")
  return { 'CF-Access-Client-Id': id, 'CF-Access-Client-Secret': secret }
}

async function main() {
  if (process.argv.includes('--if-needed') && existsSync(target)) return
  const local = /^http:\/\/localhost(:\d+)?$/.test(url)
  if (!local && !url.startsWith('https://')) throw new Error('The app address must start with https.')
  const headers = local ? {} : token()
  const get = async (path: string) => {
    const r = await fetch(url + '/api' + path, { headers, signal: AbortSignal.timeout(120_000), redirect: 'manual' })
    if (!local && (r.status === 302 || r.status === 401 || r.status === 403)) throw new Error('The app refused the backup token. It may have expired or been removed.')
    if (!r.ok) throw new Error(`The app answered ${r.status} for ${path.split('/')[1]}.`)
    return r
  }
  const data = (await (await get('/data')).json()) as Data
  const files = await backupFiles(data, async k => new Uint8Array(await (await get('/contracts/' + k.id)).arrayBuffer()), day)

  // only the person who owns this Mac account can open the backups
  for (const f of [folder, daily, monthly]) {
    mkdirSync(f, { recursive: true, mode: 0o700 })
    chmodSync(f, 0o700)
  }
  // written under another name first, so a half-finished file never looks like a backup
  const partial = target + '.partial'
  const out = openSync(partial, 'w', 0o600)
  for (const piece of zip(files)) for (let at = 0; at < piece.length; ) at += writeSync(out, piece, at)
  fsyncSync(out)
  closeSync(out)
  renameSync(partial, target)

  const month = join(monthly, `photography-backup-${day.slice(0, 7)}.zip`)
  if (!existsSync(month)) copyFileSync(target, month)
  const mine = readdirSync(daily).filter(f => /^photography-backup-\d{4}-\d\d-\d\d\.zip$/.test(f)).sort()
  for (const old of mine.slice(0, -KEEP_DAILY)) rmSync(join(daily, old))

  await fetch(url + '/api/backups', { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: '{"kind":"Daily"}', redirect: 'manual', signal: AbortSignal.timeout(30_000) })
    .then(r => { if (!r.ok) throw new Error() }).catch(() => console.error("The backup was saved, but the app couldn't be told about it."))
  console.log(`Saved ${target} (${(statSync(target).size / 1e6).toFixed(1)} MB, ${data.contacts.length} contacts, ${data.shoots.length} shoots, ${data.contracts.length} contracts)`)
}

main().catch((e: Error) => {
  console.error(`${new Date().toISOString()} No backup was made. ${e.message}${e.cause ? ' (the app could not be reached)' : ''}`)
  process.exitCode = 1
})
