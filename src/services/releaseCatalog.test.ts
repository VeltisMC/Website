import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import process from 'node:process'
import type { BuildInfo, GitHubRelease, ReleaseHistoryEntry } from '../types/release'
import type { Manifest } from '../types/manifest'
import {
  ARTIFACT_PATTERN,
  RELEASES_CACHE_KEY,
  applyHistory,
  applyManifest,
  buildHistory,
  compareHistoryNewestFirst,
  compareVersions,
  findHistoryEntry,
  hydrateManifest,
  loadGitHubReleases,
  releaseBodyLines,
} from './releaseCatalog'
import { cacheGet, cacheSet, clearReleaseCache } from './releaseCache'

const fixture = JSON.parse(
  readFileSync(
    resolve(process.cwd(), 'src', 'services', 'fixtures', 'manifest.valid.json'),
    'utf8',
  ),
) as Record<string, unknown>

/** The fixture manifest re-tagged for `tag`, keeping every internal rule true. */
function manifestForTag(tag: string): Record<string, unknown> {
  const doc = JSON.parse(JSON.stringify(fixture)) as Record<string, unknown>
  const release = doc.release as Record<string, unknown>
  release.tag = tag
  const source = doc.source as Record<string, unknown>
  source.release_url = `https://github.com/VeltisMC/Veltis/releases/tag/${tag}`
  for (const artifact of doc.artifacts as Record<string, unknown>[]) {
    artifact.url = `https://github.com/VeltisMC/Veltis/releases/download/${tag}/${artifact.filename}`
  }
  return doc
}

function asset(
  name: string,
  url: string,
  size = 10,
  digest?: string,
): GitHubRelease['assets'][number] {
  return {
    id: Math.floor(Math.random() * 1_000_000),
    name,
    browser_download_url: url,
    size,
    created_at: '2026-10-10T12:00:00Z',
    digest: digest ?? null,
  }
}

function release(partial: Partial<GitHubRelease> & { id: number; tag_name: string }): GitHubRelease {
  return {
    name: partial.tag_name,
    body: '',
    prerelease: true,
    draft: false,
    published_at: '2026-10-10T12:00:00Z',
    html_url: `https://github.com/VeltisMC/Veltis/releases/tag/${partial.tag_name}`,
    assets: [],
    ...partial,
  }
}

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: status === 200 ? 'OK' : 'Error',
    headers: { get: () => null },
    json: async () => body,
  } as unknown as Response
}

