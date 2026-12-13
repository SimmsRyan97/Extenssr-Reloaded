import { Uniform, UniformType } from 'postprocessing/frontend/uniform'
import { Dirtifier, OffscreenContext } from './webgl_context_wrapper'
import AiOverlay from './ai_overlay'
import Texture from './texture'
import Material from './material'
import { ChromeInjectedToContentBroker } from 'messaging/content_to_injected_broker'
import { Shader } from 'postprocessing/frontend/shader_pass'

export class PostprocessHandler {
    canvas: HTMLCanvasElement
    webglContext: WebGLRenderingContext
    offscreenCanvas: HTMLCanvasElement
    offscreenContext: OffscreenContext

    texture: Texture
    coords: WebGLBuffer

    currentMaterialHash = null
    defaultMaterial: Material
    shaders: Map<string, Material> = new Map()
    uniforms: Map<string, Uniform> = new Map()

    aiOverlay: AiOverlay
    dirtifier: Dirtifier
    broker: ChromeInjectedToContentBroker
    startTime = Date.now()
    hasReceivedMaterial = false
    materialLogCount = 0
    usesFramebufferSource = false
    onMaterialChanged: ((active: boolean) => void) | null
    sourceFrameVersion = 0
    lastAiFrameVersion = -1

    hasAnimations = false

    constructor(canvas: HTMLCanvasElement, webglContext: WebGLRenderingContext, offscreenCanvas: HTMLCanvasElement, offscreenContext: OffscreenContext, dirtifier: Dirtifier, broker: ChromeInjectedToContentBroker, usesFramebufferSource = false, onMaterialChanged: ((active: boolean) => void) | null = null) {
        this.canvas = canvas
        this.webglContext = webglContext
        this.offscreenCanvas = offscreenCanvas
        this.offscreenContext = offscreenContext
        this.dirtifier = dirtifier
        this.usesFramebufferSource = usesFramebufferSource
        this.onMaterialChanged = onMaterialChanged
        this.uniforms.set('du',  { name: 'du', type: UniformType.FLOAT, value: [1.0] })
        this.uniforms.set('dv', { name: 'dv', type: UniformType.FLOAT, value: [1.0] })
        this.uniforms.set('globalTime', { name: 'globalTime', type: UniformType.FLOAT, value: [0.0] })
        this.uniforms.set('texture', { name: 'texture', type: UniformType.TEX, value: [0] })
        this.uniforms.set('mask', { name: 'mask', type: UniformType.TEX, value: [1] })
        this.uniforms.set('vx', {name: 'vx', type: UniformType.FLOAT, value: [0.0]})
        this.uniforms.set('vy', {name: 'vy', type: UniformType.FLOAT, value: [0.0]})
        this.#createBuffers()
        this.texture = new Texture(webglContext)
        this.aiOverlay = new AiOverlay(canvas, webglContext, dirtifier, broker)
        this.broker = broker
        this.defaultMaterial = new Material(webglContext)
        broker.createListener('changePov', '', ([vx, vy]) => {
            this.uniforms.set('vx', {name: 'vx', type: UniformType.FLOAT, value: [vx]})
            this.uniforms.set('vy', {name: 'vy', type: UniformType.FLOAT, value: [vy]})
        })
        broker.createListener('hideCar', '', (hide) => {
            if (offscreenContext.hideCar != hide) {
                offscreenContext.hideCar = hide
                // Artificially toggle a refresh
                broker.sendInternalMessage('refreshOffscreenContent', null)
            }
        })
        broker.createListener('updateMaterial', '', async (shaderInfo) => {
            this.hasReceivedMaterial = true
            if (this.materialLogCount < 6) {
                this.materialLogCount += 1
                console.info('[Extenssr] updateMaterial received.', {
                    uniforms: shaderInfo.uniforms.map(u => u.name),
                    rawLength: shaderInfo.rawString.length,
                })
            }
            const shader = new Shader(shaderInfo)
            if (!this.shaders.has(shader.hashString)) {
                this.shaders.set(shader.hashString, new Material(webglContext, shader))
            }
            const material = this.shaders.get(shader.hashString)
            const wasAiEnabled = this.aiOverlay.enabled
            this.aiOverlay.enabled = material.locations.has('mask')
            if (this.aiOverlay.enabled) {
                if (!wasAiEnabled) {
                    this.lastAiFrameVersion = -1
                }
                this.aiOverlay.initModel().then(() => {
                    if (this.aiOverlay.enabled) {
                        this.dirtifier.dirtify()
                    }
                }).catch(error => {
                    console.error('[Extenssr] Failed to load the AI model.', error)
                })
            }
            shader.info.uniforms.forEach(uniform => {
                // Hack :'(
                if (uniform.name === 'flashStart') {
                    this.uniforms.set(uniform.name, {...uniform, value: [uniform.value[0] - (this.startTime / 1000.0)]})
                } else {
                    this.uniforms.set(uniform.name, uniform)
                }
            })
            this.currentMaterialHash = shader.hashString
            this.onMaterialChanged?.(shaderInfo.rawString !== Shader.defaultFragmentInfo().rawString)
            this.dirtifier.dirtify()
        })

        // Request current material immediately, then retry briefly in case the
        // content-side listener is not yet registered during early page load.
        this.broker.sendExternalMessage('requestMaterial', null)
        let attempts = 0
        const maxAttempts = 20
        const requestTimer = window.setInterval(() => {
            if (this.hasReceivedMaterial || attempts >= maxAttempts) {
                if (!this.hasReceivedMaterial) {
                    console.warn('[Extenssr] No material received after retries; using default shader.')
                }
                window.clearInterval(requestTimer)
                return
            }
            attempts += 1
            this.broker.sendExternalMessage('requestMaterial', null)
        }, 400)
    }

