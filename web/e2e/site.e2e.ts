import { existsSync, readFileSync } from 'node:fs';
import type { Locator, Page } from '@playwright/test';
import { expect, SOL_PRICE_USD, test } from './fixtures.ts';

const GUIDES = [
  'what-is-solana',
  'buy-your-first-solana-and-keep-it',
  'is-it-safe-to-connect-a-crypto-wallet',
  'hold-solana-long-term',
  'stop-selling-crypto-in-a-dip',
  'what-does-hodl-mean',
  'how-to-lock-solana',
  'solana-stake-account-lockup',
  'can-you-unlock-solana-early',
  'solana-locking-vs-staking',
  'solana-unstaking-period',
  'verify-solana-lock-on-chain',
  'withdraw-solana-stake-account-after-lockup',
  'solana-cli-stake-account-lockup',
  'give-solana-as-a-gift',
  'solana-gift-for-your-child',
  'crypto-christmas-gift',
  'crypto-time-capsule',
  'time-lock-crypto-wallet',
  'lock-sol-vs-token-locks',
  'solana-rent-deposit',
  'solana-time-lock-risks',
];
const PAGES = ['/', '/lock', '/my-locks', '/faq', '/about', '/custodian', '/terms', '/privacy', '/affiliates', '/solana-calculator', '/learn', ...GUIDES.map((slug) => `/learn/${slug}`)];
/** Legal texts need their own wording, so the house style rules skip them. */
const LEGAL_PAGES = new Set(['/terms', '/privacy']);

const visibleText = (page: Page) => page.locator('body').innerText();

const NEVER_NAMED_FILE = new URL('../../notes/never-named.json', import.meta.url);
const NEVER_NAMED: string[] = existsSync(NEVER_NAMED_FILE) ? JSON.parse(readFileSync(NEVER_NAMED_FILE, 'utf8')) : [];

test.describe('every page', () => {
  for (const path of PAGES) {
    test(`${path} loads from this site alone, without errors`, async ({ page, offSiteRequests }) => {
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      page.on('console', (message) => message.type() === 'error' && errors.push(message.text()));

      const response = await page.goto(path);
      await page.waitForLoadState('networkidle');

      expect(response?.status()).toBe(200);
      expect(offSiteRequests).toEqual([]);
      expect(errors).toEqual([]);
    });

    test(`${path} cannot be framed or sniffed, and leaks no referrer`, async ({ page }) => {
      const headers = (await page.goto(path))!.headers();
      expect(headers['content-security-policy']).toContain("frame-ancestors 'none'");
      expect(headers['x-frame-options']).toBe('DENY');
      expect(headers['x-content-type-options']).toBe('nosniff');
      expect(headers['referrer-policy']).toBe('no-referrer');
      expect(headers['permissions-policy']).toContain('camera=()');
    });
  }

  test('lets a browser keep the hashed files for a year, and asks again for the pages themselves', async ({ page, request }) => {
    await page.goto('/');
    const hashed = await page.locator('link[rel="stylesheet"], link[rel="preload"]').evaluateAll((links) => links.map((link) => link.getAttribute('href')!));
    expect(hashed.length).toBeGreaterThan(1);
    for (const href of hashed) {
      expect(href).toMatch(/^\/_astro\//);
      expect((await request.get(href)).headers()['cache-control'], href).toBe('public, max-age=31536000, immutable');
    }
    for (const path of ['/', '/learn', '/og/default.png']) {
      expect((await request.get(path)).headers()['cache-control'], path).not.toContain('immutable');
    }
  });

  test('fit a phone screen without sideways scrolling', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 780 });
    for (const path of PAGES) {
      await page.goto(path);
      await page.waitForLoadState('networkidle');
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow, path).toBeLessThanOrEqual(0);
    }
  });

  test('have one h1 each, and headings that skip no level', async ({ page }) => {
    for (const path of PAGES) {
      await page.goto(path);
      await page.waitForLoadState('networkidle');
      const levels = await page.locator('h1, h2, h3, h4, h5, h6').evaluateAll((headings) => headings.map((h) => Number(h.tagName[1])));
      expect(levels.filter((level) => level === 1), path).toHaveLength(1);
      levels.forEach((level, index) => expect(level - (levels[index - 1] ?? 0), `${path}, heading ${index + 1}`).toBeLessThanOrEqual(1));
    }
  });

  test('carry one block of structured data that names the organisation and the website, with every value filled in', async ({ request }) => {
    for (const path of PAGES) {
      const html = await (await request.get(path)).text();
      const blocks = [...html.matchAll(/<script type="application\/ld\+json">([^<]*)<\/script>/g)].map((m) => m[1]!);
      expect(blocks, path).toHaveLength(1);
      expect(blocks[0], path).not.toContain('{{');
      const types = (JSON.parse(blocks[0]!) as { '@graph': { '@type': string }[] })['@graph'].map((node) => node['@type']);
      expect(types.slice(0, 2), path).toEqual(['Organization', 'WebSite']);
      if (path === '/') expect(types, path).toContain('WebApplication');
      // A breadcrumb trail is described only where the page shows one.
      expect(types.includes('BreadcrumbList'), path).toBe(html.includes('aria-label="Breadcrumb"'));
    }
  });

  test('ask each question in a heading, inside the part that opens its answer', async ({ page }) => {
    await page.goto('/');
    const questions = page.getByRole('region', { name: 'Questions' }).locator('summary > h3');
    await expect(questions.first()).toHaveText('Can I unlock early?');
    await page.goto('/faq');
    await expect(page.locator('.faq summary > h2')).toHaveCount(await page.locator('.faq details').count());
  });

  test('a missing page answers 404 with a helpful page', async ({ page }) => {
    const response = await page.goto('/no-such-page');
    expect(response?.status()).toBe(404);
    await expect(page.getByRole('heading', { name: "This page doesn't exist" })).toBeVisible();
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex');
    await expect(page.locator('link[rel="canonical"]')).toHaveCount(0);
  });

  test('offer icons that load, including the /favicon.ico that mobile wallets ask for', async ({ page, request }) => {
    await page.goto('/');
    const linked = await page.locator('link[rel~="icon"], link[rel="apple-touch-icon"]').evaluateAll((links) => links.map((link) => link.getAttribute('href')!));
    expect(linked).toContain('/favicon.ico');

    for (const href of linked) {
      const response = await request.get(href);
      expect(response.status(), href).toBe(200);
      expect(response.headers()['content-type'], href).toMatch(/^image\//);
    }
  });
});

