import { observePagePath } from './observe_page_path'

describe('SPA path observation', () => {
    it('detects navigation from DOM updates and history without repeating unchanged paths', () => {
        const originalWindow = global.window
        const originalDocument = global.document
        const originalObserver = global.MutationObserver
        let onMutation: () => void
        let onPopstate: () => void
        const location = { pathname: '/maps/world' }
        global.window = {
            location,
            addEventListener: (_name, listener) => { onPopstate = listener },
        } as unknown as Window & typeof globalThis
        global.document = { documentElement: {} } as unknown as Document
        global.MutationObserver = class {
            constructor(callback: () => void) { onMutation = callback }
            observe(): void { /* no-op */ }
        } as unknown as typeof MutationObserver
        try {
            const onPath = jest.fn()
            observePagePath(onPath)
            onMutation()
            expect(onPath).toHaveBeenCalledTimes(1)
            location.pathname = '/game/first'
            onMutation()
            location.pathname = '/game/second'
            onMutation()
            location.pathname = '/maps/world'
            onPopstate()
            expect(onPath.mock.calls.map(call => call[0])).toEqual(['/maps/world', '/game/first', '/game/second', '/maps/world'])
        } finally {
            global.window = originalWindow
            global.document = originalDocument
            global.MutationObserver = originalObserver
        }
    })
})
