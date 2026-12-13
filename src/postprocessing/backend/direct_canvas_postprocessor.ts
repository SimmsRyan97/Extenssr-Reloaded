import { ChromeInjectedToContentBroker } from 'messaging/content_to_injected_broker'
import { Dirtifier, OffscreenContext } from './webgl_context_wrapper'
import { PostprocessHandler } from './postprocess_handler'

export default class DirectCanvasPostprocessor {
    sourceCanvas: HTMLCanvasElement
    overlayCanvas: HTMLCanvasElement
    context: WebGLRenderingContext
    broker: ChromeInjectedToContentBroker
    handler: PostprocessHandler = null
    scheduled = false
    active = false
    hasSourceFrame = false
    captureFailed = false
    lastCaptureTime = -Infinity

    constructor(sourceCanvas: HTMLCanvasElement, brokerOrContext: ChromeInjectedToContentBroker | WebGLRenderingContext, optionalBroker?: ChromeInjectedToContentBroker) {
        this.sourceCanvas = sourceCanvas
        this.broker = optionalBroker || brokerOrContext as ChromeInjectedToContentBroker
        this.overlayCanvas = document.createElement('canvas')
        this.overlayCanvas.setAttribute('data-engine', 'extenssr-overlay')
        this.overlayCanvas.style.position = 'absolute'
        this.overlayCanvas.style.inset = '0'
        this.overlayCanvas.style.width = '100%'
        this.overlayCanvas.style.height = '100%'
        this.overlayCanvas.style.pointerEvents = 'none'
        this.overlayCanvas.style.zIndex = '1'
        this.overlayCanvas.style.display = 'none'

        const parent = sourceCanvas.parentElement
        if (!parent) {
            throw new Error('[Extenssr] Cannot attach postprocess overlay without a canvas parent.')
        }
        this.context = this.overlayCanvas.getContext('webgl') as WebGLRenderingContext
        if (!this.context) {
            throw new Error('[Extenssr] Cannot create WebGL context for postprocess overlay.')
        }
        const dirtifier: Dirtifier = {
            dirtify: () => this.#scheduleRender()
        }
        const sharedContext = Object.assign(this.context, { hideCar: false, isMainProgram: false, noCarLocation: null }) as OffscreenContext
        this.handler = new PostprocessHandler(this.overlayCanvas, this.context, this.sourceCanvas, sharedContext, dirtifier, this.broker, false, (active) => {
            const wasActive = this.active
            this.active = active
            if (!active) {
                this.overlayCanvas.style.display = 'none'
            } else if (!wasActive) {
                this.captureFailed = false
                this.broker.sendInternalMessage('refreshOffscreenContent', null)
                if (this.hasSourceFrame) {
                    this.overlayCanvas.style.display = 'block'
                    this.#scheduleRender()
                }
            } else {
                this.#scheduleRender()
            }
        })
        parent.appendChild(this.overlayCanvas)
        this.#syncSize()
        console.info('[Extenssr] GLSL overlay attached to Street View canvas.', {
            canvasClass: this.sourceCanvas.className,
            size: `${this.sourceCanvas.width}x${this.sourceCanvas.height}`,
        })
    }

    shouldCaptureFrame(): boolean {
        return !this.captureFailed && (this.active || performance.now() - this.lastCaptureTime >= 1000)
    }

    captureFrame(): void {
        if (this.captureFailed || !this.sourceCanvas.isConnected || this.sourceCanvas.width <= 0 || this.sourceCanvas.height <= 0) {
            return
        }
        try {
            this.#syncSize()
            this.handler.captureSource()
            this.hasSourceFrame = true
            this.lastCaptureTime = performance.now()
            if (this.active) {
                this.overlayCanvas.style.display = 'block'
                this.#scheduleRender()
            }
        } catch (error) {
            console.error('[Extenssr] Failed to capture Street View for GLSL overlay.', error)
            this.active = false
            this.captureFailed = true
            this.hasSourceFrame = false
            this.overlayCanvas.style.display = 'none'
        }
    }

    #scheduleRender(): void {
        if (!this.handler || !this.active || !this.hasSourceFrame || this.scheduled || !this.sourceCanvas.isConnected) {
            return
        }
        this.scheduled = true
        requestAnimationFrame(() => {
            this.scheduled = false
            if (!this.active || !this.sourceCanvas.isConnected || this.sourceCanvas.width <= 0 || this.sourceCanvas.height <= 0) {
                return
            }
            try {
                this.handler.render()
            } catch (error) {
                console.error('[Extenssr] Failed to render GLSL overlay.', error)
                this.active = false
                this.overlayCanvas.style.display = 'none'
                return
            }
            if (this.handler.hasAnimations) {
                this.#scheduleRender()
            }
        })
    }

    #syncSize(): void {
        const rect = this.sourceCanvas.getBoundingClientRect()
        const width = Math.max(1, Math.round(rect.width))
        const height = Math.max(1, Math.round(rect.height))
        if (this.overlayCanvas.width !== this.sourceCanvas.width || this.overlayCanvas.height !== this.sourceCanvas.height) {
            this.overlayCanvas.width = this.sourceCanvas.width
            this.overlayCanvas.height = this.sourceCanvas.height
        }
        if (this.overlayCanvas.style.width !== `${width}px`) {
            this.overlayCanvas.style.width = `${width}px`
        }
        if (this.overlayCanvas.style.height !== `${height}px`) {
            this.overlayCanvas.style.height = `${height}px`
        }
    }
}