beforeEach(() => {
  clearReleaseCache()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('compareVersions', () => {
  it('orders numerically, not lexicographically', () => {
    expect(compareVersions('26.10', '26.9')).toBeGreaterThan(0)
    expect(compareVersions('26.9', '26.10')).toBeLessThan(0)
    expect(compareVersions('v2', 'v10')).toBeLessThan(0)
    expect(compareVersions('1.0.0', '1.0.0')).toBe(0)
  })
})

describe('buildHistory', () => {
  it('keeps every non-draft release and drops drafts', () => {
    const history = buildHistory([
      release({ id: 1, tag_name: 'a' }),
      release({ id: 2, tag_name: 'b', draft: true }),
      release({ id: 3, tag_name: 'c' }),
    ])
    // Same timestamp for a and c, so the version-aware order decides: c > a.
    expect(history.map((entry) => entry.tag)).toEqual(['c', 'a'])
  })

  it('sorts by publication time first', () => {
    const history = buildHistory([
      release({ id: 1, tag_name: 'old', published_at: '2026-10-01T00:00:00Z' }),
      release({ id: 2, tag_name: 'new', published_at: '2026-10-11T00:00:00Z' }),
      release({ id: 3, tag_name: 'mid', published_at: '2026-10-05T00:00:00Z' }),
    ])
    expect(history.map((entry) => entry.tag)).toEqual(['new', 'mid', 'old'])
  })

  it('falls back to version-aware order when timestamps tie', () => {
    const at = '2026-10-10T12:00:00Z'
    const history = buildHistory([
      release({ id: 1, tag_name: 'veltis-pre-alpha-26.9-aaaaaaa', published_at: at }),
      release({ id: 2, tag_name: 'veltis-pre-alpha-26.10-bbbbbbb', published_at: at }),
    ])
    // 26.10 must sort above 26.9 — the string "26.9" would sort after "26.10".
    expect(history[0].tag).toBe('veltis-pre-alpha-26.10-bbbbbbb')
    // Negative means "a sorts before b": the newer entry comes first.
    expect(compareHistoryNewestFirst(history[0], history[1])).toBeLessThan(0)
  })

  it('reads channel, Minecraft version and commit only from a JAR asset name', () => {
    const history = buildHistory([
      release({
        id: 1,
        tag_name: 'resource-test',
        name: '',
        assets: [],
      }),
      release({
        id: 2,
        tag_name: 'veltis-other-26.4-aaaaaaa',
        assets: [
          asset(
            'Veltis.26.4.canary.aaaaaaa.jar',
            'https://github.com/VeltisMC/Veltis/releases/download/x/Veltis.26.4.canary.aaaaaaa.jar',
          ),
        ],
      }),
      release({
        id: 3,
        tag_name: 'veltis-pre-alpha-26.4.1-70bcb7d',
        assets: [
          asset(
            'Veltis.26.4.1.pre-alpha.70bcb7d.jar',
            'https://github.com/VeltisMC/Veltis/releases/download/veltis-pre-alpha-26.4.1-70bcb7d/Veltis.26.4.1.pre-alpha.70bcb7d.jar',
            858293,
            `sha256:${'e'.repeat(64)}`,
          ),
        ],
      }),
    ])

    const junk = history.find((entry) => entry.tag === 'resource-test')
    expect(junk).toBeDefined()
    expect(junk?.name).toBe('resource-test') // GitHub showed no name; the tag is the truth
    expect(junk?.channel).toBeUndefined()
    expect(junk?.minecraftVersion).toBeUndefined()
    expect(junk?.commitShort).toBeUndefined()
    expect(junk?.manifestState).toBe('unavailable')

    const unsupported = history.find((entry) => entry.tag === 'veltis-other-26.4-aaaaaaa')
    expect(unsupported?.channel).toBeUndefined()

    const preAlpha = history.find((entry) => entry.id === '3')
    expect(preAlpha?.channel).toBe('pre-alpha')
    expect(preAlpha?.minecraftVersion).toBe('26.4.1')
    expect(preAlpha?.commitShort).toBe('70bcb7d')
    expect(preAlpha?.assets[0].sha256).toBe('e'.repeat(64))
  })

  it('marks a release with a manifest.json asset as awaiting hydration', () => {
    const history = buildHistory([
      release({
        id: 1,
        tag_name: 'veltis-pre-alpha-26.4.1-70bcb7d',
        assets: [
          asset(
            'manifest.json',
            'https://github.com/VeltisMC/Veltis/releases/download/veltis-pre-alpha-26.4.1-70bcb7d/manifest.json',
          ),
        ],
      }),
    ])
    expect(history[0].manifestState).toBe('unloaded')
    expect(history[0].manifestAssetUrl).toContain('/manifest.json')
  })
})

describe('loadGitHubReleases', () => {
  it('prefers the site proxy and never touches GitHub when it answers', async () => {
    const proxied = [release({ id: 1, tag_name: 'a' })]
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.startsWith('/api/releases')) return jsonResponse(proxied)
      return jsonResponse({}, 500)
    })
    vi.stubGlobal('fetch', fetchMock)

    const { loaded, failure } = await loadGitHubReleases(false)
    expect(failure).toBeNull()
    expect(loaded?.source).toBe('proxy')
    expect(loaded?.releases).toHaveLength(1)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('falls back to paginating the GitHub API when the proxy is unavailable', async () => {
    const page = [release({ id: 1, tag_name: 'a' })]
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.startsWith('/api/releases')) return jsonResponse({}, 404)
      if (url.startsWith('https://api.github.com/')) return jsonResponse(page)
      return jsonResponse({}, 404)
    })
    vi.stubGlobal('fetch', fetchMock)

    const { loaded, failure } = await loadGitHubReleases(false)
    expect(failure).toBeNull()
    expect(loaded?.source).toBe('direct')
    expect(loaded?.releases.map((entry) => entry.tag_name)).toEqual(['a'])
  })

  it('reports an HTTP failure with its status instead of an empty catalog', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input)
        if (url.startsWith('/api/releases')) return jsonResponse({}, 404)
        return jsonResponse({}, 403)
      }),
    )

    const { loaded, failure } = await loadGitHubReleases(false)
    expect(loaded).toBeNull()
    expect(failure).toEqual({ kind: 'http', status: 403, statusText: 'Error' })
  })

  it('reports a network failure distinctly from an HTTP failure', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('network down')
      }),
    )

    const { loaded, failure } = await loadGitHubReleases(false)
    expect(loaded).toBeNull()
    expect(failure).toEqual({ kind: 'network' })
  })

  it('serves a fresh cached catalog without any request', async () => {
    cacheSet(RELEASES_CACHE_KEY, [release({ id: 1, tag_name: 'cached' })], 'W/"etag"')
    const fetchMock = vi.fn(async () => jsonResponse({}, 500))
    vi.stubGlobal('fetch', fetchMock)

    const { loaded } = await loadGitHubReleases(true)
    expect(loaded?.source).toBe('cache')
    expect(loaded?.releases[0].tag_name).toBe('cached')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('falls back to a stale cached catalog when the network is down', async () => {
    cacheSet(RELEASES_CACHE_KEY, [release({ id: 1, tag_name: 'stale' })])
    const record = cacheGet<GitHubRelease[]>(RELEASES_CACHE_KEY)
    expect(record).not.toBeNull()
    // Old enough to be stale, young enough to still be inside the window.
    record!.storedAt = Date.now() - 10 * 60 * 1000
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('network down')
      }),
    )

    const { loaded, failure } = await loadGitHubReleases(true)
    expect(loaded?.source).toBe('stale')
    expect(loaded?.releases[0].tag_name).toBe('stale')
    expect(loaded?.storedAt).toBe(record!.storedAt)
    expect(failure).toEqual({ kind: 'network' })
  })

  it('writes nothing to the cache when the caller did not opt in', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input)
        if (url.startsWith('/api/releases')) return jsonResponse([release({ id: 1, tag_name: 'a' })])
        return jsonResponse({}, 404)
      }),
    )

    await loadGitHubReleases(false)
    expect(cacheGet(RELEASES_CACHE_KEY)).toBeNull()
  })
})

