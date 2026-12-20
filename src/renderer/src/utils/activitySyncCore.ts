/**
 * Pure core of the activity sync (no imports), so it can be unit tested.
 */

export interface ActivitySyncSettings {
    enabled: boolean
    retention_days: number
    excluded_apps: string[]
    excluded_domains: string[]
}

export interface SyncActivity {
    external_id: string
    start: string
    end: string
    app_name: string
    window_title: string
    url: string | null
}

export interface SyncCursor {
    activities: string
    idlePeriods: string
}

export interface SyncPage {
    count: number
    maxEnd: string | null
}

export const SYNC_BATCH_LIMIT = 500
export const SYNC_MAX_BATCHES = 20

export function cursorStorageKey(endpoint: string, userId: string): string {
    return `activity_sync_cursor:${endpoint}:${userId}`
}

/** The first cursor: the start of the server's retention window. */
export function initialCursor(nowMs: number, retentionDays: number): SyncCursor {
    const iso = new Date(nowMs - Math.max(retentionDays, 0) * 24 * 60 * 60 * 1000).toISOString()
    return { activities: iso, idlePeriods: iso }
}

export function parseCursor(raw: string | null): SyncCursor | null {
    if (!raw) return null
    try {
        const parsed = JSON.parse(raw) as Partial<SyncCursor>
        if (
            typeof parsed.activities === 'string' &&
            typeof parsed.idlePeriods === 'string' &&
            !Number.isNaN(new Date(parsed.activities).getTime()) &&
            !Number.isNaN(new Date(parsed.idlePeriods).getTime())
        ) {
            return { activities: parsed.activities, idlePeriods: parsed.idlePeriods }
        }
    } catch {
        // fall through
    }
    return null
}

function hostOf(url: string): string | null {
    try {
        return new URL(url).hostname.toLowerCase().replace(/^www\./, '')
    } catch {
        return null
    }
}

function normalizeDomain(domain: string): string {
    return domain
        .trim()
        .toLowerCase()
        .replace(/^www\./, '')
}

/** True when the host equals an excluded domain or is a subdomain of it. */
export function isExcludedUrl(url: string | null, excludedDomains: string[]): boolean {
    if (!url) return false
    const host = hostOf(url)
    if (!host) return false
    return excludedDomains.some((entry) => {
        const domain = normalizeDomain(entry)
        return domain !== '' && (host === domain || host.endsWith('.' + domain))
    })
}

export function isExcludedApp(appName: string, excludedApps: string[]): boolean {
    const name = appName.trim().toLowerCase()
    return excludedApps.some((app) => app.trim().toLowerCase() === name)
}

/** Drops excluded activity before upload so it never leaves the machine. */
export function filterExcluded<T extends { app_name: string; url: string | null }>(
    activities: T[],
    settings: Pick<ActivitySyncSettings, 'excluded_apps' | 'excluded_domains'>
): T[] {
    return activities.filter(
        (activity) =>
            !isExcludedApp(activity.app_name, settings.excluded_apps) &&
            !isExcludedUrl(activity.url, settings.excluded_domains)
    )
}

/**
 * Next cursor value for one stream. Rows are matched with `end >= cursor`, so a
 * cursor at the latest end resends that row (harmless: the server upserts). A
 * full page that does not move the cursor would repeat forever, so bump it by
 * 1 ms in that case.
 */
export function advanceCursor(current: string, page: SyncPage, limit: number): string {
    if (page.count === 0 || page.maxEnd === null) return current
    const currentMs = new Date(current).getTime()
    const maxMs = new Date(page.maxEnd).getTime()
    if (Number.isNaN(maxMs)) return current
    if (maxMs > currentMs) return new Date(maxMs).toISOString()
    if (page.count >= limit) return new Date(currentMs + 1).toISOString()
    return current
}

/** Another batch is worth fetching only while a page was full. */
export function hasMore(pages: SyncPage[], limit: number): boolean {
    return pages.some((page) => page.count >= limit)
}
