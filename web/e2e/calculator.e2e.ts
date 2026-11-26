import { readFileSync } from 'node:fs';
import { expect, SOL_PRICE_USD, test } from './fixtures.ts';

const PATH = '/solana-calculator';
const prices = JSON.parse(readFileSync(new URL('../src/data/sol-usd-daily.json', import.meta.url), 'utf8')) as { start: string; end: string; closes: number[] };
const closeOn = (date: string) => prices.closes[(Date.parse(date) - Date.parse(prices.start)) / 86_400_000]!;
const dollars = (amount: number) => `$${Math.round(amount).toLocaleString('en-US')}`;
/** The page's example: $1,000 at the public sale price, as on the home page. */
const SALE_SOL = 1000 / 0.22;

test.describe('the Solana calculator', () => {
  test('is built with an example in the page itself, valued at the last daily close', async ({ request }) => {
    const html = await (await request.get(PATH)).text();
    expect(html).toContain('<h1 class="section-title calc-title">Solana calculator: what if you had bought and held?</h1>');
    expect(html).toContain('$1,000 of Solana bought at the public sale on 24 March 2020 is worth');
    expect(html).toContain(dollars(SALE_SOL * prices.closes.at(-1)!));
    expect(html).toContain('at the last daily close,');
    expect(html).toContain('4,545.45 SOL');
    expect(html).toContain('at $0.22 each, the public sale price');
    expect(html).toContain('Past results are no guarantee of future results: crypto prices move both ways.');
  });

  test("values the example at today's price once it arrives, and names the price's source next to it", async ({ page }) => {
    await page.goto(PATH);
    await expect(page.locator('#calcWorth')).toHaveText(dollars(SALE_SOL * SOL_PRICE_USD));
    await expect(page.locator('#calcWhen')).toHaveText(/^at today's price, \d\d:\d\d$/);
    await expect(page.getByRole('link', { name: 'Price data by CoinGecko' })).toHaveAttribute('href', 'https://www.coingecko.com/');
  });

  test('keeps to the last daily close when there is no price today', async ({ page }) => {
    await page.route((url) => url.pathname === '/api/price', (route) => route.fulfill({ status: 503, json: { error: 'No price available right now.' } }));
    await page.goto(PATH);
    await expect(page.locator('#calcWorth')).toHaveText(dollars(SALE_SOL * prices.closes.at(-1)!));
    await expect(page.locator('#calcWhen')).toHaveText(/^at the last daily close, \d+ \w+ \d{4}$/);
    await expect(page.getByRole('link', { name: 'Price data by CoinGecko' })).toBeHidden();
  });

  test('works out an amount and a date as they are typed, keeps them in the address, and says the answer to a screen reader', async ({ page }) => {
    await page.goto(PATH);
    await page.getByLabel('Amount in US dollars').fill('2,500');
    await page.getByLabel('Bought on').fill('2021-01-01');

    const sol = 2500 / closeOn('2021-01-01');
    await expect(page.locator('#calcLead')).toHaveText('$2,500 of Solana bought on 1 January 2021 is worth');
    await expect(page.locator('#calcWorth')).toHaveText(dollars(sol * SOL_PRICE_USD));
    await expect(page).toHaveURL(/\/solana-calculator\?amount=2%2C500&date=2021-01-01$/);
    await expect(page.locator('#calcSpoken')).toHaveText(new RegExp(`^\\$2,500 of Solana bought on 1 January 2021 is worth \\${dollars(sol * SOL_PRICE_USD)} at today's price, \\d\\d:\\d\\d: \\d+× the amount\\.$`));

    // The canonical address stays the bare one, whatever the inputs.
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', /\/solana-calculator$/);
  });

  test('with a selling date, shows what selling gave and which way came out ahead', async ({ page }) => {
    await page.goto(PATH);
    await page.getByLabel('Bought on').fill('2021-01-01');
    await page.getByLabel('Sold on').fill('2021-11-06');

    const sol = 1000 / closeOn('2021-01-01');
    const proceeds = sol * closeOn('2021-11-06');
    const row = page.locator('#calcRows > div').filter({ hasText: 'Sold on 6 November 2021' });
    await expect(row.locator('dd')).toContainText(dollars(proceeds));
    await expect(row.locator('dd')).toContainText(`Selling then gave ${dollars(proceeds - sol * SOL_PRICE_USD)} more than holding until today.`);
    await expect(page).toHaveURL(/date=2021-01-01&sold=2021-11-06$/);
  });

  test('opens a shared link with its inputs filled in, a losing day as plainly as a winning one', async ({ page }) => {
    await page.route((url) => url.pathname === '/api/price', (route) => route.fulfill({ json: { currency: 'USD', perSol: 100, source: 'CoinGecko', asOf: 1_793_543_100 } }));
    await page.goto(`${PATH}?amount=1000&date=2021-11-06`);
    await expect(page.getByLabel('Bought on')).toHaveValue('2021-11-06');
    await expect(page.locator('#calcWorth')).toHaveText(dollars((1000 / closeOn('2021-11-06')) * 100));
    await expect(page.locator('#calcRows')).toContainText('61% less than the amount');
  });

  test('copies a link to the result', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.goto(PATH);
    await page.getByLabel('Amount in US dollars').fill('250');
    await page.getByRole('button', { name: 'Copy a link to this result' }).click();
    await expect(page.getByText('Link copied.')).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(/\/solana-calculator\?amount=250&date=2020-03-24$/);
  });

  test('says what is wrong with an input next to it, and shows no number meanwhile', async ({ page }) => {
    await page.goto(PATH);
    const amount = page.getByLabel('Amount in US dollars');
    const bought = page.getByLabel('Bought on');
    const sold = page.getByLabel('Sold on');

    await amount.fill('-5');
    await expect(page.locator('#calcAmountErr')).toHaveText('The amount has to be more than zero.');
    await expect(amount).toHaveAttribute('aria-invalid', 'true');
    await expect(page.locator('#calcOut')).toBeHidden();
    await expect(page.locator('#calcNone')).toHaveText('No result yet. The amount has to be more than zero.');
    await amount.fill('0');
    await expect(page.locator('#calcAmountErr')).toHaveText('The amount has to be more than zero.');
    await amount.fill('abc');
    await expect(page.locator('#calcAmountErr')).toHaveText('Type an amount in US dollars, like 1000 or 250.50.');
    await amount.fill('99999999999');
    await expect(page.locator('#calcAmountErr')).toHaveText('The calculator stops at $1,000,000,000.');
    await amount.fill('1000');
    await expect(page.locator('#calcOut')).toBeVisible();
    await expect(amount).toHaveAttribute('aria-invalid', 'false');

    await bought.fill('2019-06-01');
    await expect(page.locator('#calcBoughtErr')).toContainText('Solana could not be bought yet on that day.');
    await bought.fill('2020-04-01');
    await expect(page.locator('#calcBoughtErr')).toHaveText('Between the public sale on 24 March 2020 and the first day of trading, 10 April 2020, Solana had no price.');
    await bought.fill('2020-04-10');
    await expect(page.locator('#calcRows')).toContainText('at $0.9456 each, the closing price that day');
    // The test clock stands at 1 November 2026.
    await bought.fill('2026-11-02');
    await expect(page.locator('#calcBoughtErr')).toContainText('That day is yet to come, and the calculator only looks back.');
    await bought.fill('2022-06-01');

    await sold.fill('2022-05-01');
    await expect(page.locator('#calcSoldErr')).toHaveText('The selling date has to be after the buying date.');
    await expect(page.locator('#calcSpoken')).toHaveText('No result yet. The selling date has to be after the buying date.');
    await sold.fill('');
    await expect(page.locator('#calcOut')).toBeVisible();
  });

  test('can be used from the keyboard alone', async ({ page }) => {
    await page.goto(PATH);
    await page.getByLabel('Amount in US dollars').focus();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.type('500');
    await expect(page.locator('#calcLead')).toContainText('$500 of Solana');
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/amount=500/);
    for (const id of ['calcBought', 'calcSold', 'calcCopy']) {
      await page.keyboard.press('Tab');
      // A date field is several stops in one; move on until focus leaves it.
      for (let i = 0; i < 4 && (await page.evaluate(() => document.activeElement?.id)) !== id; i++) await page.keyboard.press('Tab');
      expect(await page.evaluate(() => document.activeElement?.id)).toBe(id);
    }
  });

  test('offers the lock and the free test lock once each, and is linked from the home page, the footer and three guides', async ({ page }) => {
    await page.goto(PATH);
    const main = page.locator('main');
    await expect(main.locator('a[href="/lock"]')).toHaveCount(1);
    await expect(main.locator('a[href="/lock?test"]')).toHaveCount(1);
    await expect(page.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('listitem')).toHaveText(['Home', 'Solana calculator']);

    await expect(page.getByRole('contentinfo').getByRole('link', { name: 'Solana calculator' })).toHaveAttribute('href', PATH);
    // The home page's example and the calculator's are the same sum, so they show the same number.
    await expect(page.locator('#calcWhen')).toContainText("today's price");
    const worth = await page.locator('#calcWorth').textContent();
    await page.goto('/');
    await expect(page.locator('.hero-stat')).toContainText(`is ${worth} today.`);
    await expect(page.locator('.hero-note').getByRole('link', { name: 'Try your own amount and date in the Solana calculator' })).toHaveAttribute('href', PATH);
    for (const slug of ['hold-solana-long-term', 'stop-selling-crypto-in-a-dip', 'what-does-hodl-mean']) {
      await page.goto(`/learn/${slug}`);
      await expect(page.locator('.prose').getByRole('link', { name: 'Solana calculator' })).toHaveAttribute('href', PATH);
    }
  });
});