describe('hydrateManifest', () => {
  const entry = (tag: string): ReleaseHistoryEntry => ({
    id: '1',
    tag,
    name: tag,
    url: `https://github.com/VeltisMC/Veltis/releases/tag/${tag}`,
    publishedAt: '2026-12-18T16:51:15Z',
    prerelease: true,
    description: '',
    assets: [],
    manifestAssetUrl: `https://github.com/VeltisMC/Veltis/releases/download/${tag}/manifest.json`,
    manifestState: 'unloaded',
  })

  it('loads and applies a valid manifest for the entry’s own tag', async () => {
    const tag = 'veltis-pre-alpha-26.4.1-70bcb7d'
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        expect(String(input)).toContain(`/api/manifest?tag=${tag}`)
        return jsonResponse(manifestForTag(tag))
      }),
    )

    const target = entry(tag)
    await hydrateManifest(target)
    expect(target.manifestState).toBe('loaded')
    expect(target.manifest?.schema_version).toBe(1)
    expect(target.channel).toBe('pre-alpha')
    expect(target.minecraftVersion).toBe('26.4.1')
    expect(target.commitSha).toBe('70bcb7d86a1f3930dec492127f2eb81924ff2f94')
    expect(target.commitShort).toBe('70bcb7d')
    expect(target.version).toBe('1.0.0-SNAPSHOT')
  })

  it('refuses a manifest that fails validation', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ schema_version: 2 })))
    const target = entry('veltis-pre-alpha-26.4.1-70bcb7d')
    await hydrateManifest(target)
    expect(target.manifestState).toBe('failed')
    expect(target.manifest).toBeUndefined()
  })

  it('refuses a manifest issued for a different tag', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse(manifestForTag('veltis-pre-alpha-26.4.1-0000000'))),
    )
    const target = entry('veltis-pre-alpha-26.4.1-70bcb7d')
    await hydrateManifest(target)
    expect(target.manifestState).toBe('failed')
  })

  it('marks a missing manifest as failed without inventing anything', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({}, 404)))
    const target = entry('veltis-pre-alpha-26.4.1-70bcb7d')
    await hydrateManifest(target)
    expect(target.manifestState).toBe('failed')
    expect(target.manifest).toBeUndefined()
  })

  it('does nothing for a release that publishes no manifest', async () => {
    const fetchMock = vi.fn(async () => jsonResponse({}, 500))
    vi.stubGlobal('fetch', fetchMock)
    const target: ReleaseHistoryEntry = {
      ...entry('veltis-pre-alpha-26.4.1-70bcb7d'),
      manifestAssetUrl: undefined,
      manifestState: 'unavailable',
    }
    await hydrateManifest(target)
    expect(target.manifestState).toBe('unavailable')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('reuses a fresh cached manifest instead of refetching', async () => {
    const tag = 'veltis-pre-alpha-26.4.1-70bcb7d'
    const fetchMock = vi.fn(async () => jsonResponse(manifestForTag(tag)))
    vi.stubGlobal('fetch', fetchMock)

    await hydrateManifest(entry(tag), true)
    expect(fetchMock).toHaveBeenCalledTimes(1)

    const second = entry(tag)
    await hydrateManifest(second, true)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(second.manifestState).toBe('loaded')
    expect(second.manifest?.release.tag).toBe(tag)
  })
})

