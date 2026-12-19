import type {
  BuildInfo,
  ChannelRelease,
  ChannelReleaseFile,
  GitHubRelease,
  ReleaseChannel,
  ReleaseHistoryEntry,
  VersionReleases,
} from '../types/release'
import { siteConfig } from '../config/site'
import {
  RELEASE_CHANNEL_IDS,
  canonicalChannel,
  isReleaseChannel,
} from '../config/channels'
import { githubAssetName } from './releaseValidation'
import {
  ARTIFACT_PATTERN,
  TAG_PATTERN,
  applyHistory,
  buildHistory,
  digestSha256,
  hydrateManifests,
  loadGitHubReleases,
  type ReleaseLoadFailure,
} from './releaseCatalog'

const CHANNELS: readonly ReleaseChannel[] = RELEASE_CHANNEL_IDS

export interface ReleaseFetchResult {
  versions: Record<string, VersionReleases>
  /**
   * Every non-draft GitHub release, newest first — including releases that
   * publish no downloadable build. Entries carry only facts the release itself
   * states; everything else stays undefined and renders as unavailable.
   */
  history: ReleaseHistoryEntry[]
  isLiveGitHubData: boolean
  sourceNote: string
}

export interface FetchReleasesOptions {
  /**
   * Use the release cache: a fresh value is served without refetching, and a
   * network failure falls back to the last known good catalog (with a source
   * note that says so). Defaults to false so every caller that does not opt in
   * gets a plain network fetch; the pages pass true.
   */
  cache?: boolean
}

function commitUrl(commit: string): string {
  return `https://github.com/${siteConfig.githubRepo}/commit/${commit}`
}

/** Turns one channel-metadata entry into the shape the download UI renders. */
function fromChannelRelease(release: ChannelRelease): BuildInfo {
  const short = release.shortCommit || release.commit.slice(0, 7)
  // The canonical human filename is `artifact` — the spaced
  // `Veltis <Minecraft> <Channel> <sha>.jar` the release is titled with. That is
  // what the button shows and what a person copies into a command line.
  // `assetName` is the same file as GitHub stores it (spaces folded to dots)
  // and is validated elsewhere, but it is never presented as the artifact name.
  const artifact = release.artifact
  return {
    id: release.commit || release.artifact,
    version: release.version,
    minecraftVersion: release.minecraftVersion,
    channel: release.channel,
    publishedAt: release.publishedAt,
    commit: release.commit,
    commitHash: short,
    commitUrl: release.commit ? commitUrl(release.commit) : release.releaseUrl,
    commitMessage: `Veltis ${release.minecraftVersion} ${release.channel} build`,
    downloadUrl: release.downloadUrl,
    artifact,
    releaseUrl: release.releaseUrl,
    size: release.size,
    sha256: release.sha256,
    javaRequirement:
      typeof release.minimumJavaVersion === 'number'
        ? `Java ${release.minimumJavaVersion}+`
        : siteConfig.javaRequirement,
    changes: [],
    isPrerelease: canonicalChannel(release.channel) !== 'release',
  }
}

/**
 * Validates one channel metadata file before any of it is trusted. The website
 * workflow validates the payload on arrival; this validates it again at read
 * time, because a hand-edited or corrupted file must fall back rather than
 * render a download button pointing somewhere wrong.
 */
