/**
 * The schema rules for the Veltis release manifest (schema_version 1),
 * mirroring the `validate` mode of `.github/scripts/generate-release-manifest.sh`
 * in the `VeltisMC/Veltis` repository. The shell script gates publication; this
 * gate protects display: a manifest that fails any rule here is never shown,
 * never merged into a build, and never used to fill a missing field.
 *
 * The two implementations must agree rule for rule. When the shell script
 * gains a rule, this file gains the same one in the same place.
 */

/** The only schema version this validator understands. */
export const MANIFEST_SCHEMA_VERSION = 1

/** The only repository whose URLs a manifest may carry. */
export const MANIFEST_REPOSITORY_URL = 'https://github.com/VeltisMC/Veltis'

/** Mirrors `SUPPORTED_CHANNELS` in the shell script. */
const CHANNEL_RE = /^(pre-alpha|alpha|beta|release)$/
const CHANNEL_LIST = 'pre-alpha|alpha|beta|release'
/** Mirrors `ARTIFACT_TYPES` in the shell script. */
const ARTIFACT_TYPES = ['server', 'native-runtime', 'metadata'] as const
const ARTIFACT_TYPE_LIST = 'server|native-runtime|metadata'

const TAG_RE = /^veltis-(pre-alpha|alpha|beta|release)-.+-[0-9a-f]{7}$/
const FULL_SHA_RE = /^[0-9a-f]{40}$/
const SHORT_SHA_RE = /^[0-9a-f]{7}$/
const SHA256_RE = /^[0-9a-f]{64}$/
const ASSET_NAME_RE = /^[A-Za-z0-9_+@.-]+$/
const MINECRAFT_VERSION_RE = /^[0-9]+(\.[0-9]+)*$/
const GRADLE_VERSION_RE = /^[0-9]+\.[0-9]+/
const ISO_UTC_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** jq's `type == "number" and . == floor and . >= min and . <= max`. */
function isIntegerBetween(value: unknown, min: number, max: number): boolean {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max
}

/** jq's `fromdateiso8601` accepts `YYYY-MM-DDThh:mm:ssZ` on a real date. */
function isIsoUtc(value: unknown): value is string {
  return (
    typeof value === 'string' && ISO_UTC_RE.test(value) && !Number.isNaN(Date.parse(value))
  )
}

/**
 * Every schema violation in `value`, in schema order. An empty array means the
 * manifest is safe to render. `repositoryUrl` defaults to the one repository
 * the release pipeline publishes to, so a manifest pointing anywhere else is
 * rejected even if everything else about it is well formed.
 */