describe('applyManifest', () => {
  const build = (): BuildInfo => ({
    id: 'veltis-pre-alpha-26.4.1-70bcb7d',
    version: 'stale-version',
    minecraftVersion: '26.4',
    channel: 'pre-alpha',
    publishedAt: '2026-12-18T16:51:15Z',
    commit: '70bcb7d',
    commitHash: '70bcb7d',
    commitMessage: 'build',
    downloadUrl:
      'https://github.com/VeltisMC/Veltis/releases/download/veltis-pre-alpha-26.4.1-70bcb7d/Veltis.26.4.1.pre-alpha.70bcb7d.jar',
    artifact: 'Veltis 26.4.1 pre-alpha 70bcb7d.jar',
    releaseUrl: 'https://github.com/VeltisMC/Veltis/releases/tag/veltis-pre-alpha-26.4.1-70bcb7d',
    javaRequirement: 'Java 25+',
    changes: [],
    isPrerelease: true,
    assets: [
      {
        name: 'Veltis.26.4.1.pre-alpha.70bcb7d.jar',
        url: 'https://github.com/VeltisMC/Veltis/releases/download/veltis-pre-alpha-26.4.1-70bcb7d/Veltis.26.4.1.pre-alpha.70bcb7d.jar',
        size: 858293,
      },
      {
        name: 'manifest.json',
        url: 'https://github.com/VeltisMC/Veltis/releases/download/veltis-pre-alpha-26.4.1-70bcb7d/manifest.json',
        size: 2048,
      },
    ],
  })

  it('fills the facts the manifest proves and never the channel', () => {
    const manifest = fixture as unknown as Manifest
    const enriched = applyManifest(build(), manifest)

    expect(enriched.channel).toBe('pre-alpha')
    expect(enriched.version).toBe('1.0.0-SNAPSHOT')
    expect(enriched.minecraftVersion).toBe('26.4.1')
    expect(enriched.commit).toBe('70bcb7d86a1f3930dec492127f2eb81924ff2f94')
    expect(enriched.commitHash).toBe('70bcb7d')
    expect(enriched.javaRequirement).toBe('Java 25+')
    expect(enriched.sha256).toBe('e50a29d43a084711d95ab9f39e7d0e5bc74cf5f19ae308e4450e5097bf7e90e0')
    expect(enriched.manifest?.schema_version).toBe(1)
  })

  it('merges manifest artifacts into the asset list without dropping files', () => {
    const manifest = JSON.parse(JSON.stringify(fixture)) as Manifest
    manifest.artifacts.push({
      name: 'Veltis Native Runtime (linux-x64)',
      filename: 'linux-x64-abc1234.zip',
      type: 'native-runtime',
      platform: 'linux',
      architecture: 'x64',
      url: 'https://github.com/VeltisMC/Veltis/releases/download/veltis-pre-alpha-26.4.1-70bcb7d/linux-x64-abc1234.zip',
      size: 42,
      sha256: 'b'.repeat(64),
    })

    const enriched = applyManifest(build(), manifest)
    const names = enriched.assets?.map((entry) => entry.name)
    expect(names).toEqual([
      'Veltis.26.4.1.pre-alpha.70bcb7d.jar',
      'manifest.json',
      'linux-x64-abc1234.zip',
    ])
    // The JAR keeps its live size and gains the publisher's checksum.
    expect(enriched.assets?.[0].size).toBe(858293)
    expect(enriched.assets?.[0].sha256).toBe(
      'e50a29d43a084711d95ab9f39e7d0e5bc74cf5f19ae308e4450e5097bf7e90e0',
    )
  })
})

