import { ref, watch } from 'vue'
import { useStorage } from '@vueuse/core'
import { accessToken, endpoint, isLoggedIn, refreshAccessToken, refreshToken } from './oauth'
import {
    ICON_RETRY_MS,
    ICON_UPLOAD_CHUNK,
    SYNC_BATCH_LIMIT,
    SYNC_MAX_BATCHES,
    advanceCursor,
    chunk,
    cursorStorageKey,
    applyExclusions,
    hasMore,
    iconCandidates,
    iconKey,
    iconsToUpload,
    initialCursor,
    isUploadableIcon,
    mergeIconCandidates,
    parseCursor,
    type ActivitySyncSettings,
    type IconCandidates,
    type IconKind,
    type SyncCursor,
} from './activitySyncCore'

export type ActivitySyncStatus =
    | 'off'
    | 'syncing'
    | 'ok'
    | 'server_disabled'
    | 'unsupported'
    | 'error'

const SYNC_INTERVAL_MS = 5 * 60 * 1000

/** Off by default: activity only leaves the machine after an explicit opt-in. */
export const activitySyncEnabled = useStorage('activity_sync_enabled', false)

export const activitySyncStatus = ref<ActivitySyncStatus>('off')
export const activitySyncError = ref<string | null>(null)
export const activitySyncLastSync = ref<Date | null>(null)
export const activitySyncUploadedCount = ref(0)

class SyncStop extends Error {
    constructor(public readonly status: ActivitySyncStatus) {
        super(status)
    }
}

async function authedFetch(path: string, init: RequestInit = {}): Promise<Response> {
    const send = () =>
        fetch(endpoint.value + '/api' + path, {
            ...init,
            headers: {
                Accept: 'application/json',
                ...(init.body ? { 'Content-Type': 'application/json' } : {}),
                Authorization: `Bearer ${accessToken.value}`,
            },
        })
    const response = await send()
    if (response.status === 401 && refreshToken.value) {
        await refreshAccessToken()
        return send()
    }
    return response
}

async function fetchUserId(): Promise<string> {
    const response = await authedFetch('/v1/users/me')
    if (!response.ok) {
        throw new Error(`Could not load your account (${response.status})`)
    }
    const body = (await response.json()) as { data?: { id?: string } }
    if (!body.data?.id) {
        throw new Error('Could not load your account')
    }
    return body.data.id
}

async function fetchSettings(): Promise<ActivitySyncSettings> {
    const response = await authedFetch('/v1/users/me/activity-settings')
    if (response.status === 404) {
        throw new SyncStop('unsupported')
    }
    if (!response.ok) {
        throw new Error(`Could not load activity settings (${response.status})`)
    }
    const body = (await response.json()) as { data: ActivitySyncSettings }
    return {
        enabled: !!body.data.enabled,
        retention_days: body.data.retention_days,
        excluded_apps: body.data.excluded_apps ?? [],
        excluded_domains: body.data.excluded_domains ?? [],
    }
}

function loadCursor(key: string, settings: ActivitySyncSettings): SyncCursor {
    try {
        const stored = parseCursor(localStorage.getItem(key))
        if (stored) return stored
    } catch {
        // fall back to the initial cursor
    }
    return initialCursor(Date.now(), settings.retention_days)
}

function saveCursor(key: string, cursor: SyncCursor) {
    try {
        localStorage.setItem(key, JSON.stringify(cursor))
    } catch {
        // a lost cursor only means resending (the server upserts)
    }
}

// The getIcons IPC handler accepts at most this many names per call
const ICON_LOOKUP_CHUNK = 100

function loadIconMisses(key: string, nowMs: number): Record<string, number> {
    try {
        const stored = JSON.parse(localStorage.getItem(key) ?? '{}') as Record<string, number>
        // Forget old misses so the stored map does not grow forever
        return Object.fromEntries(
            Object.entries(stored).filter(
                ([, at]) => typeof at === 'number' && nowMs - at < ICON_RETRY_MS
            )
        )
    } catch {
        return {}
    }
}

/**
 * Uploads the icons of apps and the favicons of websites the server does not have
 * yet, so the web app can show them. Best effort: failures never fail the sync.
 */
