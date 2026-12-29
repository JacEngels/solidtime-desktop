import { runJavaScriptForAutomation, type ScriptRunner } from './browserUrl'
import type { WindowInfo } from './backend'

const LITTLEBIRD = 'Littlebird'

/**
 * Prints the name of the open Littlebird chat, or nothing when another page is open.
 *
 * The window title is always "Littlebird", so this takes the accessibility tree (and
 * the Accessibility permission): the address tells whether a chat is open and the
 * current tab (or sidebar row, when the tab bar is hidden) carries its name. It stops
 * at the first match and only reads text inside it, so messages are never read.
 */
export const LITTLEBIRD_CHAT_SCRIPT = `
ObjC.import('AppKit')
ObjC.import('ApplicationServices')
ObjC.bindFunction('AXUIElementCreateApplication', ['id', ['int']])
ObjC.bindFunction('AXUIElementCopyAttributeValue', ['int', ['id', 'id', 'id *']])
ObjC.bindFunction('AXUIElementSetAttributeValue', ['int', ['id', 'id', 'id']])

function get(element, name) {
    const value = Ref()
    return $.AXUIElementCopyAttributeValue(element, $(name), value) === 0 ? value[0] : null
}
function text(element, name) {
    const value = get(element, name)
    return value ? String(ObjC.unwrap(value.description)) : ''
}
function find(element, matches, budget) {
    if (budget.left-- <= 0) return null
    if (matches(element)) return element
    const children = get(element, 'AXChildren')
    for (let i = 0; children && i < children.count; i++) {
        const found = find(children.objectAtIndex(i), matches, budget)
        if (found) return found
    }
    return null
}
function run() {
    if (!$.AXIsProcessTrusted()) throw new Error('No Accessibility permission')
    const apps = $.NSRunningApplication.runningApplicationsWithBundleIdentifier('com.genos.littlebird')
    if (!apps.count) return ''
    const app = $.AXUIElementCreateApplication(apps.objectAtIndex(0).processIdentifier)
    // Electron only builds the tree of its pages when asked to
    $.AXUIElementSetAttributeValue(app, $('AXManualAccessibility'), $.NSNumber.numberWithBool(true))
    const window = get(app, 'AXFocusedWindow') || get(app, 'AXMainWindow')
    if (!window) return ''
    const page = find(window, (e) => text(e, 'AXRole') === 'AXWebArea', { left: 50 })
    if (!page || !/#\\/chats\\/(?!all(?:[/?]|$))[^/?]+/.test(text(page, 'AXURL'))) return ''
    const current = find(page, (e) => text(e, 'AXARIACurrent') === 'page', { left: 1000 })
    const label = current && find(current, (e) => text(e, 'AXRole') === 'AXStaticText', { left: 20 })
    return label ? text(label, 'AXValue') : ''
}
`

export function isLittlebird(window: WindowInfo): boolean {
    return window.info.name === LITTLEBIRD
}

/** Replaces the fixed title of the Littlebird window by the name of the open chat. */
export async function withLittlebirdChat(
    window: WindowInfo,
    platform: NodeJS.Platform,
    run: ScriptRunner = runJavaScriptForAutomation
): Promise<WindowInfo> {
    if (platform !== 'darwin' || !isLittlebird(window)) return window
    try {
        const chat = (await run(LITTLEBIRD_CHAT_SCRIPT)).replace(/\s+/g, ' ').trim()
        return chat ? { ...window, title: chat } : window
    } catch {
        // Not allowed (Accessibility permission) or a timeout
        return window
    }
}
