import { describe, expect, it } from 'vitest'
import {
    advanceCursor,
    cursorStorageKey,
    filterExcluded,
    hasMore,
    initialCursor,
    isExcludedApp,
    isExcludedUrl,
    parseCursor,
} from '../activitySyncCore'

describe('cursor storage', () => {
    it('builds the key per server and account', () => {
        expect(cursorStorageKey('http://localhost:8000', 'u1')).toBe(
            'activity_sync_cursor:http://localhost:8000:u1'
        )
    })

    it('starts at now minus the retention window', () => {
        const now = Date.parse('2026-12-20T12:00:00.000Z')
        expect(initialCursor(now, 30)).toEqual({
            activities: '2026-11-20T12:00:00.000Z',
            idlePeriods: '2026-11-20T12:00:00.000Z',
        })
    })

    it('parses valid cursors and rejects garbage', () => {
        const valid = {
            activities: '2026-12-01T00:00:00.000Z',
            idlePeriods: '2026-12-02T00:00:00.000Z',
        }
        expect(parseCursor(JSON.stringify(valid))).toEqual(valid)
        expect(parseCursor(null)).toBeNull()
        expect(parseCursor('{')).toBeNull()
        expect(parseCursor('{"activities":"x","idlePeriods":"y"}')).toBeNull()
    })
})

describe('exclusions', () => {
    it('matches apps case-insensitively and exactly', () => {
        expect(isExcludedApp('Slack', ['slack'])).toBe(true)
        expect(isExcludedApp('Slack Helper', ['slack'])).toBe(false)
    })

    it('matches domains and subdomains, ignoring www', () => {
        const excluded = ['bank.com', 'WWW.Private.org']
        expect(isExcludedUrl('https://www.bank.com/login', excluded)).toBe(true)
        expect(isExcludedUrl('https://my.bank.com/', excluded)).toBe(true)
        expect(isExcludedUrl('https://private.org/x', excluded)).toBe(true)
        expect(isExcludedUrl('https://notbank.com/', excluded)).toBe(false)
        expect(isExcludedUrl('https://bank.com.evil.io/', excluded)).toBe(false)
        expect(isExcludedUrl(null, excluded)).toBe(false)
        expect(isExcludedUrl('not a url', excluded)).toBe(false)
    })

    it('filters activities on both app and domain', () => {
        const rows = [
            { app_name: 'Slack', url: null },
            { app_name: 'Firefox', url: 'https://bank.com/a' },
            { app_name: 'Firefox', url: 'https://ok.com/a' },
        ]
        expect(
            filterExcluded(rows, { excluded_apps: ['slack'], excluded_domains: ['bank.com'] })
        ).toEqual([rows[2]])
    })
})

describe('advanceCursor', () => {
    const current = '2026-12-20T10:00:00.000Z'

    it('moves to the latest end of the page', () => {
        expect(advanceCursor(current, { count: 3, maxEnd: '2026-12-20T11:00:00.000Z' }, 500)).toBe(
            '2026-12-20T11:00:00.000Z'
        )
    })

    it('keeps the cursor for an empty page', () => {
        expect(advanceCursor(current, { count: 0, maxEnd: null }, 500)).toBe(current)
    })

    it('keeps the cursor when a partial page did not advance it', () => {
        expect(advanceCursor(current, { count: 2, maxEnd: current }, 500)).toBe(current)
    })

    it('bumps by 1 ms when a full page does not advance the cursor', () => {
        expect(advanceCursor(current, { count: 500, maxEnd: current }, 500)).toBe(
            '2026-12-20T10:00:00.001Z'
        )
    })
})

describe('hasMore', () => {
    it('is true while any page is full', () => {
        expect(
            hasMore(
                [
                    { count: 500, maxEnd: 'x' },
                    { count: 1, maxEnd: 'y' },
                ],
                500
            )
        ).toBe(true)
        expect(hasMore([{ count: 499, maxEnd: 'x' }], 500)).toBe(false)
    })
})
