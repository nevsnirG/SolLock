/**
 * The sums behind the Solana calculator: what an amount of US dollars bought on a past day, and what that is worth now.
 * Past prices only. Nothing here looks ahead.
 */

/**
 * One closing price per UTC day, in US dollars, from `start` to `end` without a gap. Before the first day of trading there
 * can be one more price: the public sale, on a day of its own. The days between the two have no price.
 */
export interface PriceHistory {
  start: string;
  end: string;
  closes: readonly number[];
  sale?: { date: string; price: number };
}

const DAY_MS = 86_400_000;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Above this the answer says nothing about a person's money any more. */
export const MAX_AMOUNT_USD = 1_000_000_000;

/** The day's number since 1970, or null when the text is not a real date written as 2024-05-17. */
export function dayNumber(date: string): number | null {
  if (!ISO_DAY.test(date)) return null;
  const ms = Date.parse(`${date}T00:00:00Z`);
  if (Number.isNaN(ms) || new Date(ms).toISOString().slice(0, 10) !== date) return null;
  return ms / DAY_MS;
}

/** The closing price on a day, or null outside the history. */
export function closeOn(history: PriceHistory, date: string): number | null {
  const day = dayNumber(date);
  const first = dayNumber(history.start);
  if (day === null || first === null) return null;
  return history.closes[day - first] ?? null;
}

/**
 * An amount as people type it: "1000", "1,000", "$2,500.50", or "0,5" with a decimal comma. A minus sign is read too,
 * so the answer can say that the amount has to be more than zero. Null for anything else.
 */
export function parseAmount(text: string): number | null {
  let cleaned = text.trim().replace(/\s/g, '');
  const negative = cleaned.startsWith('-');
  cleaned = cleaned.replace(/^-/, '').replace(/^\$/, '');
  if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(cleaned)) cleaned = cleaned.replaceAll(',', '');
  else if (/^\d+,\d+$/.test(cleaned)) cleaned = cleaned.replace(',', '.');
  if (!/^\d+(\.\d+)?$/.test(cleaned)) return null;
  const amount = Number(cleaned);
  if (!Number.isFinite(amount)) return null;
  return negative ? -amount : amount;
}

export interface HoldInput {
  /** US dollars. */
  amount: number;
  /** The day of buying, as 2020-04-10. */
  bought: string;
  /** The day of selling, when the question includes one. */
  sold?: string;
  history: PriceHistory;
  /** Today's price in US dollars. */
  priceNow: number;
  /** Today's date (UTC), to tell a day that has yet to come from one the history has not reached. */
  today: string;
}

/** 'no-price-yet' is a day after the public sale and before the first day of trading. */
export type DateProblem = 'not-a-date' | 'before-data' | 'no-price-yet' | 'after-data' | 'future';

export type HoldProblem =
  | { field: 'amount'; kind: 'not-a-number' | 'not-positive' | 'too-large' }
  | { field: 'bought'; kind: DateProblem }
  | { field: 'sold'; kind: DateProblem | 'not-after-buy' };

export interface HoldResult {
  /** SOL bought with the amount at the price on the day of buying. */
  sol: number;
  buyPrice: number;
  /** The buying price is the public sale's, not a day's closing price. */
  atSale: boolean;
  /** What that SOL is worth at today's price. */
  worthNow: number;
  /** worthNow as a multiple of the amount. */
  multiple: number;
  sold?: {
    price: number;
    /** What selling on that day gave. */
    proceeds: number;
    /** Holding until today minus selling then: positive when holding came out ahead. */
    holdingAhead: number;
  };
}

export type HoldAnswer = { ok: true; result: HoldResult } | { ok: false; problem: HoldProblem };

/** The sale is a day to buy on, never one to sell on: nothing traded yet. */
function dateProblem(date: string, history: PriceHistory, today: string, buying: boolean): DateProblem | null {
  const day = dayNumber(date);
  if (day === null) return 'not-a-date';
  if (date > today) return 'future';
  if (date < history.start) {
    const { sale } = history;
    if (!sale || date < sale.date) return 'before-data';
    return buying && date === sale.date ? null : 'no-price-yet';
  }
  if (date > history.end) return 'after-data';
  return null;
}

export function hold({ amount, bought, sold, history, priceNow, today }: HoldInput): HoldAnswer {
  const fail = (problem: HoldProblem): HoldAnswer => ({ ok: false, problem });
  if (!Number.isFinite(amount)) return fail({ field: 'amount', kind: 'not-a-number' });
  if (amount <= 0) return fail({ field: 'amount', kind: 'not-positive' });
  if (amount > MAX_AMOUNT_USD) return fail({ field: 'amount', kind: 'too-large' });

  const boughtProblem = dateProblem(bought, history, today, true);
  if (boughtProblem) return fail({ field: 'bought', kind: boughtProblem });
  const atSale = bought === history.sale?.date;
  const buyPrice = atSale ? history.sale!.price : closeOn(history, bought)!;
  const sol = amount / buyPrice;
  const worthNow = sol * priceNow;
  const result: HoldResult = { sol, buyPrice, atSale, worthNow, multiple: worthNow / amount };

  if (sold !== undefined && sold !== '') {
    const soldProblem = dateProblem(sold, history, today, false);
    if (soldProblem) return fail({ field: 'sold', kind: soldProblem });
    if (sold <= bought) return fail({ field: 'sold', kind: 'not-after-buy' });
    const price = closeOn(history, sold)!;
    const proceeds = sol * price;
    result.sold = { price, proceeds, holdingAhead: worthNow - proceeds };
  }
  return { ok: true, result };
}

