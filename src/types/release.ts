/**
 * The release channels Veltis publishes. The canonical channel model and its
 * presentation live in `src/config/channels.ts`; this re-export keeps the type
 * available to the release types without duplicating the list of names.
 *
 * A channel is never inferred from a commit, a branch, a version suffix or a
 * commit's age — it is read from the metadata the build published.
 */
export type { ReleaseChannel } from '../config/channels'
import type { ReleaseChannel } from '../config/channels'
import type { Manifest } from './manifest'

/** One downloadable file published on a GitHub Release. */
export interface ReleaseAsset {
  /** The asset filename exactly as GitHub stores it. */
  name: string
  /** HTTPS download URL on the release that published it. */
  url: string
  size: number
  /** SHA-256 hex, from the publisher's `digest` or the release manifest. */
  sha256?: string
}

/**
 * How far the site has got with a release's `manifest.json`:
 * `unavailable` — the release publishes no manifest (every pre-manifest
 * release, forever, for releases published before this pipeline existed);
 * `unloaded` — a manifest asset exists but has not been fetched yet;
 * `loading` / `loaded` / `failed` — hydration in progress, done, or refused
 * (network error or a manifest that failed validation).
 */
export type ManifestLoadState = 'unavailable' | 'unloaded' | 'loading' | 'loaded' | 'failed'

/**
 * One GitHub Release as history: every non-draft release, newest first,
 * including releases with no downloadable build at all. Facts the release does
 * not publish stay `undefined` and are displayed as unavailable — they are
 * never inferred from a tag, a name or a timestamp.
 */
export interface ReleaseHistoryEntry {
  /** The GitHub release id, as a string. */
  id: string
  tag: string
  /** The release title; falls back to the tag when GitHub shows no name. */
  name: string
  /** The release page URL. */
  url: string
  /** ISO-8601 publication time, or `''` when GitHub reports none. */
  publishedAt: string
  prerelease: boolean
  /** The release channel, only when a JAR asset name or manifest states it. */
  channel?: ReleaseChannel
  /** Minecraft version, only when a JAR asset name or manifest states it. */
  minecraftVersion?: string
  /** The Veltis software version, only from a hydrated manifest. */
  version?: string
  /** Full commit SHA, only from a hydrated manifest. */
  commitSha?: string
  /** Short commit id, from a JAR asset name or a hydrated manifest. */
  commitShort?: string
  /** The raw release body. Rendered as plain text lines, never as HTML. */
  description: string
  /** Every asset the release publishes, in GitHub's order. */
  assets: ReleaseAsset[]
  /** Download URL of this release's `manifest.json`, when it publishes one. */
  manifestAssetUrl?: string
  manifestState: ManifestLoadState
  /** The validated manifest, once hydration succeeded. */
  manifest?: Manifest
}

export interface BuildInfo {
  /** Unique per build. The source revision identifies it, so it is stable. */
  id: string
  /** The Veltis software version, e.g. `1.0.0-SNAPSHOT`. */
  version: string
  minecraftVersion: string
  channel: ReleaseChannel
  publishedAt: string
  /** Full 40-character commit SHA when published by CI; otherwise the short id. */
  commit: string
  /** The short (7-character) commit id shown in the UI. */
  commitHash: string
  commitUrl?: string
  commitMessage: string
  downloadUrl: string
  /**
   * The published filename, e.g. `Veltis 26.4 stable a1b2c3d.jar`. This is the
   * human name the release is titled with.
   */
  artifact: string
  releaseUrl?: string
  sha256?: string
  /** Size in bytes, when the publisher reported it. */
  size?: number
  javaRequirement: string
  changes: string[]
  isPrerelease: boolean
  /** Every asset published on the release, when the releases API showed it. */
  assets?: ReleaseAsset[]
  /**
   * The release's validated `manifest.json`, once it has been fetched. Absent
   * for releases published before the manifest pipeline existed — the absence
   * is shown honestly rather than filled in.
   */
  manifest?: Manifest
}

export interface VersionReleases {
  minecraftVersion: string
  latestRelease?: BuildInfo
  latestBeta?: BuildInfo
  builds: BuildInfo[]
}

export interface GitHubReleaseAsset {
  id: number
  name: string
  browser_download_url: string
  size: number
  created_at: string
  /** GitHub's published digest, e.g. `sha256:<hex>`, when the API provides one. */
  digest?: string | null
}

export interface GitHubRelease {
  id: number
  tag_name: string
  name: string
  body: string
  prerelease: boolean
  draft: boolean
  published_at: string
  html_url: string
  assets: GitHubReleaseAsset[]
}

/**
 * One build's publication metadata, exactly as the Veltis repository's CI
 * dispatches it and as this site stores it at `/releases/<channel>.json`.
 *
 * `artifact` is the human release title (`Veltis 26.4 pre-alpha 3077e84.jar`);
 * `distributionArtifact` is the constant local name (`veltis.jar`) the build
 * produced before CI renamed it; `assetName` is the name GitHub actually stores
 * the asset under. All three are different facts about the same build.
 */
export interface ChannelRelease {
  channel: ReleaseChannel
  version: string
  minecraftVersion: string
  commit: string
  shortCommit: string
  artifact: string
  /**
   * The filename a GitHub release stores the asset under: the same values as
   * `artifact`, but GitHub has already replaced the spaces with dots. That is
   * the string the release's own asset list holds and the download is served
   * as, so the UI prefers it when it is present.
   */
  assetName?: string
  distributionArtifact: string
  downloadUrl: string
  releaseUrl?: string
  publishedAt: string
  size?: number
  minimumJavaVersion?: number
  /** SHA-256 of the published JAR, computed by the publisher from the asset. */
  sha256?: string
}

/**
 * The file at `/releases/<channel>.json`: the channel's latest build plus its
 * history, newest first. Written by the sync workflow, never by hand.
 */
export interface ChannelReleaseFile {
  channel: ReleaseChannel
  latest: ChannelRelease
  history?: ChannelRelease[]
}
