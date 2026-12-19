import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import process from 'node:process'
import { isValidManifest, validateManifest } from './manifestSchema'

/**
 * The fixture is a real manifest produced by the publisher's own
 * `.github/scripts/generate-release-manifest.sh generate` and accepted by its
 * `validate` mode, so this suite starts from the document CI actually uploads
 * and then breaks it one rule at a time.
 */
const fixturePath = resolve(
  process.cwd(),
  'src',
  'services',
  'fixtures',
  'manifest.valid.json',
)
const valid = JSON.parse(readFileSync(fixturePath, 'utf8')) as Record<string, unknown>

function clone(): Record<string, unknown> {
  return JSON.parse(JSON.stringify(valid)) as Record<string, unknown>
}

function obj(value: unknown): Record<string, unknown> {
  return value as Record<string, unknown>
}

/** Applies a mutation and returns the resulting violations. */
function broken(mutate: (doc: Record<string, unknown>) => void): string[] {
  const doc = clone()
  mutate(doc)
  return validateManifest(doc)
}

describe('the manifest the publisher ships', () => {
  it('passes every schema rule unchanged', () => {
    expect(validateManifest(valid)).toEqual([])
    expect(isValidManifest(valid)).toBe(true)
  })

  it('is rejected when a different repository is required', () => {
    const errors = validateManifest(valid, 'https://github.com/someone/else')
    expect(errors.length).toBeGreaterThan(0)
    expect(errors).toContain(
      'source.repository must be https://github.com/someone/else',
    )
  })

  it('rejects non-object top levels without throwing', () => {
    for (const value of [null, 'text', 42, [], [valid]]) {
      expect(() => validateManifest(value)).not.toThrow()
      expect(validateManifest(value)).toEqual(['top level must be a JSON object'])
    }
  })
})

describe('top-level rules', () => {
  it('requires schema_version to be the integer 1', () => {
    expect(broken((d) => (d.schema_version = 2))).toContain(
      'schema_version must be the integer 1',
    )
    expect(broken((d) => (d.schema_version = '1'))).toContain(
      'schema_version must be the integer 1',
    )
    expect(broken((d) => delete d.schema_version)).toContain(
      'schema_version must be the integer 1',
    )
  })

  it('requires the project to be Veltis', () => {
    expect(broken((d) => (d.project = 'Impostor'))).toContain('project must be "Veltis"')
  })
})

describe('release rules', () => {
  it('requires release to be an object', () => {
    expect(broken((d) => (d.release = null))).toContain('release must be an object')
    expect(broken((d) => (d.release = 'tag'))).toContain('release must be an object')
  })

  it('accepts only the published channels', () => {
    const errors = broken((d) => (obj(d.release).channel = 'canary'))
    expect(errors).toContain('release.channel must be one of pre-alpha|alpha|beta|release')
  })

  it('requires a tag shaped like veltis-<channel>-<minecraft>-<sha7>', () => {
    expect(broken((d) => (obj(d.release).tag = 'v1.0.0'))).toContain(
      'release.tag must be veltis-<channel>-<minecraft>-<sha7>',
    )
    expect(broken((d) => (obj(d.release).tag = 'veltis-canary-26.4-aaaaaaa'))).toContain(
      'release.tag must be veltis-<channel>-<minecraft>-<sha7>',
    )
  })

  it('requires a non-empty version and name', () => {
    expect(broken((d) => (obj(d.release).version = ''))).toContain(
      'release.version must be a non-empty string',
    )
    expect(broken((d) => (obj(d.release).name = ''))).toContain(
      'release.name must be a non-empty string',
    )
  })

  it('requires an ISO-8601 UTC publication time', () => {
    expect(broken((d) => (obj(d.release).published_at = 'yesterday'))).toContain(
      'release.published_at must be an ISO-8601 UTC timestamp',
    )
    expect(broken((d) => (obj(d.release).published_at = '2026-13-45T99:99:99Z'))).toContain(
      'release.published_at must be an ISO-8601 UTC timestamp',
    )
  })

  it('requires prerelease to be true for every channel except release', () => {
    expect(broken((d) => (obj(d.release).prerelease = false))).toContain(
      'release.prerelease must be true for every channel except release',
    )
    expect(broken((d) => delete obj(d.release).prerelease)).toContain(
      'release.prerelease must be true for every channel except release',
    )
  })

  it('requires a full SHA whose short form matches it', () => {
    expect(broken((d) => (obj(obj(d.release).commit).sha = 'abc'))).toContain(
      'release.commit.sha must be a full 40-character lowercase SHA',
    )
    expect(broken((d) => (obj(obj(d.release).commit).short_sha = 'aaaaaaa'))).toContain(
      'release.commit.short_sha must be the first 7 characters of release.commit.sha',
    )
    expect(broken((d) => delete obj(d.release).commit)).toContain(
      'release.commit.sha must be a full 40-character lowercase SHA',
    )
  })
})

