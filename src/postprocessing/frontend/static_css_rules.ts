import { addStaticCSSWhenPropertyTrue } from 'postprocessing/frontend/css_rules'
import { ChromeStorage } from 'storage/chrome_storage'

export default function addCssRules(storage: ChromeStorage): void {
    addStaticCSSWhenPropertyTrue('hideCompass', storage, `
    [data-qa="compass"] {
        display: none;
    }
    [class*="panorama-compass_compassContainer__"],
    [data-game-hud][class*="_compassContainer_"] {
        display: none;
    }
`)

}