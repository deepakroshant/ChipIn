import { describe, expect, it } from 'vitest'
import { chipScore, equalSplit, matches, when, whenAt, formatMoney, itemSplit, nextDue, toCadCents, personality, parseAddParams, parseCSV, parseReceiptTotal, simplifyDebts, splitwiseBalances, toCents, toCSV, weightedSplit } from './money'

describe('weightedSplit', () => {
  it('splits by shares and always sums to the total', () => {
    const r = weightedSplit(1000, [{ userId: 'a', w: 2 }, { userId: 'b', w: 1 }, { userId: 'c', w: 1 }])
    expect(r.map(x => x.cents)).toEqual([500, 250, 250])
    const odd = weightedSplit(100, [{ userId: 'a', w: 1 }, { userId: 'b', w: 1 }, { userId: 'c', w: 1 }])
    expect(odd.reduce((s, x) => s + x.cents, 0)).toBe(100)
  })
  it('handles percents and zero weights', () => {
    expect(weightedSplit(999, [{ userId: 'a', w: 50 }, { userId: 'b', w: 50 }]).map(x => x.cents)).toEqual([500, 499])
    expect(weightedSplit(500, [{ userId: 'a', w: 0 }, { userId: 'b', w: 0 }]).map(x => x.cents)).toEqual([0, 0])
  })
})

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

describe('toCSV', () => {
  it('quotes commas, quotes and newlines; leaves plain values alone', () => {
    expect(toCSV([['a', 'b,c', 'say "hi"', 'two\nlines', 12.5, null]]))
      .toBe('a,"b,c","say ""hi""","two\nlines",12.5,\r\n')
  })
  it('neutralises spreadsheet formulas in text but not negative numbers', () => {
    expect(toCSV([['=SUM(A1)', '@x', -5, '-5']])).toBe("'=SUM(A1),'@x,-5,'-5\r\n")
  })
})

describe('itemSplit', () => {
  it('shares items among who had them and spreads tax by item cost', () => {
    // a: burger 10 + half the fries; b: salad 5 + half the fries; tax 1.80 split 1150:650
    const r = Object.fromEntries(itemSplit([{ cents: 1000, who: ['a'] }, { cents: 500, who: ['b'] }, { cents: 300, who: ['a', 'b'] }], 180).map(x => [x.userId, x.cents]))
    expect(r).toEqual({ a: 1265, b: 715 })
  })
})

describe('Splitwise import', () => {
  const csv = '﻿Date,Description,Category,Cost,Currency,Deepak T,Anshul,Mihir\r\n' +
    '2026-11-01,"Groceries, Costco",Groceries,90.00,CAD,60.00,-30.00,-30.00\r\n' +
    '2026-11-03,Internet,Utilities,60.00,CAD,-20.00,40.00,-20.00\r\n\r\n' +
    ',Total balance, , ,CAD,40.00,10.00,-50.00\r\n'
  it('reads quoted CSV fields', () => {
    expect(parseCSV('a,"b,c","say ""hi"""\r\n1,2,3')).toEqual([['a', 'b,c', 'say "hi"'], ['1', '2', '3']])
  })
  it('takes each member balance from the Total balance row', () => {
    expect(splitwiseBalances(csv)).toEqual({ 'Deepak T': 4000, Anshul: 1000, Mihir: -5000 })
  })
  it('rejects files that are not a Splitwise export', () => {
    expect(splitwiseBalances('name,amount\r\nx,1')).toBeNull()
  })
})

describe('chipScore + personality', () => {
  it('scores 850 when nothing is owed and everything is active, 300 floor when all bad', () => {
    expect(chipScore({ iOwe: 0, owedEver: 5000, paymentsMade: 5, recentExpenses: 10, groups: 6 }).score).toBe(850)
    const low = chipScore({ iOwe: 50000, owedEver: 50000, paymentsMade: 0, recentExpenses: 0, groups: 0 })
    expect(low.score).toBe(300)
    expect(low.tier).toBe('Needs work')
  })
  it('picks the iOS personality rules in order', () => {
    expect(personality({ paidCats: ['Food'], involved: 10, oldestDebtDays: 30 }).name).toBe('The Ghost')
    expect(personality({ paidCats: ['Food', 'Food', 'Rent', 'Fun', 'Travel', 'Food', 'Food'], involved: 8, oldestDebtDays: 0 }).name).toBe('The Banker')
    expect(personality({ paidCats: ['Food', 'Rent', 'Fun', 'Travel'], involved: 10, oldestDebtDays: 0 }).name).toBe('The Wild Card')
    expect(personality({ paidCats: ['Food', 'Food', 'Food', 'Food'], involved: 10, oldestDebtDays: 0 }).name).toBe('The Regular')
    expect(personality({ paidCats: [], involved: 3, oldestDebtDays: 0 }).name).toBe('The Fair One')
  })
})

