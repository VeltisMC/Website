/**
 * The Veltis release manifest (schema_version 1), published as `manifest.json`
 * on every GitHub Release by `.github/scripts/generate-release-manifest.sh` in
 * the `VeltisMC/Veltis` repository. This is a structural mirror of that
 * schema; the validation rules live in `src/services/manifestSchema.ts` and
 * must stay in step with the shell script's `validate` mode.
 *
 * A manifest is only trusted after `validateManifest` accepts it, so every
 * field here is safe to render once validation passed.
 */

export type ManifestArtifactType = 'server' | 'native-runtime' | 'metadata'

export interface ManifestArtifact {
  /** Human display name, e.g. `Veltis Server` or `Veltis Native Runtime (linux-x64)`. */
  name: string
  /** The published asset filename, e.g. `Veltis.26.4.1.pre-alpha.d52b8f4.jar`. */
  filename: string
  type: ManifestArtifactType
  platform: string
  architecture: string
  /** HTTPS URL inside the `VeltisMC/Veltis` repository only. */
  url: string
  /** Exact size in bytes of the published asset. */
  size: number
  /** Lowercase hex SHA-256 of the asset bytes, computed by the publisher. */
  sha256: string
}

export interface ManifestRelease {
  version: string
  /** One of `pre-alpha`, `alpha`, `beta`, `release`. */
  channel: string
  tag: string
  name: string
  /** ISO-8601 UTC publication time of the GitHub Release. */
  published_at: string
  /** True for every channel except `release`. */
  prerelease: boolean
  commit: {
    /** Full 40-character lowercase SHA. */
    sha: string
    /** The first 7 characters of `sha`. */
    short_sha: string
  }
}

export interface ManifestJava {
  /** Minimum runtime Java major version. */
  minimum_version: number
  /** Always null: no verified upper bound is ever advertised. */
  maximum_version: number | null
  /** Recommended runtime Java major version (>= minimum_version). */
  recommended_version: number
  vendor: string
}

export interface Manifest {
  /** Currently always 1. */
  schema_version: number
  /** Currently always `Veltis`. */
  project: string
  release: ManifestRelease
  minecraft: {
    /** Dotted numeric Minecraft version, e.g. `26.4.1`. */
    version: string
  }
  runtime: {
    java: ManifestJava
  }
  build: {
    /** e.g. `9.5.1`. */
    gradle_version: string
    /** The JDK the build ran on, e.g. `26`. */
    build_jdk: string
    platform: string
    build_number: string | number
    workflow_run_id?: number
    workflow_run_attempt?: number
  }
  artifacts: ManifestArtifact[]
  source: {
    /** `https://github.com/VeltisMC/Veltis` */
    repository: string
    /** `https://github.com/VeltisMC/Veltis/releases/tag/<tag>` */
    release_url: string
  }
}
