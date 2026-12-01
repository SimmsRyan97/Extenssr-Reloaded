import { ChromeInjectedToContentBroker } from 'messaging/content_to_injected_broker'
import { aliasConfig } from './aliasing'
import DirectCanvasPostprocessor from '../postprocessing/backend/direct_canvas_postprocessor'

const streetViewCanvasSelector = 'canvas.mapsImagerySceneScene__canvas.widget-scene-canvas'
const streetViewRootSelector = '[data-extenssr-streetview-root="1"], .mapsImagerySceneScene__root.widget-scene, [role="region"][aria-label="Street View"], [data-qa="panorama"], [data-qa="panorama-canvas"]'

export function watchContextDraws(context: WebGLRenderingContext | WebGL2RenderingContext, onDraw: () => void): void {
    const wrap = (oldMethod: (...args) => void) => function(...args) {
        oldMethod.apply(context, args)
        onDraw()
    }
    const methods = {
        drawArrays: wrap,
        drawElements: wrap,
        clear: wrap,
    }
    for (const name of ['drawArraysInstanced', 'drawElementsInstanced', 'drawRangeElements']) {
        if (typeof context[name] === 'function') {
            methods[name] = wrap
        }
    }
    aliasConfig(context, methods)
}

export default function canvasInject(broker: ChromeInjectedToContentBroker): void {
    const contexts = new WeakMap<HTMLCanvasElement, WebGLRenderingContext | WebGL2RenderingContext>()
    const overlays = new WeakMap<HTMLCanvasElement, DirectCanvasPostprocessor>()
    const failedOverlays = new WeakSet<HTMLCanvasElement>()

    const watchContext = (canvas: HTMLCanvasElement, context: WebGLRenderingContext | WebGL2RenderingContext): void => {
        if (contexts.has(canvas)) {
            return
        }
        contexts.set(canvas, context)
        watchContextDraws(context, () => {
            const overlay = overlays.get(canvas) || attachOverlay(canvas, context)
            if (overlay && context.getParameter(context.FRAMEBUFFER_BINDING) === null) {
                // Cache even while disabled: Google clears its drawing buffer after compositing.
                overlay.captureFrame()
            }
        })
    }

    aliasConfig(HTMLCanvasElement.prototype, {
        getContext: (oldGetContext) => function(...args) {
            const context = oldGetContext.apply(this, args)
            if (context && (args[0] === 'webgl' || args[0] === 'webgl2' || args[0] === 'experimental-webgl')
                && this.getAttribute('data-engine') !== 'extenssr-overlay') {
                watchContext(this, context)
            }
            return context
        }
    })

    const isVisible = (canvas: HTMLCanvasElement): boolean => {
        const rect = canvas.getBoundingClientRect()
        const style = window.getComputedStyle(canvas)
        return rect.width > 1
            && rect.height > 1
            && style.display !== 'none'
            && style.visibility !== 'hidden'
            && Number(style.opacity || '1') > 0.01
    }

    const attachOverlay = (candidate: HTMLCanvasElement, context: WebGLRenderingContext | WebGL2RenderingContext): DirectCanvasPostprocessor | null => {
        if (failedOverlays.has(candidate) || !candidate.matches(streetViewCanvasSelector) || !isVisible(candidate) || !candidate.closest(streetViewRootSelector)) {
            return null
        }
        watchContext(candidate, context)
        try {
            const overlay = new DirectCanvasPostprocessor(candidate, broker)
            overlays.set(candidate, overlay)
            return overlay
        } catch (error) {
            failedOverlays.add(candidate)
            console.error('[Extenssr] Failed to attach GLSL overlay.', error)
            return null
        }
    }

    const attachOverlays = (): void => {
        for (const candidate of Array.from(document.querySelectorAll(streetViewCanvasSelector))) {
            if (!(candidate instanceof HTMLCanvasElement) || overlays.has(candidate) || !isVisible(candidate)) {
                continue
            }
            const context = contexts.get(candidate) || candidate.getContext('webgl2') || candidate.getContext('webgl')
            if (context) {
                attachOverlay(candidate, context)
            }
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