describe('minecraft and runtime rules', () => {
  it('requires a dotted numeric Minecraft version', () => {
    expect(broken((d) => (obj(d.minecraft).version = 'latest'))).toContain(
      'minecraft.version must be a dotted numeric version',
    )
  })

  it('requires integer Java versions inside 8..99', () => {
    expect(broken((d) => (obj(obj(d.runtime).java).minimum_version = 7))).toContain(
      'runtime.java.minimum_version must be an integer in 8..99',
    )
    expect(broken((d) => (obj(obj(d.runtime).java).minimum_version = 100))).toContain(
      'runtime.java.minimum_version must be an integer in 8..99',
    )
    expect(broken((d) => (obj(obj(d.runtime).java).recommended_version = '26'))).toContain(
      'runtime.java.recommended_version must be an integer in 8..99',
    )
  })

  it('requires the recommended version to be at least the minimum', () => {
    expect(broken((d) => (obj(obj(d.runtime).java).recommended_version = 24))).toContain(
      'runtime.java.recommended_version must be >= minimum_version',
    )
  })

  it('requires maximum_version to be null or an integer above the minimum', () => {
    expect(broken((d) => (obj(obj(d.runtime).java).maximum_version = 20))).toContain(
      'runtime.java.maximum_version must be null or an integer >= minimum_version',
    )
    expect(broken((d) => (obj(obj(d.runtime).java).maximum_version = '26'))).toContain(
      'runtime.java.maximum_version must be null or an integer >= minimum_version',
    )
    // An upper bound at or above the minimum is allowed by the schema…
    expect(
      broken((d) => (obj(obj(d.runtime).java).maximum_version = 99)),
    ).not.toContain('runtime.java.maximum_version must be null or an integer >= minimum_version')
  })

  it('requires a non-empty vendor string', () => {
    expect(broken((d) => (obj(obj(d.runtime).java).vendor = ''))).toContain(
      'runtime.java.vendor must be a non-empty string',
    )
  })
})

describe('build rules', () => {
  it('requires a Gradle-looking version, a JDK, a platform and a build number', () => {
    expect(broken((d) => (obj(d.build).gradle_version = 'dev'))).toContain(
      'build.gradle_version must look like 9.5.1',
    )
    expect(broken((d) => (obj(d.build).build_jdk = ''))).toContain(
      'build.build_jdk must be a non-empty string',
    )
    expect(broken((d) => (obj(d.build).platform = ''))).toContain(
      'build.platform must be a non-empty string',
    )
    expect(broken((d) => delete obj(d.build).build_number)).toContain(
      'build.build_number must be a string or a number',
    )
  })
})

describe('artifact rules', () => {
  it('requires a non-empty array with exactly one server artifact', () => {
    expect(broken((d) => (d.artifacts = []))).toContain(
      'artifacts must be a non-empty array',
    )
    expect(broken((d) => (d.artifacts = 'one'))).toContain(
      'artifacts must be a non-empty array',
    )
    expect(broken((d) => (obj((d.artifacts as unknown[])[0]).type = 'metadata'))).toContain(
      'artifacts must contain exactly one entry of type "server"',
    )
    expect(
      broken((d) => {
        const list = d.artifacts as Record<string, unknown>[]
        list.push({ ...list[0] })
      }),
    ).toContain('artifacts must contain exactly one entry of type "server"')
  })

  it('requires unique filenames', () => {
    const errors = broken((d) => {
      const list = d.artifacts as Record<string, unknown>[]
      list.push({ ...list[0], type: 'metadata' })
    })
    expect(errors).toContain('artifact filenames must be unique')
  })

  it('requires well-formed artifact fields', () => {
    expect(
      broken((d) => {
        const list = d.artifacts as Record<string, unknown>[]
        list[0].size = -1
      }),
    ).toContain(
      'every artifact needs name, filename, type (server|native-runtime|metadata), platform, architecture, https URL, non-negative integer size and a SHA-256',
    )
    expect(
      broken((d) => {
        const list = d.artifacts as Record<string, unknown>[]
        list[0].sha256 = 'NOT-A-DIGEST'
      }),
    ).toContain(
      'every artifact needs name, filename, type (server|native-runtime|metadata), platform, architecture, https URL, non-negative integer size and a SHA-256',
    )
    expect(
      broken((d) => {
        const list = d.artifacts as Record<string, unknown>[]
        list[0].type = 'executable'
      }),
    ).toContain(
      'every artifact needs name, filename, type (server|native-runtime|metadata), platform, architecture, https URL, non-negative integer size and a SHA-256',
    )
  })

  it('requires HTTPS URLs inside this repository', () => {
    expect(
      broken((d) => {
        const list = d.artifacts as Record<string, unknown>[]
        list[0].url = String(list[0].url).replace('https://', 'http://')
      }),
    ).toContain('every artifact URL must use HTTPS')

    expect(
      broken((d) => {
        const list = d.artifacts as Record<string, unknown>[]
        list[0].url = 'https://github.com/evil/repo/releases/download/tag/file.jar'
      }),
    ).toContain(
      'every artifact URL must be https://github.com/VeltisMC/Veltis/releases/download/<tag>/<filename>',
    )
  })

  it('requires the server artifact to be non-empty', () => {
    expect(
      broken((d) => {
        const list = d.artifacts as Record<string, unknown>[]
        list[0].size = 0
      }),
    ).toContain('the server artifact must be non-empty')
  })
})

describe('source rules', () => {
  it('requires the repository and release URLs to match the tag', () => {
    expect(broken((d) => (obj(d.source).repository = 'https://github.com/other/repo'))).toContain(
      'source.repository must be https://github.com/VeltisMC/Veltis',
    )
    expect(broken((d) => (obj(d.source).release_url = 'https://example.com'))).toContain(
      'source.release_url must be https://github.com/VeltisMC/Veltis/releases/tag/<tag>',
    )
  })
})

describe('robustness against unexpected shapes', () => {
  it('reports violations instead of throwing on deeply wrong documents', () => {
    const shapes: unknown[] = [
      { release: 'nope', minecraft: 3, runtime: [], build: true, artifacts: {}, source: 7 },
      { ...clone(), runtime: { java: { minimum_version: null } } },
      { ...clone(), artifacts: [null, undefined] },
    ]
    for (const shape of shapes) {
      expect(() => validateManifest(shape)).not.toThrow()
      expect(validateManifest(shape).length).toBeGreaterThan(0)
    }
  })
})
