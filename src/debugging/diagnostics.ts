export type DiagnosticEntry = {
    timestamp: number
    source: 'page' | 'content' | 'background' | 'setting'
    level: 'log' | 'info' | 'warn' | 'error' | 'debug' | 'change'
    message: string
}

const MAX_MESSAGE_LENGTH = 2000
export const MAX_DIAGNOSTIC_ENTRIES = 500
export const DIAGNOSTIC_FLAG = 'data-extenssr-debugging'
export const DIAGNOSTIC_MESSAGE = '__extenssrDiagnostic'

function formatValue(value: unknown): string {
    if (value instanceof Error) {
        return value.stack || `${value.name}: ${value.message}`
    }
    if (typeof value === 'string') {
        return value
    }
    if (value === undefined) {
        return 'undefined'
    }
    try {
        return JSON.stringify(value) ?? String(value)
    } catch (error) {
        return `[unserializable value: ${error instanceof Error ? error.message : String(error)}]`
    }
}

export function installConsoleCapture(
    target: Console,
    source: DiagnosticEntry['source'],
    isEnabled: () => boolean,
    onEntry: (entry: DiagnosticEntry) => void,
): (enabled: boolean) => void {
    const levels = ['log', 'info', 'warn', 'error', 'debug'] as const
    type Level = typeof levels[number]
    const installed = new Map<Level, { original: (...args: unknown[]) => void, wrapper: (...args: unknown[]) => void }>()
    return (enabled: boolean) => {
        if (enabled && installed.size === 0) {
            for (const level of levels) {
                const original = target[level]
                const wrapper = (...args: unknown[]) => {
                    original.apply(target, args)
                    if (installed.get(level)?.wrapper === wrapper && isEnabled()) {
                        onEntry({ timestamp: Date.now(), source, level, message: args.map(formatValue).join(' ').slice(0, MAX_MESSAGE_LENGTH) })
                    }
                }
                installed.set(level, { original, wrapper })
                target[level] = wrapper
            }
        } else if (!enabled) {
            for (const [level, { original, wrapper }] of installed) {
                if (target[level] === wrapper) {
                    target[level] = original
                }
            }
            installed.clear()
        }
    }
}

export function captureWindowErrors(source: 'page' | 'content', isEnabled: () => boolean, onEntry: (entry: DiagnosticEntry) => void): void {
    window.addEventListener('error', event => {
        if (isEnabled()) {
            onEntry({ timestamp: Date.now(), source, level: 'error', message: formatValue(event.error || event.message).slice(0, MAX_MESSAGE_LENGTH) })
        }
    })
    window.addEventListener('unhandledrejection', event => {
        if (isEnabled()) {
            onEntry({ timestamp: Date.now(), source, level: 'error', message: `Unhandled rejection: ${formatValue(event.reason)}`.slice(0, MAX_MESSAGE_LENGTH) })
        }
    })
}
