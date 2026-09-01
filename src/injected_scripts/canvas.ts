import { ChromeInjectedToContentBroker } from 'messaging/content_to_injected_broker'
import DirectCanvasPostprocessor from '../postprocessing/backend/direct_canvas_postprocessor'

const streetViewCanvasSelector = 'canvas.mapsImagerySceneScene__canvas.widget-scene-canvas'
const streetViewRootSelector = '[role="region"][aria-label="Street View"], [data-qa="panorama"], [data-qa="panorama-canvas"]'

export default function canvasInject(broker: ChromeInjectedToContentBroker): void {
    const attachedOverlays = new WeakSet<HTMLCanvasElement>()

    const isVisible = (canvas: HTMLCanvasElement): boolean => {
        const rect = canvas.getBoundingClientRect()
        const style = window.getComputedStyle(canvas)
        return rect.width > 1
            && rect.height > 1
            && style.display !== 'none'
            && style.visibility !== 'hidden'
            && Number(style.opacity || '1') > 0.01
    }

    const attachOverlays = (): void => {
        for (const candidate of Array.from(document.querySelectorAll(streetViewCanvasSelector))) {
            if (!(candidate instanceof HTMLCanvasElement) || attachedOverlays.has(candidate) || !isVisible(candidate)) {
                continue
            }
            if (!candidate.closest(streetViewRootSelector)) {
                continue
            }
            attachedOverlays.add(candidate)
            new DirectCanvasPostprocessor(candidate, broker)
        }
    }

    const observer = new MutationObserver(attachOverlays)
    observer.observe(document.documentElement, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['class', 'style']
    })

    const watch = (): void => {
        attachOverlays()
        window.setTimeout(watch, 250)
    }

    watch()
}