import { aliasConfig } from 'injected_scripts/aliasing'
import { ContextCreator } from './canvas_manager'
import { PostprocessHandler } from './postprocess_handler'
import noCarVertexShader from './shaders/vertex.glsl'
import noCarFragmentShader from './shaders/fragment.glsl'

import { ChromeInjectedToContentBroker } from 'messaging/content_to_injected_broker'

declare global {
    interface Window {
        __extenssrStreetViewContainer?: HTMLElement | null
        __extenssrStreetViewSeenAt?: number
    }
}
export interface ContextObserver {
    onRelease(): void
}
export interface Dirtifier {
    dirtify(): void
}

// TODO: Remove this once there's a proper solution
export type OffscreenContext = WebGLRenderingContext & { hideCar: boolean, isMainProgram: boolean, noCarLocation: WebGLUniformLocation }
export default class WebGLContextWrapper {
    // (Potentially) on-screen canvas
    canvas: HTMLCanvasElement
    // Delay creating a proper context until first draw call.
    contextCreator: ContextCreator

    offscreenCanvas: HTMLCanvasElement
    offscreenContext: OffscreenContext
    requestedContextType: string

    oldDrawElements = null
    oldDrawArrays = null
    firstDrawProbeCount = 0
    initializationStartedAt = performance.now()
    initialized = false
    initProbeScheduled = false
    sawLikelyStreetViewShader = false
    rootDiscoveryLogs = 0

    observer: ContextObserver = null
    dirty = false
    dirtifier: Dirtifier
    broker: ChromeInjectedToContentBroker

    constructor(canvas: HTMLCanvasElement, contextCreator: ContextCreator, offscreenCanvas: HTMLCanvasElement, offscreenContext: WebGLRenderingContext, requestedContextType: string, broker: ChromeInjectedToContentBroker) {
        this.canvas = canvas
        this.offscreenCanvas = offscreenCanvas
        this.offscreenContext = Object.assign(offscreenContext, { hideCar: false, isMainProgram: false, noCarLocation: null })
        this.contextCreator = contextCreator
        this.requestedContextType = requestedContextType

        this.oldDrawArrays = this.offscreenContext.drawArrays
        this.oldDrawElements = this.offscreenContext.drawElements

        this.dirtifier = {
            dirtify: () => { this.dirty = true}
        }

        this.broker = broker

        const thees = this
        aliasConfig(this.offscreenContext, {
            drawElements: (oldDrawElements) => (function(...args) {
                thees.#preDraw()
                oldDrawElements.apply(offscreenContext, args)
                thees.onFirstDraw()
            }),
            drawArrays: (oldDrawArrays) => (function(...args) {
                thees.#preDraw()
                oldDrawArrays.apply(offscreenContext, args)
                thees.onFirstDraw()
            }),
            // TODO: this is a hack for the no car script; make this a proper postprocess step.
            shaderSource: (oldShaderSource) => (function(...args) {
                const source = args[1] as string
                const looksLikeStreetViewShader = typeof source === 'string'
                    && (source.includes('eyeDirection') || source.includes('ENABLE_TEXTURE'))
                if (looksLikeStreetViewShader) {
                    thees.sawLikelyStreetViewShader = true
                }
                // Do not rewrite shaders unless the hide-car effect is enabled.
                if (!thees.offscreenContext.hideCar) {
                    return oldShaderSource.apply(thees.offscreenContext, args)
                }
                const shader = args[0]
                if (!looksLikeStreetViewShader) {
                    return oldShaderSource.apply(thees.offscreenContext, args)
                }
                if (source.includes('ENABLE_TEXTURE')) {
                    return oldShaderSource.apply(thees.offscreenContext, args)
                }
                if (source.includes('gl_Position')) {
                    return oldShaderSource.apply(thees.offscreenContext, [shader, noCarVertexShader])
                }
                return oldShaderSource.apply(thees.offscreenContext, [shader, noCarFragmentShader])
            }),
            linkProgram: (oldLinkProgram) => (function(...args) {
                oldLinkProgram.apply(thees.offscreenContext, args)
                const program = args[0] as WebGLProgram
                const linked = thees.offscreenContext.getProgramParameter(program, thees.offscreenContext.LINK_STATUS)
                if (!linked) {
                    return
                }
                const location = thees.offscreenContext.getUniformLocation(program, 'hideCar')
                if (location == null) {
                    return
                }
                thees.offscreenContext.noCarLocation = location
                const oldUseProgram = thees.offscreenContext.useProgram
                thees.offscreenContext.useProgram = function (...args2) {
                    oldUseProgram.apply(thees.offscreenContext, args2)
                    thees.offscreenContext.isMainProgram = args2[0] === program
                }
            })
        })
        this.#aliasOptionalFirstDrawMethod('drawArraysInstanced')
        this.#aliasOptionalFirstDrawMethod('drawElementsInstanced')
        this.#aliasOptionalFirstDrawMethod('drawRangeElements')
        this.#startInitProbeLoop()
    }

