import { afterEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import process from 'node:process'
import { fetchReleases } from './github'

function okResponse(json: unknown): Response {
  return { ok: true, status: 200, json: async () => json } as unknown as Response
}

function notFound(): Response {
  return { ok: false, status: 404 } as unknown as Response
}

const stableFile = {
  channel: 'stable',
  latest: {
    channel: 'stable',
    version: '1.0.0-SNAPSHOT',
    minecraftVersion: '26.4',
    commit: '3077e845f1cc04d4d7c9466406b4d76f3df12810',
    shortCommit: '3077e84',
    artifact: 'Veltis 26.4 stable 3077e84.jar',
    assetName: 'Veltis.26.4.stable.3077e84.jar',
    distributionArtifact: 'veltis.jar',
    downloadUrl:
      'https://github.com/VeltisMC/Veltis/releases/download/veltis-stable-26.4-3077e84/Veltis.26.4.stable.3077e84.jar',
    releaseUrl: 'https://github.com/VeltisMC/Veltis/releases/tag/veltis-stable-26.4-3077e84',
    publishedAt: '2026-10-10T12:00:00Z',
    size: 100,
    minimumJavaVersion: 25,
    sha256: 'a'.repeat(64),
  },
  history: [],
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('fetchReleases metadata path', () => {
  it('displays the canonical spaced artifact name, never the dotted assetName', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input)
        return url.endsWith('/stable.json') ? okResponse(stableFile) : notFound()
      }),
    )
    const result = await fetchReleases()
    const builds = result.versions['26.4']?.builds ?? []
    expect(builds).toHaveLength(1)
    expect(builds[0].artifact).toBe('Veltis 26.4 stable 3077e84.jar')
    expect(builds[0].artifact).not.toContain('.stable.')
    expect(builds[0].channel).toBe('stable')
    expect(builds[0].sha256).toBe('a'.repeat(64))
    expect(result.versions['26.4']?.latestRelease?.commitHash).toBe('3077e84')
  })

  it('rejects a metadata file whose checksum is malformed', async () => {
    const badChecksum = {
      ...stableFile,
      latest: { ...stableFile.latest, sha256: 'not-a-digest' },
    }
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input)
        return url.endsWith('/stable.json') ? okResponse(badChecksum) : notFound()
      }),
    )
    const result = await fetchReleases()
    const withBuilds = Object.values(result.versions).some((v) => v.builds.length > 0)
    expect(withBuilds).toBe(false)
  })

  it('rejects a metadata file whose channel is not supported', async () => {
    const badNightly = {
      ...stableFile,
      channel: 'nightly',
      latest: { ...stableFile.latest, channel: 'nightly' },
    } as unknown as typeof stableFile
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input)
        return url.endsWith('/stable.json') ? okResponse(badNightly) : notFound()
      }),
    )
    const result = await fetchReleases()
    const withBuilds = Object.values(result.versions).some((v) => v.builds.length > 0)
    expect(withBuilds).toBe(false)
  })
})

