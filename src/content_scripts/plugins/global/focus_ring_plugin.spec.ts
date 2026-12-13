import 'reflect-metadata'
import FocusRingPlugin from './focus_ring_plugin'
import { ChromeStorage } from 'storage/chrome_storage'
import { SettingsKeys } from 'storage/storage'

describe('Focus Area navigation', () => {
    it('updates immediately when enabled and when entering or leaving a game', () => {
        const originalWindow = global.window
        const originalDocument = global.document
        const values = new SettingsKeys()
        const listeners = new Map<keyof SettingsKeys, (value) => void>()
        const overlay = { style: { display: '' }, setAttribute: jest.fn(), append: jest.fn() }
        const svg = () => ({ style: {}, setAttribute: jest.fn(), append: jest.fn() })
        global.window = {
            location: { pathname: '/maps/world' },
            innerWidth: 1200, innerHeight: 800,
            addEventListener: jest.fn(), setInterval: jest.fn(),
        } as unknown as Window & typeof globalThis
        global.document = {
            body: { append: jest.fn() },
            createElement: () => overlay,
            createElementNS: svg,
            querySelector: () => null,
            querySelectorAll: () => [],
        } as unknown as Document
        const storage = {
            getCachedValue: (key: keyof SettingsKeys) => values[key],
            createListener: (key: keyof SettingsKeys, callback: (value) => void) => {
                listeners.set(key, callback)
                callback(values[key])
            },
        } as unknown as ChromeStorage
        try {
            const plugin = new FocusRingPlugin(storage)
            plugin.init()
            values.focusRingEnabled = true
            listeners.get('focusRingEnabled')(true)
            expect(overlay.style.display).toBe('')
            plugin.onPathChange('/game/test')
            expect(overlay.style.display).toBe('block')
            plugin.onPathChange('/duels/test')
            expect(overlay.style.display).toBe('block')
            plugin.onPathChange('/maps/world')
            expect(overlay.style.display).toBe('none')
        } finally {
            global.window = originalWindow
            global.document = originalDocument
        }
    })

    it('aligns HUD openings and updates them when Hide Compass changes in either order', () => {
        const originals = {
            window: global.window,
            document: global.document,
            HTMLElement: global.HTMLElement,
        }
        type Bounds = { left: number, top: number, right: number, bottom: number, width: number, height: number }
        const bounds = (left: number, top: number, right: number, bottom: number): Bounds => ({
            left, top, right, bottom, width: right - left, height: bottom - top,
        })
        class FakeElement {
            constructor(public rect: Bounds) {}
            getBoundingClientRect(): Bounds { return this.rect }
        }
        const modern = new FakeElement(bounds(692, 16, 932, 48))
        const classic = new FakeElement(bounds(16, 461, 64, 509))
        const zoom = new FakeElement(bounds(16, 528, 56, 576))
        const contacts = new FakeElement(bounds(16, 696, 120, 736))
        const score = new FakeElement(bounds(1255.5, 16, 1608, 84))
        const values = new SettingsKeys()
        values.hideCompass = true
        const listeners = new Map<keyof SettingsKeys, (value) => void>()
        const paths: Array<{ setAttribute: jest.Mock }> = []
        let maskElement: { append: jest.Mock }
        let poll: () => void
        global.HTMLElement = FakeElement as unknown as typeof HTMLElement
        global.window = {
            location: { pathname: '/game/test' }, innerWidth: 1624, innerHeight: 768,
            getComputedStyle: () => ({ display: 'block', visibility: 'visible', opacity: '1' }),
            addEventListener: jest.fn(), setInterval: (callback: () => void) => { poll = callback; return 1 },
        } as unknown as Window & typeof globalThis
        global.document = {
            body: { append: jest.fn() },
            createElement: () => ({ style: {}, setAttribute: jest.fn(), append: jest.fn() }),
            createElementNS: (_namespace: string, name: string) => {
                const element = { style: {}, setAttribute: jest.fn(), append: jest.fn() }
                if (name === 'path') paths.push(element)
                if (name === 'mask') maskElement = element
                return element
            },
            querySelector: () => null,
            querySelectorAll: (selector: string) => {
                if (selector.startsWith('[data-game-hud][class*="_compassContainer_"]')) return [modern]
                if (selector === '[data-qa="rounds-status"]') return [score]
                if (selector.includes('[data-qa="pano-zoom-in"]')) {
                    return selector.includes('[data-qa="compass"]:not(img)') ? [zoom, contacts, classic] : [zoom, contacts]
                }
                return []
            },
        } as unknown as Document
        const storage = {
            getCachedValue: (key: keyof SettingsKeys) => values[key],
            createListener: (key: keyof SettingsKeys, callback: (value) => void) => {
                listeners.set(key, callback)
                callback(values[key])
            },
        } as unknown as ChromeStorage
        try {
            const plugin = new FocusRingPlugin(storage)
            plugin.init()
            values.focusRingEnabled = true
            listeners.get('focusRingEnabled')(true)
            expect(maskElement.append).toHaveBeenCalledWith(expect.anything(), paths[0], paths[1])
            let mask = paths[1].setAttribute.mock.calls.slice(-1)[0][1] as string
            expect(mask).toContain('M 1249 10 L 1614 10 L 1614 90 L 1249 90 Z')
            expect(mask).toContain('M 8 522 L 126 522 L 126 760 L 8 760 Z')
            expect(mask).not.toContain('M 686 10')

            values.hideCompass = false
            listeners.get('hideCompass')(false)
            mask = paths[1].setAttribute.mock.calls.slice(-1)[0][1] as string
            expect(mask).toContain('M 686 10 L 938 10 L 938 54 L 686 54 Z')
            expect(mask).toContain('M 8 455 L 126 455 L 126 760 L 8 760 Z')

            score.rect = bounds(1230, 20, 1608, 100)
            poll()
            mask = paths[1].setAttribute.mock.calls.slice(-1)[0][1] as string
            expect(mask).toContain('M 1224 14 L 1614 14 L 1614 106 L 1224 106 Z')

            values.hideCompass = true
            listeners.get('hideCompass')(true)
            mask = paths[1].setAttribute.mock.calls.slice(-1)[0][1] as string
            expect(mask).not.toContain('M 686 10')
            expect(mask).toContain('M 8 522')
        } finally {
            global.window = originals.window
            global.document = originals.document
            global.HTMLElement = originals.HTMLElement
        }
    })
})
