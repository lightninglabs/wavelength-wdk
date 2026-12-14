'use strict'

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

import { jest } from '@jest/globals'

// bare-fs and bare-module are Bare addons; Node's fs stands in for the first,
// and a recorder for the second captures what the loader is handed.
const mockCreateRequire = jest.fn(() => 'the-require')

class MockProtocol {
  constructor (methods) {
    this.methods = methods
  }
}

const mockFs = fs

jest.doMock('bare-fs', () => mockFs)
jest.doMock('bare-module', () => ({ Protocol: MockProtocol, createRequire: mockCreateRequire }))

const { default: createBareRequire } = await import('../src/transports/wasm/bare-require.cjs')

let tmp
let protocol

beforeAll(() => {
  createBareRequire('file:///parent.js', {})
  protocol = mockCreateRequire.mock.calls[0][1].protocol.methods
})

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bare require '))
  mockCreateRequire.mockClear()
})

afterEach(() => {
  fs.rmSync(tmp, { recursive: true, force: true })
})

describe('createBareRequire', () => {
  it('hands the loader the file protocol and the import map, also as the parent\'s resolutions', () => {
    const imports = { 'node:fs': { bare: 'bare-fs' } }

    const require = createBareRequire(new URL('file:///app/host.js'), imports)

    expect(require).toBe('the-require')
    expect(mockCreateRequire).toHaveBeenCalledTimes(1)
    const [href, opts] = mockCreateRequire.mock.calls[0]
    expect(href).toBe('file:///app/host.js')
    expect(opts.protocol).toBeInstanceOf(MockProtocol)
    expect(opts.imports).toBe(imports)
    expect(opts.resolutions).toEqual({ 'file:///app/host.js': imports })
  })

  it('uses one protocol for every require it creates', () => {
    createBareRequire('file:///a.js', {})
    createBareRequire('file:///b.js', {})

    expect(mockCreateRequire.mock.calls[0][1].protocol).toBe(mockCreateRequire.mock.calls[1][1].protocol)
  })
})

describe('file protocol', () => {
  it('resolves a file URL through symlinks, keeping its query and hash', () => {
    const target = path.join(tmp, 'target.js')
    const link = path.join(tmp, 'link.js')
    fs.writeFileSync(target, '')
    fs.symlinkSync(target, link)

    const url = pathToFileURL(link)
    url.search = '?q=1'
    url.hash = '#h'
    const resolved = protocol.resolve(url)

    expect(decodeURIComponent(resolved.pathname)).toBe(fs.realpathSync(target))
    expect(resolved.search).toBe('?q=1')
    expect(resolved.hash).toBe('#h')
  })

  it('leaves a missing file and a non-file URL unresolved', () => {
    const missing = pathToFileURL(path.join(tmp, 'missing.js'))
    const builtin = new URL('builtin:fs')

    expect(protocol.resolve(missing)).toBe(missing)
    expect(protocol.resolve(builtin)).toBe(builtin)
  })

  it('reports only regular files as existing', () => {
    const file = path.join(tmp, 'file.js')
    fs.writeFileSync(file, '')

    expect(protocol.exists(pathToFileURL(file))).toBe(true)
    expect(protocol.exists(pathToFileURL(tmp))).toBe(false)
    expect(protocol.exists(pathToFileURL(path.join(tmp, 'missing.js')))).toBe(false)
    expect(protocol.exists(new URL('builtin:fs'))).toBe(false)
  })

  it('reads a file, and returns null for a missing file or a non-file URL', () => {
    const file = path.join(tmp, 'file.js')
    fs.writeFileSync(file, 'module.exports = 1')

    expect(protocol.read(pathToFileURL(file)).toString()).toBe('module.exports = 1')
    expect(protocol.read(pathToFileURL(path.join(tmp, 'missing.js')))).toBeNull()
    expect(protocol.read(new URL('builtin:fs'))).toBeNull()
  })
})
