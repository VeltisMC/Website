/**
 * The release catalog: how the site turns raw GitHub Releases into the data
 * every page renders.
 *
 * Responsibilities, in order:
 *
 *   1. Load the release list — the site's own `/api/releases` proxy first
 *      (server-side cache, no CORS, optional server token), then the public
 *      GitHub API with conditional requests, and finally the last known good
 *      copy from the cache when both fail.
 *   2. Build the history — every non-draft release, newest first, with facts
 *      the release does not publish left undefined instead of guessed.
 *   3. Hydrate manifests — fetch and validate each release's `manifest.json`
 *      so version, Java requirements, commit and checksums come from the
 *      publisher, capped eagerly and finished lazily on demand.
 *   4. Merge — attach assets and manifests onto the builds the download page
 *      offers, without ever rewriting the channel a channel file published.
 */
import type {
  BuildInfo,
  GitHubRelease,
  ReleaseAsset,
  ReleaseChannel,
  ReleaseHistoryEntry,
} from '../types/release'
import type { Manifest, ManifestArtifact } from '../types/manifest'
import { siteConfig } from '../config/site'
import { isReleaseChannel } from '../config/channels'
import { isValidManifest } from './manifestSchema'
import { cacheGet, cacheSet, cacheTouch, isFresh, isWithinStaleWindow } from './releaseCache'

/** The site's serverless proxy for the paginated releases list. */
export const PROXY_RELEASES_PATH = '/api/releases'
/** The site's serverless proxy for one release's `manifest.json`. */
export const PROXY_MANIFEST_PATH = '/api/manifest'

/** Cache key for the raw releases list. */
export const RELEASES_CACHE_KEY = 'github-releases'

export const RELEASES_PER_PAGE = 100
/** Upper bound on pages (1000 releases) so a runaway fetch cannot loop. */
export const MAX_RELEASE_PAGES = 10
/** How many manifests are fetched eagerly with the catalog. */
export const MANIFEST_EAGER_LIMIT = 12

/**
 * The published filename, parsed so a GitHub-release-only fallback can recover
 * the same facts the metadata file carries. Two spellings exist for one name:
 * the human `Veltis 26.4 pre-alpha aaa8824.jar`, and the form GitHub stores,
 * `Veltis.26.4.pre-alpha.aaa8824.jar` — GitHub normalizes every release asset
 * name, so the releases API only ever returns the dotted one. `stable` is still
 * accepted: it is the legacy name for `release` and older builds published
 * under it must stay readable. An unsupported channel name matches nothing, so
 * such a release is never offered as a download.
 */
export const ARTIFACT_PATTERN =
  /^Veltis[ .](.+?)[ .](pre-alpha|alpha|beta|release|stable)[ .]([0-9a-f]{7})\.jar$/

/** The release tag CI writes: `veltis-<channel>-<minecraft>-<sha>`. */
export const TAG_PATTERN = /^veltis-(pre-alpha|alpha|beta|release|stable)-(.+)-([0-9a-f]{7})$/

/** A failure to load the releases list, kept honest for the source note. */
export interface ReleaseLoadFailure {
  kind: 'http' | 'network'
  status?: number
  statusText?: string
}

export interface LoadedReleases {
  releases: GitHubRelease[]
  source: 'cache' | 'proxy' | 'direct' | 'stale'
  /** Present for `stale`: when the fallback value was stored. */
  storedAt?: number
}

class GitHubFetchError extends Error {
  readonly status: number
  readonly statusText: string

  constructor(status: number, statusText: string) {
    super(`GitHub API returned ${status}`)
    this.name = 'GitHubFetchError'
    this.status = status
    this.statusText = statusText
  }
}

/** Extracts the hex digest from GitHub's `sha256:<hex>` asset digest. */
export function digestSha256(digest: string | null | undefined): string | undefined {
  const match = /^sha256:([0-9a-f]{64})$/.exec(digest ?? '')
  return match ? match[1] : undefined
}

/** The `<tag>` segment of a `.../releases/download/<tag>/<file>` URL. */
export function tagFromDownloadUrl(url: string): string | undefined {
  const match = /\/releases\/download\/([^/]+)\//.exec(url)
  return match ? match[1] : undefined
}

/** Keeps only well-formed release documents from an API response. */
export function sanitizeReleases(body: unknown): GitHubRelease[] | null {
  if (!Array.isArray(body)) return null
  return body.filter(
    (entry): entry is GitHubRelease =>
      typeof entry === 'object' &&
      entry !== null &&
      typeof (entry as GitHubRelease).tag_name === 'string',
  )
}

function readEtag(res: Response): string | undefined {
  const value = res.headers?.get('etag')
  return value ? value : undefined
}

