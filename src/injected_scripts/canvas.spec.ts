import { watchContextDraws } from './canvas'

describe('WebGL draw observation', () => {
    it('observes completed draws and clears synchronously with their original arguments', () => {
        const calls: string[] = []
        const context = {
            drawArrays: jest.fn((_mode: number, _first: number, _count: number) => calls.push('drawArrays')),
            drawElements: jest.fn((_mode: number, _count: number, _type: number, _offset: number) => calls.push('drawElements')),
            clear: jest.fn((_mask: number) => calls.push('clear')),
        }
        const originalDrawArrays = context.drawArrays
        watchContextDraws(context as unknown as WebGLRenderingContext, () => calls.push('capture'))

        context.drawArrays(4, 0, 3)
        context.drawElements(4, 6, 5123, 0)
        context.clear(16384)

        expect(calls).toEqual(['drawArrays', 'capture', 'drawElements', 'capture', 'clear', 'capture'])
        expect(originalDrawArrays).toHaveBeenCalledWith(4, 0, 3)
    })

    it('observes WebGL2 draw methods when available', () => {
        const calls: string[] = []
        const context = {
            drawArrays: jest.fn(),
            drawElements: jest.fn(),
            clear: jest.fn(),
            drawArraysInstanced: jest.fn((_mode: number, _first: number, _count: number, _instances: number) => calls.push('instanced')),
            drawElementsInstanced: jest.fn(),
            drawRangeElements: jest.fn(),
        }
        watchContextDraws(context as unknown as WebGL2RenderingContext, () => calls.push('capture'))
        context.drawArraysInstanced(4, 0, 3, 2)
        expect(calls).toEqual(['instanced', 'capture'])
    })
})