describe('nextDue', () => {
  it('steps like Postgres date + interval, clamping short months', () => {
    expect(nextDue('2027-01-31', 'monthly')).toBe('2027-02-28')
    expect(nextDue('2028-02-29', 'yearly')).toBe('2029-02-28')
    expect(nextDue('2026-12-28', 'weekly')).toBe('2027-01-04')
    expect(nextDue('2026-12-08', 'monthly')).toBe('2027-01-08')
  })
})

describe('other currencies', () => {
  it('formats each currency its own way, CAD as plain dollars', () => {
    expect(formatMoney(1250)).toBe('$12.50')
    expect(formatMoney(1250, 'USD')).toBe('US$12.50')
    expect(formatMoney(1250, 'EUR')).toBe('€12.50')
    expect(formatMoney(125000, 'JPY')).toBe('JP¥1,250') // no cents; JP¥ vs CN¥
  })
  it('converts to CAD cents at the rate, rounding to the cent', () => {
    expect(toCadCents(1000, 1.4)).toBe(1400)
    expect(toCadCents(333, 1.4262)).toBe(475) // 474.92
    expect(toCadCents(1250, 1)).toBe(1250)
  })
})

describe('when', () => {
  const now = new Date(2026, 11, 9, 15, 0)  // Wed Dec 9 2026, 3:00 PM local
  const at = (d: number, h: number, m = 0) => new Date(2026, 11, d, h, m).toISOString()
  it('today: how long ago', () => {
    expect(when('2026-12-09', at(9, 14, 55), now)).toBe('5m ago')
    expect(when('2026-12-09', at(9, 12, 10), now)).toBe('2h ago')
    expect(when('2026-12-09', at(9, 15, 0), now)).toBe('just now')
    expect(when('2026-12-09', null, now)).toBe('Today')
  })
  it('this week: day and time', () => {
    expect(when('2026-12-08', at(8, 21, 10), now)).toMatch(/^Yesterday 9:10\s?PM$/i)
    expect(when('2026-12-08', null, now)).toBe('Yesterday')
    expect(when('2026-12-06', at(6, 19, 5), now)).toMatch(/^Sun 7:05\s?PM$/i)
  })
  it('older: just the date; another year adds it', () => {
    expect(when('2026-12-02', at(2, 19, 5), now)).toBe('Dec 2')
    expect(when('2025-12-02', null, now)).toBe('Dec 2, 2025')
  })
  it('back-dated: no time from the day it was added', () => {
    expect(when('2026-12-06', at(9, 14, 0), now)).toBe('Sun')
    expect(when('2026-12-08', at(9, 14, 0), now)).toBe('Yesterday')
  })
  it('payments by timestamp', () => {
    expect(whenAt(at(8, 9, 0), now)).toMatch(/^Yesterday 9:00\s?AM$/i)
  })
})

describe('matches', () => {
  const any = { text: '', from: '', to: '', person: '', group: '' }
  const r = { title: 'Groceries at No Frills', day: '2026-12-05', people: ['a', 'b'], group: 'g1' }
  it('no filters: everything', () => expect(matches(r, any)).toBe(true))
  it('text, any case, part of the title', () => {
    expect(matches(r, { ...any, text: ' frills ' })).toBe(true)
    expect(matches(r, { ...any, text: 'rent' })).toBe(false)
  })
  it('dates are inclusive', () => {
    expect(matches(r, { ...any, from: '2026-12-05', to: '2026-12-05' })).toBe(true)
    expect(matches(r, { ...any, from: '2026-12-06' })).toBe(false)
    expect(matches(r, { ...any, to: '2026-12-04' })).toBe(false)
  })
  it('person and group', () => {
    expect(matches(r, { ...any, person: 'b' })).toBe(true)
    expect(matches(r, { ...any, person: 'c' })).toBe(false)
    expect(matches(r, { ...any, group: 'g1' })).toBe(true)
    expect(matches(r, { ...any, group: 'none' })).toBe(false)
    expect(matches({ ...r, group: null }, { ...any, group: 'none' })).toBe(true)
  })
})
