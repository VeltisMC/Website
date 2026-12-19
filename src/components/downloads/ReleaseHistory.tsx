import { useState } from 'react'
import { Calendar, ExternalLink, History, Package, Tag } from 'lucide-react'
import type { ReleaseHistoryEntry } from '../../types/release'
import { releaseBodyLines } from '../../services/releaseCatalog'
import ChannelBadge from '../common/ChannelBadge'

export interface ReleaseHistoryProps {
  /** Every non-draft GitHub release, newest first. */
  entries: ReleaseHistoryEntry[]
}

const PAGE_SIZE = 10

function formatDate(value: string): string {
  if (!value) return 'Date unavailable'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return 'Date unavailable'
  return date.toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' })
}

/**
 * The complete GitHub release history, newest first, paginated in the page.
 * Every row shows only what the release itself states: a release without a
 * recognizable channel, Minecraft version or commit says so plainly rather
 * than being dressed up as something it is not. Descriptions render as plain
 * text lines — a release body is never interpreted as HTML.
 */
export default function ReleaseHistory({ entries }: ReleaseHistoryProps) {
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE)

  if (entries.length === 0) return null
  const visible = entries.slice(0, visibleCount)

  return (
    <div className="space-y-4" data-testid="release-history">
      <div className="flex items-center justify-between">
        <h3 className="flex items-center space-x-2 text-sm font-mono uppercase tracking-wider text-slate-300 font-semibold">
          <History className="w-4 h-4 text-violet-400" />
          <span>Release History ({entries.length} total)</span>
        </h3>
        <span className="text-xs font-mono text-slate-500">
          Showing {visible.length}
        </span>
      </div>

      <div className="rounded-lg border border-brand-border bg-brand-surface divide-y divide-white/5 overflow-hidden">
        {visible.map((entry) => {
          const lines = releaseBodyLines(entry.description, 3)
          return (
            <div key={entry.id} className="p-4 space-y-2 transition-colors hover:bg-white/[0.02]">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2 min-w-0">
                  <span
                    className="text-xs font-mono font-semibold text-slate-300 truncate"
                    title={entry.name}
                  >
                    {entry.name}
                  </span>
                  {entry.channel ? (
                    <ChannelBadge channel={entry.channel} />
                  ) : (
                    <span className="text-[10px] font-mono uppercase px-2 py-0.5 rounded bg-white/5 text-slate-500">
                      Channel unavailable
                    </span>
                  )}
                  {entry.minecraftVersion ? (
                    <span className="text-xs font-mono text-slate-400 bg-white/5 px-2 py-0.5 rounded">
                      MC {entry.minecraftVersion}
                    </span>
                  ) : null}
                  {entry.prerelease ? (
                    <span className="text-[10px] font-mono uppercase px-2 py-0.5 rounded border border-amber-500/30 bg-amber-950/20 text-amber-300">
                      Pre-release
                    </span>
                  ) : null}
                  {entry.manifestState === 'loaded' ? (
                    <span className="text-[10px] font-mono uppercase px-2 py-0.5 rounded border border-violet-500/30 bg-violet-950/20 text-violet-300">
                      Manifest
                    </span>
                  ) : null}
                </div>

                <div className="flex items-center space-x-4 text-xs font-mono text-slate-400 shrink-0">
                  <span className="flex items-center space-x-1">
                    <Calendar className="w-3.5 h-3.5" />
                    <span>{formatDate(entry.publishedAt)}</span>
                  </span>
                  <span className="flex items-center space-x-1">
                    <Package className="w-3.5 h-3.5" />
                    <span>
                      {entry.assets.length > 0
                        ? `${entry.assets.length} file${entry.assets.length === 1 ? '' : 's'}`
                        : 'No files'}
                    </span>
                  </span>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-mono text-slate-500">
                <span className="flex items-center space-x-1">
                  <Tag className="w-3 h-3" />
                  <span className="break-all">{entry.tag}</span>
                </span>
                {entry.commitShort ? <span>commit {entry.commitShort}</span> : null}
                {entry.version ? <span>version {entry.version}</span> : null}
              </div>

              {lines.length > 0 ? (
                <ul className="space-y-0.5 text-xs text-slate-400">
                  {lines.map((line, index) => (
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

              <div className="pt-1">
                <a
                  href={entry.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center space-x-1 text-xs font-mono text-slate-500 hover:text-slate-300"
                >
                  <span>View GitHub release</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
              </div>
            </div>
          )
        })}
      </div>

      {visibleCount < entries.length && (
        <div className="text-center pt-1">
          <button
            type="button"
            onClick={() => setVisibleCount((count) => count + PAGE_SIZE)}
            className="px-4 py-2 rounded-md border border-brand-border bg-brand-surface hover:bg-white/5 text-xs font-mono text-slate-300 transition-colors"
          >
            Load Older Releases ({entries.length - visibleCount} remaining)
          </button>
        </div>
      )}
    </div>
  )
}