describe('fetchReleases GitHub fallback', () => {
  it('does not expose a release page as a download when its JAR asset is missing', async () => {
    const releases = [
      {
        id: 4,
        tag_name: 'veltis-pre-alpha-26.4-ddddddd',
        name: 'Veltis 26.4 pre-alpha ddddddd',
        body: '',
        prerelease: true,
        draft: false,
        published_at: '2026-10-10T15:00:00Z',
        html_url: 'https://github.com/VeltisMC/Veltis/releases/tag/veltis-pre-alpha-26.4-ddddddd',
        assets: [],
      },
    ]
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input)
        if (url.startsWith('https://api.github.com/')) return okResponse(releases)
        return notFound()
      }),
    )

    const result = await fetchReleases()
    expect(result.versions['26.4']?.builds).toEqual([])
  })

  it('never infers a channel that a release does not encode', async () => {
    const releases = [
      {
        id: 1,
        tag_name: 'veltis-something-26.4-aaaaaaa',
        name: 'Veltis 26.4 something aaaaaaa',
        body: '',
        prerelease: true,
        draft: false,
        published_at: '2026-10-10T12:00:00Z',
        html_url: 'https://github.com/VeltisMC/Veltis/releases/tag/x',
        assets: [
          {
            id: 1,
            name: 'Veltis.26.4.something.aaaaaaa.jar',
            browser_download_url:
              'https://github.com/VeltisMC/Veltis/releases/download/x/Veltis.26.4.something.aaaaaaa.jar',
            size: 1,
            created_at: '2026-10-10T12:00:00Z',
          },
        ],
      },
      {
        id: 2,
        tag_name: 'veltis-nightly-26.4-bbbbbbb',
        name: 'Veltis 26.4 nightly bbbbbbb',
        body: '',
        prerelease: true,
        draft: false,
        published_at: '2026-10-10T13:00:00Z',
        html_url: 'https://github.com/VeltisMC/Veltis/releases/tag/n',
        assets: [
          {
            id: 2,
            name: 'Veltis.26.4.nightly.bbbbbbb.jar',
            browser_download_url:
              'https://github.com/VeltisMC/Veltis/releases/download/n/Veltis.26.4.nightly.bbbbbbb.jar',
            size: 1,
            created_at: '2026-10-10T13:00:00Z',
          },
        ],
      },
      {
        id: 3,
        tag_name: 'veltis-pre-alpha-26.4-ccccccc',
        name: 'Veltis 26.4 pre-alpha ccccccc',
        body: '',
        prerelease: true,
        draft: false,
        published_at: '2026-10-10T14:00:00Z',
        html_url: 'https://github.com/VeltisMC/Veltis/releases/tag/p',
        assets: [
          {
            id: 3,
            name: 'Veltis.26.4.pre-alpha.ccccccc.jar',
            browser_download_url:
              'https://github.com/VeltisMC/Veltis/releases/download/p/Veltis.26.4.pre-alpha.ccccccc.jar',
            size: 1,
            created_at: '2026-10-10T14:00:00Z',
            digest: `sha256:${'c'.repeat(64)}`,
          },
        ],
      },
    ]
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input)
        if (url.startsWith('https://api.github.com/')) return okResponse(releases)
        return notFound()
      }),
    )
    const result = await fetchReleases()
    const builds = result.versions['26.4']?.builds ?? []
    // Neither the unknown "something" build (prerelease, but no supported
    // channel in the name) nor the retired nightly build is offered; only the
    // explicitly-encoded pre-alpha release survives.
    expect(builds).toHaveLength(1)
    expect(builds[0].channel).toBe('pre-alpha')
    // GitHub publishes the asset digest as `sha256:<hex>`; only the hex is kept.
    expect(builds[0].sha256).toBe('c'.repeat(64))
  })
})

