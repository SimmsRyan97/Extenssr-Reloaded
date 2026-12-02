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
})
