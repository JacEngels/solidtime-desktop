import { describe, expect, it } from 'vitest'
import {
    clampBatchLimit,
    describePage,
    mapActivityRows,
    mapIdlePeriodRows,
    normalizeCursor,
} from '../activitySyncMapping'

const row = {
    id: 7,
    timestamp: '2026-12-15T10:00:00.000Z',
    end: '2026-12-15T10:05:00.000Z',
    appName: 'Firefox',
    windowTitle: 'Docs',
    url: 'https://example.com/a',
}

describe('mapActivityRows', () => {
    it('maps a row to the upload shape with the id as external_id', () => {
        expect(mapActivityRows([row])).toEqual([
            {
                external_id: '7',
                start: row.timestamp,
                end: row.end,
                app_name: 'Firefox',
                window_title: 'Docs',
                url: 'https://example.com/a',
            },
        ])
    })

    it('skips Unknown apps and turns empty urls into null', () => {
        const result = mapActivityRows([
            { ...row, id: 1, appName: 'Unknown' },
            { ...row, id: 2, url: '' },
            { ...row, id: 3, url: null },
        ])
        expect(result.map((r) => r.external_id)).toEqual(['2', '3'])
        expect(result.every((r) => r.url === null)).toBe(true)
    })
})

describe('mapIdlePeriodRows', () => {
    it('maps idle periods', () => {
        expect(mapIdlePeriodRows([{ id: 3, start: 'a', end: 'b' }])).toEqual([
            { external_id: '3', start: 'a', end: 'b' },
        ])
    })
})

describe('clampBatchLimit', () => {
    it('falls back for invalid values and caps at the server maximum', () => {
        expect(clampBatchLimit(undefined)).toBe(500)
        expect(clampBatchLimit(0)).toBe(500)
        expect(clampBatchLimit(NaN)).toBe(500)
        expect(clampBatchLimit(250.7)).toBe(250)
        expect(clampBatchLimit(5000)).toBe(1000)
    })
})

describe('normalizeCursor', () => {
    it('returns a UTC ISO string or null', () => {
        expect(normalizeCursor('2026-12-15T10:00:00Z')).toBe('2026-12-15T10:00:00.000Z')
        expect(normalizeCursor('nonsense')).toBeNull()
        expect(normalizeCursor(5)).toBeNull()
    })
})

describe('describePage', () => {
    it('reports the row count and latest end', () => {
        expect(describePage([{ end: 'b' }, { end: 'c' }, { end: 'a' }])).toEqual({
            count: 3,
            maxEnd: 'c',
        })
        expect(describePage([])).toEqual({ count: 0, maxEnd: null })
    })
})
