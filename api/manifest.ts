/**
 * `GET /api/manifest` — the website's server-side reader for a release's
 * `manifest.json`.
 *
 *   * no query        → the stable-latest manifest
 *                       (`releases/latest/download/manifest.json`), which only
 *                       ever serves the newest non-prerelease release;
 *   * `?tag=<tag>`    → that release's own manifest.
 *
 * The browser cannot fetch release assets directly (GitHub sends no CORS
 * header for downloads), so this function does it, validates the document
 * against the same schema the publisher's CI enforces, and only then returns
 * it. A manifest that fails validation is reported as an error, never passed
 * through. Responses are edge-cached for five minutes.
 *
 * `GITHUB_TOKEN` (optional, server-side only, never sent to the browser) is
 * used as a bearer token when present, which raises the GitHub rate limit.
 */
import process from 'node:process'
import { validateManifest } from '../src/services/manifestSchema'

const REPOSITORY = 'VeltisMC/Veltis'

/**
 * The tag shapes the Veltis pipeline publishes: `veltis-<channel>-<minecraft>-
 * <sha7>`. Validating it before building the URL keeps the upstream request on
 * a fixed path inside one repository.
 */
const TAG_PATTERN = /^veltis-[a-z-]+-[A-Za-z0-9._-]+-[0-9a-f]{7}$/

const SERVED_CACHE_CONTROL = 'public, s-maxage=300, stale-while-revalidate=86400'
const FAILED_CACHE_CONTROL = 'public, s-maxage=60, stale-while-revalidate=3600'

interface VercelRequest {
  method?: string
  query: Record<string, string | string[] | undefined>
}

interface VercelResponse {
  setHeader(name: string, value: string): void
  status(code: number): VercelResponse
  json(body: unknown): void
}

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  if ((req.method ?? 'GET') !== 'GET') {
    res.status(405).json({ error: 'method not allowed' })
    return
  }

  const rawTag = req.query.tag
  if (rawTag !== undefined) {
    if (Array.isArray(rawTag) || typeof rawTag !== 'string' || !TAG_PATTERN.test(rawTag)) {
      res.status(400).json({
        error: 'tag must look like veltis-<channel>-<minecraft>-<sha7>',
      })
      return
    }
  }

  const tag = typeof rawTag === 'string' ? rawTag : undefined
  const url = tag
    ? `https://github.com/${REPOSITORY}/releases/download/${tag}/manifest.json`
    : `https://github.com/${REPOSITORY}/releases/latest/download/manifest.json`

  try {
    const headers: Record<string, string> = {
      Accept: 'application/json',
      'User-Agent': 'veltis-website',
    }
    const token = process.env.GITHUB_TOKEN
    if (token) headers.Authorization = `Bearer ${token}`

    const upstream = await fetch(url, { headers })

    if (upstream.status === 404) {
      res.setHeader('Cache-Control', FAILED_CACHE_CONTROL)
      res.status(404).json({ error: 'no manifest is published for this release' })
      return
    }
    if (!upstream.ok) {
      res.setHeader('Cache-Control', FAILED_CACHE_CONTROL)
      res.status(502).json({ error: `GitHub returned ${upstream.status}` })
      return
    }

    let body: unknown
    try {
      body = await upstream.json()
    } catch {
      res.setHeader('Cache-Control', FAILED_CACHE_CONTROL)
      res.status(502).json({ error: 'the published manifest is not valid JSON' })
      return
    }

    const errors = validateManifest(body)
    if (errors.length > 0) {
      // The publisher's CI validates before upload; if a document somehow does
      // not satisfy the schema here, the site says so instead of rendering it.
      res.setHeader('Cache-Control', FAILED_CACHE_CONTROL)
      res.status(502).json({ error: 'the published manifest failed validation', details: errors })
      return
    }

    res.setHeader('Cache-Control', SERVED_CACHE_CONTROL)
    res.status(200).json(body)
  } catch {
    res.setHeader('Cache-Control', FAILED_CACHE_CONTROL)
    res.status(502).json({ error: 'could not reach GitHub' })
  }
}
