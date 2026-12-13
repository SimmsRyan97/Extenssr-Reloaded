import addCssRules from './static_css_rules'
import { ChromeStorage } from 'storage/chrome_storage'

describe('popup-only accessibility', () => {
    it('does not install a game-page rule for the popup accessibility setting', () => {
        const storage = { createListener: jest.fn() }
        addCssRules(storage as unknown as ChromeStorage)
        const keys = storage.createListener.mock.calls.map(call => call[0])
        expect(keys).toContain('hideCompass')
        expect(keys).not.toContain('enableAccessibilityMode')
    })
})
