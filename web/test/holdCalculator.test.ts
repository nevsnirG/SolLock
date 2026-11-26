import { describe, expect, it } from 'vitest';
import { SALE_PRICE_2020_USD } from '../src/config.ts';
import data from '../src/data/sol-usd-daily.json';
import { changeText, closeOn, dayNumber, hold, holdView, MAX_AMOUNT_USD, parseAmount, type PriceHistory, problemText, solAmount, usd, usdPrice } from '../src/lib/holdCalculator.ts';
import { SOL_PRICES } from '../src/lib/solPrices.ts';

/** Five days: 1 to 5 January 2024. */
const history: PriceHistory = { start: '2024-01-01', end: '2024-01-05', closes: [10, 20, 5, 40, 25] };
const base = { history, priceNow: 50, today: '2024-03-01' };
const problem = (input: Partial<Parameters<typeof hold>[0]>) => {
  const answer = hold({ amount: 1000, bought: '2024-01-01', ...base, ...input });
  return answer.ok ? null : answer.problem;
};

describe('the hold calculation', () => {
  it('divides the amount by the closing price that day, and values the SOL at today’s price', () => {
    const answer = hold({ amount: 1000, bought: '2024-01-02', ...base });
    expect(answer).toEqual({ ok: true, result: { sol: 50, buyPrice: 20, atSale: false, worthNow: 2500, multiple: 2.5 } });
  });

  it('shows a loss as plainly as a gain', () => {
    const answer = hold({ amount: 1000, bought: '2024-01-04', ...base, priceNow: 10 });
    expect(answer).toMatchObject({ ok: true, result: { sol: 25, worthNow: 250, multiple: 0.25 } });
  });

  it('with a selling date, says what selling gave and which way came out ahead', () => {
    const early = hold({ amount: 1000, bought: '2024-01-01', sold: '2024-01-02', ...base });
    expect(early).toMatchObject({ ok: true, result: { sol: 100, worthNow: 5000, sold: { price: 20, proceeds: 2000, holdingAhead: 3000 } } });

    const atThePeak = hold({ amount: 1000, bought: '2024-01-01', sold: '2024-01-04', ...base, priceNow: 30 });
    expect(atThePeak).toMatchObject({ ok: true, result: { worthNow: 3000, sold: { proceeds: 4000, holdingAhead: -1000 } } });
  });

  it('takes an empty selling date as none', () => {
    const answer = hold({ amount: 1000, bought: '2024-01-01', sold: '', ...base });
    expect(answer.ok && answer.result.sold).toBeUndefined();
  });

  it('refuses a buying date before the prices start, after they end, or yet to come', () => {
    expect(problem({ bought: '2023-12-31' })).toEqual({ field: 'bought', kind: 'before-data' });
    expect(problem({ bought: '2024-01-06' })).toEqual({ field: 'bought', kind: 'after-data' });
    expect(problem({ bought: '2024-03-02' })).toEqual({ field: 'bought', kind: 'future' });
    expect(problem({ bought: '2031-01-01' })).toEqual({ field: 'bought', kind: 'future' });
    expect(problem({ bought: '2024-01-05' })).toBeNull();
  });

  it('refuses a date that is not one', () => {
    for (const bought of ['', 'yesterday', '2024-02-30', '2024-13-01', '01/02/2024']) expect(problem({ bought }), bought).toEqual({ field: 'bought', kind: 'not-a-date' });
  });

  it('refuses a selling date on or before the buying date, or outside the prices', () => {
    expect(problem({ bought: '2024-01-03', sold: '2024-01-02' })).toEqual({ field: 'sold', kind: 'not-after-buy' });
    expect(problem({ bought: '2024-01-03', sold: '2024-01-03' })).toEqual({ field: 'sold', kind: 'not-after-buy' });
    expect(problem({ sold: '2023-06-01' })).toEqual({ field: 'sold', kind: 'before-data' });
    expect(problem({ sold: '2024-02-01' })).toEqual({ field: 'sold', kind: 'after-data' });
    expect(problem({ sold: '2025-01-01' })).toEqual({ field: 'sold', kind: 'future' });
    expect(problem({ sold: 'soon' })).toEqual({ field: 'sold', kind: 'not-a-date' });
  });

  it('refuses zero, a negative amount, an amount that is no number, and one past the limit', () => {
    expect(problem({ amount: 0 })).toEqual({ field: 'amount', kind: 'not-positive' });
    expect(problem({ amount: -50 })).toEqual({ field: 'amount', kind: 'not-positive' });
    expect(problem({ amount: Number.NaN })).toEqual({ field: 'amount', kind: 'not-a-number' });
    expect(problem({ amount: Number.POSITIVE_INFINITY })).toEqual({ field: 'amount', kind: 'not-a-number' });
    expect(problem({ amount: MAX_AMOUNT_USD + 1 })).toEqual({ field: 'amount', kind: 'too-large' });
    expect(problem({ amount: 1e300 })).toEqual({ field: 'amount', kind: 'too-large' });
  });

  it('still adds up at the limit and at one cent', () => {
    const most = hold({ amount: MAX_AMOUNT_USD, bought: '2024-01-03', ...base });
    expect(most).toMatchObject({ ok: true, result: { sol: 200_000_000, worthNow: 10_000_000_000, multiple: 10 } });
    const least = hold({ amount: 0.01, bought: '2024-01-03', ...base });
    expect(least.ok && least.result.sol).toBeCloseTo(0.002, 10);
  });

  it('checks the amount first, then the buying date, then the selling date', () => {
    expect(problem({ amount: 0, bought: 'x', sold: 'y' })?.field).toBe('amount');
    expect(problem({ bought: 'x', sold: 'y' })?.field).toBe('bought');
  });
});