test.describe('the content security policy', () => {
  test('stops scripts injected into a page, and requests to other sites', async ({ page }) => {
    await page.goto('/lock');
    const outcome = await page.evaluate(async () => {
      const flags = window as unknown as Record<string, boolean>;
      const script = document.createElement('script');
      script.textContent = 'window.inlineRan = true';
      document.head.append(script);
      const image = document.createElement('img');
      image.setAttribute('onerror', 'window.handlerRan = true');
      image.src = '/no-such-image.png';
      document.body.append(image);
      await new Promise((resolve) => setTimeout(resolve, 300));
      const fetched = await fetch('https://example.com/').then(
        () => 'sent',
        () => 'blocked',
      );
      return { inline: flags.inlineRan === true, handler: flags.handlerRan === true, fetched };
    });
    expect(outcome).toEqual({ inline: false, handler: false, fetched: 'blocked' });
  });

  test("keeps the site out of other sites' frames", async ({ page, baseURL }) => {
    await page.goto('about:blank');
    await page.setContent(`<iframe src="${baseURL}/lock" title="framed"></iframe>`);
    const frame = page.frameLocator('iframe[title="framed"]');
    await page.waitForTimeout(1_000);
    await expect(frame.getByRole('heading', { name: 'Lock your Solana' })).toHaveCount(0);
  });
});

