import { useState, useEffect } from 'react'
import { Calendar, GitCommit, ExternalLink, Download, RefreshCw, AlertCircle } from 'lucide-react'
import { siteConfig } from '../config/site'
import { fetchReleases } from '../services/github'
import { releaseBodyLines } from '../services/releaseCatalog'
import type { BuildInfo, ReleaseHistoryEntry } from '../types/release'
import Badge from '../components/common/Badge'
import ChannelBadge from '../components/common/ChannelBadge'

interface ChangelogRow {
  key: string
  title: string
  publishedAt: string
  channel?: BuildInfo['channel']
  minecraftVersion?: string
  commitShort?: string
  lines: string[]
  downloadUrl?: string
  releaseUrl: string
}

function buildRows(builds: BuildInfo[]): ChangelogRow[] {
  return builds.map((build) => ({
    key: build.id,
    title: `Veltis ${build.minecraftVersion} ${build.commitHash}`,
    publishedAt: build.publishedAt,
    channel: build.channel,
    minecraftVersion: build.minecraftVersion,
    commitShort: build.commitHash,
    lines: build.changes,
    downloadUrl: build.downloadUrl,
    releaseUrl: build.releaseUrl ?? `${siteConfig.github}/releases`,
  }))
}

/**
 * The history rows prefer the full GitHub release list, so every published
 * release appears — including ones with no downloadable build — and each row
 * shows only the facts that release states. When GitHub is unreachable the
 * page falls back to the builds the channel metadata knows about, and says
 * nothing rather than inventing what it cannot see.
 */
function historyRows(entries: ReleaseHistoryEntry[], builds: BuildInfo[]): ChangelogRow[] {
  const buildByRelease = new Map<string, BuildInfo>()
  for (const build of builds) {
    if (build.releaseUrl) buildByRelease.set(build.releaseUrl, build)
  }

  return entries.map((entry) => {
    const build = entry.url ? buildByRelease.get(entry.url) : undefined
    const lines = build && build.changes.length > 0 ? build.changes : releaseBodyLines(entry.description)
    return {
      key: entry.id,
      title:
        build !== undefined
          ? `Veltis ${build.minecraftVersion} ${build.commitHash}`
          : entry.name,
      publishedAt: entry.publishedAt,
      channel: build?.channel ?? entry.channel,
      minecraftVersion: build?.minecraftVersion ?? entry.minecraftVersion,
      commitShort: build?.commitHash ?? entry.commitShort,
      lines,
      downloadUrl: build?.downloadUrl,
      releaseUrl: entry.url,
    }
  })
}

function formatDate(value: string): string {
  if (!value) return 'Date unavailable'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return 'Date unavailable'
  return date.toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' })
}

export default function ChangelogPage() {
  const [rows, setRows] = useState<ChangelogRow[]>([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let active = true
    fetchReleases({ cache: true }).then((res) => {
      if (!active) return
      if (res.history.length > 0) {
        setRows(historyRows(res.history, collectBuilds(res.versions)))
      } else {
        setRows(buildRows(collectBuilds(res.versions)))
      }
      setLoading(false)
    })
    return () => {
      active = false
    }
  }, [])

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10 space-y-12">
      {/* 1. Header Banner */}
      <div className="space-y-4">
        <div className="flex items-center space-x-2">
          <Badge variant="violet">VERSION LOGS</Badge>
          <Badge variant="cyan">RELEASE HISTORY</Badge>
        </div>
        <h1 className="text-3xl sm:text-5xl font-extrabold text-white tracking-tight">
          Changelog
        </h1>
        <p className="text-slate-400 text-base sm:text-lg max-w-3xl leading-relaxed">
          Historical record of feature implementations, architectural optimizations, and security patches
          across all Veltis release channels.
        </p>
      </div>

      {/* 2. Timeline List */}
      {loading ? (
        <div className="py-20 text-center space-y-3">
          <RefreshCw className="w-6 h-6 animate-spin text-violet-400 mx-auto" />
          <p className="text-sm font-mono text-slate-400">Loading release history...</p>
        </div>
      ) : rows.length === 0 ? (
        <div className="py-16 text-center space-y-3">
          <AlertCircle className="w-6 h-6 text-amber-400 mx-auto" />
          <p className="text-sm text-slate-400">No releases found.</p>
        </div>
      ) : (
        <div className="space-y-8 relative before:absolute before:inset-0 before:left-3.5 before:w-0.5 before:bg-white/5">
          {rows.map((row) => (
            <div key={row.key} className="relative pl-10 space-y-3">
              {/* Timeline marker */}
              <div className="absolute left-2 top-1.5 w-3.5 h-3.5 rounded-full bg-violet-600 ring-4 ring-[#090a0f] border border-violet-400" />

              <div className="p-6 rounded-xl border border-brand-border bg-brand-surface space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-white/5 pb-3">
                  <div className="flex flex-wrap items-center gap-3">
                    <h3 className="text-lg font-bold text-white font-mono">{row.title}</h3>
                    {row.channel ? <ChannelBadge channel={row.channel} /> : null}
                    {row.minecraftVersion ? (
                      <span className="text-xs font-mono text-slate-400 bg-white/5 px-2 py-0.5 rounded">
                        MC {row.minecraftVersion}
                      </span>
                    ) : (
                      <span className="text-[10px] font-mono uppercase text-slate-500 bg-white/5 px-2 py-0.5 rounded">
                        Version unavailable
                      </span>
                    )}
                  </div>

                  <div className="flex items-center space-x-4 text-xs font-mono text-slate-400">
                    <span className="flex items-center space-x-1">
                      <Calendar className="w-3.5 h-3.5" />
                      <span>{formatDate(row.publishedAt)}</span>
                    </span>
                    {row.commitShort ? (
                      <span className="flex items-center space-x-1">
                        <GitCommit className="w-3.5 h-3.5" />
                        <span>{row.commitShort}</span>
                      </span>
                    ) : null}
                  </div>
                </div>

                {row.lines.length > 0 ? (
                  <ul className="space-y-1.5 text-xs text-slate-300">
                    {row.lines.map((line, index) => (
                      <li key={index} className="flex items-start space-x-2">
                        <span className="text-violet-400 font-bold">&bull;</span>
                        <span>{line}</span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-xs text-slate-600 font-mono">
                    No release notes were published for this release.
                  </p>
                )}

                <div className="pt-2 flex items-center justify-between text-xs font-mono">
                  {row.downloadUrl ? (
                    <a
                      href={row.downloadUrl}
                      className="inline-flex items-center space-x-1.5 text-violet-400 hover:text-violet-300 font-medium"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Download Build JAR</span>
                    </a>
                  ) : (
                    <span className="text-slate-600">No downloadable build published</span>
                  )}

                  <a
                    href={row.releaseUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center space-x-1 text-slate-500 hover:text-slate-300"
                  >
                    <span>View GitHub Release Notes</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

function collectBuilds(versions: Record<string, { builds: BuildInfo[] }>): BuildInfo[] {
  const all: BuildInfo[] = []
  Object.values(versions).forEach((version) => {
    all.push(...version.builds)
  })
  // Unique by build identity, newest first.
  const unique = Array.from(new Map(all.map((build) => [build.id, build])).values())
  unique.sort((a, b) => b.publishedAt.localeCompare(a.publishedAt))
  return unique
}