async function fetchDirectReleases(
  cached: { value: GitHubRelease[]; etag?: string } | null,
): Promise<{ releases: GitHubRelease[]; etag?: string }> {
  const all: GitHubRelease[] = []
  let etag: string | undefined
  let page = 1

  while (page <= MAX_RELEASE_PAGES) {
    const headers: Record<string, string> = { Accept: 'application/vnd.github+json' }
    if (page === 1 && cached?.etag) headers['If-None-Match'] = cached.etag

    const res = await fetch(
      `https://api.github.com/repos/${siteConfig.githubRepo}/releases?per_page=${RELEASES_PER_PAGE}&page=${page}`,
      { headers },
    )

    if (page === 1 && res.status === 304 && cached) {
      return { releases: cached.value, etag: cached.etag }
    }
    if (!res.ok) {
      if (page === 1) throw new GitHubFetchError(res.status, res.statusText)
      // A later page failing keeps the pages already fetched: a partially
      // loaded history is still true, an invented one would not be.
      break
    }

    const batch = sanitizeReleases(await res.json())
    if (!batch) {
      if (page === 1) throw new GitHubFetchError(res.status, 'unexpected response shape')
      break
    }
    if (page === 1) etag = readEtag(res)
    all.push(...batch)
    if (batch.length < RELEASES_PER_PAGE) break
    page += 1
  }

  return { releases: all, etag }
}

function toFailure(error: unknown): ReleaseLoadFailure {
  if (error instanceof GitHubFetchError) {
    return { kind: 'http', status: error.status, statusText: error.statusText }
  }
  return { kind: 'network' }
}

/**
 * Loads the raw releases: fresh cache, then the site's proxy, then the direct
 * GitHub API, and only then a stale cached copy — with the failure reported
 * alongside so the caller can say what went wrong instead of pretending.
 * When nothing usable exists, `loaded` is null.
 */
export async function loadGitHubReleases(
  useCache: boolean,
): Promise<{ loaded: LoadedReleases | null; failure: ReleaseLoadFailure | null }> {
  const cached = useCache ? cacheGet<GitHubRelease[]>(RELEASES_CACHE_KEY) : null

  if (cached && isFresh(cached)) {
    return { loaded: { releases: cached.value, source: 'cache' }, failure: null }
  }

  // 1. The site's own proxy: server-side cache, no CORS, optional token.
  try {
    const headers: Record<string, string> = { Accept: 'application/json' }
    if (cached?.etag) headers['If-None-Match'] = cached.etag
    const res = await fetch(PROXY_RELEASES_PATH, { headers })
    if (res.status === 304 && cached) {
      cacheTouch(RELEASES_CACHE_KEY)
      return { loaded: { releases: cached.value, source: 'cache' }, failure: null }
    }
    if (res.ok) {
      const releases = sanitizeReleases(await res.json())
      if (releases) {
        if (useCache) cacheSet(RELEASES_CACHE_KEY, releases, readEtag(res))
        return { loaded: { releases, source: 'proxy' }, failure: null }
      }
    }
  } catch {
    // The proxy is unreachable (local dev without the Vercel runtime, a
    // function error): fall through to the direct GitHub API.
  }

  // 2. The public GitHub API, with a conditional request when we have an ETag.
  try {
    const { releases, etag } = await fetchDirectReleases(cached)
    if (useCache) cacheSet(RELEASES_CACHE_KEY, releases, etag)
    return { loaded: { releases, source: 'direct' }, failure: null }
  } catch (error) {
    const failure = toFailure(error)
    if (cached && isWithinStaleWindow(cached)) {
      return {
        loaded: { releases: cached.value, source: 'stale', storedAt: cached.storedAt },
        failure,
      }
    }
    return { loaded: null, failure }
  }
}

/**
 * Turns one release into a history entry. Channel, Minecraft version and short
 * commit are read only from a JAR asset name this site already accepts — a
 * channel a release does not encode stays `undefined`, never a guess.
 */
function toHistoryEntry(release: GitHubRelease): ReleaseHistoryEntry {
  const assets: ReleaseAsset[] = (Array.isArray(release.assets) ? release.assets : [])
    .filter(
      (asset) =>
        asset &&
        typeof asset.name === 'string' &&
        typeof asset.browser_download_url === 'string',
    )
    .map((asset) => ({
      name: asset.name,
      url: asset.browser_download_url,
      size: typeof asset.size === 'number' ? asset.size : 0,
      sha256: digestSha256(asset.digest),
    }))

  const manifestAsset = assets.find((asset) => asset.name === 'manifest.json')
  const jar = assets.find(
    (asset) => asset.name.endsWith('.jar') && ARTIFACT_PATTERN.test(asset.name),
  )
  const match = jar ? ARTIFACT_PATTERN.exec(jar.name) : null
  let channel: ReleaseChannel | undefined
  let minecraftVersion: string | undefined
  let commitShort: string | undefined
  if (match && isReleaseChannel(match[2])) {
    channel = match[2]
    minecraftVersion = match[1]
    commitShort = match[3]
  }

  return {
    id: String(release.id),
    tag: release.tag_name,
    name: release.name || release.tag_name,
    url: release.html_url,
    publishedAt: typeof release.published_at === 'string' ? release.published_at : '',
    prerelease: Boolean(release.prerelease),
    channel,
    minecraftVersion,
    commitShort,
    description: typeof release.body === 'string' ? release.body : '',
    assets,
    manifestAssetUrl: manifestAsset?.url,
    manifestState: manifestAsset ? 'unloaded' : 'unavailable',
  }
}