describe('fetchReleases history integration', () => {
  const jarAsset = {
    id: 1,
    name: 'Veltis.26.4.stable.3077e84.jar',
    browser_download_url:
      'https://github.com/VeltisMC/Veltis/releases/download/veltis-stable-26.4-3077e84/Veltis.26.4.stable.3077e84.jar',
    size: 100,
    created_at: '2026-10-10T12:00:00Z',
    digest: `sha256:${'a'.repeat(64)}`,
  }

  it('returns the full release history and attaches assets to channel-file builds', async () => {
    const releases = [
      {
        id: 10,
        tag_name: 'veltis-stable-26.4-3077e84',
        name: 'Veltis 26.4 stable 3077e84',
        body: 'A build.',
        prerelease: false,
        draft: false,
        published_at: '2026-10-10T12:00:00Z',
        html_url: 'https://github.com/VeltisMC/Veltis/releases/tag/veltis-stable-26.4-3077e84',
        assets: [
          jarAsset,
          {
            id: 2,
            name: 'manifest.json',
            browser_download_url:
              'https://github.com/VeltisMC/Veltis/releases/download/veltis-stable-26.4-3077e84/manifest.json',
            size: 2048,
            created_at: '2026-10-10T12:00:00Z',
            digest: null,
          },
        ],
      },
      {
        // A release with no downloadable build: it belongs in the history,
        // with its unknown facts left unknown.
        id: 9,
        tag_name: 'resource-test',
        name: '',
        body: '',
        prerelease: false,
        draft: false,
        published_at: '2026-10-09T12:00:00Z',
        html_url: 'https://github.com/VeltisMC/Veltis/releases/tag/resource-test',
        assets: [],
      },
      {
        // Drafts are never shown, on any page.
        id: 8,
        tag_name: 'draft-release',
        name: 'Draft',
        body: '',
        prerelease: false,
        draft: true,
        published_at: '2026-10-11T12:00:00Z',
        html_url: 'https://github.com/VeltisMC/Veltis/releases/tag/draft-release',
        assets: [],
      },
    ]
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input)
        if (url.endsWith('/stable.json')) return okResponse(stableFile)
        if (url.startsWith('/api/releases')) return okResponse(releases)
        // The manifest for this legacy tag would fail the schema (its tag
        // predates the manifest pipeline), so the hydration is refused.
        if (url.startsWith('/api/manifest')) return notFound()
        return notFound()
      }),
    )

    const result = await fetchReleases()
    expect(result.history.map((entry) => entry.tag)).toEqual([
      'veltis-stable-26.4-3077e84',
      'resource-test',
    ])

    const junk = result.history[1]
    expect(junk.channel).toBeUndefined()
    expect(junk.minecraftVersion).toBeUndefined()
    expect(junk.manifestState).toBe('unavailable')

    const build = result.versions['26.4']?.builds?.[0]
    expect(build).toBeDefined()
    // The build carries every file the release published, not only the JAR…
    expect(build?.assets?.map((entry) => entry.name)).toEqual([
      'Veltis.26.4.stable.3077e84.jar',
      'manifest.json',
    ])
    // …and the channel file's own checksum is untouched.
    expect(build?.sha256).toBe('a'.repeat(64))
    expect(result.sourceNote).toBe('Showing published Veltis release metadata.')
  })

  it('hydrates a published manifest onto the matching build', async () => {
    const tag = 'veltis-pre-alpha-26.4.1-70bcb7d'
    const manifest = JSON.parse(
      readFileSync(
        resolve(process.cwd(), 'src', 'services', 'fixtures', 'manifest.valid.json'),
        'utf8',
      ),
    ) as Record<string, unknown>
    const releases = [
      {
        id: 11,
        tag_name: tag,
        name: 'Veltis 26.4.1 pre-alpha 70bcb7d',
        body: 'Build with a manifest.',
        prerelease: true,
        draft: false,
        published_at: '2026-12-18T16:51:15Z',
        html_url: `https://github.com/VeltisMC/Veltis/releases/tag/${tag}`,
        assets: [
          {
            id: 1,
            name: 'Veltis.26.4.1.pre-alpha.70bcb7d.jar',
            browser_download_url: `https://github.com/VeltisMC/Veltis/releases/download/${tag}/Veltis.26.4.1.pre-alpha.70bcb7d.jar`,
            size: 858293,
            created_at: '2026-12-18T16:51:15Z',
            digest: `sha256:${'e'.repeat(64)}`,
          },
          {
            id: 2,
            name: 'manifest.json',
            browser_download_url: `https://github.com/VeltisMC/Veltis/releases/download/${tag}/manifest.json`,
            size: 2048,
            created_at: '2026-12-18T16:51:15Z',
            digest: null,
          },
        ],
      },
    ]
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input)
        if (url.startsWith('/api/manifest')) return okResponse(manifest)
        if (url.startsWith('/api/releases')) return okResponse(releases)
        if (url.startsWith('https://api.github.com/')) return okResponse(releases)
        return notFound()
      }),
    )

    const result = await fetchReleases()
    const build = result.versions['26.4.1']?.builds?.[0]
    expect(build).toBeDefined()
    expect(build?.manifest?.schema_version).toBe(1)
    // The full commit SHA and the Minecraft version come from the manifest;
    // the GitHub-only fallback would have had only the short id.
    expect(build?.commit).toBe('70bcb7d86a1f3930dec492127f2eb81924ff2f94')
    expect(build?.minecraftVersion).toBe('26.4.1')
    expect(build?.channel).toBe('pre-alpha')
    expect(result.history[0].manifestState).toBe('loaded')
  })
})