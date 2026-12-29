import { execFile } from 'child_process'
import type { WindowInfo } from './backend'

/**
 * Browsers x-win cannot read the URL of, but that answer the Chrome AppleScript
 * command. Keyed by lower case app name, valued by their AppleScript name.
 */
const SCRIPTABLE_BROWSERS: Record<string, string> = {
    dia: 'Dia',
    arc: 'Arc',
}

const OSASCRIPT_TIMEOUT_MS = 1500

export type ScriptRunner = (script: string) => Promise<string>

const osascript = (args: string[]): Promise<string> =>
    new Promise((resolve, reject) => {
        execFile('osascript', args, { timeout: OSASCRIPT_TIMEOUT_MS }, (error, stdout) =>
            error ? reject(error) : resolve(String(stdout))
        )
    })

export const runOsascript: ScriptRunner = (script) => osascript(['-e', script])

export const runJavaScriptForAutomation: ScriptRunner = (script) =>
    osascript(['-l', 'JavaScript', '-e', script])

/** AppleScript name of the browser when its URL can be read via the fallback. */
export function scriptableBrowser(
    info: Pick<WindowInfo['info'], 'name' | 'execName'>
): string | null {
    return (
        SCRIPTABLE_BROWSERS[(info.name ?? '').trim().toLowerCase()] ??
        SCRIPTABLE_BROWSERS[(info.execName ?? '').trim().toLowerCase()] ??
        null
    )
}

export function activeTabUrlScript(browser: string): string {
    return `tell application "${browser}" to get URL of active tab of front window`
}

/** URL of the active tab, or undefined when it can not be read (or is not a web page). */
export async function readActiveTabUrl(
    browser: string,
    run: ScriptRunner = runOsascript
): Promise<string | undefined> {
    try {
        const url = (await run(activeTabUrlScript(browser))).trim()
        return /^https?:\/\//i.test(url) ? url : undefined
    } catch {
        // Not allowed (Automation permission), no window, or a timeout
        return undefined
    }
}

/**
 * Adds the URL of browsers x-win does not support (macOS only), using the same
 * AppleScript as for Chrome. Needs the Automation permission for the browser.
 */
export async function withBrowserUrl(
    snapshot: WindowInfo,
    platform: NodeJS.Platform,
    run: ScriptRunner = runOsascript
): Promise<WindowInfo> {
    if (platform !== 'darwin' || snapshot.url) return snapshot
    const browser = scriptableBrowser(snapshot.info)
    if (!browser) return snapshot
    const url = await readActiveTabUrl(browser, run)
    return url ? { ...snapshot, url } : snapshot
}