async function syncIcons(candidates: IconCandidates, userId: string): Promise<void> {
    if (candidates.apps.length === 0 && candidates.domains.length === 0) return

    const response = await authedFetch('/v1/users/me/activity-icons')
    if (!response.ok) return // older server without icon support, or a temporary error
    const body = (await response.json()) as { data?: { kind: string; name: string }[] }
    const known = new Set(
        (body.data ?? []).map((icon) =>
            iconKey(icon.kind === 'domain' ? 'domain' : 'app', icon.name)
        )
    )

    const now = Date.now()
    const missesKey = `activity_sync_icon_misses:${endpoint.value}:${userId}`
    const misses = loadIconMisses(missesKey, now)
    const icons: { kind: IconKind; name: string; icon: string }[] = []

    const lookups: [IconKind, string[]][] = [
        ['app', iconsToUpload(candidates.apps, 'app', known, misses, now)],
        ['domain', iconsToUpload(candidates.domains, 'domain', known, misses, now)],
    ]
    for (const [kind, names] of lookups) {
        for (const batch of chunk(names, ICON_LOOKUP_CHUNK)) {
            const found = await window.electronAPI.getIcons(batch)
            for (const name of batch) {
                const icon = found[name]
                if (isUploadableIcon(icon)) icons.push({ kind, name, icon })
                else misses[iconKey(kind, name)] = now
            }
        }
    }

    for (const batch of chunk(icons, ICON_UPLOAD_CHUNK)) {
        const upload = await authedFetch('/v1/users/me/activity-icons', {
            method: 'PUT',
            body: JSON.stringify({ icons: batch }),
        })
        if (!upload.ok) break
    }
    try {
        localStorage.setItem(missesKey, JSON.stringify(misses))
    } catch {
        // only means looking for those icons again
    }
}

async function runSync(): Promise<number> {
    const userId = await fetchUserId()
    const settings = await fetchSettings()
    if (!settings.enabled) {
        throw new SyncStop('server_disabled')
    }

    const key = cursorStorageKey(endpoint.value, userId)
    let cursor = loadCursor(key, settings)
    let uploaded = 0
    let candidates: IconCandidates = { apps: [], domains: [] }

    for (let batch = 0; batch < SYNC_MAX_BATCHES; batch++) {
        const result = await window.electronAPI.getActivitySyncBatch({
            activitiesSince: cursor.activities,
            idleSince: cursor.idlePeriods,
            limit: SYNC_BATCH_LIMIT,
        })
        if (!result.success) {
            throw new Error(result.error)
        }
        const { device, idlePeriods, activitiesPage, idlePage } = result.data
        const activities = applyExclusions(result.data.activities, settings)

        if (activities.length > 0 || idlePeriods.length > 0) {
            const response = await authedFetch('/v1/users/me/activities/batch', {
                method: 'POST',
                body: JSON.stringify({ device, activities, idle_periods: idlePeriods }),
            })
            if (!response.ok) {
                const body = (await response.json().catch(() => null)) as {
                    key?: string
                    message?: string
                } | null
                if (body?.key === 'activity_tracking_disabled') {
                    throw new SyncStop('server_disabled')
                }
                throw new Error(body?.message ?? `Upload failed (${response.status})`)
            }
            uploaded += activities.length + idlePeriods.length
            candidates = mergeIconCandidates(candidates, iconCandidates(activities))
        }

        // Cursors follow the raw pages, so excluded/unknown rows cannot stall them
        cursor = {
            activities: advanceCursor(cursor.activities, activitiesPage, SYNC_BATCH_LIMIT),
            idlePeriods: advanceCursor(cursor.idlePeriods, idlePage, SYNC_BATCH_LIMIT),
        }
        saveCursor(key, cursor)

        if (!hasMore([activitiesPage, idlePage], SYNC_BATCH_LIMIT)) {
            break
        }
    }

    try {
        await syncIcons(candidates, userId)
    } catch (error) {
        console.error('Failed to upload activity icons:', error)
    }
    return uploaded
}

let running: Promise<void> | null = null

/** Runs one sync now; resolves immediately when one is already running. */
export function syncActivityNow(): Promise<void> {
    if (running) return running
    if (!activitySyncEnabled.value || !isLoggedIn.value) {
        activitySyncStatus.value = 'off'
        return Promise.resolve()
    }

    activitySyncStatus.value = 'syncing'
    activitySyncError.value = null
    running = (async () => {
        try {
            activitySyncUploadedCount.value += await runSync()
            activitySyncLastSync.value = new Date()
            activitySyncStatus.value = 'ok'
        } catch (error) {
            if (error instanceof SyncStop) {
                activitySyncStatus.value = error.status
            } else {
                activitySyncStatus.value = 'error'
                activitySyncError.value = error instanceof Error ? error.message : String(error)
            }
        } finally {
            running = null
        }
    })()
    return running
}

let initialized = false

/** Starts the sync loop: now, on enable/login changes and every 5 minutes. */
export function initializeActivitySync() {
    if (initialized) return
    initialized = true

    watch(
        [activitySyncEnabled, isLoggedIn, endpoint],
        () => {
            if (activitySyncEnabled.value && isLoggedIn.value) {
                void syncActivityNow()
            } else {
                activitySyncStatus.value = 'off'
            }
        },
        { immediate: true }
    )
    setInterval(() => void syncActivityNow(), SYNC_INTERVAL_MS)
}
