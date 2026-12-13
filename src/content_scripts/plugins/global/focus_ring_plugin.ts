import { GlobalPlugin } from '../../endpoint_transition_handler'
import { inject, injectable } from 'inversify'
import config from '../../../inversify.config'
import { ChromeStorage } from 'storage/chrome_storage'

type FocusShape = 'circle' | 'square' | 'triangle' | 'star'

@injectable()
export default class FocusRingPlugin implements GlobalPlugin {
    #storage: ChromeStorage
    #overlay: HTMLDivElement | null = null
    #maskPath: SVGPathElement | null = null
    #hudPath: SVGPathElement | null = null
    #outlinePath: SVGPathElement | null = null
    #path = window.location.pathname
    #onResize = () => this.#render()
    #mapHovered = false
    #hoveredMapElement: HTMLElement | null = null
    #escBypassUntil = 0
    #uiBypassActive = false
    #lastBypassState = false
    #statePollId: number | null = null
    #lastMapRectKey = ''
    #lastHudWindows = ''
    #onPointerMove = (event: PointerEvent) => {
        const target = event.target instanceof Element ? event.target : null
        const hoveredMap = target?.closest(this.#guessMapSelector())
        const hovered = !!hoveredMap
        this.#hoveredMapElement = hoveredMap instanceof HTMLElement ? hoveredMap : null
        if (hovered !== this.#mapHovered) {
            this.#mapHovered = hovered
            this.#render()
        }
    }
    #onKeyDown = (event: KeyboardEvent) => {
        if (event.key === 'Escape') {
            this.#escBypassUntil = Date.now() + 50
            this.#render()
        }
    }

    constructor(
        @inject(config.ChromeStorage) storage: ChromeStorage,
    ) {
        this.#storage = storage

        storage.createListener('focusRingEnabled', () => this.#render())
        storage.createListener('focusRingSize', () => this.#render())
        storage.createListener('focusRingShape', () => this.#render())
        storage.createListener('hideCompass', () => this.#render())
        window.addEventListener('resize', this.#onResize)
        window.addEventListener('pointermove', this.#onPointerMove, { passive: true })
        window.addEventListener('keydown', this.#onKeyDown)
    }

    init(): void {
        this.#startStatePolling()
        this.#render()
    }

    onPathChange(path: string): void {
        this.#path = path
        this.#render()
    }

    #isGameplayPath(): boolean {
        return /^\/(game|challenge|duels|team-duels|battle-royale)(?:\/|$)/.test(this.#path)
    }

    #guessMapSelector(): string {
        return [
            '.game-layout__guess-map',
            '[data-qa="guess-map"]',
            '[data-qa="guess-map__canvas"]',
        ].join(',')
    }

    #uiBypassSelector(): string {
        return [
            '[data-qa="close-round-result"]',
            '[data-qa="result-view-bottom"]',
            '[data-qa="result-layout"]',
            '.result-layout',
        ].join(',')
    }

    #settingsOverlaySelector(): string {
        return [
            '.game-settings',
            '[class*="game-settings"]',
            '[class*="in-game-settings"]',
            '[class*="pause-menu"]',
            '[data-qa="in-game-settings"]',
            '[data-qa="in-game-menu"]',
            '[data-qa="settings-modal"]',
            '[data-qa="settings-dialog"]',
            '[role="dialog"]',
            '[aria-modal="true"]',
        ].join(',')
    }

    #isVisibleElement(element: Element | null): boolean {
        if (!element || !(element instanceof HTMLElement)) {
            return false
        }
        const style = window.getComputedStyle(element)
        if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) {
            return false
        }
        const rect = element.getBoundingClientRect()
        return rect.width > 0 && rect.height > 0
    }

    #hasVisibleMatch(selector: string): boolean {
        return Array.from(document.querySelectorAll(selector)).some((node) => this.#isVisibleElement(node))
    }

    #hasVisibleSettingsOverlay(): boolean {
        const settingsNodes = Array.from(document.querySelectorAll(this.#settingsOverlaySelector()))
        const nodeMatch = settingsNodes.some((node) => {
            if (!this.#isVisibleElement(node)) {
                return false
            }
            const text = (node.textContent || '').toLowerCase()
            return text.includes('settings') || text.includes('resume game') || text.includes('leave game')
        })
        if (nodeMatch) {
            return true
        }

        const visibleButtons = Array.from(document.querySelectorAll('button, [role="button"]'))
            .filter((node) => this.#isVisibleElement(node))
            .map((node) => (node.textContent || '').toLowerCase().replace(/\s+/g, ' ').trim())

        const hasResume = visibleButtons.some((text) => text.includes('resume game'))
        const hasLeave = visibleButtons.some((text) => text.includes('leave game'))
        const hasSettingsHeader = Array.from(document.querySelectorAll('h1, h2, [role="heading"]'))
            .filter((node) => this.#isVisibleElement(node))
            .some((node) => (node.textContent || '').toLowerCase().includes('settings'))

        return (hasResume && hasLeave) || hasSettingsHeader
    }

    #rectKey(rect: DOMRect): string {
        return [
            Math.round(rect.left),
            Math.round(rect.top),
            Math.round(rect.right),
            Math.round(rect.bottom),
        ].join('|')
    }

    #buildWindowPath(width: number, height: number, left: number, top: number, right: number, bottom: number): string {
        const clampedLeft = Math.max(0, Math.min(width, left))
        const clampedTop = Math.max(0, Math.min(height, top))
        const clampedRight = Math.max(0, Math.min(width, right))
        const clampedBottom = Math.max(0, Math.min(height, bottom))
        if (clampedRight - clampedLeft <= 1 || clampedBottom - clampedTop <= 1) {
            return ''
        }
        return this.#buildRectPath(clampedLeft, clampedTop, clampedRight, clampedBottom)
    }

    #buildHudWindows(width: number, height: number): string {
        const windows: string[] = []
        const hideCompass = this.#storage.getCachedValue('hideCompass')
        const padding = 6

        const visibleRects = (selector: string): DOMRect[] => Array.from(document.querySelectorAll(selector))
            .filter(node => this.#isVisibleElement(node))
            .map(node => node.getBoundingClientRect())

        if (!hideCompass) {
            const compass = visibleRects('[data-game-hud][class*="_compassContainer_"], [class*="panorama-compass_compassContainer__"]')
                .find(rect => rect.top < height / 2)
            if (compass) {
                windows.push(this.#buildWindowPath(width, height,
                    Math.floor(compass.left) - padding, Math.floor(compass.top) - padding,
                    Math.ceil(compass.right) + padding, Math.ceil(compass.bottom) + padding))
            }
        }

        const score = visibleRects('[data-qa="rounds-status"]')[0]
            || visibleRects('[data-game-hud][class*="_status_"]')[0]
        if (score) {
            windows.push(this.#buildWindowPath(width, height,
                Math.floor(score.left) - padding, Math.floor(score.top) - padding,
                Math.ceil(score.right) + padding, Math.ceil(score.bottom) + padding))
        } else {
            windows.push(this.#buildWindowPath(width, height, width - 340, 8, width - 8, 128))
        }

        const controls = [
            '[data-qa="pano-zoom-in"]',
            '[data-qa="pano-zoom-out"]',
            '[data-qa="in-game-settings-button"]',
            '[data-qa="more-actions-toggle"]',
            '[data-qa="undo-move"]',
            '[data-qa="set-checkpoint"]',
            '[data-qa="return-to-start"]',
            '[data-game-hud][class*="_contacts_"]',
        ]
        if (!hideCompass) {
            controls.push('[data-qa="compass"]:not(img)')
        }
        const controlRects = visibleRects(controls.join(','))
            .filter(rect => rect.left < width / 2 && rect.top > height * 0.4 && rect.width < width / 2)
        const left = controlRects.length ? Math.min(8, ...controlRects.map(rect => Math.floor(rect.left) - padding)) : 8
        const top = controlRects.length
            ? Math.min(...controlRects.map(rect => Math.floor(rect.top) - padding))
            : height - (hideCompass ? 240 : 300)
        const right = controlRects.length ? Math.max(122, ...controlRects.map(rect => Math.ceil(rect.right) + padding)) : 122
        windows.push(this.#buildWindowPath(width, height, left, top, right, height - 8))

        return windows.filter(Boolean).join(' ')
    }

    #computeBypassState(): boolean {
        return this.#uiBypassActive || Date.now() < this.#escBypassUntil
    }

    #startStatePolling(): void {
        if (this.#statePollId !== null) {
            return
        }

        this.#statePollId = window.setInterval(() => {
            const uiBypassNow = this.#hasVisibleMatch(this.#uiBypassSelector()) || this.#hasVisibleSettingsOverlay()
            const bypassNow = uiBypassNow || Date.now() < this.#escBypassUntil
            let mapRectChanged = false
            const hudChanged = !bypassNow && this.#storage.getCachedValue('focusRingEnabled') && this.#isGameplayPath()
                && this.#buildHudWindows(window.innerWidth, window.innerHeight) !== this.#lastHudWindows
            if (this.#mapHovered) {
                const mapElement = this.#hoveredMapElement
                    ?? (document.querySelector(this.#guessMapSelector()) as HTMLElement | null)
                if (this.#isVisibleElement(mapElement)) {
                    const mapRectKey = this.#rectKey(mapElement.getBoundingClientRect())
                    mapRectChanged = mapRectKey !== this.#lastMapRectKey
                    this.#lastMapRectKey = mapRectKey
                }
            } else if (this.#lastMapRectKey.length > 0) {
                this.#lastMapRectKey = ''
            }

            if (uiBypassNow !== this.#uiBypassActive || bypassNow !== this.#lastBypassState || mapRectChanged || hudChanged) {
                this.#uiBypassActive = uiBypassNow
                this.#lastBypassState = bypassNow
                this.#render()
            }
        }, 50)
    }

    #buildRectPath(left: number, top: number, right: number, bottom: number): string {
        return this.#pointsToPath([
            [left, top],
            [right, top],
            [right, bottom],
            [left, bottom],
        ])
    }

    #ensureElements(): void {
        if (this.#overlay && this.#maskPath && this.#hudPath && this.#outlinePath) {
            return
        }

        const overlay = document.createElement('div')
        overlay.setAttribute('data-qa', 'extenssr__focus-ring-overlay')
        Object.assign(overlay.style, {
            position: 'fixed',
            inset: '0',
            pointerEvents: 'none',
            zIndex: '9998',
        })

        const svgNs = 'http://www.w3.org/2000/svg'
        const svg = document.createElementNS(svgNs, 'svg')
        svg.setAttribute('data-qa', 'extenssr__focus-ring-svg')
        svg.setAttribute('width', '100%')
        svg.setAttribute('height', '100%')
        svg.setAttribute('preserveAspectRatio', 'none')
        Object.assign(svg.style, {
            position: 'absolute',
            inset: '0',
            pointerEvents: 'none',
        })

        const defs = document.createElementNS(svgNs, 'defs')
        const mask = document.createElementNS(svgNs, 'mask')
        mask.setAttribute('id', 'extenssr-focus-area-mask')
        mask.setAttribute('mask-type', 'luminance')
        mask.setAttribute('maskUnits', 'userSpaceOnUse')
        mask.setAttribute('x', '0')
        mask.setAttribute('y', '0')
        mask.setAttribute('width', '100%')
        mask.setAttribute('height', '100%')

        const maskBackground = document.createElementNS(svgNs, 'rect')
        maskBackground.setAttribute('width', '100%')
        maskBackground.setAttribute('height', '100%')
        maskBackground.setAttribute('fill', 'white')

        const maskPath = document.createElementNS(svgNs, 'path')
        maskPath.setAttribute('fill', 'black')
        const hudPath = document.createElementNS(svgNs, 'path')
        hudPath.setAttribute('fill', 'black')
        mask.append(maskBackground, maskPath, hudPath)
        defs.append(mask)

        const blackout = document.createElementNS(svgNs, 'rect')
        blackout.setAttribute('width', '100%')
        blackout.setAttribute('height', '100%')
        blackout.setAttribute('fill', 'rgba(0,0,0,0.99)')
        blackout.setAttribute('mask', 'url(#extenssr-focus-area-mask)')

        const outlinePath = document.createElementNS(svgNs, 'path')
        outlinePath.setAttribute('fill', 'none')
        outlinePath.setAttribute('stroke', 'rgba(255,255,255,0.35)')
        outlinePath.setAttribute('stroke-width', '1')

        svg.append(defs, blackout, outlinePath)
        overlay.append(svg)
        ;(document.body || document.documentElement).append(overlay)

        this.#overlay = overlay
        this.#maskPath = maskPath
        this.#hudPath = hudPath
        this.#outlinePath = outlinePath
    }

    #pointsToPath(points: Array<[number, number]>): string {
        const [first, ...rest] = points
        const segs = rest.map(([x, y]) => `L ${x} ${y}`).join(' ')
        return `M ${first[0]} ${first[1]} ${segs} Z`
    }

    #buildShapePath(shape: FocusShape, cx: number, cy: number, radius: number): string {
        if (shape === 'circle') {
            return [
                `M ${cx} ${cy - radius}`,
                `A ${radius} ${radius} 0 1 0 ${cx} ${cy + radius}`,
                `A ${radius} ${radius} 0 1 0 ${cx} ${cy - radius}`,
                'Z',
            ].join(' ')
        }

        if (shape === 'square') {
            const half = radius
            return this.#pointsToPath([
                [cx - half, cy - half],
                [cx + half, cy - half],
                [cx + half, cy + half],
                [cx - half, cy + half],
            ])
        }

        if (shape === 'triangle') {
            const half = radius
            return this.#pointsToPath([
                [cx, cy - half],
                [cx - half, cy + half],
                [cx + half, cy + half],
            ])
        }

        const outer = radius
        const inner = radius * 0.45
        const points: Array<[number, number]> = []
        for (let i = 0; i < 10; i++) {
            const angle = (-Math.PI / 2) + (i * Math.PI / 5)
            const r = i % 2 === 0 ? outer : inner
            points.push([cx + (Math.cos(angle) * r), cy + (Math.sin(angle) * r)])
        }
        return this.#pointsToPath(points)
    }

    #render(): void {
        const enabled = this.#storage.getCachedValue('focusRingEnabled')
        if (!enabled || !this.#isGameplayPath()) {
            if (this.#overlay) {
                this.#overlay.style.display = 'none'
            }
            return
        }

        this.#uiBypassActive = this.#hasVisibleMatch(this.#uiBypassSelector()) || this.#hasVisibleSettingsOverlay()
        const bypass = this.#computeBypassState()
        this.#lastBypassState = bypass
        if (bypass) {
            if (this.#overlay) {
                this.#overlay.style.display = 'none'
            }
            return
        }

        this.#ensureElements()
        if (!this.#overlay || !this.#maskPath || !this.#hudPath || !this.#outlinePath) {
            return
        }

        this.#overlay.style.display = 'block'

        const size = Math.max(10, Math.min(100, this.#storage.getCachedValue('focusRingSize')))
        const shape = this.#storage.getCachedValue('focusRingShape')
        const width = Math.max(1, window.innerWidth)
        const height = Math.max(1, window.innerHeight)
        const radius = (Math.min(width, height) * size) / 200
        const cx = width / 2
        const cy = height / 2

        const innerShape = this.#buildShapePath(shape, cx, cy, radius)
        const hudHoles = this.#buildHudWindows(width, height)
        this.#lastHudWindows = hudHoles

        let mapHole = ''
        const mapElement = this.#hoveredMapElement
            ?? (document.querySelector(this.#guessMapSelector()) as HTMLElement | null)
        if (this.#mapHovered && this.#isVisibleElement(mapElement)) {
            const rect = mapElement.getBoundingClientRect()
            this.#lastMapRectKey = this.#rectKey(rect)
            const left = Math.max(0, Math.min(width, rect.left))
            const top = Math.max(0, Math.min(height, rect.top))
            const right = Math.max(0, Math.min(width, rect.right))
            const bottom = Math.max(0, Math.min(height, rect.bottom))
            if (right - left > 1 && bottom - top > 1) {
                mapHole = this.#buildRectPath(left, top, right, bottom)
            }
        }

        this.#maskPath.setAttribute('d', innerShape)
        this.#hudPath.setAttribute('d', `${hudHoles} ${mapHole}`)
        this.#outlinePath.setAttribute('d', innerShape)
    }
}
