/**
 * The release catalog's cache: module memory first (fast within a page
 * session), `sessionStorage` second (survives a reload within one tab), so a
 * GitHub outage or a rate-limit response can fall back to the last known good
 * catalog instead of showing an empty page.
 *
 * Two windows matter:
 *
 *   * fresh  — a recently stored value is served without touching the network.
 *   * stale  — an older value may still be served *only* when the network
 *              failed, and the caller says so in its own words; a stale value
 *              is never presented as live data.
 *
 * The cache never stores anything that did not come from GitHub or this
 * repository's own release metadata.
 */

/** A value is served without refetching while younger than this. */
export const FRESH_TTL_MS = 5 * 60 * 1000

/** A failed fetch may fall back to a stored value younger than this. */
export const STALE_WINDOW_MS = 24 * 60 * 60 * 1000

export interface CacheRecord<T> {
  value: T
  /** Epoch milliseconds when the value was stored. */
  storedAt: number
  /** HTTP entity tag from the response the value came from, when available. */
  etag?: string
}

const memory = new Map<string, CacheRecord<unknown>>()
const STORAGE_PREFIX = 'veltis.release-cache.'

function sessionStore(): Storage | null {
  try {
    return typeof sessionStorage === 'undefined' ? null : sessionStorage
  } catch {
    // Storage access can be denied by browser settings; memory still works.
    return null
  }
}

/** Stores a value in both cache layers. */
export function cacheSet<T>(key: string, value: T, etag?: string): void {
  const record: CacheRecord<T> = { value, storedAt: Date.now(), etag }
  memory.set(key, record)
  const store = sessionStore()
  if (store) {
    try {
      store.setItem(STORAGE_PREFIX + key, JSON.stringify(record))
    } catch {
      // Quota exceeded: the in-memory copy is enough for this page session.
    }
  }
}

/** Reads a value from memory, then from `sessionStorage`. */
export function cacheGet<T>(key: string): CacheRecord<T> | null {
  const hit = memory.get(key) as CacheRecord<T> | undefined
  if (hit) return hit
  const store = sessionStore()
  if (store) {
    try {
      const raw = store.getItem(STORAGE_PREFIX + key)
      if (raw) {
        const parsed = JSON.parse(raw) as CacheRecord<T>
        if (parsed && typeof parsed.storedAt === 'number' && 'value' in parsed) {
          memory.set(key, parsed)
          return parsed
        }
      }
    } catch {
      // Corrupted or unavailable storage: treat as a miss.
    }
  }
  return null
}

/** True when the record is young enough to serve without refetching. */
export function isFresh(record: CacheRecord<unknown>, now: number = Date.now()): boolean {
  return now - record.storedAt < FRESH_TTL_MS
}

/** True when the record may still be used as a fallback after a network failure. */
export function isWithinStaleWindow(
  record: CacheRecord<unknown>,
  now: number = Date.now(),
): boolean {
  return now - record.storedAt < STALE_WINDOW_MS
}

/** Refreshes a stored record's timestamp without changing its value. */
export function cacheTouch(key: string): void {
  const record = memory.get(key)
  if (record) record.storedAt = Date.now()
}

/** Drops every cached value. Used by tests and by no production code path. */
export function clearReleaseCache(): void {
  memory.clear()
  const store = sessionStore()
  if (store) {
    try {
      const doomed: string[] = []
      for (let i = 0; i < store.length; i += 1) {
        const name = store.key(i)
        if (name && name.startsWith(STORAGE_PREFIX)) doomed.push(name)
      }
      for (const name of doomed) store.removeItem(name)
    } catch {
      // Nothing to clean if storage is unavailable.
    }
  }
}
