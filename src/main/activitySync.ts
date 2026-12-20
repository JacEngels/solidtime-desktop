import { ipcMain } from 'electron'
import { randomUUID } from 'node:crypto'
import { hostname } from 'node:os'
import { and, asc, eq, gte } from 'drizzle-orm'
import { db } from './db/client'
import { activityPeriods, settings, windowActivities } from './db/schema'
import { logger } from './logger'
import {
    clampBatchLimit,
    describePage,
    type BatchPage,
    mapActivityRows,
    mapIdlePeriodRows,
    normalizeCursor,
    type SyncDevice,
    type UploadActivity,
    type UploadIdlePeriod,
} from './activitySyncMapping'

const DEVICE_KEY_SETTING = 'activity_sync_device_key'

export interface ActivitySyncBatchRequest {
    activitiesSince: string
    idleSince: string
    limit?: number
}

export interface ActivitySyncBatch {
    device: SyncDevice
    activities: UploadActivity[]
    idlePeriods: UploadIdlePeriod[]
    /** Raw query results (before skipping Unknown apps) for cursor handling */
    activitiesPage: BatchPage
    idlePage: BatchPage
}

let deviceKeyPromise: Promise<string> | null = null

/** The random per-installation device key, generated once and kept in settings. */
function getDeviceKey(): Promise<string> {
    deviceKeyPromise ??= (async () => {
        const existing = await db
            .select()
            .from(settings)
            .where(eq(settings.key, DEVICE_KEY_SETTING))
            .limit(1)
        if (existing[0]?.value) {
            return existing[0].value
        }
        const key = randomUUID()
        await db.insert(settings).values({ key: DEVICE_KEY_SETTING, value: key })
        return key
    })().catch((error) => {
        deviceKeyPromise = null
        throw error
    })
    return deviceKeyPromise
}

async function getActivitySyncBatch(request: ActivitySyncBatchRequest): Promise<ActivitySyncBatch> {
    const activitiesSince = normalizeCursor(request?.activitiesSince)
    const idleSince = normalizeCursor(request?.idleSince)
    if (!activitiesSince || !idleSince) {
        throw new Error('Invalid activity sync cursor')
    }
    const limit = clampBatchLimit(request.limit)

    const [key, activityRows, idleRows] = await Promise.all([
        getDeviceKey(),
        db
            .select({
                id: windowActivities.id,
                timestamp: windowActivities.timestamp,
                end: windowActivities.end,
                appName: windowActivities.appName,
                windowTitle: windowActivities.windowTitle,
                url: windowActivities.url,
            })
            .from(windowActivities)
            .where(gte(windowActivities.end, activitiesSince))
            .orderBy(asc(windowActivities.end), asc(windowActivities.id))
            .limit(limit),
        db
            .select({
                id: activityPeriods.id,
                start: activityPeriods.start,
                end: activityPeriods.end,
            })
            .from(activityPeriods)
            .where(and(eq(activityPeriods.isIdle, true), gte(activityPeriods.end, idleSince)))
            .orderBy(asc(activityPeriods.end), asc(activityPeriods.id))
            .limit(limit),
    ])

    return {
        device: { key, name: hostname(), platform: process.platform },
        // "Unknown" rows are skipped after the limit, so the cursor is derived from
        // the raw pages: skipped rows cannot stall it
        activities: mapActivityRows(activityRows),
        idlePeriods: mapIdlePeriodRows(idleRows),
        activitiesPage: describePage(activityRows),
        idlePage: describePage(idleRows),
    }
}

export function registerActivitySyncHandlers(): void {
    ipcMain.handle('getActivitySyncBatch', async (_event, request: ActivitySyncBatchRequest) => {
        try {
            return { success: true, data: await getActivitySyncBatch(request) }
        } catch (error) {
            logger.error('Failed to read activity sync batch:', error)
            return {
                success: false,
                error: error instanceof Error ? error.message : 'Unknown error occurred',
            }
        }
    })
}
