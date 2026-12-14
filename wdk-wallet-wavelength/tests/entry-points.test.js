'use strict'

import { jest } from '@jest/globals'

const originalBare = globalThis.Bare
const originalRequire = globalThis.require

afterEach(() => {
  jest.resetModules()
  globalThis.Bare = originalBare
  globalThis.require = originalRequire
})

describe('index.js', () => {
  it('exports the manager, the accounts and the account-derivation helpers', async () => {
    const index = await import('../index.js')
    const { default: WalletManagerWavelength } = await import('../src/wallet-manager-wavelength.js')
    const { default: WalletAccountWavelength } = await import('../src/wallet-account-wavelength.js')
    const { default: WalletAccountReadOnlyWavelength } = await import('../src/wallet-account-read-only-wavelength.js')
    const derivation = await import('../src/external-seed-account.js')

    expect(index.default).toBe(WalletManagerWavelength)
    expect(index.WalletAccountWavelength).toBe(WalletAccountWavelength)
    expect(index.WalletAccountReadOnlyWavelength).toBe(WalletAccountReadOnlyWavelength)
    expect(index.WAVELENGTH_ACCOUNT_NAMESPACE).toBe(derivation.WAVELENGTH_ACCOUNT_NAMESPACE)
    expect(index.WAVELENGTH_ACCOUNT_NETWORK_IDS).toBe(derivation.WAVELENGTH_ACCOUNT_NETWORK_IDS)
    expect(index.wavelengthAccountDataDir).toBe(derivation.wavelengthAccountDataDir)
    expect(index.wavelengthAccountDerivationPath).toBe(derivation.wavelengthAccountDerivationPath)
  })
})

describe('pear.js', () => {
  it('installs the Node runtime globals before re-exporting index.js', async () => {
    const order = []
    jest.unstable_mockModule('bare-node-runtime/global', () => {
      order.push('global')
      return {}
    })

    const pear = await import('../pear.js')
    const index = await import('../index.js')

    expect(order).toEqual(['global'])
    expect(pear.default).toBe(index.default)
    expect(pear.WalletAccountWavelength).toBe(index.WalletAccountWavelength)
  })
})

describe('wavelength-transport-bare-unsupported', () => {
  async function load () {
    return (await import('../src/transports/wavelength-transport-bare-unsupported.js')).default
  }

  it('names a non-Bare runtime', async () => {
    delete globalThis.Bare
    const createWavelengthTransport = await load()

    let error
    try {
      createWavelengthTransport()
    } catch (err) {
      error = err
    }

    expect(error.name).toBe('WavelengthError')
    expect(error.code).toBe('unsupported_facade_method')
    expect(error.message).toMatch(/No Wavelength transport is implemented for a non-Bare runtime/)
  })

  it('names an unlisted Bare platform', async () => {
    globalThis.Bare = { platform: 'freebsd' }
    const createWavelengthTransport = await load()

    expect(() => createWavelengthTransport()).toThrow(/implemented for Bare.platform="freebsd"/)
  })

  it('is what #transport resolves to under Node', async () => {
    const { default: transport } = await import('#transport')

    expect(transport).toBe(await load())
  })
})

describe('wavelength-native-module', () => {
  async function load (OS) {
    jest.unstable_mockModule('react-native', () => ({ Platform: { OS } }))
    return (await import('../src/transports/wavelength-native-module.js')).default
  }

  it('loads the React Native package\'s module on Android', async () => {
    const NativeWavelength = { call: () => {} }
    globalThis.require = jest.fn(() => ({ NativeWavelength }))

    await expect(load('android')).resolves.toBe(NativeWavelength)
    expect(globalThis.require).toHaveBeenCalledWith('@lightninglabs/wavelength-react-native')
  })

  it('is null elsewhere, without loading the React Native package', async () => {
    globalThis.require = jest.fn()

    await expect(load('ios')).resolves.toBeNull()
    expect(globalThis.require).not.toHaveBeenCalled()
  })
})