    #startInitProbeLoop(): void {
        if (this.initProbeScheduled) {
            return
        }
        this.initProbeScheduled = true
        const tick = () => {
            if (this.initialized) {
                return
            }
            this.onFirstDraw()
            requestAnimationFrame(tick)
        }
        requestAnimationFrame(tick)
    }

    #aliasOptionalFirstDrawMethod(methodName: string): void {
        const ctx = this.offscreenContext as unknown as Record<string, unknown>
        const oldMethod = ctx[methodName]
        if (typeof oldMethod !== 'function') {
            return
        }
        const thees = this
        ctx[methodName] = function(...args: unknown[]) {
            thees.#preDraw()
            ;(oldMethod as (...methodArgs: unknown[]) => unknown).apply(thees.offscreenContext, args)
            thees.onFirstDraw()
        }
    }

    #aliasOptionalDirtifyMethod(methodName: string): void {
        const ctx = this.offscreenContext as unknown as Record<string, unknown>
        const oldMethod = ctx[methodName]
        if (typeof oldMethod !== 'function') {
            return
        }
        const thees = this
        ctx[methodName] = function(...args: unknown[]) {
            thees.#preDraw()
            ;(oldMethod as (...methodArgs: unknown[]) => unknown).apply(thees.offscreenContext, args)
            thees.dirtifier.dirtify()
        }
    }

    #isGameplayPath(): boolean {
        return /(?:^|\/)(game|challenge|duels|team-duels|battle-royale)(?:\/|$)/.test(window.location.pathname)
    }

    #hasPanoramaHost(): boolean {
        return Boolean(
            document.querySelector('[data-qa="panorama"]')
            || document.querySelector('[class*="game-layout__panorama"]')
            || document.querySelector('[class*="panorama"][class*="container"]')
        )
    }

    #streetViewContainerSelector(): string {
        return [
            '[data-extenssr-streetview-root="1"]',
            '#panorama-container[data-qa="panorama"]',
            '[data-qa="panorama"]',
            '[data-qa="panorama-canvas"]',
            '[role="region"][aria-label="Street View"]',
            '.mapsImagerySceneScene__root.widget-scene',
            '[class*="game-layout__panorama"]',
            '[class*="game_panorama"]',
            '[class*="panorama"][class*="container"]'
        ].join(', ')
    }

    #discoverStreetViewContainerFromDom(): HTMLElement | null {
        const candidates = Array.from(document.querySelectorAll(this.#streetViewContainerSelector()))
            .filter((node): node is HTMLElement => node instanceof HTMLElement)

        let best: HTMLElement | null = null
        let bestScore = 0
        for (const candidate of candidates) {
            const rect = candidate.getBoundingClientRect()
            if (rect.width <= 1 || rect.height <= 1) {
                continue
            }
            const area = rect.width * rect.height
            const dataQa = candidate.getAttribute('data-qa') || ''
            const ariaLabel = candidate.getAttribute('aria-label') || ''
            const className = candidate.className || ''
            const score = area
                + (ariaLabel === 'Street View' ? 8_000_000 : 0)
                + (dataQa.includes('panorama') ? 6_000_000 : 0)
                + (className.includes('mapsImagerySceneScene__root') ? 4_000_000 : 0)

            if (score > bestScore) {
                best = candidate
                bestScore = score
            }
        }

        if (!best) {
            return null
        }

        window.__extenssrStreetViewContainer = best
        window.__extenssrStreetViewSeenAt = Date.now()
        best.setAttribute('data-extenssr-streetview-root', '1')
        if (this.rootDiscoveryLogs < 3) {
            this.rootDiscoveryLogs += 1
            console.info('[Extenssr] StreetView root discovered from DOM.', {
                className: best.className,
            })
        }
        return best
    }

    #getStreetViewContainer(): HTMLElement | null {
        const nearestStreetViewContainer = this.canvas.closest(this.#streetViewContainerSelector()) as HTMLElement | null
        if (nearestStreetViewContainer) {
            return nearestStreetViewContainer
        }
        const explicitRoot = window.__extenssrStreetViewContainer
        if (explicitRoot && explicitRoot.isConnected) {
            return explicitRoot
        }
        return this.#discoverStreetViewContainerFromDom()
    }

    #isCanvasVisibleInViewport(): boolean {
        const rect = this.canvas.getBoundingClientRect()
        if (rect.width <= 1 || rect.height <= 1) {
            return false
        }
        const style = window.getComputedStyle(this.canvas)
        if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity || '1') <= 0.01) {
            return false
        }
        return rect.right > 0 && rect.bottom > 0 && rect.left < window.innerWidth && rect.top < window.innerHeight
    }

    #looksLikeStreetViewSceneCanvas(): boolean {
        const className = String(this.canvas.className || '')
        return className.includes('mapsImagerySceneScene__canvas') || className.includes('widget-scene-canvas')
    }

    #isInsideStreetViewContainer(): boolean {
        const explicitRoot = this.#getStreetViewContainer()
        if (explicitRoot && explicitRoot.contains(this.canvas)) {
            return true
        }

        if (explicitRoot) {
            const rootRect = explicitRoot.getBoundingClientRect()
            const canvasRect = this.canvas.getBoundingClientRect()
            if (rootRect.width > 0 && rootRect.height > 0 && canvasRect.width > 0 && canvasRect.height > 0) {
                const left = Math.max(rootRect.left, canvasRect.left)
                const top = Math.max(rootRect.top, canvasRect.top)
                const right = Math.min(rootRect.right, canvasRect.right)
                const bottom = Math.min(rootRect.bottom, canvasRect.bottom)
                const width = Math.max(0, right - left)
                const height = Math.max(0, bottom - top)
                const overlap = width * height
                const rootArea = rootRect.width * rootRect.height
                if (overlap / Math.max(rootArea, 1) > 0.75) {
                    return true
                }
            }
        }

        return this.canvas.closest(this.#streetViewContainerSelector()) !== null
    }

    #hasRecentStreetViewSignal(): boolean {
        const seenAt = window.__extenssrStreetViewSeenAt || 0
        return Date.now() - seenAt < 30_000
    }

    #isLikelyPanoramaCanvas(): boolean {
        if (!this.canvas.parentElement) {
            return false
        }

        const insideStreetView = this.#isInsideStreetViewContainer()
        const isVisible = this.#isCanvasVisibleInViewport()

        if (!isVisible && !this.sawLikelyStreetViewShader) {
            return false
        }

        // Never attach to generic canvases without either StreetView root evidence
        // or StreetView shader evidence.
        if (!insideStreetView && !this.sawLikelyStreetViewShader) {
            return false
        }

        const isGameplayOrPanoramaHost = this.#isGameplayPath() || this.#hasPanoramaHost()
        if (isGameplayOrPanoramaHost && insideStreetView && isVisible && this.#looksLikeStreetViewSceneCanvas()) {
            return true
        }

        const { width, height } = this.canvas
        const rect = this.canvas.getBoundingClientRect()
        const viewportWidth = Math.max(window.innerWidth, 1)
        const viewportHeight = Math.max(window.innerHeight, 1)
        const coversViewportMostly = rect.width >= viewportWidth * 0.55 && rect.height >= viewportHeight * 0.45
        const canvasAspect = width / Math.max(height, 1)
        const viewportAspect = viewportWidth / viewportHeight
        const similarAspect = Math.abs(canvasAspect - viewportAspect) < 0.4
        if ((isGameplayOrPanoramaHost || this.#hasRecentStreetViewSignal()) && coversViewportMostly && similarAspect && insideStreetView && isVisible) {
            return true
        }

        return this.sawLikelyStreetViewShader && isVisible && width >= 480 && height >= 240
    }

    #createOnscreenWebGLContext(): WebGLRenderingContext | null {
        return (
            this.contextCreator(this.requestedContextType)
            || this.contextCreator('webgl2')
            || this.contextCreator('webgl')
            || this.contextCreator('experimental-webgl')
        ) as WebGLRenderingContext | null
    }

    #finalizeAsPostProcess(webglContext: WebGLRenderingContext): void {
        if ((!this.#isInsideStreetViewContainer() && !this.sawLikelyStreetViewShader) || !this.#isCanvasVisibleInViewport()) {
            console.warn('[Extenssr] Blocking postprocess attach on non-StreetView canvas.', {
                requestedContextType: this.requestedContextType,
                canvasClass: this.canvas.className,
                size: `${this.canvas.width}x${this.canvas.height}`,
                visible: this.#isCanvasVisibleInViewport(),
            })
            return
        }
        this.offscreenContext.drawArrays = this.oldDrawArrays
        this.offscreenContext.drawElements = this.oldDrawElements
        this.initialized = true
        console.info('[Extenssr] Postprocess hook attached.', {
            requestedContextType: this.requestedContextType,
            canvasClass: this.canvas.className,
            size: `${this.canvas.width}x${this.canvas.height}`,
            insideStreetViewRoot: this.#isInsideStreetViewContainer(),
            sawStreetViewShader: this.sawLikelyStreetViewShader,
        })
        const dirtifier = this.dirtifier
        const thees = this
        const postProcessHandler = new PostprocessHandler(this.canvas, webglContext, this.offscreenCanvas, this.offscreenContext, dirtifier, this.broker)
        this.broker.createListener('takeScreenshot', '', async () => {
            const data = new Uint8Array(await (await new Promise<Blob>((resolve) => this.offscreenCanvas.toBlob(resolve, 'image/jpeg', 0.8))).arrayBuffer())
            return data
        })
        const cb = () => requestAnimationFrame(() => {
            if (this.canvas.width > 0 && this.canvas.height > 0 && this.canvas.isConnected) {
                postProcessHandler.onOfscreenCanvasDrawn()
                this.dirty = false
            }
            cb()
        })
        cb()
        aliasConfig(this.offscreenContext, {
            drawElements: (oldDrawElements) => (function(...args) {
                thees.#preDraw()
                if (thees.offscreenContext.isMainProgram && thees.offscreenContext.noCarLocation) {
                    thees.offscreenContext.uniform1fv(thees.offscreenContext.noCarLocation, [thees.offscreenContext.hideCar ? 0.0 : 1.0])
                }
                oldDrawElements.apply(thees.offscreenContext, args)
                dirtifier.dirtify()
            }),
            drawArrays: (oldDrawArrays) => (function(...args) {
                thees.#preDraw()
                oldDrawArrays.apply(thees.offscreenContext, args)
                dirtifier.dirtify()
            }),
        })
        this.#aliasOptionalDirtifyMethod('drawArraysInstanced')
        this.#aliasOptionalDirtifyMethod('drawElementsInstanced')
        this.#aliasOptionalDirtifyMethod('drawRangeElements')
    }

    #finalizeAsPassthrough(): void {
        this.offscreenContext.drawArrays = this.oldDrawArrays
        this.offscreenContext.drawElements = this.oldDrawElements
        this.initialized = true
        console.warn('[Extenssr] Postprocess hook fell back to passthrough.', {
            requestedContextType: this.requestedContextType,
            canvasClass: this.canvas.className,
            size: `${this.canvas.width}x${this.canvas.height}`,
            probeCount: this.firstDrawProbeCount,
        })
        this.#releaseContext()
        const thees = this
        // Treat this canvas as a 2D canvas, where everything from the offscreen one is just
        // copied verbatim.
        const canvas2DContext = this.contextCreator('2d') as CanvasRenderingContext2D
        const cb = () => requestAnimationFrame(() => {
            if (this.dirty) {
                canvas2DContext.drawImage(thees.offscreenCanvas, 0, 0)
            }
            this.dirty = false
            cb()
        })
        cb()
        aliasConfig(this.offscreenContext, {
            drawElements: (oldDrawElements) => (function(...args) {
                thees.#preDraw()
                oldDrawElements.apply(thees.offscreenContext, args)
                thees.dirtifier.dirtify()
            }),
            drawArrays: (oldDrawArrays) => (function(...args) {
                thees.#preDraw()
                oldDrawArrays.apply(thees.offscreenContext, args)
                thees.dirtifier.dirtify()
            }),
        })
        this.#aliasOptionalDirtifyMethod('drawArraysInstanced')
        this.#aliasOptionalDirtifyMethod('drawElementsInstanced')
        this.#aliasOptionalDirtifyMethod('drawRangeElements')
    }

    // Check if this should 
    onFirstDraw(): void {
        if (this.initialized) {
            return
        }

        this.firstDrawProbeCount += 1

        if (this.#isLikelyPanoramaCanvas()) {
            const webglContext = this.#createOnscreenWebGLContext()
            if (webglContext) {
                this.#finalizeAsPostProcess(webglContext)
                return
            }
        }

        // Google Maps can issue hundreds of draw calls before React attaches the
        // panorama host, so draw count is not a reliable initialization timeout.
        if (performance.now() - this.initializationStartedAt < 15_000) {
            return
        }

        this.#finalizeAsPassthrough()
    }
    #preDraw(): void {
        const { width, height } = this.canvas
        if (width != this.offscreenCanvas.width) {
            this.offscreenCanvas.width = width
        }
        if (height != this.offscreenCanvas.height) {
            this.offscreenCanvas.height = height
        }
    }
    // Release it from its mortal coil.
    #releaseContext(): void {
        if (this.observer) {
            this.observer.onRelease()
        }
        this.observer = null
    }
    setObserver(observer: ContextObserver): void {
        this.observer = observer
    }
}