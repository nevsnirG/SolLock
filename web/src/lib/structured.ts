import { BUSINESS, REPOSITORY_URL, SITE_URL, X_URL } from '../config.ts';

/**
 * Builders for the schema.org JSON-LD that tells search engines who runs the site, what each page is, and where it sits.
 * Every page carries one graph: the organisation and the website, plus the nodes of the page itself (see Base.astro).
 */

const CONTEXT = 'https://schema.org';

export const absolute = (path: string): string => new URL(path, SITE_URL).href;

/** A node of the graph. Nodes point at each other by @id. */
export type Node = { '@type': string } & Record<string, unknown>;

/** SolLock as an organisation. The place matches the one the About page names. */
export const ORGANIZATION = {
  '@type': 'Organization',
  '@id': absolute('/#organization'),
  name: 'SolLock',
  url: absolute('/'),
  logo: { '@type': 'ImageObject', url: absolute('/icon-192.png') },
  email: BUSINESS.email,
  address: { '@type': 'PostalAddress', addressLocality: BUSINESS.locality, addressCountry: BUSINESS.countryCode },
  sameAs: [REPOSITORY_URL, X_URL],
} as const satisfies Node;

export const WEBSITE = {
  '@type': 'WebSite',
  '@id': absolute('/#website'),
  url: absolute('/'),
  name: 'SolLock',
  inLanguage: 'en',
  publisher: { '@id': ORGANIZATION['@id'] },
} as const satisfies Node;

/** The graph for one page: the organisation and the website first, then the page's own nodes. */
export const graph = (nodes: readonly Node[]) => ({ '@context': CONTEXT, '@graph': [ORGANIZATION, WEBSITE, ...nodes] });

/** The lock builder, on the home page. */
export const webApplication = (description: string): Node => ({
  '@type': 'WebApplication',
  '@id': absolute('/#app'),
  name: 'SolLock',
  url: absolute('/'),
  description,
  applicationCategory: 'FinanceApplication',
  operatingSystem: 'Any',
  browserRequirements: 'Requires JavaScript and a Solana wallet such as Phantom, Solflare or Backpack',
  image: absolute('/og/default.png'),
  datePublished: '2026-11-02',
  inLanguage: 'en',
  isPartOf: { '@id': WEBSITE['@id'] },
  publisher: { '@id': ORGANIZATION['@id'] },
});

export interface VideoFields {
  /** The page the video is on. */
  path: string;
  name: string;
  description: string;
  /** Paths of the first picture and of the film itself. */
  poster: string;
  film: string;
  seconds: number;
  uploaded: Date;
}

/** A film on one of the pages. */
export const videoObject = ({ path, name, description, poster, film, seconds, uploaded }: VideoFields): Node => ({
  '@type': 'VideoObject',
  '@id': `${absolute(path)}#video`,
  name,
  description,
  thumbnailUrl: [absolute(poster)],
  uploadDate: uploaded.toISOString(),
  duration: `PT${seconds}S`,
  contentUrl: absolute(film),
  inLanguage: 'en',
  publisher: { '@id': ORGANIZATION['@id'] },
});

export interface Crumb {
  name: string;
  /** Left out on the last crumb, the page itself. */
  path?: string;
}

/** The trail from the home page to the page at `path`, for pages that show one. The home page is added. */
export const breadcrumbs = (path: string, crumbs: readonly Crumb[]): Node => ({
  '@type': 'BreadcrumbList',
  '@id': `${absolute(path)}#breadcrumb`,
  itemListElement: [{ name: 'Home', path: '/' }, ...crumbs].map((crumb, index) => ({
    '@type': 'ListItem',
    position: index + 1,
    name: crumb.name,
    ...(crumb.path === undefined ? {} : { item: absolute(crumb.path) }),
  })),
});

export interface ArticleFields {
  path: string;
  headline: string;
  description: string;
  image: string;
  published: Date;
  modified?: Date;
}

/** A guide. Its writer is SolLock itself, whose About page says who that is. */
export const article = ({ path, headline, description, image, published, modified }: ArticleFields): Node => ({
  '@type': 'Article',
  '@id': `${absolute(path)}#article`,
  headline,
  description,
  image: [absolute(image)],
  datePublished: published.toISOString(),
  dateModified: (modified ?? published).toISOString(),
  inLanguage: 'en',
  author: { '@type': 'Organization', name: 'SolLock', url: absolute('/about') },
  publisher: { '@id': ORGANIZATION['@id'] },
  mainEntityOfPage: absolute(path),
  isPartOf: { '@id': WEBSITE['@id'] },
});

export interface FaqItem {
  question: string;
  /** Paragraphs of HTML, as the FAQ page shows them. */
  answer: readonly string[];
}

/** An answer as plain text: the paragraphs without their markup. The answers hold only links and plain words. */
export const plainText = (paragraphs: readonly string[]): string => paragraphs.map((p) => p.replace(/<[^>]*>/g, '').trim()).join(' ');

export const faqPage = (path: string, items: readonly FaqItem[]): Node => ({
  '@type': 'FAQPage',
  '@id': `${absolute(path)}#faq`,
  mainEntity: items.map(({ question, answer }) => ({
    '@type': 'Question',
    name: question,
    acceptedAnswer: { '@type': 'Answer', text: plainText(answer) },
  })),
});
