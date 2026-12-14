'use strict'

import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { jest } from '@jest/globals'

// These CommonJS files run only under Bare; their Bare dependencies are mocked
// with jest.doMock, which (unlike jest.mock) is not hoisted above the imports.
const WASM_DIR = fileURLToPath(new URL('../src/transports/wasm/', import.meta.url))

const originalBare = globalThis.Bare
const originalRequire = globalThis.require

afterEach(() => {
  jest.resetModules()
  globalThis.Bare = originalBare
  globalThis.require = originalRequire
  delete globalThis.__bootEvaluated
})

async function load (file) {
  return (await import(path.join(WASM_DIR, file))).default
}

describe('bare-fs-node-shim', () => {
  async function loadShim (constants, platform = 'darwin') {
    globalThis.Bare = { platform }
    const fs = { constants }
    jest.doMock('bare-fs', () => fs)
    return { fs, shim: await load('bare-fs-node-shim.cjs') }
  }

  it('exports bare-fs and keeps an O_EXCL it already defines', async () => {
    const { fs, shim } = await loadShim({ O_EXCL: 7 })

    expect(shim).toBe(fs)
    expect(shim.constants.O_EXCL).toBe(7)
  })

  it.each([
    ['darwin', 0x0800],
    ['linux', 0x80],
    ['win32', 0x0400]
  ])('fills in O_EXCL on %s', async (platform, value) => {
    const { shim } = await loadShim({}, platform)

    expect(shim.constants.O_EXCL).toBe(value)
  })

  it('throws on a platform with no known O_EXCL', async () => {
    await expect(loadShim({}, 'freebsd')).rejects.toThrow(/no known O_EXCL value for Bare.platform="freebsd"/)
  })
})

describe('worker-threads-shim', () => {
  let fs
  let BaseWorker

  async function loadShim () {
    globalThis.Bare = { pid: 42 }
    fs = { mkdirSync: jest.fn(), writeFileSync: jest.fn(), copyFileSync: jest.fn() }
    BaseWorker = class Worker {
      constructor (entry, opts) {
        this.entry = entry
        this.opts = opts
      }
    }
    const bareWorker = { Worker: BaseWorker, isMainThread: true, parentPort: null }

    jest.doMock('bare-fs', () => fs)
    jest.doMock('bare-path', () => path)
    jest.doMock('bare-thread', () => ({ id: 3 }))
    jest.doMock('bare-worker', () => bareWorker)

    return load('worker-threads-shim.cjs')
  }

  it('re-exports bare-worker with its own Worker', async () => {
    const shim = await loadShim()

    expect(shim.isMainThread).toBe(true)
    expect(shim.parentPort).toBeNull()
    expect(new shim.Worker('/entry.js')).toBeInstanceOf(BaseWorker)
  })

  it('passes a file entry straight through', async () => {
    const { Worker } = await loadShim()
    const opts = { workerData: 1 }

    const worker = new Worker('/entry.js', opts)

    expect(worker.entry).toBe('/entry.js')
    expect(worker.opts).toBe(opts)
    expect(fs.writeFileSync).not.toHaveBeenCalled()
  })

  it('stages eval source behind the boot template in a scratch directory per worker', async () => {
    const { Worker } = await loadShim()
    const opts = { eval: true, workerData: 1 }

    const first = new Worker('postMessage(1)', opts)
    const second = new Worker('postMessage(2)', { eval: true })

    const dir = path.join(WASM_DIR, '.worker-scratch', 'eval-42-3-0')
    expect(fs.mkdirSync).toHaveBeenCalledWith(dir, { recursive: true })
    expect(fs.writeFileSync).toHaveBeenCalledWith(path.join(dir, 'source.js'), 'postMessage(1)', 'utf8')
    expect(fs.writeFileSync).toHaveBeenCalledWith(
      path.join(dir, 'boot-config.json'),
      JSON.stringify({
        fsShimPath: path.join(WASM_DIR, 'bare-fs-node-shim.cjs'),
        sourcePath: path.join(dir, 'source.js')
      }),
      'utf8'
    )
    expect(fs.copyFileSync).toHaveBeenCalledWith(
      path.join(WASM_DIR, 'worker-boot-template.cjs'),
      path.join(dir, 'boot.cjs')
    )

    expect(first.entry).toBe(path.join(dir, 'boot.cjs'))
    expect(first.opts).toEqual({ workerData: 1 })
    expect(opts).toEqual({ eval: true, workerData: 1 })
    expect(second.entry).toBe(path.join(WASM_DIR, '.worker-scratch', 'eval-42-3-1', 'boot.cjs'))
  })
})

describe('worker-boot-template', () => {
  const FS_SHIM = '/scratch/bare-fs-node-shim.cjs'
  const SOURCE = '/scratch/source.js'
  const RUNTIME_IMPORTS = {
    fs: { default: 'fs', bare: 'bare-fs' },
    'node:fs': { default: 'node:fs', bare: 'bare-fs' },
    'node:path': { default: 'node:path', bare: 'bare-path' }
  }

  it('installs a require() whose fs is the shim, then evaluates the source in global scope', async () => {
    const order = []
    const createBareRequire = jest.fn(() => {
      order.push('require')
      return (specifier) => {
        expect(specifier).toBe('node:fs')
        return { readFileSync: (file, encoding) => `globalThis.__bootEvaluated = [${JSON.stringify(file)}, ${JSON.stringify(encoding)}]` }
      }
    })

    jest.doMock('bare-fs', () => ({
      readFileSync: (file) => {
        expect(file).toBe(path.join(WASM_DIR, 'boot-config.json'))
        return JSON.stringify({ fsShimPath: FS_SHIM, sourcePath: SOURCE })
      }
    }))
    jest.doMock('bare-path', () => path)
    // The template is written to resolve from its scratch copy, two levels down.
    jest.doMock(path.resolve(WASM_DIR, '../../bare-require.cjs'), () => createBareRequire, { virtual: true })
    jest.doMock('bare-node-runtime/imports', () => RUNTIME_IMPORTS, { virtual: true })
    jest.doMock('bare-node-runtime/global', () => { order.push('global') }, { virtual: true })

    await load('worker-boot-template.cjs')

    expect(order).toEqual(['require', 'global'])
    const [, imports] = createBareRequire.mock.calls[0]
    expect(imports).toEqual({
      fs: { default: 'fs', bare: FS_SHIM },
      'node:fs': { default: 'node:fs', bare: FS_SHIM },
      'node:path': { default: 'node:path', bare: 'bare-path' }
    })
    expect(RUNTIME_IMPORTS.fs.bare).toBe('bare-fs')
    expect(globalThis.__bootEvaluated).toEqual([SOURCE, 'utf8'])
  })
})
