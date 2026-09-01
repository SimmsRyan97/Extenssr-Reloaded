import { Shader, ShaderError } from 'postprocessing/frontend/shader_pass'
import { Uniform, UniformType } from 'postprocessing/frontend/uniform'

export default class Material {
    webglContext: WebGLRenderingContext
    program: WebGLProgram
    coordinateLocation: number

    locations: Map<string, WebGLUniformLocation> = new Map()

    // TODO: add safety checks.
    constructor(webglContext: WebGLRenderingContext, fragment: Shader = Shader.defaultFragment()) {
        this.webglContext = webglContext
        let program = Shader.createProgram(webglContext, fragment)
        if (program instanceof ShaderError) {
            console.error('[Extenssr] Failed to compile postprocess shader, falling back to passthrough.', program.message)
            program = Shader.createProgram(webglContext, Shader.defaultFragment())
            if (program instanceof ShaderError) {
                throw new Error(`[Extenssr] Failed to compile fallback postprocess shader: ${program.message}`)
            }
        }
        const numUniforms = webglContext.getProgramParameter(program, webglContext.ACTIVE_UNIFORMS) as number
        for (let i = 0; i < numUniforms; ++i) {
            const info = webglContext.getActiveUniform(program, i)
            let name = info.name
            if (name.endsWith('[0]')) {
                name = name.substring(0, name.indexOf('['))
            }
            const location = webglContext.getUniformLocation(program, name)
            this.locations.set(name, location)
        }
        this.program = program
        this.coordinateLocation = webglContext.getAttribLocation(program, 'coordinates')
    }
    bindCoordinates(coords: WebGLBuffer): void {
        const gl = this.webglContext
        gl.bindBuffer(gl.ARRAY_BUFFER, coords)
        gl.vertexAttribPointer(this.coordinateLocation, 2, gl.FLOAT, false, 0, 0)
        gl.enableVertexAttribArray(this.coordinateLocation)
    }
    setUniforms(uniforms: Map<string, Uniform>): void {
        const gl = this.webglContext
        gl.useProgram(this.program)
        for (const [name, uniform] of uniforms) {
            if (!this.locations.has(name)) {
                continue
            }
            switch(uniform.type) {
                case UniformType.FLOAT: {
                    gl.uniform1fv(this.locations.get(uniform.name), uniform.value)
                    break
                }
                case UniformType.VEC2: {
                    gl.uniform2fv(this.locations.get(uniform.name), uniform.value)
                    break
                }
                case UniformType.VEC3: {
                    gl.uniform3fv(this.locations.get(uniform.name), uniform.value)
                    break
                }
                case UniformType.TEX: {
                    gl.uniform1iv(this.locations.get(uniform.name), uniform.value)
                    break
                }
                case UniformType.INTVEC: {
                    gl.uniform1iv(this.locations.get(uniform.name), uniform.value)
                    break
                }
            }
        }
    }
}