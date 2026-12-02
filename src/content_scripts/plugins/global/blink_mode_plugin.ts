import { GlobalPlugin } from '../../endpoint_transition_handler'
import { inject, injectable } from 'inversify'
import config from '../../../inversify.config'
import { ChromeStorage } from 'storage/chrome_storage'

type BlinkMode = 'fixed' | 'decrease' | 'random'

@injectable()
export default class BlinkModePlugin implements GlobalPlugin {
    #enabled = false
    #mode: BlinkMode = 'fixed'
    #timeSeconds = 1.5
    #decreaseStepSeconds = 0.5
    #minTimeSeconds = 1.0
    #randomMaxSeconds = 8.0
    #roundDelaySeconds = 0
    #roundIndex = 0
    #lastPath = ''
    #path = window.location.pathname
    #lastRound: number | null = null
    #waitingForRound = true
    #awaitingNewRound = false
    #hidden = false
    #initialized = false
    #showTimeoutId: ReturnType<typeof setTimeout> | null = null
    #hideTimeoutId: ReturnType<typeof setTimeout> | null = null
    #observer: MutationObserver | null = null

    constructor(
        @inject(config.ChromeStorage) storage: ChromeStorage,
    ) {
        storage.createListener('blinkEnabled', (val) => {
            const enabled = Boolean(val)
            if (enabled !== this.#enabled) {
                this.#enabled = enabled
                this.#resetBlinkState()
                if (enabled && this.#initialized) {
                    this.#syncRound()
                }
            }
        })

        storage.createListener('blinkMode', (val) => {
            if (val === 'fixed' || val === 'decrease' || val === 'random') {
                this.#mode = val
            }
        })

        storage.createListener('blinkTimeSeconds', (val) => {
            this.#timeSeconds = this.#sanitizeNumber(val, 1.5, 0.1, 30)
        })

        storage.createListener('blinkDecreaseStepSeconds', (val) => {
            this.#decreaseStepSeconds = this.#sanitizeNumber(val, 0.5, 0.1, 10)
        })

        storage.createListener('blinkMinTimeSeconds', (val) => {
            this.#minTimeSeconds = this.#sanitizeNumber(val, 1.0, 0.1, 30)
        })

        storage.createListener('blinkRandomMaxSeconds', (val) => {
            this.#randomMaxSeconds = this.#sanitizeNumber(val, 8.0, 0.1, 8.0)
        })

        storage.createListener('blinkRoundDelaySeconds', (val) => {
            this.#roundDelaySeconds = this.#sanitizeNumber(val, 0, 0, 15)
        })
    }

    init(): void {
        this.#ensureStyleNode()
        this.#ensureObserver()
        this.#initialized = true
        this.#syncRound()
    }

    onPathChange(path: string): void {
        if (path !== this.#lastPath) {
            this.#resetBlinkState()
            this.#lastPath = path
        }
        this.#path = path
        if (this.#initialized) {
            this.#syncRound()
        }
    }

