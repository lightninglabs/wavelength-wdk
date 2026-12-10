'use strict'

import { jest } from '@jest/globals'

const parentPort = {
  on: jest.fn(),
  postMessage: jest.fn()
}
const host = {
  call: jest.fn()
}

jest.unstable_mockModule('bare-worker', () => ({
  parentPort,
  workerData: { runtimeDir: '/runtime' }
}))
jest.unstable_mockModule('../src/transports/wasm/wasm-host-bootstrap.js', () => ({
  default: jest.fn().mockResolvedValue(host)
}))

await import('../src/transports/wasm/wasm-daemon-worker.js')

const messageHandler = parentPort.on.mock.calls.find(
  ([event]) => event === 'message'
)?.[1]

if (!messageHandler) {
  throw new Error('WASM daemon worker did not install its message handler')
}

async function dispatch (message) {
  const previousCalls = parentPort.postMessage.mock.calls.length
  await messageHandler(message)

  return parentPort.postMessage.mock.calls[previousCalls][0]
}

beforeEach(() => {
  host.call.mockReset()
})

describe('WASM daemon worker subscriptions', () => {
  it('forgets a subscription after its stream ends naturally', async () => {
    host.call.mockResolvedValue({
      next: jest.fn().mockResolvedValue(null),
      close: jest.fn()
    })

    const opened = await dispatch({
      id: 1,
      type: 'call',
      method: 'subscribe'
    })
    const { subscriptionId } = opened.value

    await expect(dispatch({
      id: 2,
      type: 'subscriptionNext',
      subscriptionId
    })).resolves.toMatchObject({ ok: true, value: null })
    await expect(dispatch({
      id: 3,
      type: 'subscriptionNext',
      subscriptionId
    })).resolves.toMatchObject({
      ok: false,
      error: { message: `Unknown Wavewalletdk subscription ${subscriptionId}` }
    })
  })

  it('forgets a subscription after its stream fails naturally', async () => {
    host.call.mockResolvedValue({
      next: jest.fn().mockRejectedValue(new Error('subscription failed')),
      close: jest.fn()
    })

    const opened = await dispatch({
      id: 4,
      type: 'call',
      method: 'subscribe'
    })
    const { subscriptionId } = opened.value

    await expect(dispatch({
      id: 5,
      type: 'subscriptionNext',
      subscriptionId
    })).resolves.toMatchObject({
      ok: false,
      error: { message: 'subscription failed' }
    })
    await expect(dispatch({
      id: 6,
      type: 'subscriptionNext',
      subscriptionId
    })).resolves.toMatchObject({
      ok: false,
      error: { message: `Unknown Wavewalletdk subscription ${subscriptionId}` }
    })
  })
})

describe('WASM daemon worker requests', () => {
  it('responds with a plain call result and defaults missing params', async () => {
    host.call.mockResolvedValue({ balance: 1 })

    await expect(dispatch({ id: 10, type: 'call', method: 'getInfo' }))
      .resolves.toEqual({ id: 10, type: 'response', ok: true, value: { balance: 1 } })
    expect(host.call).toHaveBeenCalledWith('getInfo', {})
  })

  it('responds with a plain call result when the result is null', async () => {
    host.call.mockResolvedValue(null)

    await expect(dispatch({ id: 11, type: 'call', method: 'noop', params: { a: 1 } }))
      .resolves.toMatchObject({ ok: true, value: null })
    expect(host.call).toHaveBeenCalledWith('noop', { a: 1 })
  })

  it('keeps a subscription open while the stream yields values', async () => {
    const next = jest.fn().mockResolvedValue({ n: 1 })
    host.call.mockResolvedValue({ next, close: jest.fn() })

    const { value: { subscriptionId } } = await dispatch({ id: 12, type: 'call', method: 'subscribe' })

    await expect(dispatch({ id: 13, type: 'subscriptionNext', subscriptionId }))
      .resolves.toMatchObject({ ok: true, value: { n: 1 } })
    await expect(dispatch({ id: 14, type: 'subscriptionNext', subscriptionId }))
      .resolves.toMatchObject({ ok: true, value: { n: 1 } })
  })

  it('closes a subscription and forgets it', async () => {
    const close = jest.fn().mockResolvedValue('closed')
    host.call.mockResolvedValue({ next: jest.fn(), close })

    const { value: { subscriptionId } } = await dispatch({ id: 15, type: 'call', method: 'subscribe' })

    await expect(dispatch({ id: 16, type: 'subscriptionClose', subscriptionId }))
      .resolves.toMatchObject({ ok: true, value: 'closed' })
    await expect(dispatch({ id: 17, type: 'subscriptionClose', subscriptionId }))
      .resolves.toMatchObject({ ok: false })
  })

  it('rejects an unknown request type for a known subscription', async () => {
    host.call.mockResolvedValue({ next: jest.fn(), close: jest.fn() })

    const { value: { subscriptionId } } = await dispatch({ id: 18, type: 'call', method: 'subscribe' })

    await expect(dispatch({ id: 19, type: 'mystery', subscriptionId }))
      .resolves.toMatchObject({
        ok: false,
        error: { message: 'Unknown Wavewalletdk worker request mystery' }
      })
  })

  it('serializes a call failure with its message and stack', async () => {
    const err = new Error('call failed')
    host.call.mockRejectedValue(err)

    await expect(dispatch({ id: 20, type: 'call', method: 'getInfo' }))
      .resolves.toMatchObject({
        ok: false,
        error: { message: 'call failed', stack: err.stack }
      })
  })

  it('serializes a non-Error rejection as a string', async () => {
    host.call.mockRejectedValue('plain failure')

    await expect(dispatch({ id: 21, type: 'call', method: 'getInfo' }))
      .resolves.toMatchObject({
        ok: false,
        error: { message: 'plain failure', stack: undefined }
      })
  })

  it('serializes an empty rejection', async () => {
    host.call.mockRejectedValue(undefined)

    await expect(dispatch({ id: 22, type: 'call', method: 'getInfo' }))
      .resolves.toMatchObject({ ok: false, error: { message: 'undefined' } })
  })
})
