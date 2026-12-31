import { decodeHeader, verifyWithJwks } from 'hono/utils/jwt/jwt'
import type { Env } from './core.ts'

type Keys = NonNullable<Parameters<typeof verifyWithJwks>[1]['keys']>
let saved: { team: string; keys: Keys; at: number } | undefined

/** Cloudflare's public keys, kept for an hour. An unknown key fetches them again, since Cloudflare changes them every few weeks. */
async function keysFor(team: string, kid?: string) {
  const age = saved?.team === team ? Date.now() - saved.at : Infinity
  if (saved && age < 36e5 && (age < 6e4 || saved.keys.some(k => k.kid === kid))) return saved.keys
  const r = await fetch(`${team}/cdn-cgi/access/certs`)
  if (!r.ok) throw new Error(`Cloudflare's login keys answered ${r.status}.`)
  saved = { team, keys: ((await r.json()) as { keys: Keys }).keys, at: Date.now() }
  return saved.keys
}

/** "a@example.com=Ada, b@example.com=Ben" */
export const people = (list = '') => new Map(list.split(',').map(p => p.split('=').map(x => x.trim())).filter(p => p[0] && p[1]).map(([email, name]) => [email!.toLowerCase(), name!]))

export type Login = { user: string; backup: boolean } | { error: string }
const SIGN_IN = { error: 'Please sign in.' }

/**
 * Who is asking. Cloudflare Access stands in front of the app and adds a signed pass to each request.
 * The pass is checked here too, so the app stays closed even if Access is ever switched off by mistake.
 */
export async function login(request: { url: string; pass?: string }, env: Env): Promise<Login> {
  const { hostname } = new URL(request.url)
  if (env.LOCAL_USER && (hostname === 'localhost' || hostname === '127.0.0.1')) return { user: env.LOCAL_USER, backup: false }
  if (!env.ACCESS_TEAM || !env.ACCESS_AUD || !env.PEOPLE || !request.pass) return SIGN_IN
  const team = 'https://' + env.ACCESS_TEAM.trim().replace(/^https:\/\//, '').replace(/\/.*$/, '')
  let kid: string | undefined
  try {
    kid = decodeHeader(request.pass).kid
  } catch {
    return SIGN_IN
  }
  const keys = await keysFor(team, kid)
  let p
  try {
    p = await verifyWithJwks(request.pass, { keys, allowedAlgorithms: ['RS256'], verification: { iss: team, aud: env.ACCESS_AUD.trim() } })
  } catch {
    return SIGN_IN
  }
  if (p.type !== 'app' || typeof p.exp !== 'number') return SIGN_IN
  // a service token has no email. The daily backup uses one, and it can only read.
  if (!p.email) return typeof p.common_name === 'string' && p.common_name ? { user: 'Daily backup', backup: true } : SIGN_IN
  const user = people(env.PEOPLE).get(String(p.email).toLowerCase())
  return user ? { user, backup: false } : { error: "This email isn't on the app's list of people." }
}