describe('the public sale', () => {
  /** A sale on 20 December 2023 at $2, then daily prices from 1 January 2024. */
  const withSale: PriceHistory = { ...history, sale: { date: '2023-12-20', price: 2 } };
  const ask = (input: Partial<Parameters<typeof hold>[0]>) => hold({ amount: 1000, bought: '2023-12-20', ...base, history: withSale, ...input });

  it('is a day to buy on, at the sale price', () => {
    expect(ask({})).toEqual({ ok: true, result: { sol: 500, buyPrice: 2, atSale: true, worthNow: 25_000, multiple: 25 } });
  });

  it('can be followed by a selling date once trading has begun', () => {
    expect(ask({ sold: '2024-01-04' })).toMatchObject({ ok: true, result: { atSale: true, sold: { price: 40, proceeds: 20_000, holdingAhead: 5000 } } });
  });

  it('leaves the days between it and the first day of trading without a price, for buying and for selling', () => {
    expect(ask({ bought: '2023-12-21' })).toEqual({ ok: false, problem: { field: 'bought', kind: 'no-price-yet' } });
    expect(ask({ bought: '2023-12-31' })).toEqual({ ok: false, problem: { field: 'bought', kind: 'no-price-yet' } });
    expect(ask({ sold: '2023-12-25' })).toEqual({ ok: false, problem: { field: 'sold', kind: 'no-price-yet' } });
    expect(ask({ bought: '2023-12-19' })).toEqual({ ok: false, problem: { field: 'bought', kind: 'before-data' } });
    expect(ask({ bought: '2024-01-01' })).toMatchObject({ ok: true, result: { atSale: false, buyPrice: 10 } });
  });

  it('is named in the answer and in what is said about a day without a price', () => {
    const answer = ask({});
    if (!answer.ok) throw new Error('expected a result');
    const view = holdView({ amount: 1000, bought: '2023-12-20' }, answer.result, 'now');
    expect(view.lead).toBe('$1,000 of Solana bought at the public sale on 20 December 2023 is worth');
    expect(view.rows[0]).toEqual({ label: 'Solana bought', value: '500 SOL', note: 'at $2.00 each, the public sale price' });
    expect(problemText({ field: 'bought', kind: 'no-price-yet' }, withSale)).toBe('Between the public sale on 20 December 2023 and the first day of trading, 1 January 2024, Solana had no price.');
    expect(problemText({ field: 'bought', kind: 'before-data' }, withSale)).toBe(
      'Solana could not be bought yet on that day. The prices start with the public sale on 20 December 2023, then run daily from 1 January 2024 to 5 January 2024.',
    );
  });

  it('on file is the one the home page uses: $0.22 on 24 March 2020, before the first day of trading', () => {
    expect(SOL_PRICES.sale).toEqual({ date: '2020-03-24', price: SALE_PRICE_2020_USD });
    expect(SOL_PRICES.sale!.date < SOL_PRICES.start).toBe(true);
    const answer = hold({ amount: 1000, bought: '2020-03-24', history: SOL_PRICES, priceNow: 100, today: '2026-11-26' });
    expect(answer.ok && Math.floor(answer.result.sol)).toBe(4545);
  });
});

describe('dates and prices', () => {
  it('number the days, and know a real date from a made-up one', () => {
    expect(dayNumber('1970-01-02')).toBe(1);
    expect(dayNumber('2024-02-29')).not.toBeNull();
    expect(dayNumber('2023-02-29')).toBeNull();
    expect(dayNumber('2024-1-1')).toBeNull();
  });

  it('find the closing price of a day, and nothing outside the history', () => {
    expect(closeOn(history, '2024-01-01')).toBe(10);
    expect(closeOn(history, '2024-01-05')).toBe(25);
    expect(closeOn(history, '2023-12-31')).toBeNull();
    expect(closeOn(history, '2024-01-06')).toBeNull();
  });
});

