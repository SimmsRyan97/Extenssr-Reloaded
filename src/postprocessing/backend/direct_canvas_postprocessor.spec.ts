import { ChromeInjectedToContentBroker } from 'messaging/content_to_injected_broker'
import DirectCanvasPostprocessor from './direct_canvas_postprocessor'
import { PostprocessHandler } from './postprocess_handler'

jest.mock('./postprocess_handler')

describe('DirectCanvasPostprocessor', () => {
    it('caches the latest source while disabled and displays it immediately when enabled', () => {
        const captureSource = jest.fn()
        const render = jest.fn()
        let materialChanged: (active: boolean) => void
        jest.mocked(PostprocessHandler).mockImplementation((_canvas, _gl, _source, _context, _dirtifier, _broker, _framebuffer, onChanged) => {
            materialChanged = onChanged
            const handler = Object.create(PostprocessHandler.prototype) as PostprocessHandler
            handler.captureSource = captureSource
            handler.render = render
            return handler
        })

        const overlay = { style: {}, setAttribute: jest.fn(), getContext: jest.fn(() => ({})), width: 0, height: 0 }
        const source = {
            width: 640, height: 480, isConnected: true, className: 'widget-scene-canvas',
            parentElement: { appendChild: jest.fn() },
            getBoundingClientRect: () => ({ width: 640, height: 480 }),
        }
        const broker = { sendInternalMessage: jest.fn() }
        const originalDocument = global.document
        const originalAnimationFrame = global.requestAnimationFrame
        global.document = { createElement: () => overlay } as unknown as Document
        global.requestAnimationFrame = jest.fn()
        try {
            const processor = new DirectCanvasPostprocessor(source as unknown as HTMLCanvasElement, broker as unknown as ChromeInjectedToContentBroker)
            processor.captureFrame()
            expect(captureSource).toHaveBeenCalledTimes(1)
            expect(overlay.style).toHaveProperty('display', 'none')

            materialChanged(true)
            expect(overlay.style).toHaveProperty('display', 'block')
            expect(broker.sendInternalMessage).toHaveBeenCalledWith('refreshOffscreenContent', null)

            materialChanged(false)
            processor.captureFrame()
            materialChanged(true)
            expect(captureSource).toHaveBeenCalledTimes(2)
            expect(overlay.style).toHaveProperty('display', 'block')
        } finally {
            global.document = originalDocument
            global.requestAnimationFrame = originalAnimationFrame
        }
    })

    it('throttles inactive captures while allowing active captures and only animates when needed', () => {
        let materialChanged: (active: boolean) => void
        let frame: FrameRequestCallback
        const handler = Object.create(PostprocessHandler.prototype) as PostprocessHandler
        handler.captureSource = jest.fn()
        handler.render = jest.fn()
        handler.hasAnimations = false
        jest.mocked(PostprocessHandler).mockImplementation((_canvas, _gl, _source, _context, _dirtifier, _broker, _framebuffer, onChanged) => {
            materialChanged = onChanged
            return handler
        })
        const overlay = { style: {}, setAttribute: jest.fn(), getContext: jest.fn(() => ({})), width: 0, height: 0 }
        const source = {
            width: 640, height: 480, isConnected: true, className: 'widget-scene-canvas',
            parentElement: { appendChild: jest.fn() },
            getBoundingClientRect: () => ({ width: 640, height: 480 }),
        }
        const originalDocument = global.document
        const originalAnimationFrame = global.requestAnimationFrame
        global.document = { createElement: () => overlay } as unknown as Document
        global.requestAnimationFrame = jest.fn(callback => { frame = callback; return 1 })
        try {
            const processor = new DirectCanvasPostprocessor(source as unknown as HTMLCanvasElement, { sendInternalMessage: jest.fn() } as unknown as ChromeInjectedToContentBroker)
            expect(processor.shouldCaptureFrame()).toBe(true)
            processor.captureFrame()
            expect(processor.shouldCaptureFrame()).toBe(false)
            processor.lastCaptureTime -= 1001
            expect(processor.shouldCaptureFrame()).toBe(true)
            materialChanged(true)
            expect(processor.shouldCaptureFrame()).toBe(true)
            frame(0)
            expect(global.requestAnimationFrame).toHaveBeenCalledTimes(1)
            handler.hasAnimations = true
            processor.captureFrame()
            frame(0)
            expect(global.requestAnimationFrame).toHaveBeenCalledTimes(3)
            materialChanged(false)
            frame(0)
            expect(global.requestAnimationFrame).toHaveBeenCalledTimes(3)
        } finally {
            global.document = originalDocument
            global.requestAnimationFrame = originalAnimationFrame
        }
    })
})
