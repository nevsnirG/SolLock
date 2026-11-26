import { describe, expect, it } from 'vitest';
import { GUIDE_SECTIONS, bySection } from '../src/lib/guideSections.ts';
import { article, breadcrumbs, faqPage, graph, ORGANIZATION, plainText, WEBSITE, webApplication } from '../src/lib/structured.ts';

describe('the graph on every page', () => {
  it("starts with the organisation and the website, then adds the page's own nodes", () => {
    const page = graph([webApplication('A description.')]);
    expect(page['@context']).toBe('https://schema.org');
    expect(page['@graph'].map((node) => node['@type'])).toEqual(['Organization', 'WebSite', 'WebApplication']);
  });

  it('names the organisation with its logo, mail, town and code, and lets the other nodes point at it', () => {
    expect(ORGANIZATION).toMatchObject({
      '@id': 'https://sollock.io/#organization',
      logo: { url: 'https://sollock.io/icon-192.png' },
      email: 'hello@sollock.io',
      address: { '@type': 'PostalAddress', addressLocality: 'Rotterdam', addressCountry: 'NL' },
      sameAs: ['https://github.com/nevsnirG/SolLock'],
    });
    expect(WEBSITE.publisher).toEqual({ '@id': ORGANIZATION['@id'] });
    expect(webApplication('x')).toMatchObject({ isPartOf: { '@id': 'https://sollock.io/#website' }, publisher: { '@id': ORGANIZATION['@id'] } });
  });

  it('carries no ratings, reviews or offers', () => {
    const text = JSON.stringify(graph([webApplication('x')]));
    for (const key of ['aggregateRating', 'review', 'offers']) expect(text).not.toContain(key);
  });
});

describe('a guide as an article', () => {
  it('takes its fields from the guide, with whole addresses and the modified date falling back to the published one', () => {
    const node = article({ path: '/learn/a-guide', headline: 'A guide', description: 'About it.', image: '/og/learn/a-guide.png', published: new Date('2026-11-10') });
    expect(node).toMatchObject({
      '@id': 'https://sollock.io/learn/a-guide#article',
      image: ['https://sollock.io/og/learn/a-guide.png'],
      datePublished: '2026-11-10T00:00:00.000Z',
      dateModified: '2026-11-10T00:00:00.000Z',
      author: { '@type': 'Organization', name: 'SolLock', url: 'https://sollock.io/about' },
      mainEntityOfPage: 'https://sollock.io/learn/a-guide',
    });
  });
});

describe('the FAQ as structured data', () => {
  it('gives each answer as plain text, the paragraphs joined and the markup left out', () => {
    const [question] = faqPage('/faq', [{ question: 'Can I unlock early?', answer: ['No.', 'See <a href="/learn/can-you-unlock-solana-early">the guide</a>.'] }]).mainEntity as {
      name: string;
      acceptedAnswer: { text: string };
    }[];
    expect(question!.name).toBe('Can I unlock early?');
    expect(question!.acceptedAnswer.text).toBe('No. See the guide.');
  });

  it('keeps the words around the markup', () => {
    expect(plainText(['A <b>bold</b> word and <a href="/x">a link</a>, then more.'])).toBe('A bold word and a link, then more.');
  });
});

describe('breadcrumbs', () => {
  it('start at the home page and leave the address off the page itself', () => {
    const trail = breadcrumbs('/learn/a-guide', [{ name: 'Learn', path: '/learn' }, { name: 'A guide' }]);
    expect(trail['@id']).toBe('https://sollock.io/learn/a-guide#breadcrumb');
    expect(trail.itemListElement).toEqual([
      { '@type': 'ListItem', position: 1, name: 'Home', item: 'https://sollock.io/' },
      { '@type': 'ListItem', position: 2, name: 'Learn', item: 'https://sollock.io/learn' },
      { '@type': 'ListItem', position: 3, name: 'A guide' },
    ]);
  });
});

describe('the sections of the learn page', () => {
  const guide = (order: number, section: string) => ({ id: `guide-${order}`, data: { order, section } });

  it('list the guides in order, cut where the section changes', () => {
    const groups = bySection([guide(3, 'lock'), guide(1, 'start'), guide(2, 'start'), guide(4, 'details')]);
    expect(groups.map((group) => [group.section.id, group.guides.map((g) => g.id)])).toEqual([
      ['start', ['guide-1', 'guide-2']],
      ['lock', ['guide-3']],
      ['details', ['guide-4']],
    ]);
  });

  it('refuse a section whose guides do not follow each other, and a section that does not exist', () => {
    expect(() => bySection([guide(1, 'start'), guide(2, 'lock'), guide(3, 'start')])).toThrow(/do not follow each other/);
    expect(() => bySection([guide(1, 'elsewhere')])).toThrow(/not a section/);
  });

  it('have a title and a line of introduction each', () => {
    for (const section of GUIDE_SECTIONS) {
      expect(section.title.length).toBeGreaterThan(3);
      expect(section.intro).toMatch(/\.$/);
    }
  });
});
