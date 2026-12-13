import 'reflect-metadata'
import CSSEffectMaterialHandler from './css_effect_material_handler'
import { addCss } from './css_rules'
import { ChromeStorage } from 'storage/chrome_storage'
import { ILogger } from 'logging/logging'

jest.mock('./css_rules', () => ({ addCss: jest.fn() }))

describe('CSS panorama effects', () => {
    it('applies effects to the postprocessing overlay as well as Street View', () => {
        const listeners = new Map<string, (value: boolean) => void>()
        const storage = { createListener: (key: string, listener: (value: boolean) => void) => listeners.set(key, listener) }
        const logger = { withTag: jest.fn() }
        new CSSEffectMaterialHandler(storage as unknown as ChromeStorage, logger as unknown as ILogger)
        listeners.get('grayscale')(true)
        listeners.get('invert')(true)
        listeners.get('sepia')(true)
        listeners.get('mirror')(true)
        const css = jest.mocked(addCss).mock.calls.slice(-1)[0][1]
        expect(css).toContain('canvas.widget-scene-canvas')
        expect(css).toContain('canvas[data-engine="extenssr-overlay"]')
        expect(css).toContain('filter: grayscale() invert(1) sepia(1);')
        expect(css).toContain('transform: scaleX(-1);')
    })
})
