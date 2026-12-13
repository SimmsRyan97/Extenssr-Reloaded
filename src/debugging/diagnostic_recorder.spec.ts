import 'reflect-metadata'
import DiagnosticRecorder from './diagnostic_recorder'
import { DiagnosticEntry, installConsoleCapture, MAX_DIAGNOSTIC_ENTRIES } from './diagnostics'
import { ChromeStorage } from 'storage/chrome_storage'
import ContentAndBackgroundMessageBroker from 'messaging/content_to_background_broker'
import { SettingsKeys } from 'storage/storage'

jest.mock('./diagnostics', () => ({
    ...jest.requireActual('./diagnostics'),
    installConsoleCapture: jest.fn(() => jest.fn()),
}))

describe('diagnostic recording', () => {
    it('records opted-in toggle changes, bounds history and clears pending entries', async () => {
        jest.useFakeTimers({ legacyFakeTimers: true })
        const values = new SettingsKeys()
        const listeners = new Map<string, (value) => void>()
        const requests = new Map<string, (value?) => unknown>()
        const storage = {
            getCachedValue: (key: keyof SettingsKeys) => values[key],
            createListener: (key: keyof SettingsKeys, callback: (value) => void) => {
                listeners.set(key, callback)
                callback(values[key])
            },
            setValue: jest.fn().mockResolvedValue(undefined),
        } as unknown as ChromeStorage
        const broker = {
            createListener: (key: string, _name: string, callback: (value?) => unknown) => requests.set(key, callback),
        } as unknown as ContentAndBackgroundMessageBroker
        try {
            new DiagnosticRecorder(storage, broker)
            expect(installConsoleCapture).toHaveBeenCalled()
            const entry: DiagnosticEntry = { timestamp: 1, source: 'page', level: 'error', message: 'problem' }
            requests.get('diagnosticLog')(entry)
            expect(requests.get('getDiagnostics')()).toEqual([])
            listeners.get('debuggable')(true)
            listeners.get('snowing')(true)
            expect(requests.get('getDiagnostics')()).toEqual([
                expect.objectContaining({ source: 'setting', message: 'snowing: on' }),
            ])
            jest.runAllTimers()
            await Promise.resolve()
            await Promise.resolve()
            expect(storage.setValue).toHaveBeenCalledWith('diagnostics', [
                expect.objectContaining({ source: 'setting', message: 'snowing: on' }),
            ])
            for (let i = 0; i < MAX_DIAGNOSTIC_ENTRIES + 1; i++) {
                requests.get('diagnosticLog')({ ...entry, timestamp: i })
            }
            expect(requests.get('getDiagnostics')()).toHaveLength(MAX_DIAGNOSTIC_ENTRIES)
            await requests.get('clearDiagnostics')()
            jest.runAllTimers()
            expect(requests.get('getDiagnostics')()).toEqual([])
            expect(storage.setValue).toHaveBeenCalledWith('diagnostics', [])
            listeners.get('debuggable')(false)
            requests.get('diagnosticLog')(entry)
            expect(requests.get('getDiagnostics')()).toEqual([])
        } finally {
            jest.clearAllTimers()
            jest.useRealTimers()
        }
    })
})
