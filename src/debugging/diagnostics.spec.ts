import { DiagnosticEntry, installConsoleCapture } from './diagnostics'

describe('diagnostic console capture', () => {
    it('records console messages only when enabled while preserving the original calls', () => {
        let enabled = false
        const entries: DiagnosticEntry[] = []
        const target = {
            log: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn(),
        }
        const originalWarn = target.warn
        const originalError = target.error
        const setCapture = installConsoleCapture(target as unknown as Console, 'page', () => enabled, entry => entries.push(entry))
        setCapture(false)
        expect(target.warn).toBe(originalWarn)
        target.log('before')
        expect(entries).toHaveLength(0)
        enabled = true
        setCapture(true)
        expect(target.warn).not.toBe(originalWarn)
        target.error('failure', new Error('test error'))
        target.info('message', { status: 42 })
        enabled = false
        setCapture(false)
        expect(target.warn).toBe(originalWarn)
        expect(target.error).toBe(originalError)
        target.warn('after')
        expect(entries.map(entry => entry.level)).toEqual(['error', 'info'])
        expect(entries[0].message).toContain('test error')
        expect(entries[1].message).toContain('"status":42')
    })

    it('records a useful marker for circular data without breaking the caller', () => {
        const entries: DiagnosticEntry[] = []
        const target = { log: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }
        const setCapture = installConsoleCapture(target as unknown as Console, 'content', () => true, entry => entries.push(entry))
        setCapture(true)
        const circular: { self?: object } = {}
        circular.self = circular
        target.log(circular)
        expect(entries[0].message).toContain('unserializable value')
    })

    it('does not overwrite later console changes or duplicate entries after re-enabling', () => {
        let enabled = true
        const entries: DiagnosticEntry[] = []
        const target = { log: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }
        const setCapture = installConsoleCapture(target as unknown as Console, 'page', () => enabled, entry => entries.push(entry))
        setCapture(true)
        const previousWrapper = target.warn
        const laterWrapper = jest.fn((...args: unknown[]) => previousWrapper(...args))
        target.warn = laterWrapper
        enabled = false
        setCapture(false)
        expect(target.warn).toBe(laterWrapper)
        enabled = true
        setCapture(true)
        target.warn('one warning')
        expect(entries).toHaveLength(1)
        expect(entries[0].message).toBe('one warning')
        setCapture(false)
        expect(target.warn).toBe(laterWrapper)
    })
})
