import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import Popup from './popup'
import { SettingsKeys } from 'storage/storage'
import { ChromeStorage } from 'storage/chrome_storage'
import ContentAndBackgroundMessageBroker from 'messaging/content_to_background_broker'

describe('popup accessibility', () => {
    function renderPopup(accessible: boolean): string {
        const values = new SettingsKeys()
        values.enableAccessibilityMode = accessible
        const storage = {
            getCachedValue: (key: keyof SettingsKeys) => values[key],
        } as unknown as ChromeStorage
        return renderToStaticMarkup(<Popup storage={storage} messageBroker={{} as ContentAndBackgroundMessageBroker} />)
    }

    it('only applies the larger high-contrast styling when the setting is enabled', () => {
        const normal = renderPopup(false)
        const accessible = renderPopup(true)
        expect(normal).toContain('data-accessibility-mode="off"')
        expect(normal).not.toContain('#005fcc')
        expect(accessible).toContain('data-accessibility-mode="on"')
        expect(accessible).toContain('font-size:16px!important')
        expect(accessible).toContain('#005fcc')
    })

    it('labels effect switches and associates the active tab with its panel', () => {
        const html = renderPopup(true)
        expect(html).toContain('aria-label="Grayscale"')
        expect(html).toContain('aria-describedby="setting-grayscale-description"')
        expect(html).toContain('id="setting-grayscale-description"')
        expect(html).toContain('aria-describedby="blink-description"')
        expect(html).toContain('id="nav-tab-0"')
        expect(html).toContain('aria-controls="nav-tabpanel-0"')
        expect(html).toContain('aria-labelledby="nav-tab-0"')
    })
})