function isValidChannelRelease(value: unknown): value is ChannelRelease {
  if (typeof value !== 'object' || value === null) return false
  const r = value as Record<string, unknown>
  if (
    !(
      isReleaseChannel(r.channel) &&
      typeof r.version === 'string' && r.version.length > 0 &&
      typeof r.minecraftVersion === 'string' && r.minecraftVersion.length > 0 &&
      typeof r.commit === 'string' && /^[0-9a-f]{40}$/.test(r.commit) &&
      typeof r.shortCommit === 'string' && r.shortCommit === r.commit.slice(0, 7) &&
      typeof r.artifact === 'string' && r.artifact.length > 0 &&
      r.distributionArtifact === 'veltis.jar' &&
      typeof r.downloadUrl === 'string' && /^https:\/\//.test(r.downloadUrl) &&
      typeof r.publishedAt === 'string' && r.publishedAt.length > 0
    )
  ) {
    return false
  }
  // The stored entry may carry assetName; when it does it must be the GitHub
  // form of `artifact`. This keeps a hand-edited file from mixing the two.
  if (r.assetName !== undefined) {
    if (typeof r.assetName !== 'string' || r.assetName.length === 0) return false
    if (r.assetName !== githubAssetName(r.artifact)) return false
  }
  // A stored checksum is optional (older builds have none), but a corrupted one
  // must not be shown as if it were the asset's digest.
  if (r.sha256 !== undefined) {
    if (typeof r.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(r.sha256)) return false
  }
  return true
}

async function fetchChannelFile(channel: ReleaseChannel): Promise<ChannelReleaseFile | null> {
  try {
    const res = await fetch(`${siteConfig.releasesBasePath}/${channel}.json`, {
      headers: { Accept: 'application/json' },
    })
    if (!res.ok) return null
    const body: unknown = await res.json()
    if (typeof body !== 'object' || body === null) return null
    const file = body as Record<string, unknown>
    if (file.channel !== channel) return null
    if (!isValidChannelRelease(file.latest)) return null
    const history = Array.isArray(file.history)
      ? file.history.filter(isValidChannelRelease)
      : []
    return { channel, latest: file.latest, history }
  } catch {
    return null
  }
}

/**
 * The authoritative source: the per-channel metadata the sync workflow commits
 * after a successful build. Returns null when no channel has published yet.
 */
async function fetchPublishedReleases(): Promise<BuildInfo[] | null> {
  const files = await Promise.all(CHANNELS.map(fetchChannelFile))
  const published = files.filter((f): f is ChannelReleaseFile => f !== null)
  if (published.length === 0) return null

  const builds: BuildInfo[] = []
  const seen = new Set<string>()
  for (const file of published) {
    for (const entry of [file.latest, ...(file.history ?? [])]) {
      const key = entry.commit || entry.artifact
      if (seen.has(key)) continue
      seen.add(key)
      builds.push(fromChannelRelease({ ...entry, channel: file.channel }))
    }
  }
  return builds
}

/** Recovers a build from a GitHub Release when no metadata file exists yet. */
function parseGitHubRelease(release: GitHubRelease): BuildInfo | null {
  const tag = release.tag_name || ''
  const jar = release.assets?.find(
    (asset) =>
      asset.name.endsWith('.jar') &&
      ARTIFACT_PATTERN.test(asset.name) &&
      asset.browser_download_url.startsWith('https://'),
  )
  const fromAsset = jar ? ARTIFACT_PATTERN.exec(jar.name) : null
  const fromTag = TAG_PATTERN.exec(tag)

  // Only expose a download when the published release includes a real JAR
  // asset whose filename identifies a supported channel. A release page is
  // not a substitute download URL when its asset is missing.
  if (!jar || !fromAsset) return null

  const channel = fromAsset[2]
  // A GitHub Release carries no channel of its own, and no inference from
  // `prerelease` or the tag is ever made: when the asset or tag does not name a
  // supported channel, the release is not offered rather than being guessed.
  if (!isReleaseChannel(channel)) return null
  if (
    fromTag &&
    (fromTag[1] !== channel || fromTag[2] !== fromAsset[1] || fromTag[3] !== fromAsset[3])
  ) {
    return null
  }

  const minecraftVersion = fromAsset[1]
  const short = fromAsset[3]
  const artifact = jar.name

  return {
    id: tag || String(release.id),
    version: release.name || tag || artifact,
    minecraftVersion,
    channel,
    publishedAt: release.published_at,
    // The releases API does not carry the full SHA unless it is in the tag or
    // asset name, so the short id is the honest value here.
    commit: short,
    commitHash: short || 'HEAD',
    commitUrl: release.html_url,
    commitMessage: release.name || tag,
    downloadUrl: jar.browser_download_url,
    artifact,
    releaseUrl: release.html_url,
    size: jar.size,
    sha256: digestSha256(jar.digest),
    javaRequirement: siteConfig.javaRequirement,
    changes: release.body
      ? release.body
          .split('\n')
          .map((line) => line.trim().replace(/^[-*]\s*/, ''))
          .filter((line) => line.length > 0 && !line.startsWith('#'))
          .slice(0, 5)
      : [],
    isPrerelease: release.prerelease,
  }
}

