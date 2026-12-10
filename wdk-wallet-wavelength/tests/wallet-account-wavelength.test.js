'use strict'

import { jest } from '@jest/globals'

import { DisposalError, UnsupportedOperationError, NotImplementedError } from '@tetherto/wdk-wallet'
import { FORCE_UNROLL_ACK } from '@lightninglabs/wavelength-core'

import WalletAccountWavelength from '../src/wallet-account-wavelength.js'

function createFakeClient (overrides = {}) {
  return {
    balance: jest.fn().mockResolvedValue({ confirmedSat: 1234, pendingInSat: 0, pendingOutSat: 0, creditAvailableSat: 0, creditReservedSat: 0 }),
    prepareSend: jest.fn().mockResolvedValue({ sendIntentId: 'intent-1', expectedFeeSat: 10, feeKnown: true }),
    sendPrepared: jest.fn().mockResolvedValue({ entry: { id: 'entry-1', feeSat: 10 }, actualAmountSat: 1000 }),
    receive: jest.fn().mockResolvedValue({ invoice: 'lnbc...', entry: { id: 'entry-2' } }),
    list: jest.fn().mockResolvedValue({ activity: { entries: [{ id: 'entry-3', kind: 'receive' }] } }),
    deposit: jest.fn().mockResolvedValue({ address: 'tb1qboarding...', entry: { id: 'entry-4' } }),
    getInfo: jest.fn().mockResolvedValue({ walletState: 'ready', walletReady: true, identityPubKey: 'ab' }),
    exit: jest.fn().mockResolvedValue({ path: 'cooperative', queuedOutpoints: ['txid:0'] }),
    sweepWallet: jest.fn().mockResolvedValue({ canBroadcast: true, estimatedFeeSat: 200, netAmountSat: 9800, inputs: [] }),
    ...overrides
  }
}