    #createBuffers(): void {
        const gl = this.webglContext
        this.coords = gl.createBuffer()
        gl.bindBuffer(gl.ARRAY_BUFFER, this.coords)
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, 1, 1, 1, 1, -1, -1, -1]), gl.STATIC_DRAW)
    }
    #currentMaterial(): Material {
        if (!this.currentMaterialHash) {
            this.currentMaterialHash = ''
        }
        if (this.currentMaterialHash === '') {
            return this.defaultMaterial
        }
        return this.shaders.get(this.currentMaterialHash)
    }
    captureSource(): void {
        if (this.usesFramebufferSource) {
            this.texture.fromFramebuffer(this.canvas.width, this.canvas.height)
        } else {
            this.texture.fromCanvas(this.offscreenCanvas)
        }
        this.sourceFrameVersion += 1
    }
    #updateBakedInValues(): void {
        this.texture.bindToActiveTexture(0)
        this.aiOverlay.maskTexture.bindToActiveTexture(1)
        // TODO: move this to resize event listener.
        this.uniforms.get('du').value = [1.0 / this.canvas.width]
        this.uniforms.get('dv').value = [1.0 / this.canvas.height]
        this.uniforms.get('globalTime').value = [(Date.now() - this.startTime) / 1000.0]

    }
    onOfscreenCanvasDrawn(): void {
        this.captureSource()
        this.render()
    }
    render(): void {
        const gl = this.webglContext
        this.#updateBakedInValues()
        gl.viewport(0, 0, this.canvas.width, this.canvas.height)
        if (this.lastAiFrameVersion !== this.sourceFrameVersion && this.aiOverlay.canRecomputeMask()) {
            this.lastAiFrameVersion = this.sourceFrameVersion
            // Read the cached panorama before the filtered frame replaces it.
            this.defaultMaterial.setUniforms(this.uniforms)
            this.defaultMaterial.bindCoordinates(this.coords)
            gl.drawArrays(gl.TRIANGLE_FAN, 0, 4)
            this.aiOverlay.recomputeMask().catch(error => {
                this.aiOverlay.enabled = false
                console.error('[Extenssr] Failed to infer the AI mask.', error)
            })
        }
        const material = this.#currentMaterial()
        material.setUniforms(this.uniforms)
        material.bindCoordinates(this.coords)
        this.hasAnimations = material.locations.has('globalTime') || material.locations.has('vx') || material.locations.has('vy')
        gl.drawArrays(gl.TRIANGLE_FAN, 0, 4)
    }
}