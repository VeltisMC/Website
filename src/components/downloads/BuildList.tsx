import { useState } from 'react'
import { Download, GitCommit, ChevronDown, ChevronUp, Check, Copy, FileCode2 } from 'lucide-react'
import type { BuildInfo } from '../../types/release'
import { formatFileSize } from '../../utils/formatFileSize'
import ChannelBadge from '../common/ChannelBadge'

export interface BuildListProps {
  builds: BuildInfo[]
  /**
   * Called the first time a build's details are opened, so a release that
   * publishes a `manifest.json` the eager pass did not reach can hydrate it
   * on demand. Re-expanding an already-loaded build does not refetch.
   */
  onExpand?: (build: BuildInfo) => void
}

export default function BuildList({ builds, onExpand }: BuildListProps) {
  const [expandedBuild, setExpandedBuild] = useState<string | null>(null)
  const [displayCount, setDisplayCount] = useState(10)
  const [copiedChecksum, setCopiedChecksum] = useState<string | null>(null)

  const toggleExpand = (build: BuildInfo) => {
    const opening = expandedBuild !== build.id
    setExpandedBuild(opening ? build.id : null)
    if (opening) onExpand?.(build)
  }

  const copyChecksum = async (checksum: string) => {
    try {
      await navigator.clipboard.writeText(checksum)
      setCopiedChecksum(checksum)
    } catch {
      // Clipboard access can be denied; the checksum is still selectable text.
    }
  }

  const visibleBuilds = builds.slice(0, displayCount)

  if (builds.length === 0) {
    return (
      <div className="p-8 text-center rounded-lg border border-brand-border bg-brand-surface text-slate-400 font-mono text-sm">
        No builds found for the selected version and channel filter.
      </div>
    )
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-mono uppercase tracking-wider text-slate-300 font-semibold">
          Build Archive ({builds.length} total)
        </h3>
        <span className="text-xs font-mono text-slate-500">Showing latest {visibleBuilds.length}</span>
      </div>

      <div className="rounded-lg border border-brand-border bg-brand-surface divide-y divide-white/5 overflow-hidden">
        {visibleBuilds.map((build) => {
          const isExpanded = expandedBuild === build.id
          const dateStr = new Date(build.publishedAt).toLocaleDateString('en-US', {
            month: 'short',
            day: 'numeric',
            year: 'numeric',
          })

          return (
            <div key={build.id} className="transition-colors hover:bg-white/[0.02]">
              {/* Main row */}
              <div className="p-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
                <div className="flex items-start md:items-center space-x-3">
                  <div className="flex items-center space-x-2">
                    <span className="text-xs font-mono font-semibold text-slate-300" title={build.artifact}>
                      {build.artifact}
                    </span>
                    <ChannelBadge channel={build.channel} />
                  </div>

                  <div className="flex items-center space-x-1.5 text-xs font-mono text-slate-400">
                    <GitCommit className="w-3.5 h-3.5 text-slate-500" />
                    <span>{build.commitHash}</span>
                  </div>

                  <span className="text-xs font-mono text-slate-500 hidden sm:inline">
                    {dateStr}
                  </span>
                  {build.size ? (
                    <span className="text-xs font-mono text-slate-500">
                      {formatFileSize(build.size)}
                    </span>
                  ) : null}
                </div>

                <div className="flex-1 md:px-4 text-xs text-slate-300 line-clamp-1 font-sans">
                  {build.commitMessage}
                </div>

                <div className="flex items-center space-x-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => toggleExpand(build)}
                    className="p-1.5 rounded text-slate-400 hover:text-white hover:bg-white/5 text-xs flex items-center space-x-1"
                    aria-label="Inspect build details"
                  >
                    <span>Details</span>
                    {isExpanded ? (
                      <ChevronUp className="w-3.5 h-3.5" />
                    ) : (
                      <ChevronDown className="w-3.5 h-3.5" />
                    )}
                  </button>

                  <a
                    href={build.downloadUrl}
                    className="flex items-center space-x-1 px-3 py-1.5 rounded bg-violet-600/20 hover:bg-violet-600 text-violet-300 hover:text-white text-xs font-mono transition-all border border-violet-500/30"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>JAR</span>
                  </a>
                </div>
              </div>

              {/* Expanded details */}
              {isExpanded && (
                <div className="px-4 pb-4 pt-1 bg-[#0a0d16] border-t border-white/5 space-y-3 text-xs">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div>
                      <span className="text-slate-500 font-mono block mb-1">Detailed Changes:</span>
                      <ul className="space-y-1 text-slate-300">
                        {build.changes && build.changes.length > 0 ? (
                          build.changes.map((c, i) => (
                            <li key={i} className="flex items-start space-x-1.5">
                              <span className="text-violet-400 font-bold">•</span>
                              <span>{c}</span>
                            </li>
                          ))
                        ) : (
                          <li className="text-slate-500">{build.commitMessage}</li>
                        )}
                      </ul>
                    </div>

                    <div className="space-y-2">
                      <div>
                        <span className="text-slate-500 font-mono block mb-1">Artifact:</span>
                        <span className="text-slate-300 font-mono break-all">{build.artifact}</span>
                      </div>

                      <div>
                        <span className="text-slate-500 font-mono block mb-1">Commit:</span>
                        {build.commitUrl ? (
                          <a
                            href={build.commitUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-violet-400 hover:underline font-mono break-all"
                          >
                            {build.commitHash}
                          </a>
                        ) : (
                          <span className="text-slate-300 font-mono">{build.commitHash}</span>
                        )}
                      </div>

                      <div>
                        <span className="text-slate-500 font-mono block mb-1">Target JVM:</span>
                        <span className="text-slate-300 font-mono">{build.javaRequirement}</span>
                      </div>

                      {build.sha256 && (
                        <div>
                          <span className="text-slate-500 font-mono block mb-1">SHA-256:</span>
                          <div className="flex items-start gap-2">
                            <span className="text-slate-300 font-mono break-all">{build.sha256}</span>
                            <button
                              type="button"
                              onClick={() => copyChecksum(build.sha256!)}
                              className="p-1 rounded text-slate-400 hover:text-white hover:bg-white/5 shrink-0"
                              aria-label="Copy SHA-256 checksum"
                            >
                              {copiedChecksum === build.sha256 ? (
                                <Check className="w-3.5 h-3.5 text-emerald-400" />
                              ) : (
                                <Copy className="w-3.5 h-3.5" />
                              )}
                            </button>
                          </div>
                        </div>
                      )}

                      {build.releaseUrl && (
                        <div>
                          <a
                            href={build.releaseUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-violet-400 hover:underline font-mono"
                          >
                            View GitHub release
                          </a>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* The publisher's manifest: the facts CI verified and
                      uploaded next to the JAR. Absent for releases published
                      before the manifest pipeline existed — that absence is
                      left visible rather than filled in. */}
                  {build.manifest ? (
                    <div className="space-y-1.5 pt-1">
                      <span className="flex items-center space-x-1.5 text-slate-500 font-mono">
                        <FileCode2 className="w-3.5 h-3.5" />
                        <span>Release Manifest (schema v{build.manifest.schema_version})</span>
                      </span>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-1 text-slate-300 font-mono">
                        <span>Version {build.manifest.release.version}</span>
                        <span>Minecraft {build.manifest.minecraft.version}</span>
                        <span>
                          Java {build.manifest.runtime.java.minimum_version}+
                          {build.manifest.runtime.java.recommended_version !==
                          build.manifest.runtime.java.minimum_version
                            ? ` (recommended ${build.manifest.runtime.java.recommended_version})`
                            : ''}
                        </span>
                        <span>
                          Built with JDK {build.manifest.build.build_jdk} &middot; Gradle{' '}
                          {build.manifest.build.gradle_version}
                        </span>
                      </div>
                    </div>
                  ) : null}

                  {/* Every file the release publishes, not just the JAR. */}
                  {build.assets && build.assets.length > 0 ? (
                    <div className="space-y-1.5 pt-1">
                      <span className="text-slate-500 font-mono block">
                        Published files ({build.assets.length}):
                      </span>
                      <ul className="space-y-1.5">
                        {build.assets.map((asset) => (
                          <li key={asset.name} className="space-y-0.5">
                            <div className="flex items-baseline justify-between gap-3">
                              <a
                                href={asset.url}
                                className="text-violet-400 hover:underline font-mono break-all"
                              >
                                {asset.name}
                              </a>
                              <span className="text-slate-500 shrink-0">
                                {formatFileSize(asset.size)}
                              </span>
                            </div>
                            {asset.sha256 ? (
                              <div className="text-[10px] text-slate-600 font-mono break-all">
                                sha256:{asset.sha256}
                              </div>
                            ) : null}
                          </li>
                        ))}
                      </ul>
                    </div>
                  ) : null}

                  <p className="text-[10px] leading-relaxed text-slate-600 pt-1">
                    SHA-256 checksums are published so you can verify that a downloaded file
                    matches what the publisher uploaded. A checksum alone is not proof of
                    authenticity — download only from this GitHub release.
                  </p>
                </div>
              )}
            </div>
          )
        })}
      </div>

      {/* Load More Button */}
      {displayCount < builds.length && (
        <div className="text-center pt-2">
          <button
            type="button"
            onClick={() => setDisplayCount((prev) => prev + 10)}
            className="px-4 py-2 rounded-md border border-brand-border bg-brand-surface hover:bg-white/5 text-xs font-mono text-slate-300 transition-colors"
          >
            Load Older Builds ({builds.length - displayCount} remaining)
          </button>
        </div>
      )}
    </div>
  )
}
