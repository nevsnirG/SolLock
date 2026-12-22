import { type Address, address } from '@solana/kit';
import { PUBLIC_SALE } from './lib/publicSale.ts';

export type Cluster = 'devnet' | 'mainnet';

export const CLUSTER: Cluster = clusterFrom(import.meta.env.PUBLIC_SOLANA_CLUSTER);

export function clusterFrom(value: string | undefined): Cluster {
  if (value === undefined || value === '' || value === 'devnet') return 'devnet';
  if (value === 'mainnet') return 'mainnet';
  throw new Error(`PUBLIC_SOLANA_CLUSTER must be "devnet" or "mainnet", not "${value}".`);
}

const FEE_ADDRESSES: Record<Cluster, Address> = {
  devnet: address('DkHSfpQPDNcNkgP6f6eUfYL7JqzyJ84pb74tGEY1JyVv'),
  mainnet: address('77xiaSmtDYTQXhWoEFbKa232CXrws7SHrDhXuAWZa4HS'),
};

export const feeAddressFor = (cluster: Cluster): Address => FEE_ADDRESSES[cluster];

export const FEE_ADDRESS: Address = feeAddressFor(CLUSTER);

export interface Exchange {
  name: string;
  url: string;
  /** endsOn is the first day (UTC) the offer no longer shows. */
  offer?: { text: string; endsOn?: string };
}

/** Referral links only, to exchanges that sell SOL, so one affiliate note covers them all. */
export const EXCHANGES: readonly Exchange[] = [
  {
    name: 'Bitvavo',
    url: 'https://bitvavo.com/invite?a=3747AE2545',
    offer: { text: 'No fees on your first €10,000 of trades', endsOn: '2027-01-01' },
  },
  { name: 'Kraken', url: 'https://invite.kraken.com/JDNW/cvo93rvs', offer: { text: '€30 when you deposit €200 and trade €200' } },
];

export function liveOffer(exchange: Exchange, today: Date): string | null {
  const { offer } = exchange;
  if (!offer) return null;
  return offer.endsOn !== undefined && today.getTime() >= Date.parse(offer.endsOn) ? null : offer.text;
}

export interface Promo {
  /** A guide or page on this site. */
  href: string;
  /** The link's own words, saying where it goes. */
  label: string;
  text: string;
  /** Days in UTC: the first day it shows, and the first day it no longer does. */
  startsOn: string;
  endsOn: string;
}

/**
 * A seasonal pointer to one guide, under the home page's hero and at the top of the learn page. At most one shows at a time:
 * the first that is live. The pages are static, so the build leaves out a promo that is over, and a script in the page
 * hides it on its end day without a new build (see SeasonalPromo.astro).
 */
export const PROMOS: readonly Promo[] = [
  {
    href: '/learn/crypto-christmas-gift',
    label: 'Give Solana for Christmas',
    text: 'A gift that belongs to them from the start and opens on a date you choose. What to prepare, and what to put under the tree.',
    startsOn: '2026-11-20',
    endsOn: '2026-12-26',
  },
];

export const isLive = (promo: Promo, today: Date): boolean =>
  today.getTime() >= Date.parse(promo.startsOn) && today.getTime() < Date.parse(promo.endsOn);

/** The promo the page carries when built on `today`: one that is live, or else the next one to start. Over ones are left out. */
export const promoToBuild = (today: Date, promos: readonly Promo[] = PROMOS): Promo | null =>
  promos.find((promo) => isLive(promo, today)) ??
  promos.filter((promo) => today.getTime() < Date.parse(promo.startsOn)).sort((a, b) => a.startsOn.localeCompare(b.startsOn))[0] ??
  null;

export const AFFILIATE_NOTE = 'These are affiliate links: we may earn a commission if you sign up through one.';
export const OFFERS_NOTE = "The offers are the exchanges' own, with their conditions, and can differ by country.";

export const EXPLORER_URL = 'https://explorer.solana.com';

export function explorerAddressUrl(addr: string, cluster: Cluster = CLUSTER): string {
  const query = cluster === 'devnet' ? '?cluster=devnet' : '';
  return `${EXPLORER_URL}/address/${addr}${query}`;
}

export function explorerTxUrl(signature: string, cluster: Cluster = CLUSTER): string {
  const query = cluster === 'devnet' ? '?cluster=devnet' : '';
  return `${EXPLORER_URL}/tx/${signature}${query}`;
}

const LOCALITY = 'Rotterdam';

/** `place` is how the pages name it; `locality` and `countryCode` are the same place for structured data. */
export const BUSINESS: { tradeName: string; place: string; locality: string; countryCode: string; kvk: string | null; vat: string | null; email: string } = {
  tradeName: 'SolLock',
  place: `${LOCALITY}, the Netherlands`,
  locality: LOCALITY,
  countryCode: 'NL',
  kvk: null,
  vat: null,
  email: 'hello@sollock.io',
} as const;

export const SITE_URL = import.meta.env.PUBLIC_SITE || 'https://sollock.io';

/** The home page's <title> (before the site name) and its description, also used by the WebApplication structured data. */
export const SITE_TITLE = 'Lock your own Solana (SOL) until a date you choose';
export const SITE_DESCRIPTION = 'Hold on to your Solana with a time lock the network enforces: pick a date, sign once in your own wallet, and nobody can move it before then, not even you.';

/** The public repository. The site is source-available: anyone can read the code it runs. */
export const REPOSITORY_URL = 'https://github.com/nevsnirG/SolLock';

/** The site's own account on X. */
export const X_URL = 'https://x.com/sollock_io';

/** Read as text by the deploy check, which refuses a production deploy while it is true. */
export const LEGAL_DRAFT = false;

/** SOL's CoinList public-sale price in 2020, as announced by the Solana Foundation. */
export const SALE_PRICE_2020_USD = PUBLIC_SALE.price;
