'use strict'

import nodeFs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { jest } from '@jest/globals'

// Bare's fs, path and node-runtime are stood in for by Node's, and the runtime
// directory holds stub scripts: wasm_exec.js defines a Go whose run() follows
// globalThis.__goRun.
const RUNTIME_IMPORTS = {
  worker_threads: { default: 'worker_threads', bare: 'bare-worker' },
  'node:worker_threads': { default: 'node:worker_threads', bare: 'bare-worker' },
  'node:fs': { default: 'node:fs', bare: 'bare-fs' }
}

const WASM_EXEC = `
globalThis.Go = class Go {
  constructor () { this.importObject = { go: {} } }
  run (instance) { return globalThis.__goRun(instance) }
}
`
const SQLITE_BRIDGE = `
globalThis.__bridgeSaw = {
  workerURL: globalThis.sqliteBridgeWorkerURL,
  assetDir: globalThis.sqliteBridgeAssetDir,
  require: typeof require
}
`

const GLOBALS = ['fs', 'path', 'require', 'Go', 'wavewalletdkCall', 'sqliteBridgeWorkerURL',
  'sqliteBridgeAssetDir', '__bridgeSaw', '__goRun', 'CustomEvent', 'dispatchEvent', 'Bare']

let saved
let runtimeDir
let createBareRequire
let bareRequire
let instantiate

beforeEach(() => {
  saved = Object.fromEntries(GLOBALS.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]))

  runtimeDir = nodeFs.mkdtempSync(path.join(os.tmpdir(), 'wasm-host-'))
  nodeFs.writeFileSync(path.join(runtimeDir, 'wasm_exec.js'), WASM_EXEC)
  nodeFs.writeFileSync(path.join(runtimeDir, 'sqlite-bridge.js'), SQLITE_BRIDGE)
  nodeFs.writeFileSync(path.join(runtimeDir, 'wavewalletdk.wasm'), Buffer.from([0, 97, 115, 109]))

  bareRequire = jest.fn()
  createBareRequire = jest.fn(() => bareRequire)
  instantiate = jest.spyOn(WebAssembly, 'instantiate').mockResolvedValue({ instance: { exports: {} } })

  globalThis.__goRun = () => {
    globalThis.wavewalletdkCall = async () => 'called'
    return new Promise(() => {})
  }
})

afterEach(() => {
  jest.useRealTimers()
  jest.restoreAllMocks()
  jest.resetModules()
  nodeFs.rmSync(runtimeDir, { recursive: true, force: true })

  for (const [name, descriptor] of Object.entries(saved)) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor)
    else delete globalThis[name]
  }
})

async function load ({ constants = { O_EXCL: 0x0800 }, platform = 'darwin' } = {}) {
  globalThis.Bare = { platform }
  const fs = { ...nodeFs, constants }

  jest.unstable_mockModule('bare-fs', () => ({ default: fs }))
  jest.unstable_mockModule('bare-path', () => ({ default: path }))
  jest.unstable_mockModule('bare-node-runtime/global', () => ({}))
  jest.unstable_mockModule('bare-node-runtime/imports', () => ({ default: RUNTIME_IMPORTS }))
  jest.unstable_mockModule('../src/transports/wasm/bare-require.cjs', () => ({ default: createBareRequire }))

  const { default: bootstrapWasmHost } = await import('../src/transports/wasm/wasm-host-bootstrap.js')
  return { bootstrapWasmHost, fs }
}

