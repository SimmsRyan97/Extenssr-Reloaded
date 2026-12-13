import { createDiagnosticReport } from './diagnostic_report'
import { ChromeStorage } from 'storage/chrome_storage'
import ContentAndBackgroundMessageBroker from 'messaging/content_to_background_broker'
import { SettingsKeys } from 'storage/storage'

describe('diagnostic report', () => {
    const originals = new Map<string, PropertyDescriptor | undefined>()
    const setGlobal = (key: string, value: unknown) => {
        originals.set(key, Object.getOwnPropertyDescriptor(global, key))
        Object.defineProperty(global, key, { value, configurable: true, writable: true })
    }

    beforeEach(() => {
        const gl = { RENDERER: 1, VENDOR: 2, getExtension: () => null, getParameter: (key: number) => key === 1 ? 'GPU' : 'Vendor' }
        setGlobal('document', { createElement: () => ({ getContext: () => gl }) })
        setGlobal('window', { devicePixelRatio: 2 })
        setGlobal('screen', { width: 1920, height: 1080 })
        setGlobal('navigator', {
            userAgent: 'browser', platform: 'OS', hardwareConcurrency: 8, deviceMemory: 16,
            userAgentData: { getHighEntropyValues: jest.fn().mockResolvedValue({ fullVersionList: [{ brand: 'Chromium', version: '123.4' }] }) },
        })
        setGlobal('chrome', { runtime: { getManifest: () => ({ version: '3.12.3' }) } })
    })

    afterEach(() => {
        originals.forEach((value, key) => {
            if (value) {
                Object.defineProperty(global, key, value)
            } else {
                delete global[key]
            }
        })
        originals.clear()
    })

    it('includes browser, device, toggle and captured log details without unrelated settings', async () => {
        const settings = new SettingsKeys()
        settings.snowing = true
        settings.challengeSeed = 'private seed'
        const storage = {
            getCachedValue: (key: keyof SettingsKeys) => settings[key],
            getValue: jest.fn().mockResolvedValue([]),
        } as unknown as ChromeStorage
        const broker = { sendExternalMessage: jest.fn().mockResolvedValue([{ source: 'page', message: 'error' }]) } as unknown as ContentAndBackgroundMessageBroker
        const report = await createDiagnosticReport(storage, broker)
        expect(report).toEqual(expect.objectContaining({
            extensionVersion: '3.12.3',
            environment: expect.objectContaining({
                userAgent: 'browser', logicalCores: 8, memoryGB: 16,
                browser: { fullVersionList: [{ brand: 'Chromium', version: '123.4' }] },
                graphics: { renderer: 'GPU', vendor: 'Vendor' },
            }),
            settings: expect.objectContaining({ snowing: true }),
            diagnostics: [{ source: 'page', message: 'error' }],
        }))
        expect(report).not.toHaveProperty('settings.challengeSeed')
    })

    it('reports an unavailable background service instead of producing an empty success report', async () => {
        const storage = { getValue: jest.fn().mockResolvedValue([]) } as unknown as ChromeStorage
        const broker = { sendExternalMessage: jest.fn().mockResolvedValue(undefined) } as unknown as ContentAndBackgroundMessageBroker
        await expect(createDiagnosticReport(storage, broker)).rejects.toThrow('background service did not return diagnostics')
    })
})
