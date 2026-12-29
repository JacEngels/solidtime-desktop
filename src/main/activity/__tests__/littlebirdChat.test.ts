import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WindowInfo } from '../backend'
import { withLittlebirdChat } from '../littlebirdChat'
import { XWinBackend } from '../xWinBackend'

const mocks = vi.hoisted(() => ({
    activeWindowAsync: vi.fn(),
    openWindowsAsync: vi.fn(),
    subscribeActiveWindow: vi.fn(() => 1),
    unsubscribeAllActiveWindow: vi.fn(),
    runJavaScript: vi.fn(),
}))

vi.mock('@miniben90/x-win', () => mocks)
vi.mock('../browserUrl', async (original) => ({
    ...(await original<typeof import('../browserUrl')>()),
    runJavaScriptForAutomation: mocks.runJavaScript,
}))

function windowOf(name: string, title = name): WindowInfo {
    return {
        id: 5,
        title,
        info: { execName: name, name, path: `/Applications/${name}.app`, processId: 42 },
        os: 'darwin',
        position: { x: 0, y: 0, width: 1920, height: 1050, isFullScreen: false },
        usage: { memory: 0 },
    }
}

describe('withLittlebirdChat', () => {
    it('uses the name of the open chat as title', async () => {
        const run = vi.fn().mockResolvedValue('Quote  for client\n')
        const result = await withLittlebirdChat(windowOf('Littlebird'), 'darwin', run)
        expect(result).toEqual(windowOf('Littlebird', 'Quote for client'))
    })

    it('keeps the window when no chat is open or it can not be read', async () => {
        const window = windowOf('Littlebird')
        expect(await withLittlebirdChat(window, 'darwin', vi.fn().mockResolvedValue('\n'))).toBe(
            window
        )
        const denied = vi.fn().mockRejectedValue(new Error('denied'))
        expect(await withLittlebirdChat(window, 'darwin', denied)).toBe(window)
    })

    it('does not run for other apps or platforms', async () => {
        const run = vi.fn()
        await withLittlebirdChat(windowOf('Code'), 'darwin', run)
        await withLittlebirdChat(windowOf('Littlebird'), 'win32', run)
        expect(run).not.toHaveBeenCalled()
    })
})

describe('XWinBackend with Littlebird in front', () => {
    beforeEach(() => {
        vi.useFakeTimers()
        mocks.runJavaScript.mockReset()
    })
    afterEach(() => vi.useRealTimers())

    it('notices a switch of chat without a window event, until another app is in front', async () => {
        mocks.activeWindowAsync.mockResolvedValue(windowOf('Littlebird'))
        mocks.runJavaScript.mockResolvedValue('First chat')
        const onChange = vi.fn<(window: WindowInfo) => void>()
        const titles = () => onChange.mock.calls.map(([window]) => window.title)

        const backend = new XWinBackend('darwin')
        await backend.start(onChange)
        await vi.advanceTimersByTimeAsync(5000)
        expect(titles()).toEqual(['First chat'])

        mocks.runJavaScript.mockResolvedValue('Second chat')
        await vi.advanceTimersByTimeAsync(5000)
        expect(titles()).toEqual(['First chat', 'Second chat'])

        mocks.activeWindowAsync.mockResolvedValue(windowOf('Code'))
        await vi.advanceTimersByTimeAsync(5000)
        const reads = mocks.runJavaScript.mock.calls.length
        await vi.advanceTimersByTimeAsync(30000)
        expect(mocks.runJavaScript).toHaveBeenCalledTimes(reads)
        await backend.stop()
    })

    it('stops looking when the backend stops', async () => {
        mocks.activeWindowAsync.mockResolvedValue(windowOf('Littlebird'))
        mocks.runJavaScript.mockResolvedValue('First chat')
        const backend = new XWinBackend('darwin')
        await backend.start(vi.fn())
        await vi.advanceTimersByTimeAsync(100)
        await backend.stop()
        const reads = mocks.runJavaScript.mock.calls.length
        await vi.advanceTimersByTimeAsync(30000)
        expect(mocks.runJavaScript).toHaveBeenCalledTimes(reads)
    })
})
