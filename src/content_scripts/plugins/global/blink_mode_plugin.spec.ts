import 'reflect-metadata'
import BlinkModePlugin from './blink_mode_plugin'
import { ChromeStorage } from 'storage/chrome_storage'
import { SettingsKeys } from 'storage/storage'

describe('Blink mode', () => {
    const originalWindow = global.window
    const originalDocument = global.document
    const originalObserver = global.MutationObserver
    let values: SettingsKeys
    let listeners: Map<keyof SettingsKeys, (value) => void>
    let onMutation: () => void
    let hidden: boolean
    let loading: boolean
    let result: boolean
    let backdrop: boolean
    let round: number
    let plugin: BlinkModePlugin

    beforeEach(() => {
        jest.useFakeTimers({ legacyFakeTimers: true })
        values = new SettingsKeys()
        listeners = new Map()
        hidden = false
        loading = false
        result = false
        backdrop = false
        round = 1
        const panorama = {
            classList: {
                add: () => { hidden = true },
                remove: () => { hidden = false },
            },
            querySelector: () => ({}),
        }
        global.document = {
            body: { appendChild: jest.fn() },
            head: { appendChild: jest.fn() },
            getElementById: () => null,
            createElement: () => ({ id: '', textContent: '' }),
            querySelector: (selector: string) => {
                if (selector === '[data-qa="panorama"]') return panorama
                if (selector === '[data-qa="panorama-canvas"]') return {
                    parentElement: { querySelector: () => loading ? {} : null },
                }
                if (selector.includes('current-round-number')) return { textContent: String(round) }
                if (selector.includes('standard-round-result')) return result ? {} : null
                if (selector.includes('overlay_backdrop')) return backdrop ? {} : null
                return null
            },
            querySelectorAll: () => hidden ? [panorama] : [],
        } as unknown as Document
        global.window = { location: { pathname: '/game/test' } } as unknown as Window & typeof globalThis
        global.MutationObserver = class {
            constructor(callback: () => void) { onMutation = callback }
            observe(): void { /* no-op */ }
        } as unknown as typeof MutationObserver
        const storage = {
            createListener: (key: keyof SettingsKeys, callback: (value) => void) => {
                listeners.set(key, callback)
                callback(values[key])
            },
        } as unknown as ChromeStorage
        plugin = new BlinkModePlugin(storage)
        plugin.init()
        plugin.onPathChange('/game/test')
    })

    afterEach(() => {
        jest.clearAllTimers()
        jest.useRealTimers()
        global.window = originalWindow
        global.document = originalDocument
        global.MutationObserver = originalObserver
    })

    it('applies the delay and visible time immediately when enabled during a round', () => {
        listeners.get('blinkRoundDelaySeconds')(2)
        listeners.get('blinkTimeSeconds')(1)
        listeners.get('blinkEnabled')(true)
        expect(hidden).toBe(true)
        jest.advanceTimersByTime(1999)
        expect(hidden).toBe(true)
        jest.advanceTimersByTime(1)
        expect(hidden).toBe(false)
        jest.advanceTimersByTime(1000)
        expect(hidden).toBe(true)
        listeners.get('blinkEnabled')(false)
        expect(hidden).toBe(false)
    })

    it('waits for the next round to finish loading and cancels previous timers', () => {
        listeners.get('blinkRoundDelaySeconds')(1)
        listeners.get('blinkEnabled')(true)
        result = true
        onMutation()
        result = false
        onMutation()
        jest.advanceTimersByTime(2000)
        expect(hidden).toBe(true)
        round = 2
        loading = true
        onMutation()
        jest.advanceTimersByTime(2000)
        expect(hidden).toBe(true)
        loading = false
        onMutation()
        jest.advanceTimersByTime(999)
        expect(hidden).toBe(true)
        jest.advanceTimersByTime(1)
        expect(hidden).toBe(false)
        jest.advanceTimersByTime(1500)
        expect(hidden).toBe(true)
    })

    it('clears the blackout and pending timers when leaving the game', () => {
        listeners.get('blinkRoundDelaySeconds')(2)
        listeners.get('blinkEnabled')(true)
        plugin.onPathChange('/maps/world')
        expect(hidden).toBe(false)
        jest.advanceTimersByTime(5000)
        expect(hidden).toBe(false)
    })

    it('can resume the same round after a non-result backdrop closes', () => {
        listeners.get('blinkEnabled')(true)
        backdrop = true
        onMutation()
        backdrop = false
        onMutation()
        expect(hidden).toBe(false)
        jest.advanceTimersByTime(1500)
        expect(hidden).toBe(true)
    })
})