    #ensureObserver(): void {
        if (this.#observer) {
            return
        }
        if (!document.body) {
            window.addEventListener('DOMContentLoaded', () => this.#ensureObserver(), { once: true })
            return
        }

        this.#observer = new MutationObserver(() => this.#syncRound())

        this.#observer.observe(document.body, {
            subtree: true,
            childList: true,
            attributes: true,
            attributeFilter: ['data-state'],
        })
    }

    #syncRound(): void {
        if (!this.#enabled || !this.#isSupportedPath()) {
            return
        }
        const roundNumber = this.#getRoundNumber()
        const newRound = roundNumber !== null && this.#lastRound !== null && roundNumber !== this.#lastRound
        const backdrop = this.#isBackdropThere()
        if (backdrop || newRound) {
            if (backdrop && this.#isRoundResult()) {
                this.#awaitingNewRound = true
            }
            if (!this.#waitingForRound) {
                this.#clearTimeouts()
                this.#waitingForRound = true
            }
            this.#hidePanorama()
        }
        if (this.#waitingForRound) {
            this.#hidePanorama()
            if (!this.#getPanoramaRoot() || this.#isLoading() || backdrop
                || (this.#awaitingNewRound && roundNumber !== null && roundNumber === this.#lastRound)) {
                return
            }
            this.#waitingForRound = false
            this.#awaitingNewRound = false
            this.#lastRound = roundNumber
            if (roundNumber !== null) {
                this.#roundIndex = roundNumber - 1
            }
            this.#triggerBlink()
        } else if (this.#hidden) {
            this.#hidePanorama()
        }
    }

    #triggerBlink(): void {
        const visibleSeconds = this.#getVisibleSecondsForRound()
        this.#hidePanorama()
        this.#clearTimeouts()
        if (this.#roundDelaySeconds === 0) {
            this.#showPanorama()
        } else {
            this.#showTimeoutId = setTimeout(() => this.#showPanorama(), this.#roundDelaySeconds * 1000)
        }
        this.#hideTimeoutId = setTimeout(() => this.#hidePanorama(), (visibleSeconds + this.#roundDelaySeconds) * 1000)
        this.#roundIndex += 1
    }

    #resetBlinkState(): void {
        this.#waitingForRound = true
        this.#awaitingNewRound = false
        this.#lastRound = null
        this.#roundIndex = 0
        this.#clearTimeouts()
        this.#showPanorama()
    }

    #clearTimeouts(): void {
        if (this.#showTimeoutId !== null) {
            clearTimeout(this.#showTimeoutId)
            this.#showTimeoutId = null
        }
        if (this.#hideTimeoutId !== null) {
            clearTimeout(this.#hideTimeoutId)
            this.#hideTimeoutId = null
        }
    }

    #getVisibleSecondsForRound(): number {
        if (this.#mode === 'random') {
            const max = Math.max(0.1, this.#randomMaxSeconds)
            return Number((0.1 + Math.random() * (max - 0.1)).toFixed(1))
        }
        if (this.#mode === 'decrease') {
            const raw = this.#timeSeconds - (this.#decreaseStepSeconds * this.#roundIndex)
            return Math.max(this.#minTimeSeconds, Number(raw.toFixed(1)))
        }
        return this.#timeSeconds
    }

    #getPanoramaRoot(): HTMLElement | null {
        const dataQaRoot = document.querySelector('[data-qa="panorama"]') as HTMLElement | null
        if (dataQaRoot) {
            return dataQaRoot
        }
        return document.querySelector('.game-layout__panorama') as HTMLElement | null
    }

    #hidePanorama(): void {
        this.#hidden = true
        const root = this.#getPanoramaRoot()
        if (root) {
            root.classList.add('extenssr-blink-hidden')
        }
    }

    #showPanorama(): void {
        this.#hidden = false
        document.querySelectorAll('.extenssr-blink-hidden').forEach((el) => {
            el.classList.remove('extenssr-blink-hidden')
        })
    }

    #isLoading(): boolean {
        const panoramaContainer = document.querySelector('[data-qa="panorama-canvas"]')?.parentElement
        return Boolean(
            document.querySelector('[class*=fullscreen-spinner_root__]')
            || document.querySelector('[class*=round-score-2_isMounted__]')
            || document.querySelector('[class*=new-game-2_isAnimated__]')
            || panoramaContainer?.querySelector(':scope > [class*="_root_"][class*="_backgroundSolid_"]')
            || !this.#getPanoramaRoot()?.querySelector('.widget-scene-canvas')
        )
    }

    #getRoundNumber(): number | null {
        const current = document.querySelector('[data-qa="current-round-number"], [data-qa="round-number"]')
        const match = current?.textContent?.match(/\d+/)
        return match ? Number(match[0]) : null
    }

    #isRoundResult(): boolean {
        return Boolean(
            document.querySelector('[data-qa="standard-round-result"]')
            || document.querySelector('[data-qa="result-view-bottom"]')
            || document.querySelector('[class*=result-layout_root__]')
            || document.querySelector('[class*=round-score_container__]')
        )
    }

    #isBackdropThere(): boolean {
        return Boolean(
            this.#isRoundResult()
            || document.querySelector('[class*=overlay_backdrop__]')
            || document.querySelector('[class*=round-starting_wrapper__]')
            || document.querySelector('[class*=popup_backdrop__]')
            || document.querySelector('[class*=game-starting_container__]')
            || document.querySelector('[class*=overlay-modal_backlight__]')
        )
    }

    #isSupportedPath(): boolean {
        return this.#path.startsWith('/game/')
            || this.#path.startsWith('/challenge/')
            || this.#path.startsWith('/battle-royale/')
            || this.#path.includes('/duels')
            || this.#path.includes('/team-duels')
    }

    #ensureStyleNode(): void {
        const styleId = 'extenssr-blink-style'
        if (document.getElementById(styleId)) {
            return
        }
        const styleNode = document.createElement('style')
        styleNode.id = styleId
        styleNode.textContent = `
            .extenssr-blink-hidden {
                filter: brightness(0%) !important;
            }
        `
        const parent = document.head || document.body || document.documentElement
        parent.appendChild(styleNode)
    }

    #sanitizeNumber(value: unknown, fallback: number, min: number, max: number): number {
        const parsed = typeof value === 'number' ? value : Number(value)
        if (Number.isNaN(parsed) || !Number.isFinite(parsed)) {
            return fallback
        }
        if (parsed < min) {
            return min
        }
        if (parsed > max) {
            return max
        }
        return parsed
    }
}