describe('WalletAccountWavelength', () => {
  it('always reports index 0', () => {
    const account = new WalletAccountWavelength(createFakeClient(), 'ab')
    expect(account.index).toBe(0)
  })

  it('reports WDK derivation metadata for an external-seed account', () => {
    const path = "m/83696968'/1463899717'/2'/0'/7'"
    const account = new WalletAccountWavelength(createFakeClient(), 'ab', {}, 7, path)

    expect(account.index).toBe(7)
    expect(account.path).toBe(path)
  })

  it('defaults imported to false, and reports whatever startExternalSeedWallet reported', () => {
    const path = "m/83696968'/1463899717'/2'/0'/7'"
    const reopened = new WalletAccountWavelength(createFakeClient(), 'ab', {}, 7, path)
    expect(reopened.imported).toBe(false)

    const firstImport = new WalletAccountWavelength(createFakeClient(), 'ab', {}, 7, path, true)
    expect(firstImport.imported).toBe(true)
  })

  it('throws for the permanently unsupported IWalletAccount surface Wavelength genuinely lacks', async () => {
    const account = new WalletAccountWavelength(createFakeClient(), 'ab')

    await expect(account.sign('hi')).rejects.toThrow(/MobileSignMessage/)
    await expect(account.sign('hi')).rejects.toBeInstanceOf(UnsupportedOperationError)
    await expect(account.signTransaction({})).rejects.toThrow(/sign-without-broadcast/)
    await expect(account.signTransaction({})).rejects.toBeInstanceOf(UnsupportedOperationError)
  })

  it('throws NotImplementedError for transfer(), since token support does not exist yet', async () => {
    const account = new WalletAccountWavelength(createFakeClient(), 'ab')

    await expect(account.transfer({})).rejects.toThrow(/token support doesn't exist yet/)
    await expect(account.transfer({})).rejects.toBeInstanceOf(NotImplementedError)
  })

  it('inherits verify() from the read-only class, rejecting an invalid signature', async () => {
    const account = new WalletAccountWavelength(createFakeClient(), 'ab')

    await expect(account.verify('hi', 'deadbeef')).resolves.toBe(false)
  })

  it('decodes identityPubKey hex into keyPair.publicKey, with privateKey always null', () => {
    const account = new WalletAccountWavelength(createFakeClient(), 'ab12')

    expect(account.keyPair.privateKey).toBeNull()
    expect(Array.from(account.keyPair.publicKey)).toEqual([0xab, 0x12])
  })

  it('maps getBalance() onto the confirmed satoshi balance', async () => {
    const account = new WalletAccountWavelength(createFakeClient(), 'ab')
    await expect(account.getBalance()).resolves.toBe(1234n)
  })

  it('sendTransaction quotes then dispatches, returning the entry id as the hash', async () => {
    const client = createFakeClient()
    const account = new WalletAccountWavelength(client, 'ab')

    const result = await account.sendTransaction({ to: 'tb1qdest', value: 1000 })

    expect(client.prepareSend).toHaveBeenCalledWith(expect.objectContaining({ onchainAddress: 'tb1qdest', amountSat: 1000 }))
    expect(client.sendPrepared).toHaveBeenCalled()
    expect(result).toEqual({ hash: 'entry-1', fee: 10n })
  })

  it('sendTransaction rejects before sending when the quoted fee exceeds maxFeeSat', async () => {
    const client = createFakeClient()
    const account = new WalletAccountWavelength(client, 'ab')

    await expect(account.sendTransaction({ to: 'tb1qdest', value: 1000, maxFeeSat: 5 }))
      .rejects.toThrow(/exceeds maxFeeSat/)
    expect(client.sendPrepared).not.toHaveBeenCalled()
  })

  it('sendTransaction rejects before sending when the fee is not known and a cap was requested', async () => {
    const client = createFakeClient({
      prepareSend: jest.fn().mockResolvedValue({ sendIntentId: 'intent-1', feeKnown: false, warning: 'no route yet' })
    })
    const account = new WalletAccountWavelength(client, 'ab')

    await expect(account.sendTransaction({ to: 'tb1qdest', value: 1000, maxFeeSat: 5 }))
      .rejects.toThrow(/could not determine the fee/)
    expect(client.sendPrepared).not.toHaveBeenCalled()
  })

  it('quotePayLightningInvoice returns the quoted fee', async () => {
    const client = createFakeClient()
    const account = new WalletAccountWavelength(client, 'ab')

    await expect(account.quotePayLightningInvoice({ invoice: 'lnbc...' })).resolves.toBe(10n)
    expect(client.prepareSend).toHaveBeenCalledWith({ invoice: 'lnbc...' })
  })

  it('quotePayLightningInvoice forwards the credit caps to the quote', async () => {
    const client = createFakeClient()
    const account = new WalletAccountWavelength(client, 'ab')

    await account.quotePayLightningInvoice({ invoice: 'lnbc...', maxCreditSat: 900, maxCreditTopupSat: 1000 })
    expect(client.prepareSend).toHaveBeenCalledWith({ invoice: 'lnbc...', maxCreditSat: 900, maxCreditTopupSat: 1000 })
  })

  it('payLightningInvoice forwards the credit caps to the quote', async () => {
    const client = createFakeClient()
    const account = new WalletAccountWavelength(client, 'ab')

    await account.payLightningInvoice({ invoice: 'lnbc...', maxCreditSat: 900, maxCreditTopupSat: 1000 })
    expect(client.prepareSend).toHaveBeenCalledWith({ invoice: 'lnbc...', maxCreditSat: 900, maxCreditTopupSat: 1000 })
    expect(client.sendPrepared).toHaveBeenCalled()
  })

  it('quotePayLightningInvoice throws rather than reporting an undetermined fee as zero', async () => {
    const client = createFakeClient({
      prepareSend: jest.fn().mockResolvedValue({ sendIntentId: 'intent-1', expectedFeeSat: 0, feeKnown: false, warning: 'no route yet' })
    })
    const account = new WalletAccountWavelength(client, 'ab')

    await expect(account.quotePayLightningInvoice({ invoice: 'lnbc...' })).rejects.toThrow(/could not determine the fee/)
  })

  it('sendTransaction still dispatches when the fee is not known and no cap was requested', async () => {
    const client = createFakeClient({
      prepareSend: jest.fn().mockResolvedValue({ sendIntentId: 'intent-1', feeKnown: false, warning: 'no route yet' })
    })
    const account = new WalletAccountWavelength(client, 'ab')

    await expect(account.sendTransaction({ to: 'tb1qdest', value: 1000 })).resolves.toBeDefined()
    expect(client.sendPrepared).toHaveBeenCalled()
  })

  it('creates a lightning invoice via receive()', async () => {
    const client = createFakeClient()
    const account = new WalletAccountWavelength(client, 'ab')

    const result = await account.createLightningInvoice({ amountSat: 500, memo: 'coffee' })

    expect(client.receive).toHaveBeenCalledWith({ amountSat: 500, memo: 'coffee' })
    expect(result.invoice).toBe('lnbc...')
  })

  it('finds a lightning receive request by filtering the activity list', async () => {
    const client = createFakeClient()
    const account = new WalletAccountWavelength(client, 'ab')

    const entry = await account.getLightningReceiveRequest('entry-3')

    expect(client.list).toHaveBeenCalledWith(expect.objectContaining({ view: 'activity', kinds: ['receive'] }))
    expect(entry).toEqual({ id: 'entry-3', kind: 'receive' })
  })

  it('returns null when the lightning request id is not found on the listed page', async () => {
    const client = createFakeClient()
    const account = new WalletAccountWavelength(client, 'ab')

    await expect(account.getLightningSendRequest('missing')).resolves.toBeNull()
  })

  it('toReadOnlyAccount returns a cached view sharing the same client', async () => {
    const client = createFakeClient()
    const account = new WalletAccountWavelength(client, 'ab')

    const readOnly = await account.toReadOnlyAccount()
    const readOnlyAgain = await account.toReadOnlyAccount()

    expect(readOnly).toBe(readOnlyAgain)
    await expect(readOnly.getBalance()).resolves.toBe(1234n)
  })

  describe('exit', () => {
    test('forwards a cooperative request (destination) unchanged', async () => {
      const DUMMY_RESULT = { path: 'cooperative', queuedOutpoints: ['txid:0'] }
      const client = createFakeClient({ exit: jest.fn().mockResolvedValue(DUMMY_RESULT) })
      const account = new WalletAccountWavelength(client, 'ab')

      const REQ = { outpoint: 'txid:0', destination: 'tb1qdestination...' }
      const result = await account.exit(REQ)

      expect(client.exit).toHaveBeenCalledWith(REQ)
      expect(result).toEqual(DUMMY_RESULT)
    })

    test('forwards a unilateral request (forceUnrollAck) unchanged', async () => {
      const DUMMY_RESULT = { path: 'unilateral', created: true, actorID: 'actor-1' }
      const client = createFakeClient({ exit: jest.fn().mockResolvedValue(DUMMY_RESULT) })
      const account = new WalletAccountWavelength(client, 'ab')

      const REQ = { outpoint: 'txid:0', forceUnrollAck: FORCE_UNROLL_ACK }
      const result = await account.exit(REQ)

      expect(client.exit).toHaveBeenCalledWith(REQ)
      expect(result).toEqual(DUMMY_RESULT)
    })
  })

  describe('sweepWallet', () => {
    test('forwards a preview request (broadcast: false) unchanged', async () => {
      const DUMMY_RESULT = { canBroadcast: true, estimatedFeeSat: 200, netAmountSat: 9800, inputs: [] }
      const client = createFakeClient({ sweepWallet: jest.fn().mockResolvedValue(DUMMY_RESULT) })
      const account = new WalletAccountWavelength(client, 'ab')

      const REQ = { destinationAddress: 'tb1qdestination...', broadcast: false }
      const result = await account.sweepWallet(REQ)

      expect(client.sweepWallet).toHaveBeenCalledWith(REQ)
      expect(result).toEqual(DUMMY_RESULT)
    })

    test('forwards a broadcast request (broadcast: true) unchanged', async () => {
      const client = createFakeClient()
      const account = new WalletAccountWavelength(client, 'ab')

      const REQ = { destinationAddress: 'tb1qdestination...', broadcast: true, feeRateSatPerVByte: 5 }
      await account.sweepWallet(REQ)

      expect(client.sweepWallet).toHaveBeenCalledWith(REQ)
    })
  })

  it('sendTransaction omits the amount for a sweepAll', async () => {
    const client = createFakeClient()
    const account = new WalletAccountWavelength(client, 'ab')

    await account.sendTransaction({ to: 'tb1qdest', sweepAll: true })

    expect(client.prepareSend).toHaveBeenCalledWith(expect.objectContaining({ amountSat: undefined, sweepAll: true }))
  })

  it('sendTransaction falls back to the quote when the result has no entry', async () => {
    const client = createFakeClient({
      sendPrepared: jest.fn().mockResolvedValue({})
    })
    const account = new WalletAccountWavelength(client, 'ab')

    await expect(account.sendTransaction({ to: 'tb1qdest', value: 1000 }))
      .resolves.toEqual({ hash: 'intent-1', fee: 10n })
  })

  it('sendTransaction reports a zero fee when neither the result nor the quote has one', async () => {
    const client = createFakeClient({
      prepareSend: jest.fn().mockResolvedValue({ sendIntentId: 'intent-2', feeKnown: false }),
      sendPrepared: jest.fn().mockResolvedValue({})
    })
    const account = new WalletAccountWavelength(client, 'ab')

    await expect(account.sendTransaction({ to: 'tb1qdest', value: 1000 }))
      .resolves.toEqual({ hash: 'intent-2', fee: 0n })
  })

  it('appends the daemon warning when a capped send has an unknown fee', async () => {
    const client = createFakeClient({
      prepareSend: jest.fn().mockResolvedValue({ feeKnown: false, warning: 'fee estimator offline' })
    })
    const account = new WalletAccountWavelength(client, 'ab')

    await expect(account.sendTransaction({ to: 'tb1qdest', value: 1000, maxFeeSat: 5 }))
      .rejects.toThrow(/fee estimator offline/)
  })

  it('returns an empty key when the identity pubkey is missing', () => {
    const account = new WalletAccountWavelength(createFakeClient(), undefined)

    expect(account.keyPair.publicKey).toHaveLength(0)
  })

  it('reports disposed only after dispose()', () => {
    const account = new WalletAccountWavelength(createFakeClient(), 'ab')

    expect(account.disposed).toBe(false)
    account.dispose()
    expect(account.disposed).toBe(true)
  })

  describe('once disposed', () => {
    const calls = [
      ['sign', (a) => a.sign('m')],
      ['signTransaction', (a) => a.signTransaction({ to: 'tb1q', value: 1 })],
      ['sendTransaction', (a) => a.sendTransaction({ to: 'tb1q', value: 1 })],
      ['transfer', (a) => a.transfer({ token: 't', recipient: 'r', amount: 1 })],
      ['getDepositAddress', (a) => a.getDepositAddress()],
      ['createLightningInvoice', (a) => a.createLightningInvoice({ amountSat: 1 })],
      ['payLightningInvoice', (a) => a.payLightningInvoice({ invoice: 'lnbc' })],
      ['quotePayLightningInvoice', (a) => a.quotePayLightningInvoice({ invoice: 'lnbc' })],
      ['getLightningReceiveRequest', (a) => a.getLightningReceiveRequest('id')],
      ['getLightningSendRequest', (a) => a.getLightningSendRequest('id')],
      ['toReadOnlyAccount', (a) => a.toReadOnlyAccount()],
      ['exit', (a) => a.exit({ outpoint: 'o' })],
      ['sweepWallet', (a) => a.sweepWallet({ destinationAddress: 'tb1q' })],
      ['getBalance', (a) => a.getBalance()]
    ]

    it.each(calls)('%s throws a DisposalError without reaching the daemon', async (name, call) => {
      const client = createFakeClient()
      const account = new WalletAccountWavelength(client, 'ab')
      account.dispose()

      await expect(call(account)).rejects.toThrow(DisposalError)
      await expect(call(account)).rejects.toThrow('The account has been disposed.')
      for (const method of Object.values(client)) {
        if (jest.isMockFunction(method)) expect(method).not.toHaveBeenCalled()
      }
    })

    it('disposes the read-only account it handed out', async () => {
      const account = new WalletAccountWavelength(createFakeClient(), 'ab')
      const readOnly = await account.toReadOnlyAccount()

      account.dispose()

      expect(readOnly.disposed).toBe(true)
      await expect(readOnly.getBalance()).rejects.toThrow(DisposalError)
    })

    it('ignores a second dispose()', async () => {
      const account = new WalletAccountWavelength(createFakeClient(), 'ab')
      const readOnly = await account.toReadOnlyAccount()
      const disposeReadOnly = jest.spyOn(readOnly, 'dispose')

      account.dispose()
      account.dispose()

      expect(disposeReadOnly).toHaveBeenCalledTimes(1)
      expect(account.disposed).toBe(true)
    })
  })
})

