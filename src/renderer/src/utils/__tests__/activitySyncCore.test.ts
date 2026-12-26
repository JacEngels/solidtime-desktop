import { describe, expect, it } from 'vitest'
import {
    ICON_RETRY_MS,
    MAX_ICON_LENGTH,
    advanceCursor,
    applyExclusions,
    chunk,
    cursorStorageKey,
    hasMore,
    iconCandidates,
    iconKey,
    iconsToUpload,
    initialCursor,
    isBrowserApp,
    isExcludedApp,
    isExcludedUrl,
    isUploadableIcon,
    mergeIconCandidates,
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
            { app_name: 'Slack', window_title: 'a', url: null },
            { app_name: 'Firefox', window_title: 'b', url: 'https://bank.com/a' },
            { app_name: 'Firefox', window_title: 'c', url: 'https://ok.com/a' },
        ]
        expect(
            applyExclusions(rows, { excluded_apps: ['slack'], excluded_domains: ['bank.com'] })
        ).toEqual([rows[2]])
    })

    it('hides the title of browsers without a readable url while domains are excluded', () => {
        const rows = [
            { app_name: 'Dia', window_title: 'My bank account', url: null },
            { app_name: 'Firefox', window_title: 'My bank account', url: 'not a url' },
            { app_name: 'Code', window_title: 'main.ts', url: null },
            { app_name: 'Google Chrome', window_title: 'New Tab', url: 'chrome://newtab/' },
        ]
        expect(
            applyExclusions(rows, { excluded_apps: [], excluded_domains: ['bank.com'] })
        ).toEqual([
            { app_name: 'Dia', window_title: 'Dia', url: null },
            { app_name: 'Firefox', window_title: 'Firefox', url: null },
            rows[2],
            rows[3],
        ])
        expect(applyExclusions(rows, { excluded_apps: [], excluded_domains: [' '] })).toEqual(rows)
    })

    it('recognizes browsers by name', () => {
        for (const name of [
            'Google Chrome',
            'google-chrome',
            'Google Chrome Canary',
            'Safari',
            'org.mozilla.firefox',
            'firefox.exe',
            'Firefox Developer Edition',
            'Brave Browser',
            'Microsoft Edge',
            'Microsoft Edge Beta',
            'Opera GX',
            'Arc',
            'Dia',
        ]) {
            expect(isBrowserApp(name), name).toBe(true)
        }
        for (const name of ['Code', 'Slack', 'Arc Studio', 'Epic Games Launcher', 'Media', '']) {
            expect(isBrowserApp(name), name).toBe(false)
        }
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

describe('icons', () => {
    it('collects apps (case-insensitive) and domains of activity', () => {
        expect(
            iconCandidates([
                { app_name: 'Code', url: null },
                { app_name: 'code', url: null },
                { app_name: 'Google Chrome', url: 'https://www.GitHub.com/x' },
                { app_name: 'Google Chrome', url: 'not a url' },
            ])
        ).toEqual({ apps: ['Code', 'Google Chrome'], domains: ['github.com'] })
        expect(
            mergeIconCandidates(
                { apps: ['Code'], domains: ['a.com'] },
                { apps: ['CODE', 'Slack'], domains: ['a.com', 'b.com'] }
            )
        ).toEqual({ apps: ['Code', 'Slack'], domains: ['a.com', 'b.com'] })
    })

    it('skips icons the server has and recent misses', () => {
        const now = 10 * ICON_RETRY_MS
        const known = new Set([iconKey('app', 'Code')])
        const missedAt = {
            [iconKey('app', 'Slack')]: now - 1000,
            [iconKey('app', 'Figma')]: now - ICON_RETRY_MS,
        }
        expect(
            iconsToUpload(['code', 'Slack', 'Figma', 'Zoom'], 'app', known, missedAt, now)
        ).toEqual(['Figma', 'Zoom'])
    })

    it('only uploads image data URLs within the size limit', () => {
        expect(isUploadableIcon('data:image/png;base64,iVBORw0KGgo=')).toBe(true)
        expect(isUploadableIcon('data:text/html;base64,PGh0bWw+')).toBe(false)
        expect(isUploadableIcon('https://example.com/icon.png')).toBe(false)
        expect(isUploadableIcon(null)).toBe(false)
        expect(isUploadableIcon('data:image/png;base64,' + 'A'.repeat(MAX_ICON_LENGTH))).toBe(false)
        expect(chunk([1, 2, 3], 2)).toEqual([[1, 2], [3]])
    })
})