describe('applyHistory and findHistoryEntry', () => {
  const build: BuildInfo = {
    id: 'b',
    version: '1.0.0-SNAPSHOT',
    minecraftVersion: '26.4',
    channel: 'release',
    publishedAt: '2026-10-10T12:00:00Z',
    commit: '3077e84',
    commitHash: '3077e84',
    commitMessage: 'build',
    downloadUrl:
      'https://github.com/VeltisMC/Veltis/releases/download/veltis-release-26.4-3077e84/Veltis.26.4.release.3077e84.jar',
    artifact: 'Veltis 26.4 release 3077e84.jar',
    javaRequirement: 'Java 25+',
    changes: [],
    isPrerelease: false,
  }

  const entry: ReleaseHistoryEntry = {
    id: '1',
    tag: 'veltis-release-26.4-3077e84',
    name: 'Veltis 26.4 release 3077e84',
    url: 'https://github.com/VeltisMC/Veltis/releases/tag/veltis-release-26.4-3077e84',
    publishedAt: '2026-10-10T12:00:00Z',
    prerelease: false,
    description: '',
    assets: [
      {
        name: 'Veltis.26.4.release.3077e84.jar',
        url: 'https://github.com/VeltisMC/Veltis/releases/download/veltis-release-26.4-3077e84/Veltis.26.4.release.3077e84.jar',
        size: 100,
        sha256: 'a'.repeat(64),
      },
    ],
    manifestState: 'unavailable',
  }

  it('matches by release URL and by the tag inside the download URL', () => {
    expect(findHistoryEntry([entry], build)).toBe(entry)
    expect(
      findHistoryEntry([entry], { ...build, releaseUrl: undefined }),
    ).toBe(entry)
    expect(findHistoryEntry([], build)).toBeUndefined()
  })

  it('attaches assets to the matching build and leaves others untouched', () => {
    const stranger: BuildInfo = {
      ...build,
      id: 'x',
      releaseUrl: 'https://github.com/VeltisMC/Veltis/releases/tag/other-release',
      downloadUrl: 'https://github.com/VeltisMC/Veltis/releases/download/other-release/other.jar',
    }
    const [enriched, untouched] = applyHistory([build, stranger], [entry])
    expect(enriched.assets).toEqual(entry.assets)
    expect(untouched).toBe(stranger)
  })

  it('is a no-op when either side is empty', () => {
    expect(applyHistory([build], [])).toEqual([build])
    expect(applyHistory([], [entry])).toEqual([])
  })
})

describe('releaseBodyLines', () => {
  it('strips markers and headings and caps the output', () => {
    const lines = releaseBodyLines(
      '# Changelog\n- First change\n* Second change\n\nThird line\nFourth\nFifth\nSixth',
      3,
    )
    expect(lines).toEqual(['First change', 'Second change', 'Third line'])
  })
})

describe('ARTIFACT_PATTERN', () => {
  it('accepts only the published channel spellings', () => {
    expect(ARTIFACT_PATTERN.test('Veltis.26.4.release.3077e84.jar')).toBe(true)
    expect(ARTIFACT_PATTERN.test('Veltis.26.4.stable.3077e84.jar')).toBe(true)
    expect(ARTIFACT_PATTERN.test('Veltis.26.4.canary.3077e84.jar')).toBe(false)
    expect(ARTIFACT_PATTERN.test('some-other-file.jar')).toBe(false)
  })
})
