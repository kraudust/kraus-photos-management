import type { Contact, DuplicateReply } from '../shared/types.ts'

export class ApiError extends Error {
  constructor(message: string, readonly duplicates: Contact[] = []) {
    super(message)
  }
}

export async function api<T = void>(method: string, path: string, body?: unknown): Promise<T> {
  let r: Response
  const file = body instanceof File
  try {
    r = await fetch('/api' + path, {
      method,
      // the app never redirects. Cloudflare does, to its sign-in page, once a sign-in runs out.
      redirect: 'manual',
      headers: file ? { 'Content-Type': 'application/pdf', 'X-File-Name': encodeURIComponent(body.name) }
        : body === undefined ? {} : { 'Content-Type': 'application/json' },
      body: file ? body : body === undefined ? undefined : JSON.stringify(body),
    })
  } catch {
    throw new ApiError("The app can't be reached, so nothing was saved. Check that it's running, then try again.")
  }
  if (r.type === 'opaqueredirect') throw new ApiError('Your sign-in ran out, so nothing was saved. Open the app in a new tab to sign in, then come back here and try again.')
  if (r.status === 204) return undefined as T
  const reply = await r.json().catch(() => null)
  if (!r.ok) {
    const e = reply as DuplicateReply | null
    throw new ApiError(e?.error ?? 'Something went wrong. Try again.', e?.duplicates)
  }
  return reply as T
}