describe('an amount as it is typed', () => {
  it('reads plain numbers, thousands with commas, a dollar sign and a decimal comma', () => {
    expect(parseAmount('1000')).toBe(1000);
    expect(parseAmount(' $2,500.50 ')).toBe(2500.5);
    expect(parseAmount('1,000,000')).toBe(1_000_000);
    expect(parseAmount('0,5')).toBe(0.5);
    expect(parseAmount('0')).toBe(0);
    expect(parseAmount('-5')).toBe(-5);
  });

  it('reads nothing into anything else', () => {
    for (const text of ['', '-', '--5', 'abc', '1e9', '1.2.3', '1,00,0', '$', '12 dollars']) expect(parseAmount(text), text).toBeNull();
  });
});

describe('the words around the numbers', () => {
  it('round money and prices to what can be read', () => {
    expect(usd(74523.4)).toBe('$74,523');
    expect(usd(12.5)).toBe('$12.50');
    expect(usdPrice(0.9456)).toBe('$0.9456');
    expect(usdPrice(0.22)).toBe('$0.22');
    expect(usdPrice(70.47)).toBe('$70.47');
    expect(solAmount(1057.5296)).toBe('1,057.53 SOL');
    expect(solAmount(0.01234567)).toBe('0.01235 SOL');
  });

  it('say how the outcome compares with the amount, up or down', () => {
    expect(changeText(75.2)).toBe('75× the amount');
    expect(changeText(2.54)).toBe('2.5× the amount');
    expect(changeText(1.38)).toBe('38% more than the amount');
    expect(changeText(0.27)).toBe('73% less than the amount');
    expect(changeText(1.001)).toBe('about the same as the amount');
  });

  it('put the answer in rows and in one sentence', () => {
    const input = { amount: 1000, bought: '2024-01-01', sold: '2024-01-04' };
    const answer = hold({ ...input, ...base, priceNow: 30 });
    if (!answer.ok) throw new Error('expected a result');
    const view = holdView(input, answer.result, 'at the last daily close, 5 January 2024');
    expect(view.lead).toBe('$1,000 of Solana bought on 1 January 2024 is worth');
    expect(view.worth).toBe('$3,000');
    expect(view.rows).toEqual([
      { label: 'Solana bought', value: '100 SOL', note: 'at $10.00 each, the closing price that day' },
      { label: 'Compared with the amount', value: '3× the amount', note: '$2,000 more' },
      { label: 'Sold on 4 January 2024', value: '$4,000', note: 'at $40.00 each. Selling then gave $1,000 more than holding until today.' },
    ]);
    expect(view.spoken).toBe(
      '$1,000 of Solana bought on 1 January 2024 is worth $3,000 at the last daily close, 5 January 2024: 3× the amount. Selling on 4 January 2024 gave $4,000. Selling then gave $1,000 more than holding until today.',
    );
  });

  it('explain each problem, with the range of the prices where that helps', () => {
    expect(problemText({ field: 'bought', kind: 'before-data' }, history)).toBe('Solana could not be bought yet on that day. The prices run from 1 January 2024 to 5 January 2024.');
    expect(problemText({ field: 'bought', kind: 'future' }, history)).toContain('only looks back');
    expect(problemText({ field: 'sold', kind: 'not-after-buy' }, history)).toBe('The selling date has to be after the buying date.');
    expect(problemText({ field: 'amount', kind: 'too-large' }, history)).toBe('The calculator stops at $1,000,000,000.');
  });

  it('never look ahead', () => {
    const texts = [problemText({ field: 'bought', kind: 'future' }, history), holdView({ amount: 1, bought: '2024-01-01' }, { sol: 1, buyPrice: 1, atSale: false, worthNow: 2, multiple: 2 }, 'now').spoken];
    for (const text of texts) expect(text).not.toMatch(/will be worth|projected|expected/i);
  });
});

describe('the price history on file', () => {
  it('has one positive closing price for every day from its first to its last, starting on the first day of trading', () => {
    expect(data.start).toBe('2020-04-10');
    expect(dayNumber(data.end)! - dayNumber(data.start)! + 1).toBe(data.closes.length);
    expect(data.closes.every((close) => typeof close === 'number' && close > 0 && close < 100_000)).toBe(true);
    expect(closeOn(data, '2020-04-10')).toBe(0.9456);
  });
});
