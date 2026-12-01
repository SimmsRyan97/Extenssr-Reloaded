import { IMessages, MessageBroker, RequestData, ResponseData } from './broker'

enum MessageDirection {
    Request, Response
}

type WorkerEvent<TMessage extends IMessages> =
    | { id: number, direction: MessageDirection.Request, key: keyof TMessage, data: RequestData<TMessage[keyof TMessage]> }
    | { id: number, direction: MessageDirection.Response, key: keyof TMessage, data?: unknown, error?: string }


export class ContentToWebWorkerBroker<TMessage extends IMessages> extends MessageBroker<TMessage> {
    worker: Worker
    nextId = 0
    awaitingPromises: Map<number, { resolve: (value: unknown) => void, reject: (error: Error) => void }> = new Map()
    workerFailure: Error | null = null
    constructor(worker: Worker) {
        super()
        this.worker = worker
        this.worker.addEventListener('message', async (evt: MessageEvent<WorkerEvent<TMessage>>) => {
            switch (evt.data.direction) {
                case MessageDirection.Response: {
                    const {id} = evt.data
                    const listener = this.awaitingPromises.get(id)
                    if (listener) {
                        this.awaitingPromises.delete(id)
                        if (evt.data.error) {
                            listener.reject(new Error(evt.data.error))
                        } else {
                            listener.resolve(evt.data.data)
                        }
                    }
                    break
                }
                case MessageDirection.Request: {
                    const {id} = evt.data
                    const {key, data} = evt.data
                    if (this.hasListeners(key as string)) {
                        const response = this.notifyListeners(key, data)
                        this.worker.postMessage({id, data: response, key, direction: MessageDirection.Response})
                    }
                    break
                }
            }
        })
        this.worker.addEventListener('error', (event) => {
            this.#failPending(new Error(event.message || 'AI worker failed to start or crashed.'))
        })
        this.worker.addEventListener('messageerror', () => {
            this.#failPending(new Error('AI worker returned an unreadable message.'))
        })
    }

    #failPending(error: Error): void {
        this.workerFailure = error
        this.awaitingPromises.forEach(listener => listener.reject(error))
        this.awaitingPromises.clear()
    }

    sendExternalMessage<TKey extends keyof TMessage>(key: TKey, msg: RequestData<TMessage[TKey]>): Promise<ResponseData<TMessage[TKey]>> {
        if (this.workerFailure) {
            return Promise.reject(this.workerFailure)
        }
        const id = this.nextId
        this.nextId += 1
        return new Promise<ResponseData<TMessage[TKey]>>((resolve, reject) => {
            this.awaitingPromises.set(id, {
                resolve: (returnData) => resolve(returnData as ResponseData<TMessage[TKey]>),
                reject,
            })
            try {
                this.worker.postMessage({key, data: msg, id, direction: MessageDirection.Request})
            } catch (error) {
                this.awaitingPromises.delete(id)
                reject(error)
            }
        })
    }
}

export class WebWorkerToContentBroker<TMessage extends IMessages> extends MessageBroker<TMessage> {
    nextId = 0
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    awaitingPromises: Map<number, (_: any) => void> = new Map()
    constructor() {
        super()
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        self.addEventListener('message', async (evt: MessageEvent<{id: number, direction: MessageDirection, key: keyof TMessage, data: any}>) => {
            const {id, key, data, direction} = evt.data
            switch (direction) {
                case MessageDirection.Request: {
                    if (this.hasListeners(key as string)) {
                        try {
                            const response = await this.notifyListeners(key, data)
                            self.postMessage({key, id, direction: MessageDirection.Response, data: response})
                        } catch (error) {
                            const message = error instanceof Error ? error.message : String(error)
                            self.postMessage({key, id, direction: MessageDirection.Response, error: message})
                        }
                    }
                    break
                }
                case MessageDirection.Response: {
                    if (this.awaitingPromises.has(id)) {
                        const listener = this.awaitingPromises.get(id)
                        this.awaitingPromises.delete(id)
                        listener(data)
                    }
                    break   
                }
            }
            if (this.awaitingPromises.has(id)) {
                const {data} = evt.data
                const listener = this.awaitingPromises.get(id)
                this.awaitingPromises.delete(id)
                listener(data)
            }
        })
    }
    sendExternalMessage<TKey extends keyof TMessage>(key: TKey, msg: RequestData<TMessage[TKey]>): Promise<ResponseData<TMessage[TKey]>> {
        const id = this.nextId
        this.nextId += 1
        return new Promise<ResponseData<TMessage[TKey]>>((resolve) => {
            this.awaitingPromises.set(id, (returnData) => {
                resolve(returnData as ResponseData<TMessage[TKey]>)
            })
            self.postMessage({key, data: msg, direction: MessageDirection.Request, id})
        })
    }
}