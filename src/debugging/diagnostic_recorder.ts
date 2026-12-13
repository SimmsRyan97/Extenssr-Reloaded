import { ChromeStorage } from 'storage/chrome_storage'
import ContentAndBackgroundMessageBroker from 'messaging/content_to_background_broker'
import { SettingsKeys } from 'storage/storage'
import { DiagnosticEntry, installConsoleCapture, MAX_DIAGNOSTIC_ENTRIES } from './diagnostics'

export default class DiagnosticRecorder {
    private entries: DiagnosticEntry[]
    private enabled: boolean
    private pending: ReturnType<typeof setTimeout> | null = null
    private saveQueue: Promise<void> = Promise.resolve()
    private readonly reportError = console.error.bind(console)

    constructor(private storage: ChromeStorage, broker: ContentAndBackgroundMessageBroker) {
        this.entries = storage.getCachedValue('diagnostics').slice(-MAX_DIAGNOSTIC_ENTRIES)
        this.enabled = storage.getCachedValue('debuggable')
        const setConsoleCapture = installConsoleCapture(console, 'background', () => this.enabled, entry => this.record(entry))
        storage.createListener('debuggable', enabled => {
            this.enabled = enabled
            setConsoleCapture(enabled)
        })
        const defaults = new SettingsKeys()
        for (const key of Object.keys(defaults) as (keyof SettingsKeys)[]) {
            if (key === 'debuggable' || typeof defaults[key] !== 'boolean') {
                continue
            }
            let previous = storage.getCachedValue(key)
            storage.createListener(key, value => {
                if (typeof value === 'boolean' && value !== previous) {
                    this.record({ timestamp: Date.now(), source: 'setting', level: 'change', message: `${key}: ${value ? 'on' : 'off'}` })
                }
                previous = value
            })
        }
        broker.createListener('diagnosticLog', '', entry => this.record(entry))
        broker.createListener('getDiagnostics', '', () => this.entries.slice())
        broker.createListener('clearDiagnostics', '', async () => {
            this.entries = []
            if (this.pending !== null) {
                clearTimeout(this.pending)
                this.pending = null
            }
            await this.persist()
        })
    }

    record(entry: DiagnosticEntry): void {
        if (!this.enabled) {
            return
        }
        this.entries.push(entry)
        if (this.entries.length > MAX_DIAGNOSTIC_ENTRIES) {
            this.entries.splice(0, this.entries.length - MAX_DIAGNOSTIC_ENTRIES)
        }
        if (this.pending === null) {
            this.pending = setTimeout(() => {
                this.pending = null
                this.persist().catch(error => this.reportError('[Extenssr] Failed to save diagnostics.', error))
            }, 500)
        }
    }

    private persist(): Promise<void> {
        const entries = this.entries.slice()
        this.saveQueue = this.saveQueue.catch(error => {
            this.reportError('[Extenssr] Previous diagnostics save failed.', error)
        }).then(() => this.storage.setValue('diagnostics', entries))
        return this.saveQueue
    }
}
