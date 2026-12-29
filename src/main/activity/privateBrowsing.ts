import { runOsascript, type ScriptRunner } from './browserUrl'
import type { WindowInfo } from './backend'

/** App name and title that replace everything about a private browser window. */
export const PRIVATE_BROWSING_NAME = 'Private browsing'

/**
 * Browsers that tell via AppleScript whether a window is private, with the window
 * property to ask for. Chromium has a mode (normal or incognito), Arc a boolean.
 */
const SCRIPTABLE_PRIVATE_MODE: Record<string, string> = {
    'Google Chrome': 'mode',
    'Google Chrome Beta': 'mode',
    'Google Chrome Dev': 'mode',
    'Google Chrome Canary': 'mode',
    Chromium: 'mode',
    'Brave Browser': 'mode',
    'Brave Browser Beta': 'mode',
    'Brave Browser Nightly': 'mode',
    'Microsoft Edge': 'mode',
    'Microsoft Edge Beta': 'mode',
    'Microsoft Edge Dev': 'mode',
    'Microsoft Edge Canary': 'mode',
    Opera: 'mode',
    'Opera GX': 'mode',
    Vivaldi: 'mode',
    Arc: 'incognito',
}

/** Dia names the profile of a window; only private windows have none. */
const DIA = 'Dia'

/**
 * Safari only shows it in the accessibility title ("Page, Private Browsing"), which
 * takes the Accessibility permission. Its texts in English and Dutch.
 */
const SAFARI_APPS = ['Safari', 'Safari Technology Preview']
const SAFARI_PRIVATE_TITLE = /, (private browsing|privémodus)$/i

/** Firefox and its forks end the title with this, after a dash or the brand name. */
const FIREFOX_APP = /firefox|librewolf|waterfox|floorp|zen/i
const FIREFOX_PRIVATE_TITLE =
    /(^|[—–-] |(firefox|developer edition|nightly|librewolf|waterfox|floorp|zen browser) )\(?(private browsing|privénavigatie)\)?$/i

/** Edge keeps the untranslated brand name InPrivate in the title. */
const EDGE_APP = /edge/i
const EDGE_PRIVATE_TITLE = /\[InPrivate\]/i

function isPrivateTitle(window: WindowInfo): boolean {
    const app = `${window.info.name} ${window.info.execName}`
    const title = window.title.trim()
    return (
        (FIREFOX_APP.test(app) && FIREFOX_PRIVATE_TITLE.test(title)) ||
        (EDGE_APP.test(app) && EDGE_PRIVATE_TITLE.test(title))
    )
}

export function privateModeScript(browser: string, property: string): string {
    // The check keeps the script from launching a browser that was just closed
    return `if application "${browser}" is running then tell application "${browser}" to get ${property} of front window`
}

export function diaProfileCountScript(): string {
    return `if application "${DIA}" is running then tell application "${DIA}" to count profiles of front window`
}

export function safariTitleScript(browser: string): string {
    return `tell application "System Events" to tell process "${browser}" to get value of attribute "AXTitle" of window 1`
}

/** Whether the front Safari window is private, or null when Safari can not be read. */
async function isPrivateSafari(browser: string, run: ScriptRunner): Promise<boolean | null> {
    try {
        const title = (await run(safariTitleScript(browser))).trim().normalize('NFC')
        if (!title || title === 'missing value') return null
        return SAFARI_PRIVATE_TITLE.test(title)
    } catch {
        // Not allowed (Accessibility or Automation permission), no window, or a timeout
        return null
    }
}

async function isPrivateByScript(window: WindowInfo, run: ScriptRunner): Promise<boolean> {
    if (window.info.name === DIA) {
        try {
            return (await run(diaProfileCountScript())).trim() === '0'
        } catch {
            return false
        }
    }
    const property = Object.hasOwn(SCRIPTABLE_PRIVATE_MODE, window.info.name)
        ? SCRIPTABLE_PRIVATE_MODE[window.info.name]
        : undefined
    if (!property) return false
    try {
        const answer = (await run(privateModeScript(window.info.name, property))).trim()
        return answer === 'incognito' || answer === 'true'
    } catch {
        // Not allowed (Automation permission), no window, or a timeout
        return false
    }
}

/**
 * The same stand-in for every private window of every browser, so switching tabs,
 * windows or browsers in private mode stays one activity.
 */
function privateBrowsingWindow(os: string): WindowInfo {
    return {
        id: 0,
        title: PRIVATE_BROWSING_NAME,
        info: {
            execName: PRIVATE_BROWSING_NAME,
            name: PRIVATE_BROWSING_NAME,
            path: '',
            processId: 0,
        },
        os,
        position: { x: 0, y: 0, width: 0, height: 0, isFullScreen: false },
        usage: { memory: 0 },
    }
}

/** Replaces a window whose title shows that it is private. Works on every platform. */
export function hidePrivateTitle(window: WindowInfo): WindowInfo {
    return isPrivateTitle(window) ? privateBrowsingWindow(window.os) : window
}

/**
 * Replaces a private browser window; on macOS also asks the browser itself. A Safari
 * window that can not be checked keeps only the app name, since it may be private.
 */
export async function hidePrivateWindow(
    window: WindowInfo,
    platform: NodeJS.Platform,
    run: ScriptRunner = runOsascript
): Promise<WindowInfo> {
    if (isPrivateTitle(window)) return privateBrowsingWindow(window.os)
    if (platform !== 'darwin') return window

    if (SAFARI_APPS.includes(window.info.name)) {
        const isPrivate = await isPrivateSafari(window.info.name, run)
        if (isPrivate === null) return { ...window, title: window.info.name, url: undefined }
        return isPrivate ? privateBrowsingWindow(window.os) : window
    }

    return (await isPrivateByScript(window, run)) ? privateBrowsingWindow(window.os) : window
}

export function isPrivateBrowsing(window: WindowInfo): boolean {
    return window.info.name === PRIVATE_BROWSING_NAME
}
