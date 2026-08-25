import { aliasConfig } from './aliasing'
import CanvasManager, { ElementCreatorFactory } from '../postprocessing/backend/canvas_manager'
import { ChromeInjectedToContentBroker } from 'messaging/content_to_injected_broker'

declare global {
    interface Window {
        __extenssrStreetViewContainer?: HTMLElement | null
        __extenssrStreetViewSeenAt?: number
    }
}

export default function canvasInject(broker: ChromeInjectedToContentBroker): void {
    /**
     * This script hijacks the canvas element and its getContext method. The goal is to intersect draw
     * calls made for displaying streetview panoramas, such that Extenssr can add post processing.
     */
    // Cache non-wrapped version of document.createElement.
    const elementCreator = document.createElement
    const elementFactory: ElementCreatorFactory =
        (elementName: string): HTMLElement => elementCreator.apply(document, [elementName])

    // Probe all common WebGL context strings, including webgl2.
    const webGLStrings = ['webgl2', 'webgl', 'experimental-webgl', 'moz-webgl', 'webkit-3d']
    const detectWebGLSupport = (): boolean => {
        // This is a necessary, but not sufficient condition.
        if (!window.WebGLRenderingContext) {
            return false
        }
        const canvas = elementFactory('canvas') as HTMLCanvasElement
        for (const s of webGLStrings) {
            const ctx = canvas.getContext(s)
            if (ctx) {
                return true
            }
        }
        return false
    }

    const supportsWebGL = detectWebGLSupport()
    console.log('[Extenssr] canvasInject start', { supportsWebGL })
    if (!supportsWebGL) {
        console.warn('[Extenssr] WebGL probe failed at startup; continuing with runtime hook installation.')
    }

    // Lessgoooooooooo
    const manager = new CanvasManager(elementFactory, broker)
    let skippedWebglContextLogs = 0
    let gameplayFallbackIntercepts = 0
    let lastRootDiscoveryAt = 0
    const streetViewContainerSelector = [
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
    const isKnownGameplayPath = (path: string): boolean => /(?:^|\/)(game|challenge|duels|team-duels|battle-royale)(?:\/|$)/.test(path)
    const hasInGameLayout = (): boolean => document.querySelector('header') === null
    const hasPanoramaHost = (): boolean => Boolean(
        document.querySelector('[data-qa="panorama"]')
        || document.querySelector('[class*="game-layout__panorama"]')
        || document.querySelector('[class*="panorama"][class*="container"]')
    )
    const shouldInterceptNow = (): boolean => {
        if (isKnownGameplayPath(window.location.pathname)) {
            return true
        }
        if (hasInGameLayout()) {
            return true
        }
        return hasPanoramaHost()
    }
    const hasRecentStreetViewSignal = (): boolean => {
        const seenAt = window.__extenssrStreetViewSeenAt || 0
        return Date.now() - seenAt < 30_000
    }
    const isVisibleInViewport = (el: HTMLElement): boolean => {
        const rect = el.getBoundingClientRect()
        if (rect.width <= 1 || rect.height <= 1) {
            return false
        }
        const style = window.getComputedStyle(el)
        if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity || '1') <= 0.01) {
            return false
        }
        return rect.right > 0 && rect.bottom > 0 && rect.left < window.innerWidth && rect.top < window.innerHeight
    }
    const discoverStreetViewRootFromDom = (): HTMLElement | null => {
        const candidates = Array.from(document.querySelectorAll(streetViewContainerSelector))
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
        return best
    }
    const getStreetViewRoot = (): HTMLElement | null => {
        const explicitRoot = window.__extenssrStreetViewContainer
        if (explicitRoot && explicitRoot.isConnected) {
            return explicitRoot
        }
        if (!shouldInterceptNow()) {
            return null
        }
        const now = Date.now()
        if (now - lastRootDiscoveryAt < 500) {
            return null
        }
        lastRootDiscoveryAt = now
        return discoverStreetViewRootFromDom()
    }
    const geometryMatchesStreetViewRoot = (canvas: HTMLCanvasElement): boolean => {
        const root = getStreetViewRoot()
        if (!root) {
            return false
        }
        const rootRect = root.getBoundingClientRect()
        const canvasRect = canvas.getBoundingClientRect()
        if (rootRect.width <= 0 || rootRect.height <= 0 || canvasRect.width <= 0 || canvasRect.height <= 0) {
            return false
        }

        const left = Math.max(rootRect.left, canvasRect.left)
        const top = Math.max(rootRect.top, canvasRect.top)
        const right = Math.min(rootRect.right, canvasRect.right)
        const bottom = Math.min(rootRect.bottom, canvasRect.bottom)
        const width = Math.max(0, right - left)
        const height = Math.max(0, bottom - top)
        const overlap = width * height
        const rootArea = rootRect.width * rootRect.height
        const overlapRatio = overlap / Math.max(rootArea, 1)
        return overlapRatio > 0.75
    }
    const looksLikeStreetViewSceneCanvas = (canvas: HTMLCanvasElement): boolean => {
        const className = String(canvas.className || '')
        return className.includes('mapsImagerySceneScene__canvas') || className.includes('widget-scene-canvas')
    }
    const shouldUseGameplayFallback = (canvas: HTMLCanvasElement, contextType: string): boolean => {
        if (!contextType.includes('webgl')) {
            return false
        }
        if (!shouldInterceptNow()) {
            return false
        }
        if (window.__extenssrStreetViewContainer) {
            return false
        }
        if (gameplayFallbackIntercepts >= 4) {
            return false
        }

        const knownSize = canvas.width > 0 && canvas.height > 0
        if (knownSize) {
            const nearViewport = canvas.width >= window.innerWidth * 0.25 && canvas.height >= window.innerHeight * 0.25
            const defaultUninitializedSize = canvas.width === 300 && canvas.height === 150
            if (!nearViewport && !defaultUninitializedSize) {
                return false
            }
        }

        gameplayFallbackIntercepts += 1
        console.info('[Extenssr] Using early gameplay WebGL fallback intercept.', {
            type: contextType,
            size: `${canvas.width}x${canvas.height}`,
            fallbackCount: gameplayFallbackIntercepts,
        })
        return true
    }
    const isStreetViewCanvasCandidate = (canvas: HTMLCanvasElement, contextType: string): boolean => {
        const explicitRoot = getStreetViewRoot()
        if (explicitRoot && explicitRoot.contains(canvas)) {
            return true
        }

        if (canvas.closest(streetViewContainerSelector)) {
            return true
        }

        if (looksLikeStreetViewSceneCanvas(canvas) && isVisibleInViewport(canvas)
            && (isKnownGameplayPath(window.location.pathname) || hasPanoramaHost() || hasRecentStreetViewSignal())) {
            return true
        }

        if (geometryMatchesStreetViewRoot(canvas)) {
            return true
        }

        if (shouldUseGameplayFallback(canvas, contextType)) {
            return true
        }

        return false
    }

    aliasConfig(HTMLCanvasElement.prototype, {
        getContext: (oldGetContext) => (function(...args) {
            const canvas = this as HTMLCanvasElement
            const contextType = String(args[0] || '')
            if (canvas.getAttribute('data-engine') === 'extenssr-backing') {
                return oldGetContext.apply(canvas, args)
            }
            if (!isStreetViewCanvasCandidate(canvas, contextType)) {
                if (contextType.includes('webgl') && skippedWebglContextLogs < 6) {
                    skippedWebglContextLogs += 1
                    console.info('[Extenssr] Skipping non-streetview WebGL canvas.', {
                        type: contextType,
                        size: `${canvas.width}x${canvas.height}`,
                        inGameplay: isKnownGameplayPath(window.location.pathname),
                        hasRecentStreetViewSignal: hasRecentStreetViewSignal(),
                        geometryMatchesStreetViewRoot: geometryMatchesStreetViewRoot(canvas),
                    })
                }
                return oldGetContext.apply(canvas, args)
            }
            if (!shouldInterceptNow()) {
                return oldGetContext.apply(canvas, args)
            }
            const creator = (...newArgs) => oldGetContext.apply(canvas, newArgs)
            return manager.onContextRequested(canvas, creator, args)
        })
    })

    // Keep interception at the prototype level only.
    // Wrapping canvases returned from createElement can recursively re-enter our
    // own getContext hook and produce duplicate wrappers for the same canvas.
}

