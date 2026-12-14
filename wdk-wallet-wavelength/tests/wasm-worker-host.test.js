'use strict'

import { jest } from '@jest/globals'

const workers = []

class FakeWorker {
  constructor (entry, options) {
    this.entry = entry
    this.options = options
    this.handlers = new Map()
    this.postMessage = jest.fn()
    this.terminate = jest.fn().mockResolvedValue(0)
    workers.push(this)
  }

  on (event, handler) {
    this.handlers.set(event, handler)
    return this
  }

  emit (event, value) {
    this.handlers.get(event)?.(value)
  }
}

jest.unstable_mockModule('bare-worker', () => ({ default: FakeWorker }))

const { default: createWasmWorkerHost } = await import(
  '../src/transports/wasm/wasm-worker-host.js'
)

beforeEach(() => {
  workers.length = 0
})

afterEach(() => {
  jest.useRealTimers()
})

describe('createWasmWorkerHost', () => {
  it('terminates the worker once when readiness times out', async () => {
    jest.useFakeTimers()
    const ready = createWasmWorkerHost({ runtimeDir: '/tmp/runtime' })
    const worker = workers[0]
    const assertion = expect(ready).rejects.toThrow(
      /did not become ready within 30000ms/
    )

    await jest.advanceTimersByTimeAsync(30_000)
    await assertion

    expect(worker.terminate).toHaveBeenCalledTimes(1)

    worker.emit('error', new Error('late worker error'))
    worker.emit('exit', 1)
    expect(worker.terminate).toHaveBeenCalledTimes(1)
  })

  it('terminates the worker once when bootstrap emits an error', async () => {
    const ready = createWasmWorkerHost({ runtimeDir: '/tmp/runtime' })
    const worker = workers[0]
    const assertion = expect(ready).rejects.toThrow('bootstrap failed')

    worker.emit('error', new Error('bootstrap failed'))
    await assertion

    expect(worker.terminate).toHaveBeenCalledTimes(1)

    worker.emit('exit', 1)
    expect(worker.terminate).toHaveBeenCalledTimes(1)
  })

  it('rejects pending and subsequent calls after a runtime failure', async () => {
    const ready = createWasmWorkerHost({ runtimeDir: '/tmp/runtime' })
    const worker = workers[0]
    worker.emit('message', { type: 'ready' })
    const host = await ready

    const pending = host.call('getInfo')
    const assertion = expect(pending).rejects.toThrow('runtime failed')
    worker.emit('error', new Error('runtime failed'))
    await assertion

    await expect(host.call('deposit')).rejects.toThrow('runtime failed')
    expect(worker.postMessage).toHaveBeenCalledTimes(1)
    expect(worker.terminate).toHaveBeenCalledTimes(1)
  })

  it('makes explicit termination idempotent and rejects pending calls', async () => {
    const ready = createWasmWorkerHost({ runtimeDir: '/tmp/runtime' })
    const worker = workers[0]
    worker.emit('message', { type: 'ready' })
    const host = await ready

    const pending = host.call('getInfo')
    const assertion = expect(pending).rejects.toThrow(/was terminated/)
    const first = host.terminate()
    const second = host.terminate()

    expect(first).toBe(second)
    await first
    await assertion
    expect(worker.terminate).toHaveBeenCalledTimes(1)

    worker.emit('exit', 0)
    expect(worker.terminate).toHaveBeenCalledTimes(1)
  })

  async function readyHost () {
    const ready = createWasmWorkerHost({ runtimeDir: '/tmp/runtime' })
    const worker = workers[0]
    worker.emit('message', { type: 'ready' })
    return { host: await ready, worker }
  }

  it('resolves a call with the worker response value', async () => {
    const { host, worker } = await readyHost()

    const call = host.call('getInfo', { a: 1 })
    expect(worker.postMessage).toHaveBeenCalledWith({
      id: 0, type: 'call', method: 'getInfo', params: { a: 1 }
    })
    worker.emit('message', { type: 'response', id: 0, ok: true, value: { ok: 1 } })

    await expect(call).resolves.toEqual({ ok: 1 })
  })

  it('rejects a call with the worker error message and stack', async () => {
    const { host, worker } = await readyHost()

    const call = host.call('getInfo')
    worker.emit('message', {
      type: 'response', id: 0, ok: false, error: { message: 'boom', stack: 'remote stack' }
    })

    const err = await call.catch((e) => e)
    expect(err.message).toBe('boom')
    expect(err.stack).toBe('remote stack')
  })

  it('falls back to a generic message when the worker error has none', async () => {
    const { host, worker } = await readyHost()

    const call = host.call('getInfo')
    worker.emit('message', { type: 'response', id: 0, ok: false })

    await expect(call).rejects.toThrow('Wavewalletdk worker call failed')
  })

  it('ignores malformed, unknown and unmatched messages', async () => {
    const { host, worker } = await readyHost()

    const call = host.call('getInfo')
    worker.emit('message', undefined)
    worker.emit('message', { type: 'other' })
    worker.emit('message', { type: 'response', id: 99, ok: true, value: 'stray' })
    worker.emit('message', { type: 'ready' })
    worker.emit('message', { type: 'response', id: 0, ok: true, value: 'real' })

    await expect(call).resolves.toBe('real')
  })

  it('returns non-subscription results unchanged', async () => {
    const { host, worker } = await readyHost()

    const call = host.call('getInfo')
    worker.emit('message', { type: 'response', id: 0, ok: true, value: null })

    await expect(call).resolves.toBeNull()
  })

  it('wraps a subscription result with next and close', async () => {
    const { host, worker } = await readyHost()

    const call = host.call('subscribe')
    worker.emit('message', { type: 'response', id: 0, ok: true, value: { subscriptionId: 7 } })
    const sub = await call

    const next = sub.next()
    expect(worker.postMessage).toHaveBeenLastCalledWith({
      id: 1, type: 'subscriptionNext', subscriptionId: 7
    })
    worker.emit('message', { type: 'response', id: 1, ok: true, value: { done: false } })
    await expect(next).resolves.toEqual({ done: false })

    const close = sub.close()
    expect(worker.postMessage).toHaveBeenLastCalledWith({
      id: 2, type: 'subscriptionClose', subscriptionId: 7
    })
    worker.emit('message', { type: 'response', id: 2, ok: true, value: undefined })
    await expect(close).resolves.toBeUndefined()
  })

  it('fails the host when postMessage throws', async () => {
    const { host, worker } = await readyHost()
    worker.postMessage.mockImplementation(() => { throw new Error('post failed') })

    await expect(host.call('getInfo')).rejects.toThrow('post failed')
    await expect(host.call('getInfo')).rejects.toThrow('post failed')
    expect(worker.terminate).toHaveBeenCalledTimes(1)
  })

  it('reports the exit code and skips terminate once the worker has exited', async () => {
    const { host, worker } = await readyHost()

    const pending = host.call('getInfo')
    const assertion = expect(pending).rejects.toThrow('exited with code 3')
    worker.emit('exit', 3)
    await assertion

    expect(worker.terminate).not.toHaveBeenCalled()
    await expect(host.terminate()).resolves.toBe(3)
  })

  it('treats a worker that exits before terminate as already terminated', async () => {
    const { host, worker } = await readyHost()
    worker.terminate.mockClear()

    worker.emit('exit', 0)
    await expect(host.terminate()).resolves.toBe(0)
    expect(worker.terminate).not.toHaveBeenCalled()
  })

  it('surfaces a terminate failure from the worker', async () => {
    const { host, worker } = await readyHost()
    worker.terminate.mockImplementation(() => { throw new Error('terminate failed') })

    await expect(host.terminate()).rejects.toThrow('terminate failed')
  })

  it('ignores a second ready message', async () => {
    const { host, worker } = await readyHost()

    worker.emit('message', { type: 'ready' })
    const call = host.call('getInfo')
    worker.emit('message', { type: 'response', id: 0, ok: true, value: 1 })
    await expect(call).resolves.toBe(1)
  })
})
