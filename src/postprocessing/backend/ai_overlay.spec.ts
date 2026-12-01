import { ChromeInjectedToContentBroker } from 'messaging/content_to_injected_broker'
import AiOverlay from './ai_overlay'
import Texture from './texture'

jest.mock('./texture')

describe('AI model loading', () => {
    const originalDocument = global.document
    let overlay: AiOverlay
    let spinner: { classList: { add: jest.Mock }, setAttribute: jest.Mock, appendChild: jest.Mock, remove: jest.Mock, textContent: string }

    beforeEach(() => {
        jest.mocked(Texture).mockImplementation(() => {
            const texture = Object.create(Texture.prototype) as Texture
            texture.fromBuffer = jest.fn()
            return texture
        })
        spinner = { classList: { add: jest.fn() }, setAttribute: jest.fn(), appendChild: jest.fn(), remove: jest.fn(), textContent: '' }
        global.document = {
            body: { appendChild: jest.fn() },
            createElement: (name: string) => name === 'canvas' ? { getContext: jest.fn() } : spinner,
        } as unknown as Document
        const broker = { sendExternalMessage: jest.fn().mockResolvedValue('base/') } as unknown as ChromeInjectedToContentBroker
        overlay = new AiOverlay({ width: 100, height: 100 } as HTMLCanvasElement, {} as WebGLRenderingContext, { dirtify: jest.fn() }, broker)
    })

    afterEach(() => {
        global.document = originalDocument
        jest.clearAllMocks()
    })

    it('shares an in-flight model load between material updates', async () => {
        overlay.initWorker = jest.fn().mockResolvedValue(undefined)
        const first = overlay.initModel()
        const second = overlay.initModel()
        expect(second).toBe(first)
        await first
        expect(overlay.initWorker).toHaveBeenCalledTimes(1)
        expect(overlay.loaded).toBe(true)
        expect(spinner.remove).toHaveBeenCalledTimes(1)
    })

    it('cleans up a failed worker and allows a later retry', async () => {
        const worker = { terminate: jest.fn() }
        overlay.initWorker = jest.fn().mockImplementationOnce(() => {
            overlay.worker = worker as unknown as Worker
            return Promise.reject(new Error('model unavailable'))
        }).mockResolvedValue(undefined)
        await expect(overlay.initModel()).rejects.toThrow('model unavailable')
        expect(worker.terminate).toHaveBeenCalledTimes(1)
        expect(overlay.loaded).toBe(false)
        expect(overlay.loading).toBe(false)
        expect(spinner.remove).toHaveBeenCalledTimes(1)
        await expect(overlay.initModel()).resolves.toBeUndefined()
        expect(overlay.loaded).toBe(true)
    })
})
