import { Message } from './broker'
import { ContentToWebWorkerBroker, WebWorkerToContentBroker } from './content_to_web_worker_broker'

type TestMessages = {
    loadModel: Message<string>
}

describe('AI worker errors', () => {
    it('rejects a pending request when the worker reports a failure', async () => {
        const listeners = new Map<string, (event) => void>()
        const worker = {
            addEventListener: jest.fn((name, listener) => listeners.set(name, listener)),
            postMessage: jest.fn(),
        }
        const broker = new ContentToWebWorkerBroker<TestMessages>(worker as unknown as Worker)
        const request = broker.sendExternalMessage('loadModel', 'base')
        listeners.get('message')({ data: { id: 0, direction: 1, error: 'model unavailable' } })
        await expect(request).rejects.toThrow('model unavailable')
    })

    it('rejects pending and subsequent requests when a worker fails to start', async () => {
        const listeners = new Map<string, (event) => void>()
        const worker = {
            addEventListener: jest.fn((name, listener) => listeners.set(name, listener)),
            postMessage: jest.fn(),
        }
        const broker = new ContentToWebWorkerBroker<TestMessages>(worker as unknown as Worker)
        const request = broker.sendExternalMessage('loadModel', 'base')
        listeners.get('error')({ message: 'worker blocked' })
        await expect(request).rejects.toThrow('worker blocked')
        await expect(broker.sendExternalMessage('loadModel', 'base')).rejects.toThrow('worker blocked')
    })

    it('sends an error response when worker-side model loading fails', async () => {
        const originalSelf = global.self
        let onMessage: (event) => Promise<void>
        const workerSelf = {
            addEventListener: jest.fn((_name, listener) => { onMessage = listener }),
            postMessage: jest.fn(),
        }
        global.self = workerSelf as unknown as Window & typeof globalThis
        try {
            const broker = new WebWorkerToContentBroker<TestMessages>()
            broker.createListener('loadModel', '', async () => { throw new Error('model unavailable') })
            await onMessage({ data: { id: 7, key: 'loadModel', direction: 0, data: 'base' } })
            expect(workerSelf.postMessage).toHaveBeenCalledWith({
                id: 7, key: 'loadModel', direction: 1, error: 'model unavailable',
            })
        } finally {
            global.self = originalSelf
        }
    })
})