test.describe('the words on the site', () => {
  async function pagesText(page: Page, paths: string[], prepare?: (page: Page) => Promise<void>) {
    const texts: string[] = [];
    for (const path of paths) {
      await page.goto(path);
      await page.waitForLoadState('networkidle');
      await prepare?.(page);
      texts.push(await visibleText(page));
    }
    return texts.join('\n');
  }

  /** Headings may say SOL, and so may a link or a breadcrumb that quotes a guide's heading, so the running text is read without them. */
  const withoutHeadings = (page: Page) =>
    page.evaluate(() => {
      for (const element of document.querySelectorAll<HTMLElement>('h1, h2, h3, h4, h5, h6, a[href^="/learn/"]:not(:has(p)), .crumbs [aria-current]')) {
        element.style.visibility = 'hidden';
      }
    });

  test('never call a lock savings or a vault, ask for a seed phrase, or predict prices', async ({ page }) => {
    const text = await pagesText(page, PAGES);
    expect(text).not.toMatch(/\bsavings?\b|\bsparen\b|\bvault\b/i);
    expect(text).not.toMatch(/(enter|paste|type) (your )?(seed|recovery) phrase/i);
    expect(text).not.toMatch(/\bwill be worth\b|\b(price target|projected|expected return|apy|apr)\b/i);
  });

  test('say what SolLock is, without AI phrasing or lists of what it is not', async ({ page }) => {
    const text = await pagesText(page, PAGES.filter((p) => !LEGAL_PAGES.has(p)));
    expect(text).not.toMatch(/\bhonest\b|small print|\bwe never\b|\bwe don't\b|\bwe do not\b|\bwe keep no\b|not you, not us/i);
  });

  test('call the coin Solana in running text, keeping SOL for amounts, units and headings', async ({ page }) => {
    const pages = await pagesText(page, PAGES, withoutHeadings);
    await page.goto('/lock?amount=2&years=1');
    await page.getByRole('button', { name: 'Continue' }).click();
    await page.getByText("What's in the total").click();
    await page.getByText('The full transaction').click();
    await withoutHeadings(page);
    const text = `${pages}\n${await visibleText(page)}`;

    const unitless = text
      .replace(/\d\s?SOL\b/g, '')
      .replace(/\bin SOL\b/g, '')
      .split('\n')
      .filter((line) => line.trim() !== 'SOL');
    expect(unitless.filter((line) => /\bSOL\b/.test(line))).toEqual([]);
  });

  test('never name or link to the sites on the private list', async ({ page }) => {
    test.skip(NEVER_NAMED.length === 0, 'The list is in notes/, which is not published.');
    const forms = NEVER_NAMED.flatMap((name) => [name.toLowerCase(), name.toLowerCase().replaceAll(' ', '')]);
    const text = (await pagesText(page, PAGES)).toLowerCase();
    expect(forms.filter((form) => text.includes(form))).toEqual([]);
    for (const path of PAGES) {
      await page.goto(path);
      const links = await page.locator('a[href]').evaluateAll((anchors) => anchors.map((a) => (a.getAttribute('href') ?? '').toLowerCase()));
      expect(links.filter((href) => forms.some((form) => href.includes(form))), path).toEqual([]);
    }
  });

  test('say plainly that the FAQ is not tax advice, and that the owner still counts for tax wherever they live', async ({ page }) => {
    await page.goto('/faq');
    await page.getByText(/tax/i).first().click();
    const text = await visibleText(page);
    expect(text).toContain('This is not tax advice.');
    expect(text).toContain('still counts as yours for tax');
    expect(text).not.toContain('Box 3');
  });

});

test.describe('buying Solana first', () => {
  test('opens the exchanges on the lock page, marked as sponsored, with a note under them that they are affiliate links', async ({ page }) => {
    await page.goto('/lock');
    const links = page.locator('.buy-links a');
    await expect(links.first()).toBeHidden();

    await page.getByText('Need Solana first?').click();
    await expect(links).toContainText(['Bitvavo', 'Kraken']);
    for (const link of await links.all()) expect(await link.getAttribute('rel')).toContain('sponsored');
    await expect(page.getByText(/These are affiliate links: we may earn a commission if you sign up through one./)).toBeVisible();
  });

  test("shows each exchange's sign-up offer, with a note that the conditions are theirs, until the offer ends", async ({ page }) => {
    await page.goto('/lock?buy');
    await expect(page.getByRole('link', { name: /Bitvavo/ })).toContainText('No fees on your first €10,000 of trades');
    await expect(page.getByRole('link', { name: /Kraken/ })).toContainText('€30 when you deposit €200 and trade €200');
    await expect(page.getByText(/The offers are the exchanges' own, with their conditions, and can differ by country./)).toBeVisible();

    await page.clock.setFixedTime(new Date('2027-01-02T12:00:00Z'));
    await page.reload();
    await expect(page.getByRole('link', { name: /Bitvavo/ })).not.toContainText('€10,000');
  });

  test("starts from the home page's buy button, with the exchanges already open", async ({ page }) => {
    await page.goto('/');
    await page.getByRole('link', { name: 'Buy Solana' }).click();

    await expect(page).toHaveURL(/\/lock\?buy$/);
    await expect(page.getByRole('link', { name: 'Bitvavo' })).toBeInViewport();
    await expect(page.getByRole('link', { name: 'Kraken' })).toBeInViewport();
  });
});

test.describe('the home page example', () => {
  test('sits under a heading that says what the site does', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Lock your Solana until a date you choose');
    await expect(page.getByRole('region', { name: 'Lock your Solana until a date you choose' }).locator('.hero-stat')).toBeVisible();
  });

  test("shows what $1,000 of SOL from 2020 is worth at today's price, with its source and a caution", async ({ page }) => {
    await page.goto('/');
    const worth = Math.round((1_000 / 0.22) * SOL_PRICE_USD).toLocaleString('en-US');
    await expect(page.locator('.hero-stat')).toHaveText(`$1,000 in Solana in 2020 is $${worth} today.`);
    await expect(page.getByText("That's 682× your money, for anyone who held on.")).toBeVisible();
    await expect(page.getByText('Holding is the hard part.', { exact: false })).toContainText('held on. Holding is the hard part.');
    const note = page.locator('#priceNote');
    await expect(note).toHaveText(/today's price is from \d\d:\d\d\. Price data by CoinGecko\. Past results are no guarantee of future results: crypto prices move both ways\./);
    await expect(note.getByRole('link', { name: 'Price data by CoinGecko' })).toHaveAttribute('href', 'https://www.coingecko.com/');
  });

  test('leaves the sentence about the multiple out of the page until it has its number', async ({ page, request }) => {
    const html = await (await request.get('/')).text();
    expect(html).not.toContain('your money');
    expect(html).toContain('Holding is the hard part.');

    await page.route((url) => url.pathname === '/api/price', (route) => route.fulfill({ status: 503, json: { error: 'No price available right now.' } }));
    await page.goto('/');
    await expect(page.getByText('Holding is the hard part.', { exact: false })).toBeVisible();
    expect(await page.locator('.hero-sub').innerText()).not.toContain('your money');
  });

  test('falls back to the number of SOL when there is no price', async ({ page }) => {
    await page.route((url) => url.pathname === '/api/price', (route) => route.fulfill({ status: 503, json: { error: 'No price available right now.' } }));
    await page.goto('/');
    await expect(page.locator('.hero-stat')).toHaveText('$1,000 in Solana in 2020 bought 4,545 SOL.');
  });
});

test.describe('the seasonal promo', () => {
  for (const path of ['/', '/learn']) {
    test(`on ${path} links to the Christmas guide in season, and goes away on its end day without a new build`, async ({ page, request }) => {
      // A build made after the season leaves it out altogether.
      test.skip(!(await (await request.get(path)).text()).includes('class="promo'), 'This build carries no promo.');
      await page.clock.setFixedTime(new Date('2026-12-10T12:00:00Z'));
      await page.goto(path);
      const link = page.getByRole('complementary', { name: 'In season' }).getByRole('link', { name: 'Give Solana for Christmas', exact: true });
      await expect(link).toBeVisible();
      await expect(link).toHaveAttribute('href', '/learn/crypto-christmas-gift');

      await page.clock.setFixedTime(new Date('2026-12-26T00:00:00Z'));
      await page.goto(path);
      await expect(page.getByRole('link', { name: 'Give Solana for Christmas', exact: true })).toBeHidden();
    });
  }
});

test.describe('the form on the home page', () => {
  test('shows the opening date and the fee as they are chosen, and takes the amount and the years to the lock page', async ({ page }) => {
    await page.goto('/');
    const form = page.getByRole('form', { name: 'Be the one who holds on.' });
    // The test clock stands at 1 November 2026: a year on, the lock opens at the midnight after that date.
    await expect(form.locator('#sumDate')).toHaveText('2 Nov 2027');
    await expect(form.locator('#sumFee')).toHaveText('0.25%, at least 0.01 SOL');

    await form.getByLabel('How much Solana?').fill('10');
    await form.getByRole('radio', { name: '5 years' }).check();
    await expect(form.locator('#sumDate')).toHaveText('2 Nov 2031');
    await expect(form.locator('#sumFee')).toHaveText('0.025 SOL');
    await expect(form.getByRole('status')).toHaveText('Opens on 2 Nov 2031. Fee: 0.025 SOL.');

    await form.getByRole('button', { name: 'Continue' }).click();
    await expect(page).toHaveURL(/\/lock\?amount=10&years=5$/);
  });

  test('reads an amount typed with a comma, and charges the minimum fee on a small one', async ({ page }) => {
    await page.goto('/');
    await page.getByLabel('How much Solana?').fill('0,5');
    await expect(page.locator('#sumFee')).toHaveText('0.01 SOL');

    await page.getByRole('button', { name: 'Continue' }).click();
    await expect(page).toHaveURL(/\/lock\?amount=0\.5&years=1$/);
  });
});

test.describe('the header on a phone', () => {
  test('opens a menu with every section, and closes it when one is picked', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');
    const menu = page.getByRole('navigation', { name: 'Menu' });
    await expect(menu).toBeHidden();

    await page.getByRole('button', { name: 'Open the menu' }).click();
    for (const name of ['How it works', 'Learn', 'My locks', 'FAQ']) await expect(menu.getByRole('link', { name })).toBeVisible();

    await menu.getByRole('link', { name: 'How it works' }).click();
    await expect(menu).toBeHidden();
    await expect(page.getByRole('heading', { name: 'How it works', exact: true })).toBeInViewport();
  });
});

test.describe('the guides', () => {
  test('are listed on the learn page, in order', async ({ page }) => {
    await page.goto('/learn');
    const hrefs = await page.locator('.guides a').evaluateAll((anchors) => anchors.map((a) => a.getAttribute('href')));
    expect(hrefs).toEqual(GUIDES.map((slug) => `/learn/${slug}`));
  });

  test('are grouped by reader on the learn page, starting with the guides for newcomers', async ({ page }) => {
    await page.goto('/learn');
    await expect(page.locator('main').getByRole('heading', { level: 2 })).toHaveText(['New to Solana', 'How a lock works', 'Gifts', 'Risks and details']);
    const firstSection = page.getByRole('region', { name: 'New to Solana' });
    await expect(firstSection.getByRole('heading', { level: 3 })).toHaveText([
      'What is Solana, in plain words',
      'Buying your first Solana and keeping it',
      'Is it safe to connect your wallet to a website?',
      'How to hold Solana for the long term',
      'How to stop yourself from selling crypto in a dip',
      'What HODL means, and why holding is harder than it sounds',
    ]);
  });

  test('name their writer, with a link to the page about SolLock', async ({ page }) => {
    await page.goto('/learn/how-to-lock-solana');
    await page.locator('.guide-meta').getByRole('link', { name: 'SolLock' }).click();
    await expect(page).toHaveURL(/\/about$/);
    await expect(page.getByRole('heading', { level: 1, name: 'About SolLock' })).toBeVisible();
    for (const name of ['Who runs it', 'How it earns', 'How to check it']) await expect(page.getByRole('heading', { level: 2, name })).toBeVisible();
    await expect(page.getByText('0.25% of the amount you lock, at least 0.01 SOL, VAT included.')).toBeVisible();

    await page.goto('/');
    await expect(page.getByRole('contentinfo').getByRole('link', { name: 'About SolLock' })).toHaveAttribute('href', '/about');
  });

  for (const slug of GUIDES) {
    test(`/learn/${slug} is a complete article that links to the product and to Solana's own docs`, async ({ page, request }) => {
      await page.goto(`/learn/${slug}`);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      expect((await page.title()).length).toBeLessThanOrEqual(60);

      const image = new URL((await page.locator('meta[property="og:image"]').getAttribute('content'))!);
      expect(image.pathname).toBe(`/og/learn/${slug}.png`);
      expect((await request.get(image.pathname)).headers()['content-type']).toBe('image/png');

      const canonical = await page.locator('link[rel="canonical"]').getAttribute('href');
      expect(new URL(canonical!).pathname).toBe(`/learn/${slug}`);
      expect((await page.locator('meta[name="description"]').getAttribute('content'))?.length).toBeGreaterThan(60);
      await expect(page.locator('meta[property="og:type"]')).toHaveAttribute('content', 'article');
      await expect(page.locator('meta[property="article:published_time"]')).toHaveAttribute('content', /^2026-/);

      const structured = JSON.parse((await page.locator('script[type="application/ld+json"]').textContent()) ?? '{}') as { '@graph': Record<string, unknown>[] };
      expect(structured['@graph'].map((item) => item['@type'])).toEqual(['Organization', 'WebSite', 'Article', 'BreadcrumbList']);
      const [, , article, trail] = structured['@graph'] as [unknown, unknown, Record<string, unknown>, { itemListElement: { name: string }[] }];
      const title = await page.getByRole('heading', { level: 1 }).textContent();
      expect(article.headline).toBe(title);
      expect(article.description).toBe(await page.locator('meta[name="description"]').getAttribute('content'));
      expect(article.image).toEqual([image.href]);
      // The trail in the structured data is the one shown above the heading.
      const shown = await page.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('listitem').allTextContents();
      expect(shown).toEqual(['Home', 'Learn', title]);
      expect(trail.itemListElement.map((crumb) => crumb.name)).toEqual(shown);

      const links = await page.locator('article a[href]').evaluateAll((anchors) => anchors.map((a) => a.getAttribute('href') ?? ''));
      expect(links).toContain('/lock');
      expect(links).toContain('/lock?test');
      expect(links.some((href) => href === '/custodian' || href.startsWith('/learn/'))).toBe(true);
      expect(links.some((href) => href.startsWith('https://solana.com/docs/'))).toBe(true);
    });
  }

  test('are linked from the FAQ', async ({ page }) => {
    await page.goto('/faq');
    const hrefs = await page.locator('.faq a[href^="/learn/"]').evaluateAll((anchors) => anchors.map((a) => a.getAttribute('href')));
    expect(new Set(hrefs).size).toBeGreaterThanOrEqual(3);
  });

  test('are in the sitemap that robots.txt points to, with every other page and nothing else', async ({ request }) => {
    const robots = await (await request.get('/robots.txt')).text();
    const sitemapUrl = robots.match(/^Sitemap: (\S+)$/m)?.[1];
    expect(sitemapUrl).toBeDefined();
    expect(robots).toContain('Disallow: /api/');

    const locs = async (path: string) =>
      [...(await (await request.get(path)).text()).matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => new URL(m[1]!).pathname);
    const listed: string[] = [];
    for (const part of await locs(new URL(sitemapUrl!).pathname)) listed.push(...(await locs(part)));
    expect(listed.map((path) => path.replace(/\/$/, '') || '/').sort()).toEqual([...PAGES].sort());
  });
});

test.describe('the trailer on the home page', () => {
  test('sits between the hero and the reasons to lock, and loads no film until it is started', async ({ page }) => {
    const films: string[] = [];
    page.on('request', (request) => request.url().includes('/media/') && films.push(request.url()));
    await page.goto('/');
    await page.waitForLoadState('networkidle');
    expect(films).toEqual([]);

    const play = page.getByRole('button', { name: 'Watch the trailer, 43 seconds' });
    const video = page.locator('.trailer video');
    await expect(play).toBeVisible();
    await expect(video).not.toHaveAttribute('controls');
    const top = async (locator: Locator) => (await locator.boundingBox())!.y;
    expect(await top(page.locator('.hero-cta').first())).toBeLessThan(await top(video));
    expect(await top(video)).toBeLessThan(await top(page.getByRole('heading', { name: 'Why lock your SOL?' })));

    // From the first press on, the video's own controls take over.
    const asked = page.waitForRequest((request) => request.url().endsWith('/media/sollock-trailer.mp4'));
    await play.click();
    await asked;
    await expect(play).toBeHidden();
    await expect(video).toHaveAttribute('controls');
  });

  test('keeps the controls of the video itself without JavaScript', async ({ browser }) => {
    const context = await browser.newContext({ javaScriptEnabled: false });
    const page = await context.newPage();
    await page.goto('/');
    await expect(page.locator('.trailer video')).toHaveAttribute('controls');
    await expect(page.locator('.trailer-play')).toBeHidden();
    await context.close();
  });

  test('comes in parts when a browser asks for parts, which Safari needs to play it', async ({ request }) => {
    const part = await request.get('/media/sollock-trailer.mp4', { headers: { range: 'bytes=0-1' } });
    expect(part.status()).toBe(206);
    expect(part.headers()['content-type']).toBe('video/mp4');
    expect(part.headers()['content-range']).toMatch(/^bytes 0-1\/\d+$/);
    expect((await part.body()).byteLength).toBe(2);
  });
});
