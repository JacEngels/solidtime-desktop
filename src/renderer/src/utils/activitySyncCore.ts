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

/** Brand words that identify a browser anywhere in an app name or app id. */
const BROWSER_WORDS =
    /\b(browser|chrome|chromium|firefox|safari|brave|vivaldi|librewolf|waterfox|floorp|msedge|duckduckgo|maxthon|falkon|qutebrowser|epiphany)\b/
/** Browsers whose name is also a common word: only matched as the full name. */
const BROWSER_NAMES =
    /^(arc|dia|zen|orion|comet|chatgpt atlas|edge|microsoft edge|opera|opera (gx|air|next|developer)|operagx|sidekick|wavebox|blisk|iron|epic|mighty|sigmaos|helium|min|web)( (beta|dev|canary|nightly|stable))?$/

/** True when the app is a web browser, judged by its name. */
export function isBrowserApp(appName: string): boolean {
    const name = appName
        .trim()
        .toLowerCase()
        .replace(/\.exe$/, '')
        .replace(/[-_.\s]+/g, ' ')
    return BROWSER_WORDS.test(name) || BROWSER_NAMES.test(name)
}

/**
 * Prepares activity for upload, so excluded activity never leaves the machine.
 *
 * Drops excluded apps and domains. A browser window without a readable URL
 * (Firefox on macOS, Linux, or a denied Automation permission) could be on an
 * excluded domain, so while domains are excluded its title is replaced by the
 * app name: the time still counts, but what was open is not revealed. The title
 * is not left empty because the server may reject the batch for that.
 */
export function applyExclusions<
    T extends { app_name: string; window_title: string; url: string | null },
>(
    activities: T[],
    settings: Pick<ActivitySyncSettings, 'excluded_apps' | 'excluded_domains'>
): T[] {
    const hasExcludedDomains = settings.excluded_domains.some(
        (domain) => normalizeDomain(domain) !== ''
    )
    return activities
        .filter(
            (activity) =>
                !isExcludedApp(activity.app_name, settings.excluded_apps) &&
                !isExcludedUrl(activity.url, settings.excluded_domains)
        )
        .map((activity) => {
            const urlIsReadable = activity.url !== null && URL.canParse(activity.url)
            return hasExcludedDomains && !urlIsReadable && isBrowserApp(activity.app_name)
                ? { ...activity, window_title: activity.app_name, url: null }
                : activity
        })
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

/** Apps and website domains of uploaded activity, to upload their icons for. */
export interface IconCandidates {
    apps: string[]
    domains: string[]
}

export function iconCandidates(
    activities: { app_name: string; url: string | null }[]
): IconCandidates {
    const apps = new Map<string, string>()
    const domains = new Set<string>()
    for (const activity of activities) {
        const app = activity.app_name.trim()
        if (app && !apps.has(app.toLowerCase())) apps.set(app.toLowerCase(), app)
        const domain = activity.url ? hostOf(activity.url) : null
        if (domain) domains.add(domain)
    }
    return { apps: [...apps.values()], domains: [...domains] }
}

export function mergeIconCandidates(a: IconCandidates, b: IconCandidates): IconCandidates {
    return iconCandidates([
        ...[...a.apps, ...b.apps].map((app_name) => ({ app_name, url: null })),
        ...[...a.domains, ...b.domains].map((domain) => ({
            app_name: '',
            url: `https://${domain}/`,
        })),
    ])
}

export type IconKind = 'app' | 'domain'

/** Key of an icon as the server stores it (names are case-insensitive). */
export function iconKey(kind: IconKind, name: string): string {
    return `${kind}:${name.trim().toLowerCase()}`
}

/** How long to wait before looking for an icon again that the app could not find. */
export const ICON_RETRY_MS = 24 * 60 * 60 * 1000
/** Largest icon (data URL length) the server accepts. */
export const MAX_ICON_LENGTH = 200_000
/** Icons per upload request the server accepts. */
export const ICON_UPLOAD_CHUNK = 50

/**
 * Names whose icon the server does not have yet, skipping names that were looked
 * for in vain less than ICON_RETRY_MS ago.
 */
export function iconsToUpload(
    names: string[],
    kind: IconKind,
    known: Set<string>,
    missedAt: Record<string, number>,
    nowMs: number
): string[] {
    return names.filter((name) => {
        const key = iconKey(kind, name)
        if (known.has(key)) return false
        const missed = missedAt[key]
        return missed === undefined || nowMs - missed >= ICON_RETRY_MS
    })
}

/** True for icons the server accepts: base64 image data URLs that are not too large. */
export function isUploadableIcon(icon: string | null | undefined): icon is string {
    return (
        typeof icon === 'string' &&
        icon.length <= MAX_ICON_LENGTH &&
        /^data:image\/(png|jpeg|webp|gif|x-icon|vnd\.microsoft\.icon|svg\+xml);base64,[A-Za-z0-9+/=]+$/.test(
            icon
        )
    )
}

export function chunk<T>(items: T[], size: number): T[][] {
    const chunks: T[][] = []
    for (let i = 0; i < items.length; i += size) chunks.push(items.slice(i, i + size))
    return chunks
}