/* The words around the numbers. The page is built with them, and its script uses the same ones when an input changes. */

const longDate = (date: string) =>
  new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${date}T00:00:00Z`));

/** Whole dollars from $100 up, cents below that. */
export function usd(amount: number): string {
  const digits = Math.abs(amount) >= 100 ? 0 : 2;
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: digits, maximumFractionDigits: digits }).format(amount);
}

/** A price per SOL: up to four decimals under a dollar, where two would hide most of the price. */
export function usdPrice(price: number): string {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: price < 1 ? 4 : 2 }).format(price);
}

export function solAmount(sol: number): string {
  const digits = sol >= 100 ? 2 : sol >= 1 ? 3 : 5;
  return `${new Intl.NumberFormat('en-US', { maximumFractionDigits: digits }).format(sol)} SOL`;
}

/** "75× the amount", "38% more than the amount", "62% less than the amount". */
export function changeText(multiple: number): string {
  if (multiple >= 2) return `${new Intl.NumberFormat('en-US', { maximumFractionDigits: multiple >= 10 ? 0 : 1 }).format(multiple)}× the amount`;
  const percent = Math.round(Math.abs(multiple - 1) * 100);
  if (percent === 0) return 'about the same as the amount';
  return `${percent}% ${multiple > 1 ? 'more' : 'less'} than the amount`;
}

export interface HoldRow {
  label: string;
  value: string;
  note?: string;
}

export interface HoldView {
  /** "$1,000 of Solana bought on 10 April 2020 is worth" */
  lead: string;
  worth: string;
  /** Which price "today" stands for. */
  when: string;
  rows: HoldRow[];
  /** The whole answer in one sentence, for a screen reader. */
  spoken: string;
}

/** `when` names the price used for today: "at today's price, 14:30" or "at the last daily close, 25 November 2026". */
export function holdView(input: Pick<HoldInput, 'amount' | 'bought' | 'sold'>, result: HoldResult, when: string): HoldView {
  const lead = `${usd(input.amount)} of Solana bought ${result.atSale ? 'at the public sale on' : 'on'} ${longDate(input.bought)} is worth`;
  const worth = usd(result.worthNow);
  const rows: HoldRow[] = [
    { label: 'Solana bought', value: solAmount(result.sol), note: `at ${usdPrice(result.buyPrice)} each, ${result.atSale ? 'the public sale price' : 'the closing price that day'}` },
    { label: 'Compared with the amount', value: changeText(result.multiple), note: `${usd(Math.abs(result.worthNow - input.amount))} ${result.worthNow >= input.amount ? 'more' : 'less'}` },
  ];
  let spoken = `${lead} ${worth} ${when}: ${changeText(result.multiple)}.`;
  if (result.sold && input.sold) {
    const { price, proceeds, holdingAhead } = result.sold;
    const gap = usd(Math.abs(holdingAhead));
    const compared = holdingAhead >= 0 ? `Holding until today is worth ${gap} more` : `Selling then gave ${gap} more than holding until today`;
    rows.push({ label: `Sold on ${longDate(input.sold)}`, value: usd(proceeds), note: `at ${usdPrice(price)} each. ${compared}.` });
    spoken += ` Selling on ${longDate(input.sold)} gave ${usd(proceeds)}. ${compared}.`;
  }
  return { lead, worth, when, rows, spoken };
}

/** What to tell the visitor about an input the calculator cannot use. */
export function problemText(problem: HoldProblem, history: PriceHistory): string {
  const { sale } = history;
  const range = sale
    ? `The prices start with the public sale on ${longDate(sale.date)}, then run daily from ${longDate(history.start)} to ${longDate(history.end)}.`
    : `The prices run from ${longDate(history.start)} to ${longDate(history.end)}.`;
  switch (problem.kind) {
    case 'not-a-number':
      return 'Type an amount in US dollars, like 1000 or 250.50.';
    case 'not-positive':
      return 'The amount has to be more than zero.';
    case 'too-large':
      return `The calculator stops at ${usd(MAX_AMOUNT_USD)}.`;
    case 'not-a-date':
      return 'Pick a date.';
    case 'future':
      return `That day is yet to come, and the calculator only looks back. ${range}`;
    case 'before-data':
      return `Solana could not be bought yet on that day. ${range}`;
    case 'no-price-yet':
      return `Between the public sale${sale ? ` on ${longDate(sale.date)}` : ''} and the first day of trading, ${longDate(history.start)}, Solana had no price.`;
    case 'after-data':
      return `That day has no closing price here yet. ${range}`;
    case 'not-after-buy':
      return 'The selling date has to be after the buying date.';
  }
}
