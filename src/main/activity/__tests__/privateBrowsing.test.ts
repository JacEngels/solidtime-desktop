import { describe, expect, it, vi } from 'vitest'
import type { WindowInfo } from '../backend'
import {
    diaProfileCountScript,
    hidePrivateWindow,
    isPrivateBrowsing,
    privateModeScript,
    safariTitleScript,
} from '../privateBrowsing'

function windowOf(name: string, title = 'Secret page'): WindowInfo {
    return {
        id: 5,
        windowKey: 'key',
        title,
        info: { execName: name, name, path: `/Applications/${name}.app`, processId: 42 },
        os: 'darwin',
        position: { x: 0, y: 0, width: 100, height: 100, isFullScreen: false },
        usage: { memory: 0 },
        url: 'https://secret.test/',
    }
}

const isHidden = async (window: WindowInfo, platform: NodeJS.Platform, answer = '') =>
    isPrivateBrowsing(
        await hidePrivateWindow(window, platform, vi.fn().mockResolvedValue(`${answer}\n`))
    )

describe('hidePrivateWindow', () => {
    it('asks scriptable browsers on macOS', async () => {
        const run = vi.fn().mockResolvedValue('incognito\n')
        await hidePrivateWindow(windowOf('Google Chrome'), 'darwin', run)
        expect(run).toHaveBeenCalledWith(privateModeScript('Google Chrome', 'mode'))

        expect(await isHidden(windowOf('Google Chrome'), 'darwin', 'incognito')).toBe(true)
        expect(await isHidden(windowOf('Google Chrome'), 'darwin', 'normal')).toBe(false)
        expect(await isHidden(windowOf('Arc'), 'darwin', 'true')).toBe(true)
        expect(await isHidden(windowOf('Arc'), 'darwin', 'false')).toBe(false)
    })

    it('recognizes a Dia window without profiles as private', async () => {
        const run = vi.fn().mockResolvedValue('0\n')
        await hidePrivateWindow(windowOf('Dia'), 'darwin', run)
        expect(run).toHaveBeenCalledWith(diaProfileCountScript())

        expect(await isHidden(windowOf('Dia'), 'darwin', '0')).toBe(true)
        expect(await isHidden(windowOf('Dia'), 'darwin', '6')).toBe(false)
        expect(await isHidden(windowOf('Dia'), 'darwin', '')).toBe(false)
    })

    it('recognizes a private Safari window by its accessibility title', async () => {
        const run = vi.fn().mockResolvedValue('Start Page\n')
        const safari = windowOf('Safari')
        expect(await hidePrivateWindow(safari, 'darwin', run)).toBe(safari)
        expect(run).toHaveBeenCalledWith(safariTitleScript('Safari'))

        expect(await isHidden(safari, 'darwin', 'Start Page, Private Browsing')).toBe(true)
        expect(await isHidden(safari, 'darwin', 'Startpagina, privémodus')).toBe(true)
        expect(await isHidden(safari, 'darwin', 'About Private Browsing')).toBe(false)
    })

    it('keeps only the app name of a Safari window that can not be checked', async () => {
        for (const run of [
            vi.fn().mockRejectedValue(new Error('denied')),
            vi.fn().mockResolvedValue('missing value\n'),
            vi.fn().mockResolvedValue('\n'),
        ]) {
            const kept = await hidePrivateWindow(windowOf('Safari'), 'darwin', run)
            expect(kept).toMatchObject({
                title: 'Safari',
                url: undefined,
                info: { name: 'Safari' },
            })
            expect(JSON.stringify(kept)).not.toMatch(/secret/i)
        }
    })

    it('leaves nothing of the private window behind', async () => {
        const run = vi.fn().mockResolvedValue('incognito')
        const hidden = await hidePrivateWindow(windowOf('Brave Browser'), 'darwin', run)
        expect(JSON.stringify(hidden)).not.toMatch(/secret|brave|key|42/i)
        expect(hidden).toEqual(await hidePrivateWindow(windowOf('Vivaldi'), 'darwin', run))
    })

    it('does not run scripts for other apps or platforms', async () => {
        const run = vi.fn().mockResolvedValue('incognito')
        const chrome = windowOf('Google Chrome')
        expect(await hidePrivateWindow(chrome, 'win32', run)).toBe(chrome)
        const code = windowOf('Code')
        expect(await hidePrivateWindow(code, 'darwin', run)).toBe(code)
        expect(run).not.toHaveBeenCalled()
    })

    it('keeps the window when the browser can not be asked', async () => {
        const chrome = windowOf('Google Chrome')
        const run = vi.fn().mockRejectedValue(new Error('denied'))
        expect(await hidePrivateWindow(chrome, 'darwin', run)).toBe(chrome)
    })

    it.each([
        ['Firefox', 'Page — Private Browsing'],
        ['Firefox', 'Page — Privénavigatie'],
        ['Firefox', 'Mozilla Firefox — Private Browsing'],
        ['Firefox', 'Page — Mozilla Firefox Private Browsing'],
        ['firefox', 'Mozilla Firefox Private Browsing'],
        ['Microsoft Edge', 'Page and 2 more pages - [InPrivate] - Microsoft Edge'],
    ])('recognizes the title of %s: %s', async (name, title) => {
        expect(await isHidden(windowOf(name, title), 'win32')).toBe(true)
    })

    it.each([
        ['Firefox', 'Private Browsing — Mozilla Firefox'],
        ['Firefox', 'How to use Private Browsing'],
        ['Code', 'notes — Private Browsing'],
        ['Microsoft Edge', 'What is InPrivate? - Microsoft Edge'],
    ])('keeps the normal window of %s: %s', async (name, title) => {
        expect(await isHidden(windowOf(name, title), 'win32')).toBe(false)
    })
})
