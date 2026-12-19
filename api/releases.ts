/**
 * `GET /api/releases` — the full non-draft GitHub release list for
 * `VeltisMC/Veltis`, paginated server-side and cached.
 *
 * Why a function instead of calling `api.github.com` from the browser:
 * the unauthenticated browser budget is 60 requests per hour per IP, which one
 * paginated catalog read already eats into, and the browser path cannot share
 * state between visitors. This function walks GitHub's pages once, drops
 * drafts, keeps the result in the instance's memory for five minutes, and is
 * edge-cached for five minutes on top — so a page view costs at most one
 * function invocation, not one GitHub request per visitor.
 *
 * On GitHub failure the last good list is served from the instance cache (up
 * to a day old) with `X-Veltis-Cache: stale`, because a slightly old true list
 * beats an empty page — and the client says so if it matters.
 *
 * `GITHUB_TOKEN` (optional, server-side only, never sent to the browser) is
 * used as a bearer token when present, which raises the GitHub rate limit.
 */
import process from 'node:process'

const REPOSITORY = 'VeltisMC/Veltis'
const PER_PAGE = 100
const MAX_PAGES = 10

const FRESH_TTL_MS = 5 * 60 * 1000
const STALE_WINDOW_MS = 24 * 60 * 60 * 1000
const SERVED_CACHE_CONTROL = 'public, s-maxage=300, stale-while-revalidate=86400'
const STALE_CACHE_CONTROL = 'public, s-maxage=60, stale-while-revalidate=86400'

interface VercelRequest {
  method?: string
}

interface VercelResponse {
  setHeader(name: string, value: string): void
  status(code: number): VercelResponse
  json(body: unknown): void
}

interface CachedList {
  releases: unknown[]
  storedAt: number
}

/** Per serverless instance; survives between invocations of a warm instance. */
let cached: CachedList | null = null

async function fetchAllReleases(): Promise<unknown[]> {
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'veltis-website',
  }
  const token = process.env.GITHUB_TOKEN
  if (token) headers.Authorization = `Bearer ${token}`

  const all: unknown[] = []
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const res = await fetch(
      `https://api.github.com/repos/${REPOSITORY}/releases?per_page=${PER_PAGE}&page=${page}`,
      { headers },
    )
    if (!res.ok) throw new Error(`GitHub returned ${res.status}`)
    const batch: unknown = await res.json()
    if (!Array.isArray(batch)) throw new Error('GitHub returned an unexpected response')
    for (const entry of batch) {
      if (entry && typeof entry === 'object' && !(entry as { draft?: boolean }).draft) {
        all.push(entry)
      }
    }
    if (batch.length < PER_PAGE) break
  }
  return all
}

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  if ((req.method ?? 'GET') !== 'GET') {
    res.status(405).json({ error: 'method not allowed' })
    return
  }

  const now = Date.now()
  if (cached && now - cached.storedAt < FRESH_TTL_MS) {
    res.setHeader('Cache-Control', SERVED_CACHE_CONTROL)
    res.status(200).json(cached.releases)
    return
  }

  try {
    const releases = await fetchAllReleases()
    cached = { releases, storedAt: now }
    res.setHeader('Cache-Control', SERVED_CACHE_CONTROL)
    res.status(200).json(releases)
  } catch {
    if (cached && now - cached.storedAt < STALE_WINDOW_MS) {
      res.setHeader('Cache-Control', STALE_CACHE_CONTROL)
      res.setHeader('X-Veltis-Cache', 'stale')
      res.status(200).json(cached.releases)
      return
    }
    res.status(502).json({ error: 'could not load releases from GitHub' })
  }
}
