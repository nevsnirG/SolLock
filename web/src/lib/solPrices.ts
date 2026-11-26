import closes from '../data/sol-usd-daily.json';
import type { PriceHistory } from './holdCalculator.ts';
import { PUBLIC_SALE } from './publicSale.ts';

/** The public sale, then one closing price per day from the first day of trading. */
export const SOL_PRICES: PriceHistory = { ...closes, sale: PUBLIC_SALE };