function versionChunks(value: string): (string | number)[] {
  const chunks: (string | number)[] = []
  const pattern = /(\d+)|(\D+)/g
  let match: RegExpExecArray | null = pattern.exec(value)
  while (match !== null) {
    chunks.push(match[1] !== undefined ? Number(match[1]) : match[2])
    match = pattern.exec(value)
  }
  return chunks
}

/**
 * Numeric-aware comparison, so `26.10` sorts above `26.9` the way versions do
 * rather than the way strings do. Returns > 0 when `a` ranks above `b`.
 */
export function compareVersions(a: string, b: string): number {
  const left = versionChunks(a)
  const right = versionChunks(b)
  const length = Math.max(left.length, right.length)
  for (let i = 0; i < length; i += 1) {
    const x = left[i]
    const y = right[i]
    if (x === undefined) return -1
    if (y === undefined) return 1
    if (x === y) continue
    if (typeof x === 'number' && typeof y === 'number') return x - y
    if (typeof x === 'number') return 1
    if (typeof y === 'number') return -1
    return x < y ? -1 : 1
  }
  return 0
}

/**
 * Newest first. Publication time is primary whenever both entries carry a
 * parseable one; otherwise (equal times, or a release GitHub did not timestamp)
 * the version-aware tag comparison decides, with the GitHub id — which grows
 * with every published release — as the final deterministic tiebreak.
 */
export function compareHistoryNewestFirst(
  a: ReleaseHistoryEntry,
  b: ReleaseHistoryEntry,
): number {
  const timeA = Date.parse(a.publishedAt)
  const timeB = Date.parse(b.publishedAt)
  const hasA = !Number.isNaN(timeA)
  const hasB = !Number.isNaN(timeB)
  if (hasA && hasB && timeA !== timeB) return timeB - timeA

  const byVersion = compareVersions(b.tag, a.tag)
  if (byVersion !== 0) return byVersion

  const idA = Number(a.id)
  const idB = Number(b.id)
  if (Number.isFinite(idA) && Number.isFinite(idB) && idA !== idB) return idB - idA
  return 0
}

/** The full history: every non-draft release, newest first. */
export function buildHistory(releases: GitHubRelease[]): ReleaseHistoryEntry[] {
  const entries: ReleaseHistoryEntry[] = []
  for (const release of releases) {
    if (!release || typeof release !== 'object' || release.draft) continue
    if (typeof release.tag_name !== 'string' || release.tag_name.length === 0) continue
    entries.push(toHistoryEntry(release))
  }
  return entries.sort(compareHistoryNewestFirst)
}

/**
 * Fetches and validates one release's manifest. The response goes through the
 * same schema gate as the publisher's own validation, so a corrupt, truncated
 * or foreign document marks the entry `failed` instead of rendering. A failed
 * or missing manifest leaves every other fact about the release untouched.
 */
export async function hydrateManifest(
  entry: ReleaseHistoryEntry,
  useCache = false,
): Promise<void> {
  if (entry.manifestState !== 'unloaded' || !entry.manifestAssetUrl || !entry.tag) return

  const accept = (manifest: Manifest) => {
    entry.manifest = manifest
    entry.manifestState = 'loaded'
    entry.version = manifest.release.version
    entry.minecraftVersion = manifest.minecraft.version
    entry.commitSha = manifest.release.commit.sha
    entry.commitShort = manifest.release.commit.short_sha
    if (isReleaseChannel(manifest.release.channel)) {
      entry.channel = manifest.release.channel
    }
    if (useCache) cacheSet(`release-manifest:${entry.tag}`, manifest)
  }

  const fallback = (): boolean => {
    if (!useCache) return false
    const record = cacheGet<Manifest>(`release-manifest:${entry.tag}`)
    if (record && isWithinStaleWindow(record)) {
      accept(record.value)
      return true
    }
    return false
  }

  if (useCache) {
    const record = cacheGet<Manifest>(`release-manifest:${entry.tag}`)
    if (record && isFresh(record)) {
      accept(record.value)
      return
    }
  }

  entry.manifestState = 'loading'
  try {
    const res = await fetch(
      `${PROXY_MANIFEST_PATH}?tag=${encodeURIComponent(entry.tag)}`,
      { headers: { Accept: 'application/json' } },
    )
    if (!res.ok) {
      entry.manifestState = fallback() ? 'loaded' : 'failed'
      return
    }
    const body: unknown = await res.json()
    if (!isValidManifest(body)) {
      entry.manifestState = 'failed'
      return
    }
    const manifest = body as Manifest
    // The proxy was asked for this tag's manifest; a document for a different
    // release is not this release's truth.
    if (manifest.release.tag !== entry.tag) {
      entry.manifestState = 'failed'
      return
    }
    accept(manifest)
  } catch {
    entry.manifestState = fallback() ? 'loaded' : 'failed'
  }
}

