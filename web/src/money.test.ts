import { describe, expect, it } from 'vitest'
import { equalSplit, parseAddParams, parseReceiptTotal, simplifyDebts, toCents } from './money'

describe('toCents', () => {
  it('parses money strings without float drift', () => {
    expect(toCents('23.45')).toBe(2345)
    expect(toCents('0.1')).toBe(10)
    expect(toCents('19,99')).toBe(1999)
    expect(toCents('1,234.50')).toBe(123450)
    expect(toCents('abc')).toBeNull()
    expect(toCents('-5')).toBeNull()
  })
})

describe('equalSplit', () => {
  it('splits evenly', () => {
    expect(equalSplit(3000, ['a', 'b', 'c'])).toEqual([
      { userId: 'a', cents: 1000 }, { userId: 'b', cents: 1000 }, { userId: 'c', cents: 1000 },
    ])
  })
  it('spreads leftover cents one each, always summing to the total', () => {
    const parts = equalSplit(1000, ['a', 'b', 'c'])
    expect(parts.map(p => p.cents)).toEqual([334, 333, 333])
    expect(parts.reduce((s, p) => s + p.cents, 0)).toBe(1000)
  })
  it('handles nobody', () => expect(equalSplit(1000, [])).toEqual([]))
})

describe('simplifyDebts', () => {
  it('pays the biggest creditor from the biggest debtor first', () => {
    // A is owed 30, B owes 10, C owes 20
    const nets = { A: 3000, B: -1000, C: -2000 }
    expect(simplifyDebts(nets)).toEqual([
      { from: 'C', to: 'A', cents: 2000 },
      { from: 'B', to: 'A', cents: 1000 },
    ])
  })
  it('chains through multiple creditors', () => {
    const nets = { A: 1500, B: 500, C: -2000 }
    expect(simplifyDebts(nets)).toEqual([
      { from: 'C', to: 'A', cents: 1500 },
      { from: 'C', to: 'B', cents: 500 },
    ])
  })
  it('returns nothing when everyone is square', () => expect(simplifyDebts({ A: 0, B: 0 })).toEqual([]))
})

describe('parseReceiptTotal', () => {
  it('finds the total on an Uber-style receipt, ignoring subtotal', () => {
    const text = `Thanks for riding, Deepak\nTotal CA$23.45\nTrip fare CA$19.80\nSubtotal CA$21.10\nBooking Fee CA$2.35`
    expect(parseReceiptTotal(text)).toBe(2345)
  })
  it('accepts $ and CAD formats', () => {
    expect(parseReceiptTotal('Subtotal $9.00\nTotal: $10.50')).toBe(1050)
    expect(parseReceiptTotal('TOTAL CAD 7.25')).toBe(725)
  })
  it('returns null when there is no total', () => expect(parseReceiptTotal('Your ride is arriving')).toBeNull())
})

describe('parseAddParams (Shortcut / deep-link prefill)', () => {
  const G = '0b5c4c5e-8f5e-4b0a-9a51-1f2d3c4b5a69'
  it('reads amount, title, group', () => {
    expect(parseAddParams(`?amount=23.45&title=Uber&group=${G}`)).toEqual({ cents: 2345, title: 'Uber', groupId: G })
  })
  it('falls back to the total inside pasted receipt text', () => {
    expect(parseAddParams('?title=Uber&text=' + encodeURIComponent('Total CA$18.20'))).toEqual({ cents: 1820, title: 'Uber' })
  })
  it('drops anything invalid instead of trusting it', () => {
    expect(parseAddParams('?amount=-4&group=not-a-uuid&title=' + 'x'.repeat(200))).toEqual({ title: 'x'.repeat(80) })
    expect(parseAddParams('?amount=99999999')).toEqual({})
  })
})
