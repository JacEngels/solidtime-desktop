/**
 * Pure row → upload mapping for the activity sync. Kept free of electron/db
 * imports so it can be unit tested.
 */

export interface SyncDevice {
    key: string
    name: string
    platform: string
}

export interface ActivityRowInput {
    id: number
    timestamp: string
    end: string
    appName: string
    windowTitle: string
    url: string | null
}

export interface IdlePeriodRowInput {
    id: number
    start: string
    end: string
}

export interface UploadActivity {
    external_id: string
    start: string
    end: string
    app_name: string
    window_title: string
    url: string | null
}

export interface UploadIdlePeriod {
    external_id: string
    start: string
    end: string
}

/** Apps the tracker records when it cannot identify the window; never uploaded. */
export const UNKNOWN_APP_NAME = 'Unknown'

export function mapActivityRow(row: ActivityRowInput): UploadActivity {
    return {
        external_id: String(row.id),
        start: row.timestamp,
        end: row.end,
        app_name: row.appName,
        window_title: row.windowTitle,
        url: row.url ? row.url : null,
    }
}

export function mapActivityRows(rows: ActivityRowInput[]): UploadActivity[] {
    return rows.filter((row) => row.appName !== UNKNOWN_APP_NAME).map(mapActivityRow)
}

export function mapIdlePeriodRows(rows: IdlePeriodRowInput[]): UploadIdlePeriod[] {
    return rows.map((row) => ({
        external_id: String(row.id),
        start: row.start,
        end: row.end,
    }))
}

/** Keeps the requested batch size within a sane range. */
export function clampBatchLimit(limit: unknown, fallback = 500, max = 1000): number {
    if (typeof limit !== 'number' || !Number.isFinite(limit) || limit < 1) {
        return fallback
    }
    return Math.min(Math.floor(limit), max)
}

/** Normalizes a cursor to a UTC ISO string; null when it is not a valid date. */
export function normalizeCursor(value: unknown): string | null {
    if (typeof value !== 'string') {
        return null
    }
    const time = new Date(value).getTime()
    return Number.isNaN(time) ? null : new Date(time).toISOString()
}

/** What a query returned before filtering, so the caller can advance its cursor. */
export interface BatchPage {
    /** Rows the query returned (equals the limit when more rows may follow) */
    count: number
    /** Latest `end` among them; null when there were none */
    maxEnd: string | null
}

export function describePage(rows: { end: string }[]): BatchPage {
    let maxEnd: string | null = null
    for (const row of rows) {
        if (maxEnd === null || row.end > maxEnd) {
            maxEnd = row.end
        }
    }
    return { count: rows.length, maxEnd }
}
