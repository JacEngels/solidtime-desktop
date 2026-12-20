import { describe, expect, it, vi } from 'vitest'
import type { WindowInfo } from '../backend'
import {
    activeTabUrlScript,
    readActiveTabUrl,
    scriptableBrowser,
    withBrowserUrl,
} from '../browserUrl'

function windowOf(name: string, url?: string): WindowInfo {
    return {
        id: 1,
        title: 'YouTube',
        info: { execName: name, name, path: `/Applications/${name}.app`, processId: 42 },
        os: 'darwin',
        position: { x: 0, y: 0, width: 100, height: 100, isFullScreen: false },
        usage: { memory: 0 },
        url,
    }
}

describe('browser URL fallback', () => {
    it('knows Dia and Arc, case-insensitively', () => {
        expect(scriptableBrowser({ name: 'Dia', execName: 'Dia' })).toBe('Dia')
        expect(scriptableBrowser({ name: 'arc', execName: '' })).toBe('Arc')
        expect(scriptableBrowser({ name: 'Google Chrome', execName: 'Google Chrome' })).toBeNull()
        expect(activeTabUrlScript('Dia')).toBe(
            'tell application "Dia" to get URL of active tab of front window'
        )
    })

    it('adds the URL of the active tab on macOS', async () => {
        const run = vi.fn().mockResolvedValue('https://youtube.com\n')
        const result = await withBrowserUrl(windowOf('Dia'), 'darwin', run)
        expect(result.url).toBe('https://youtube.com')
        expect(run).toHaveBeenCalledWith(activeTabUrlScript('Dia'))
    })

    it('leaves other platforms, other apps and known URLs alone', async () => {
        const run = vi.fn().mockResolvedValue('https://youtube.com')
        expect((await withBrowserUrl(windowOf('Dia'), 'win32', run)).url).toBeUndefined()
        expect((await withBrowserUrl(windowOf('Code'), 'darwin', run)).url).toBeUndefined()
        expect((await withBrowserUrl(windowOf('Dia', 'https://a.test/'), 'darwin', run)).url).toBe(
            'https://a.test/'
        )
        expect(run).not.toHaveBeenCalled()
    })

    it('ignores errors and non-web URLs', async () => {
        expect(await readActiveTabUrl('Dia', vi.fn().mockRejectedValue(new Error('denied')))).toBe(
            undefined
        )
        expect(await readActiveTabUrl('Dia', vi.fn().mockResolvedValue('dia://settings'))).toBe(
            undefined
        )
    })
})