/** Eagerly hydrates up to `limit` of the newest manifests; the rest load on demand. */
export async function hydrateManifests(
  entries: ReleaseHistoryEntry[],
  useCache = false,
  limit: number = MANIFEST_EAGER_LIMIT,
): Promise<void> {
  const targets = entries.filter((entry) => entry.manifestState === 'unloaded').slice(0, limit)
  await Promise.all(targets.map((entry) => hydrateManifest(entry, useCache)))
}

/** Fills the gaps a GitHub asset list cannot answer from the manifest. */
function mergeManifestArtifacts(
  assets: ReleaseAsset[] | undefined,
  artifacts: ManifestArtifact[],
): ReleaseAsset[] {
  const merged: ReleaseAsset[] = [...(assets ?? [])]
  const index = new Map(merged.map((asset, i) => [asset.name, i]))
  for (const artifact of artifacts) {
    const existing = index.get(artifact.filename)
    if (existing !== undefined) {
      // The manifest's SHA-256 was computed from the final bytes by the
      // publisher and validated; it wins over an absent or older digest.
      merged[existing] = { ...merged[existing], sha256: artifact.sha256 }
    } else {
      index.set(artifact.filename, merged.length)
      merged.push({
        name: artifact.filename,
        url: artifact.url,
        size: artifact.size,
        sha256: artifact.sha256,
      })
    }
  }
  return merged
}

/**
 * Applies a validated manifest to one build. The channel is deliberately not
 * touched: the channel file is what decides which channel a build belongs to,
 * and the manifest only fills in the facts it can prove — version, Minecraft
 * version, commit, runtime Java, checksum and every artifact.
 */
export function applyManifest(build: BuildInfo, manifest: Manifest): BuildInfo {
  const server = manifest.artifacts.find((artifact) => artifact.type === 'server')
  const java = manifest.runtime.java
  return {
    ...build,
    version: manifest.release.version,
    minecraftVersion: manifest.minecraft.version,
    commit: manifest.release.commit.sha,
    commitHash: manifest.release.commit.short_sha,
    commitUrl: `https://github.com/${siteConfig.githubRepo}/commit/${manifest.release.commit.sha}`,
    javaRequirement: `Java ${java.minimum_version}+`,
    sha256: server?.sha256 ?? build.sha256,
    size: server?.size ?? build.size,
    assets: mergeManifestArtifacts(build.assets, manifest.artifacts),
    manifest,
  }
}

/**
 * Attaches the history's assets and any hydrated manifest onto the builds the
 * download page offers, matching by release URL and by the tag inside the
 * download URL. Builds whose release is not in the history pass through
 * unchanged.
 */
export function findHistoryEntry(
  history: ReleaseHistoryEntry[],
  build: BuildInfo,
): ReleaseHistoryEntry | undefined {
  const tag = tagFromDownloadUrl(build.downloadUrl)
  for (const entry of history) {
    if (build.releaseUrl && entry.url === build.releaseUrl) return entry
    if (tag && entry.tag === tag) return entry
  }
  return undefined
}

export function applyHistory(
  builds: BuildInfo[],
  history: ReleaseHistoryEntry[],
): BuildInfo[] {
  if (builds.length === 0 || history.length === 0) return builds

  return builds.map((build) => {
    const entry = findHistoryEntry(history, build)
    if (!entry) return build

    let merged: BuildInfo = {
      ...build,
      assets: entry.assets.length > 0 ? entry.assets : build.assets,
    }
    if (entry.manifest) merged = applyManifest(merged, entry.manifest)
    return merged
  })
}

/**
 * The release body as plain display lines: list markers and headings stripped,
 * empty lines dropped, capped. The lines are rendered as text nodes, never as
 * HTML, so a release description cannot inject markup into the page.
 */
export function releaseBodyLines(body: string, limit = 5): string[] {
  return body
    .split('\n')
    .map((line) => line.trim().replace(/^[-*]\s*/, ''))
    .filter((line) => line.length > 0 && !line.startsWith('#'))
    .slice(0, limit)
}
