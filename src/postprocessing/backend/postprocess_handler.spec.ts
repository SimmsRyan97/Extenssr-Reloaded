import { ChromeInjectedToContentBroker } from 'messaging/content_to_injected_broker'
import AiOverlay from './ai_overlay'
import Material from './material'
import { PostprocessHandler } from './postprocess_handler'
import Texture from './texture'

jest.mock('./ai_overlay')
jest.mock('./material')
jest.mock('./texture')

describe('AI postprocessing', () => {
    const originalWindow = global.window
    const events: string[] = []
    let listeners: Map<string, (data) => Promise<void>>
    let loadModel: jest.Mock<Promise<void>, []>
    let aiOverlay: AiOverlay
    let source: HTMLCanvasElement
    let output: HTMLCanvasElement
    let handler: PostprocessHandler

    beforeEach(() => {
        global.window = { setInterval: jest.fn(), clearInterval: jest.fn() } as unknown as Window & typeof globalThis
        events.length = 0
        listeners = new Map()
        loadModel = jest.fn(() => Promise.resolve())
        jest.mocked(Texture).mockImplementation(() => {
            const texture = Object.create(Texture.prototype) as Texture
            texture.fromCanvas = jest.fn()
            texture.bindToActiveTexture = jest.fn()
            return texture
        })
        jest.mocked(AiOverlay).mockImplementation(() => {
            aiOverlay = Object.create(AiOverlay.prototype) as AiOverlay
            aiOverlay.maskTexture = new Texture(null)
            aiOverlay.enabled = false
            aiOverlay.initModel = loadModel
            aiOverlay.canRecomputeMask = jest.fn(() => true)
            aiOverlay.recomputeMask = jest.fn(() => {
                events.push('infer')
                return Promise.resolve()
            })
            return aiOverlay
        })
        jest.mocked(Material).mockImplementation((_gl, shader) => {
            const material = Object.create(Material.prototype) as Material
            material.locations = new Map()
            if (shader?.info.rawString === 'ai') {
                material.locations.set('mask', {} as WebGLUniformLocation)
            }
            material.setUniforms = jest.fn()
            material.bindCoordinates = jest.fn()
            return material
        })
        const gl = {
            createBuffer: jest.fn(), bindBuffer: jest.fn(), bufferData: jest.fn(),
            viewport: jest.fn(), drawArrays: jest.fn(() => events.push('draw')),
        } as unknown as WebGLRenderingContext
        const broker = {
            createListener: jest.fn((key, _name, callback) => listeners.set(key, callback)),
            sendExternalMessage: jest.fn(),
        } as unknown as ChromeInjectedToContentBroker
        source = {} as HTMLCanvasElement
        output = { width: 640, height: 480 } as HTMLCanvasElement
        handler = new PostprocessHandler(output, gl, source, null, { dirtify: jest.fn() }, broker)
    })

    afterEach(() => {
        global.window = originalWindow
        jest.clearAllMocks()
    })

    it('infers from the completed cached frame even without another source draw', () => {
        expect(AiOverlay).toHaveBeenCalledWith(output, expect.anything(), expect.anything(), expect.anything())
        handler.captureSource()
        expect(handler.texture.fromCanvas).toHaveBeenCalledWith(source)
        expect(aiOverlay.recomputeMask).not.toHaveBeenCalled()

        handler.render()
        expect(events).toEqual(['draw', 'infer', 'draw'])
        handler.render()
        expect(aiOverlay.recomputeMask).toHaveBeenCalledTimes(1)
        handler.captureSource()
        handler.render()
        expect(aiOverlay.recomputeMask).toHaveBeenCalledTimes(2)
    })

    it('does not re-enable AI when model loading finishes after the effect was disabled', async () => {
        let finishLoading: () => void
        loadModel.mockReturnValue(new Promise<void>(resolve => { finishLoading = resolve }))
        await listeners.get('updateMaterial')({ rawString: 'ai', type: 1, uniforms: [] })
        expect(aiOverlay.enabled).toBe(true)
        await listeners.get('updateMaterial')({ rawString: 'other', type: 1, uniforms: [] })
        finishLoading()
        await Promise.resolve()
        expect(aiOverlay.enabled).toBe(false)
    })

    it('schedules a new render when the AI model finishes loading', async () => {
        let finishLoading: () => void
        loadModel.mockReturnValue(new Promise<void>(resolve => { finishLoading = resolve }))
        await listeners.get('updateMaterial')({ rawString: 'ai', type: 1, uniforms: [] })
        jest.mocked(handler.dirtifier.dirtify).mockClear()
        finishLoading()
        await Promise.resolve()
        expect(handler.dirtifier.dirtify).toHaveBeenCalledTimes(1)
    })
})