export function validateManifest(
  value: unknown,
  repositoryUrl: string = MANIFEST_REPOSITORY_URL,
): string[] {
  if (!isPlainObject(value)) return ['top level must be a JSON object']
  const m = value
  const errors: string[] = []

  if (m.schema_version !== MANIFEST_SCHEMA_VERSION || !Number.isInteger(m.schema_version)) {
    errors.push('schema_version must be the integer 1')
  }
  if (m.project !== 'Veltis') {
    errors.push('project must be "Veltis"')
  }

  const release = isPlainObject(m.release) ? m.release : undefined
  const channel = typeof release?.channel === 'string' ? release.channel : ''
  const tag = typeof release?.tag === 'string' ? release.tag : ''
  const releaseName = typeof release?.name === 'string' ? release.name : ''

  if (!isPlainObject(m.release)) {
    errors.push('release must be an object')
  }
  if (!CHANNEL_RE.test(channel)) {
    errors.push(`release.channel must be one of ${CHANNEL_LIST}`)
  }
  if (typeof release?.version !== 'string' || release.version.length === 0) {
    errors.push('release.version must be a non-empty string')
  }
  if (!TAG_RE.test(tag)) {
    errors.push('release.tag must be veltis-<channel>-<minecraft>-<sha7>')
  }
  if (releaseName.length === 0) {
    errors.push('release.name must be a non-empty string')
  }
  if (!isIsoUtc(release?.published_at)) {
    errors.push('release.published_at must be an ISO-8601 UTC timestamp')
  }
  if (
    typeof release?.prerelease !== 'boolean' ||
    release.prerelease !== (channel !== 'release')
  ) {
    errors.push('release.prerelease must be true for every channel except release')
  }

  const commit = isPlainObject(release?.commit) ? release.commit : undefined
  const sha = typeof commit?.sha === 'string' ? commit.sha : ''
  const shortSha = typeof commit?.short_sha === 'string' ? commit.short_sha : ''
  if (!FULL_SHA_RE.test(sha)) {
    errors.push('release.commit.sha must be a full 40-character lowercase SHA')
  }
  if (!SHORT_SHA_RE.test(shortSha) || shortSha !== sha.slice(0, 7)) {
    errors.push('release.commit.short_sha must be the first 7 characters of release.commit.sha')
  }

  const minecraft = isPlainObject(m.minecraft) ? m.minecraft : undefined
  const minecraftVersion = typeof minecraft?.version === 'string' ? minecraft.version : ''
  if (!MINECRAFT_VERSION_RE.test(minecraftVersion)) {
    errors.push('minecraft.version must be a dotted numeric version')
  }

  const runtime = isPlainObject(m.runtime) ? m.runtime : undefined
  const java = isPlainObject(runtime?.java) ? runtime.java : undefined
  const minimum = java?.minimum_version
  const recommended = java?.recommended_version
  const maximum = java?.maximum_version
  if (!isIntegerBetween(minimum, 8, 99)) {
    errors.push('runtime.java.minimum_version must be an integer in 8..99')
  }
  if (!isIntegerBetween(recommended, 8, 99)) {
    errors.push('runtime.java.recommended_version must be an integer in 8..99')
  }
  if (!(typeof recommended === 'number' && typeof minimum === 'number' && recommended >= minimum)) {
    errors.push('runtime.java.recommended_version must be >= minimum_version')
  }
  // Absent is expressed as null in the schema. The shell script's `// null`
  // would also accept a falsy non-null here; this gate is deliberately
  // stricter and treats only null/undefined as "no upper bound", because an
  // unverified maximum must never be displayed.
  const maximumOk =
    maximum === null ||
    maximum === undefined ||
    (typeof maximum === 'number' &&
      isIntegerBetween(maximum, 8, 99) &&
      typeof minimum === 'number' &&
      maximum >= minimum)
  if (!maximumOk) {
    errors.push('runtime.java.maximum_version must be null or an integer >= minimum_version')
  }
  if (typeof java?.vendor !== 'string' || java.vendor.length === 0) {
    errors.push('runtime.java.vendor must be a non-empty string')
  }

  const build = isPlainObject(m.build) ? m.build : undefined
  if (typeof build?.gradle_version !== 'string' || !GRADLE_VERSION_RE.test(build.gradle_version)) {
    errors.push('build.gradle_version must look like 9.5.1')
  }
  if (typeof build?.build_jdk !== 'string' || build.build_jdk.length === 0) {
    errors.push('build.build_jdk must be a non-empty string')
  }
  if (typeof build?.platform !== 'string' || build.platform.length === 0) {
    errors.push('build.platform must be a non-empty string')
  }
  const buildNumber = build?.build_number
  if (typeof buildNumber !== 'string' && typeof buildNumber !== 'number') {
    errors.push('build.build_number must be a string or a number')
  }

  const artifacts = Array.isArray(m.artifacts) ? m.artifacts : null
  if (!artifacts || artifacts.length < 1) {
    errors.push('artifacts must be a non-empty array')
  }
  const list: unknown[] = artifacts ?? []
  const serverCount = list.filter(
    (entry) => isPlainObject(entry) && entry.type === 'server',
  ).length
  if (serverCount !== 1) {
    errors.push('artifacts must contain exactly one entry of type "server"')
  }
  const filenames = list.map((entry) =>
    isPlainObject(entry) ? JSON.stringify(entry.filename) : JSON.stringify(entry),
  )
  if (new Set(filenames).size !== filenames.length) {
    errors.push('artifact filenames must be unique')
  }

  let malformedArtifact = false
  for (const entry of list) {
    const artifact = isPlainObject(entry) ? entry : null
    const ok =
      artifact !== null &&
      typeof artifact.name === 'string' &&
      artifact.name.length > 0 &&
      typeof artifact.filename === 'string' &&
      ASSET_NAME_RE.test(artifact.filename) &&
      typeof artifact.type === 'string' &&
      (ARTIFACT_TYPES as readonly string[]).includes(artifact.type) &&
      typeof artifact.platform === 'string' &&
      artifact.platform.length > 0 &&
      typeof artifact.architecture === 'string' &&
      artifact.architecture.length > 0 &&
      typeof artifact.url === 'string' &&
      typeof artifact.size === 'number' &&
      Number.isInteger(artifact.size) &&
      artifact.size >= 0 &&
      typeof artifact.sha256 === 'string' &&
      SHA256_RE.test(artifact.sha256)
    if (!ok) {
      malformedArtifact = true
      break
    }
  }
  if (malformedArtifact) {
    errors.push(
      `every artifact needs name, filename, type (${ARTIFACT_TYPE_LIST}), platform, architecture, https URL, non-negative integer size and a SHA-256`,
    )
  }

  const artifactUrls = list
    .map((entry) => (isPlainObject(entry) && typeof entry.url === 'string' ? entry.url : null))
    .filter((url): url is string => url !== null)
  if (artifactUrls.length !== list.length || !artifactUrls.every((url) => url.startsWith('https://'))) {
    errors.push('every artifact URL must use HTTPS')
  }
  const expectedPrefix = `${repositoryUrl}/releases/download/${tag}/`
  if (
    artifactUrls.length !== list.length ||
    !list.every(
      (entry, index) =>
        isPlainObject(entry) &&
        typeof entry.filename === 'string' &&
        artifactUrls[index] === `${expectedPrefix}${entry.filename}`,
    )
  ) {
    errors.push(
      `every artifact URL must be ${repositoryUrl}/releases/download/<tag>/<filename>`,
    )
  }
  const serverArtifacts = list.filter(
    (entry): entry is Record<string, unknown> => isPlainObject(entry) && entry.type === 'server',
  )
  if (!serverArtifacts.every((entry) => typeof entry.size === 'number' && entry.size > 0)) {
    errors.push('the server artifact must be non-empty')
  }

  const source = isPlainObject(m.source) ? m.source : undefined
  if (source?.repository !== repositoryUrl) {
    errors.push(`source.repository must be ${repositoryUrl}`)
  }
  if (source?.release_url !== `${repositoryUrl}/releases/tag/${tag}`) {
    errors.push(`source.release_url must be ${repositoryUrl}/releases/tag/<tag>`)
  }

  return errors
}

/** True when `value` is a manifest this validator accepts. */
export function isValidManifest(value: unknown): boolean {
  return validateManifest(value).length === 0
}
