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
        parent.appendChild(this.overlayCanvas)
        this.context = this.overlayCanvas.getContext('webgl') as WebGLRenderingContext
        if (!this.context) {
            throw new Error('[Extenssr] Cannot create WebGL context for postprocess overlay.')
        }

        const dirtifier: Dirtifier = {
            dirtify: () => this.#scheduleRender()
        }
        const sharedContext = Object.assign(this.context, { hideCar: false, isMainProgram: false, noCarLocation: null }) as OffscreenContext
        this.handler = new PostprocessHandler(this.overlayCanvas, this.context, this.sourceCanvas, sharedContext, dirtifier, this.broker, false, (active) => {
            this.active = active
            this.overlayCanvas.style.display = active ? 'block' : 'none'
            if (active) {
                this.#scheduleRender()
            }
        })
        this.#syncSize()
        console.info('[Extenssr] GLSL overlay attached to Street View canvas.', {
            canvasClass: this.sourceCanvas.className,
            size: `${this.sourceCanvas.width}x${this.sourceCanvas.height}`,
        })
    }

    #scheduleRender(): void {
        if (!this.handler || !this.active || this.scheduled || !this.sourceCanvas.isConnected) {
            return
        }
        this.scheduled = true
        requestAnimationFrame(() => {
            this.scheduled = false
            if (!this.active || !this.sourceCanvas.isConnected || this.sourceCanvas.width <= 0 || this.sourceCanvas.height <= 0) {
                return
            }
            try {
                this.#syncSize()
                this.handler.onOfscreenCanvasDrawn()
            } catch (error) {
                console.error('[Extenssr] Failed to render GLSL overlay.', error)
                this.active = false
                this.overlayCanvas.style.display = 'none'
                return
            }
            this.#scheduleRender()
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
        this.overlayCanvas.style.width = `${width}px`
        this.overlayCanvas.style.height = `${height}px`
    }
}
