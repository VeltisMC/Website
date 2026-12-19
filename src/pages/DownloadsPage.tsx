import { useState, useEffect, useMemo } from 'react'
import { RefreshCw, Info, Terminal, ExternalLink } from 'lucide-react'
import { siteConfig } from '../config/site'
import { fetchReleases, type ReleaseFetchResult } from '../services/github'
import type { BuildInfo, VersionReleases } from '../types/release'
import { eligibleBuilds, hasOfficialRelease } from '../services/downloadSelection'
import {
  applyHistory,
  compareVersions,
  findHistoryEntry,
  hydrateManifest,
} from '../services/releaseCatalog'
import VersionSelector from '../components/downloads/VersionSelector'
import DownloadHero from '../components/downloads/DownloadHero'
import BuildList from '../components/downloads/BuildList'
import ReleaseHistory from '../components/downloads/ReleaseHistory'
import CodeBlock from '../components/common/CodeBlock'

export default function DownloadsPage() {
  // null means "let the loaded data decide": the version chips are derived
  // from the builds that actually exist, never from a hardcoded list.
  const [selectedVersion, setSelectedVersion] = useState<string | null>(null)
  const [includeExperimental, setIncludeExperimental] = useState(false)
  const [selectedBuildId, setSelectedBuildId] = useState<string | null>(null)
  const [releasesData, setReleasesData] = useState<ReleaseFetchResult | null>(null)
  const [loading, setLoading] = useState(true)

  const load = async () => {
    setLoading(true)
    const result = await fetchReleases({ cache: true })
    setReleasesData(result)
    setLoading(false)
  }

  useEffect(() => {
    let active = true
    fetchReleases({ cache: true }).then((result) => {
      if (active) {
        setReleasesData(result)
        setLoading(false)
      }
    })
    return () => {
      active = false
    }
  }, [])

  // The version chips come from the data: every Minecraft version that has at
  // least one build, newest first.
  const versionOptions = useMemo(() => {
    const withBuilds: VersionReleases[] = Object.values(releasesData?.versions ?? {}).filter(
      (entry) => entry.builds.length > 0,
    )
    return withBuilds
      .sort((a, b) => {
        const newestA = Date.parse(a.builds[0].publishedAt)
        const newestB = Date.parse(b.builds[0].publishedAt)
        if (!Number.isNaN(newestA) && !Number.isNaN(newestB) && newestA !== newestB) {
          return newestB - newestA
        }
        return compareVersions(b.minecraftVersion, a.minecraftVersion)
      })
      .map((entry) => entry.minecraftVersion)
  }, [releasesData])

  // The explicit pick wins only while it is still offered; otherwise the
  // newest version with builds is used.
  const effectiveVersion =
    selectedVersion && versionOptions.includes(selectedVersion)
      ? selectedVersion
      : versionOptions[0]

  const currentVersionData: VersionReleases | undefined = effectiveVersion
    ? releasesData?.versions[effectiveVersion]
    : undefined
  const allBuilds: BuildInfo[] = currentVersionData?.builds ?? []
  const eligible = eligibleBuilds(allBuilds, includeExperimental)
  const hasRelease = hasOfficialRelease(allBuilds)

  // Re-attach the live history on every render so a manifest hydrated after
  // the page loaded (eagerly or when a row is expanded) shows up immediately.
  const enriched = applyHistory(eligible, releasesData?.history ?? [])

  // The user's explicit pick wins only while it is still eligible; otherwise the
  // newest eligible build is used. This is what keeps the button and the list
  // from ever disagreeing, and it never promotes an experimental build to the
  // primary action while experimental builds are hidden.
  const primary = enriched.find((b) => b.id === selectedBuildId) ?? enriched[0]

  // Loading a build's details may reveal a `manifest.json` the eager pass did
  // not reach; fetch it then, and re-render with the hydrated history.
  const handleBuildExpanded = async (build: BuildInfo) => {
    if (!releasesData) return
    const entry = findHistoryEntry(releasesData.history, build)
    if (!entry || entry.manifestState !== 'unloaded') return
    await hydrateManifest(entry, true)
    setReleasesData((prev) => (prev ? { ...prev, history: [...prev.history] } : prev))
  }

  const unavailableError =
    !loading && releasesData && allBuilds.length === 0
      ? 'No published builds were found for this version. Nothing is shown to avoid offering a download that does not exist.'
      : undefined

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10 space-y-10">
      <DownloadHero
        minecraftVersion={
          primary?.minecraftVersion ?? (allBuilds.length > 0 ? effectiveVersion : undefined)
        }
        primary={primary}
        builds={enriched}
        hasRelease={hasRelease}
        includeExperimental={includeExperimental}
        loading={loading}
        error={unavailableError}
        onToggleExperimental={() => setIncludeExperimental((v) => !v)}
        onSelectBuild={setSelectedBuildId}
        onRetry={load}
      />

      {/* Metadata source + refresh */}
      {releasesData && (
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between p-3.5 rounded-lg border border-brand-border bg-brand-surface text-xs font-mono text-slate-400 gap-3">
          <div className="flex items-center space-x-2">
            <Info className="w-4 h-4 text-violet-400 shrink-0" />
            <span>{releasesData.sourceNote}</span>
          </div>

          <div className="flex items-center space-x-3 shrink-0">
            <a
              href={`https://github.com/${siteConfig.githubRepo}/releases`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center space-x-1 text-violet-400 hover:underline"
            >
              <span>GitHub Releases</span>
              <ExternalLink className="w-3 h-3" />
            </a>
            <button
              type="button"
              onClick={load}
              disabled={loading}
              className="p-1.5 rounded hover:bg-white/5 text-slate-400 hover:text-white transition-colors"
              title="Refresh Releases"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>
      )}

      {/* Version selector, only when the data offers more than one version */}
      {versionOptions.length > 1 && (
        <VersionSelector
          versions={versionOptions}
          selectedVersion={effectiveVersion ?? ''}
          onSelectVersion={(v) => {
            setSelectedVersion(v)
            setSelectedBuildId(null)
          }}
        />
      )}

      {!loading && (
        <>
          {/* Archive for the currently selected version */}
          <BuildList builds={enriched} onExpand={handleBuildExpanded} />

          {/* Every GitHub release, including ones without a downloadable build */}
          {releasesData && releasesData.history.length > 0 && (
            <ReleaseHistory entries={releasesData.history} />
          )}
        </>
      )}

      {/* Quick Startup Reference */}
      <div className="p-6 rounded-xl border border-brand-border bg-[#0d0f17] space-y-4">
        <div className="flex items-center space-x-2 text-xs font-mono uppercase tracking-wider text-slate-300 font-semibold">
          <Terminal className="w-4 h-4 text-violet-400" />
          <span>Quick Startup Command</span>
        </div>
        <p className="text-xs text-slate-400">
          Launch the build you downloaded. Use the filename shown on the download button:
        </p>
        <CodeBlock
          language="bash"
          code={`java -jar "${primary?.artifact ?? 'veltis.jar'}" --nogui`}
        />
      </div>
    </div>
  )
}
