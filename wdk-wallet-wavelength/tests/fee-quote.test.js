'use strict'

import { assertQuotedFee } from '../src/fee-quote.js'

describe('assertQuotedFee', () => {
  it('returns the quoted fee as a bigint', () => {
    expect(assertQuotedFee({ feeKnown: true, expectedFeeSat: 42 }, 'op')).toBe(42n)
  })

  it('throws naming the operation when the fee is unknown', () => {
    expect(() => assertQuotedFee({ feeKnown: false, expectedFeeSat: 0 }, 'quoteSend'))
      .toThrow(/^quoteSend: the daemon could not determine the fee up front/)
  })

  it('appends the daemon warning when present', () => {
    expect(() => assertQuotedFee({ feeKnown: false, expectedFeeSat: 0, warning: 'estimator offline' }, 'op'))
      .toThrow(/feeKnown=false\)\. estimator offline$/)
  })

  it('omits the warning suffix when absent', () => {
    expect(() => assertQuotedFee({ feeKnown: false, expectedFeeSat: 0 }, 'op'))
      .toThrow(/feeKnown=false\)\.$/)
  })
})