describe('bootstrapWasmHost', () => {
  it('installs the globals the runtime scripts need, starts Go, and returns the facade call', async () => {
    const { bootstrapWasmHost, fs } = await load()

    const host = await bootstrapWasmHost({ runtimeDir })

    await expect(host.call('getInfo')).resolves.toBe('called')
    expect(globalThis.fs).toBe(fs)
    expect(globalThis.path).toBe(path)
    expect(globalThis.require).toBe(bareRequire)
    expect(globalThis.__bridgeSaw).toEqual({
      workerURL: path.join(runtimeDir, 'sqlite-worker.js'),
      assetDir: runtimeDir,
      require: 'function'
    })

    const [wasmBytes, importObject] = instantiate.mock.calls[0]
    expect([...wasmBytes]).toEqual([0, 97, 115, 109])
    expect(importObject).toEqual({ go: {} })
  })

  it('routes worker_threads to the shim in the require() it installs', async () => {
    const { bootstrapWasmHost } = await load()

    await bootstrapWasmHost({ runtimeDir })

    const [parentURL, imports] = createBareRequire.mock.calls[0]
    expect(parentURL).toMatch(/\/src\/transports\/wasm\/wasm-host-bootstrap\.js$/)
    const shimPath = new URL('../src/transports/wasm/worker-threads-shim.cjs', import.meta.url).pathname
    expect(imports.worker_threads).toEqual({ default: 'worker_threads', bare: shimPath })
    expect(imports['node:worker_threads']).toEqual({ default: 'node:worker_threads', bare: shimPath })
    expect(imports['node:fs']).toBe(RUNTIME_IMPORTS['node:fs'])
  })

  it('refuses a second bootstrap in the same process', async () => {
    const { bootstrapWasmHost } = await load()
    await bootstrapWasmHost({ runtimeDir })

    await expect(bootstrapWasmHost({ runtimeDir })).rejects.toThrow(/already called in this process/)
  })

  it('allows another attempt after a failed bootstrap', async () => {
    const { bootstrapWasmHost } = await load()
    const missing = path.join(runtimeDir, 'missing')

    await expect(bootstrapWasmHost({ runtimeDir: missing })).rejects.toThrow(/ENOENT/)
    await expect(bootstrapWasmHost({ runtimeDir })).resolves.toHaveProperty('call')
  })

  it.each([
    ['darwin', 0x0800],
    ['linux', 0x80],
    ['win32', 0x0400]
  ])('fills in a missing O_EXCL on %s', async (platform, value) => {
    const constants = {}
    const { bootstrapWasmHost } = await load({ constants, platform })

    await bootstrapWasmHost({ runtimeDir })

    expect(constants.O_EXCL).toBe(value)
  })

  it('keeps an O_EXCL bare-fs already defines', async () => {
    const constants = { O_EXCL: 99 }
    const { bootstrapWasmHost } = await load({ constants, platform: 'linux' })

    await bootstrapWasmHost({ runtimeDir })

    expect(constants.O_EXCL).toBe(99)
  })

  it('fails on a platform with no known O_EXCL', async () => {
    const { bootstrapWasmHost } = await load({ constants: {}, platform: 'freebsd' })

    await expect(bootstrapWasmHost({ runtimeDir })).rejects.toThrow(/no known O_EXCL value for Bare.platform="freebsd"/)
  })

  it('installs minimal event globals when Bare has none', async () => {
    delete globalThis.CustomEvent
    delete globalThis.dispatchEvent
    const { bootstrapWasmHost } = await load()

    await bootstrapWasmHost({ runtimeDir })

    const event = new globalThis.CustomEvent('ready', { detail: 1 })
    expect(event).toMatchObject({ type: 'ready', detail: 1 })
    expect(new globalThis.CustomEvent('bare').detail).toBeUndefined()
    expect(globalThis.dispatchEvent(event)).toBeUndefined()
  })

  it('keeps event globals that already exist', async () => {
    const CustomEvent = class {}
    const dispatchEvent = () => true
    globalThis.CustomEvent = CustomEvent
    globalThis.dispatchEvent = dispatchEvent
    const { bootstrapWasmHost } = await load()

    await bootstrapWasmHost({ runtimeDir })

    expect(globalThis.CustomEvent).toBe(CustomEvent)
    expect(globalThis.dispatchEvent).toBe(dispatchEvent)
  })

  it('polls until the Go runtime publishes its entrypoint', async () => {
    jest.useFakeTimers()
    globalThis.__goRun = () => {
      setTimeout(() => { globalThis.wavewalletdkCall = () => 'late' }, 600)
      return new Promise(() => {})
    }
    const { bootstrapWasmHost } = await load()

    const host = bootstrapWasmHost({ runtimeDir })
    await jest.advanceTimersByTimeAsync(1000)

    await expect(host).resolves.toHaveProperty('call')
    expect((await host).call()).toBe('late')
  })

  it('times out when the entrypoint never appears', async () => {
    jest.useFakeTimers()
    globalThis.__goRun = () => new Promise(() => {})
    const { bootstrapWasmHost } = await load()

    const host = bootstrapWasmHost({ runtimeDir })
    const assertion = expect(host).rejects.toThrow(/timed out after 30000ms/)
    await jest.advanceTimersByTimeAsync(30_250)

    await assertion
  })

  it('logs when the Go program exits with an error', async () => {
    const error = jest.spyOn(console, 'error').mockImplementation(() => {})
    globalThis.__goRun = () => {
      globalThis.wavewalletdkCall = () => {}
      return Promise.reject(new Error('go panicked'))
    }
    const { bootstrapWasmHost } = await load()

    await bootstrapWasmHost({ runtimeDir })
    await new Promise((resolve) => setImmediate(resolve))

    expect(error).toHaveBeenCalledWith('wasm-host-bootstrap: go.run() rejected:', 'go panicked')
  })
})