function failureNote(failure: ReleaseLoadFailure | null): string {
  if (failure && failure.kind === 'http') {
    return `GitHub API returned ${failure.status} (${failure.statusText}). No published release metadata yet.`
  }
  return 'Could not reach GitHub. No published release metadata is available.'
}

/**
 * Resolves the release catalog: the authoritative per-channel metadata (written
 * by this repository's sync workflow) for the downloadable builds, the full
 * GitHub release list for the history, and an empty — never fabricated —
 * catalog when neither is reachable.
 */
export async function fetchReleases(
  options: FetchReleasesOptions = {},
): Promise<ReleaseFetchResult> {
  const useCache = options.cache === true

  const [{ loaded, failure }, published] = await Promise.all([
    loadGitHubReleases(useCache),
    fetchPublishedReleases(),
  ])

  const history = loaded ? buildHistory(loaded.releases) : []
  if (history.some((entry) => entry.manifestState === 'unloaded')) {
    await hydrateManifests(history, useCache)
  }

  if (published) {
    return {
      versions: groupBuildsByVersion(applyHistory(published, history)),
      history,
      isLiveGitHubData: false,
      sourceNote: 'Showing published Veltis release metadata.',
    }
  }

  if (loaded) {
    const builds = loaded.releases
      .map(parseGitHubRelease)
      .filter((build): build is BuildInfo => build !== null)
    const versions = groupBuildsByVersion(applyHistory(builds, history))

    const baseNote =
      builds.length > 0
        ? 'Showing releases published on GitHub.'
        : loaded.releases.length > 0
          ? 'No supported downloadable JAR releases were found.'
          : 'No releases found yet. Published builds will appear here.'
    const staleNote =
      loaded.source === 'stale'
        ? ` GitHub is unreachable; showing the catalog cached at ${
            loaded.storedAt ? new Date(loaded.storedAt).toISOString() : 'an unknown time'
          }.`
        : ''

    return {
      versions,
      history,
      isLiveGitHubData: loaded.source === 'proxy' || loaded.source === 'direct',
      sourceNote: baseNote + staleNote,
    }
  }

  return {
    versions: groupBuildsByVersion([]),
    history: [],
    isLiveGitHubData: false,
    sourceNote: failureNote(failure),
  }
}

function groupBuildsByVersion(builds: BuildInfo[]): Record<string, VersionReleases> {
  const versions: Record<string, VersionReleases> = {}

  const ensure = (minecraftVersion: string): VersionReleases => {
    let entry = versions[minecraftVersion]
    if (!entry) {
      entry = { minecraftVersion, builds: [] }
      versions[minecraftVersion] = entry
    }
    return entry
  }

  for (const version of siteConfig.supportedMinecraftVersions) {
    ensure(version)
  }

  for (const build of builds) {
    ensure(build.minecraftVersion).builds.push(build)
  }

  for (const entry of Object.values(versions)) {
    // Most recent first; the publication time is the only ordering we can trust.
    entry.builds.sort((a, b) => b.publishedAt.localeCompare(a.publishedAt))
    entry.latestRelease = entry.builds.find(
      (b) => canonicalChannel(b.channel) === 'release',
    )
    entry.latestBeta = entry.builds.find((b) => canonicalChannel(b.channel) === 'beta')
  }

  return versions
}
