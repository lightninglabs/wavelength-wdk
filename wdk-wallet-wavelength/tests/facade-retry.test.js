'use strict'

import { jest } from '@jest/globals'
import { WavelengthError } from '@lightninglabs/wavelength-core'

import { invokeFacadeWithRetry, START_METHODS } from '../src/transports/facade-retry.js'

describe('invokeFacadeWithRetry', () => {
  it('lists the start-family methods', () => {
    expect([...START_METHODS]).toEqual(['start', 'startExternalSeedWallet'])
  })

  it('returns the attempt result', async () => {
    await expect(invokeFacadeWithRetry(async () => 'ok')).resolves.toBe('ok')
  })

  it('wraps a failure in a WavelengthError keeping the cause', async () => {
    const cause = new Error('daemon down')

    const err = await invokeFacadeWithRetry(async () => { throw cause }).catch((e) => e)

    expect(err).toBeInstanceOf(WavelengthError)
    expect(err.message).toBe('daemon down')
    expect(err.cause).toBe(cause)
  })

  it('stops a stale handle and retries a start once', async () => {
    const attempt = jest.fn()
      .mockRejectedValueOnce(new Error('daemon already started'))
      .mockResolvedValueOnce('started')
    const stop = jest.fn().mockResolvedValue(undefined)

    await expect(invokeFacadeWithRetry(attempt, { canRecoverStaleStart: true, stop }))
      .resolves.toBe('started')
    expect(stop).toHaveBeenCalledTimes(1)
    expect(attempt).toHaveBeenCalledTimes(2)
  })

  it('still retries when stop itself fails', async () => {
    const attempt = jest.fn()
      .mockRejectedValueOnce(new Error('already started'))
      .mockResolvedValueOnce('started')
    const stop = jest.fn().mockRejectedValue(new Error('stop failed'))

    await expect(invokeFacadeWithRetry(attempt, { canRecoverStaleStart: true, stop }))
      .resolves.toBe('started')
  })

  it('gives up after one recovery attempt', async () => {
    const attempt = jest.fn().mockRejectedValue(new Error('already started'))
    const stop = jest.fn().mockResolvedValue(undefined)

    await expect(invokeFacadeWithRetry(attempt, { canRecoverStaleStart: true, stop }))
      .rejects.toBeInstanceOf(WavelengthError)
    expect(stop).toHaveBeenCalledTimes(1)
    expect(attempt).toHaveBeenCalledTimes(2)
  })

  it('does not retry when recovery is not allowed', async () => {
    const attempt = jest.fn().mockRejectedValue(new Error('already started'))
    const stop = jest.fn()

    await expect(invokeFacadeWithRetry(attempt, { stop })).rejects.toBeInstanceOf(WavelengthError)
    expect(stop).not.toHaveBeenCalled()
    expect(attempt).toHaveBeenCalledTimes(1)
  })

  it('does not retry without a stop function', async () => {
    const attempt = jest.fn().mockRejectedValue(new Error('already started'))

    await expect(invokeFacadeWithRetry(attempt, { canRecoverStaleStart: true }))
      .rejects.toBeInstanceOf(WavelengthError)
    expect(attempt).toHaveBeenCalledTimes(1)
  })

  it('does not retry an unrelated start failure', async () => {
    const attempt = jest.fn().mockRejectedValue(new Error('bad password'))
    const stop = jest.fn()

    await expect(invokeFacadeWithRetry(attempt, { canRecoverStaleStart: true, stop }))
      .rejects.toThrow('bad password')
    expect(stop).not.toHaveBeenCalled()
  })
})
