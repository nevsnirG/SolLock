import { readFile } from 'node:fs/promises';
import { type Address, createAddressWithSeed, generateKeyPairSigner } from '@solana/kit';
import type { Page } from '@playwright/test';
import { CUSTODIAN, type FakeChain, LOCK_RENT } from './support/chain.ts';
import { readRelock, readWithdrawal } from './support/decode.ts';
import { confirmEverything, connectWallet, expect, test } from './fixtures.ts';

const SOL = 1_000_000_000n;
const STAKE_PROGRAM = 'Stake11111111111111111111111111111111111111' as Address;
const DEVNET_FEE_ADDRESS = 'DkHSfpQPDNcNkgP6f6eUfYL7JqzyJ84pb74tGEY1JyVv';
const FRIEND = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM' as Address;
const unix = (iso: string) => BigInt(Date.parse(iso) / 1000);

const seeded = (wallet: Address, index: number) => createAddressWithSeed({ baseAddress: wallet, programAddress: STAKE_PROGRAM, seed: `sl1-${index}` });
const card = (page: Page, text: string) => page.getByRole('article').filter({ hasText: text });
const heading = (page: Page, name: string | RegExp) => page.getByRole('heading', { name });
const summary = (page: Page, label: string) => page.locator('dt', { hasText: label }).locator('xpath=following-sibling::dd[1]');

/** Three locks this wallet made (one open, one locked, one a gift) and one gift it received. */
async function walletWithLocks(chain: FakeChain, wallet: Address) {
  const open = await seeded(wallet, 0);
  chain.addLock({ address: open, withdrawer: wallet, unlockAt: unix('2026-11-01T12:00:00Z'), locked: SOL / 100n });
  chain.addLock({ address: await seeded(wallet, 1), withdrawer: wallet, unlockAt: unix('2031-01-01T00:00:00Z'), locked: (3n * SOL) / 2n });
  chain.addLock({ address: await seeded(wallet, 2), withdrawer: FRIEND, unlockAt: unix('2036-01-01T00:00:00Z'), locked: SOL / 4n });
  const received = (await generateKeyPairSigner()).address;
  chain.addLock({ address: received, withdrawer: wallet, staker: FRIEND, unlockAt: unix('2030-01-01T00:00:00Z'), locked: 2n * SOL });
  return { open, received };
}

test.describe('My locks', () => {
  test('asks for a wallet first', async ({ page }) => {
    await page.goto('/my-locks');
    await expect(page.getByRole('heading', { name: 'Connect your wallet' })).toBeVisible();
    await expect(page.getByRole('article')).toHaveCount(0);
  });

  test('lists the locks a wallet made and the gifts it received, read from the chain', async ({ page, wallet, chain }) => {
    await walletWithLocks(chain, wallet.address);
    await page.goto('/my-locks');
    await connectWallet(page, 'Connect wallet');

    await expect(page.getByText('4 locks', { exact: true })).toBeVisible();
    await expect(page.getByRole('article')).toHaveCount(4);
    await expect(card(page, '1.5 SOL')).toContainText('Opens on 1 Jan 2031, in 4 years, 60 days');
    await expect(card(page, 'A gift to you')).toContainText('2 SOL');
    await expect(card(page, 'A gift to 9WzD')).toContainText('0.25 SOL');
    await expect(page.getByRole('heading', { name: 'Gifts you gave' })).toBeVisible();
    await expect(card(page, '0.01 SOL')).toContainText('Open');
  });

  test('offers Withdraw only on an open lock of this wallet, and takes everything out', async ({ page, wallet, chain }) => {
    const { open } = await walletWithLocks(chain, wallet.address);
    await page.goto('/my-locks');
    await connectWallet(page, 'Connect wallet');

    await expect(page.getByRole('button', { name: 'Withdraw' })).toHaveCount(1);
    await card(page, '0.01 SOL').getByRole('button', { name: 'Withdraw' }).click();

    await expect(page.getByRole('status')).toContainText('Withdrawn: 0.01166624 SOL is back in your wallet');
    expect(readWithdrawal(wallet.sent[0]!)).toEqual({ from: open, to: wallet.address, lamports: SOL / 100n + LOCK_RENT, signers: [wallet.address] });
    expect(chain.account(open)).toBeUndefined();
    await expect(page.getByRole('article')).toHaveCount(3);
  });

  test('shows the recovery note of a lock on request', async ({ page, wallet, chain }) => {
    await walletWithLocks(chain, wallet.address);
    await page.goto('/my-locks');
    await connectWallet(page, 'Connect wallet');

    const lock = card(page, '1.5 SOL');
    await lock.getByRole('button', { name: 'Recovery note' }).click();
    await expect(lock.getByText('SOLLOCK RECOVERY NOTE')).toBeVisible();
    await expect(lock).toContainText(await seeded(wallet.address, 1));
    await expect(lock).toContainText('seed "sl1-1"');
  });

  test('looks up any lock by its address, without a wallet', async ({ page, chain }) => {
    const lock = (await generateKeyPairSigner()).address;
    chain.addLock({ address: lock, withdrawer: FRIEND, unlockAt: unix('2031-01-01T00:00:00Z'), locked: (3n * SOL) / 2n });
    await page.goto('/my-locks');
    await page.getByText('Look up a lock by its address').click();

    const field = page.getByLabel('Lock address');
    await field.fill('not an address');
    await page.getByRole('button', { name: 'Look up' }).click();
    await expect(page.getByText('That is not a Solana address. Copy the lock address from the recovery note.')).toBeVisible();

    await field.fill(lock);
    await page.getByRole('button', { name: 'Look up' }).click();
    await expect(card(page, '1.5 SOL')).toContainText('Opens on 1 Jan 2031');
    await expect(page.getByRole('button', { name: 'Withdraw' })).toHaveCount(0);
  });
});

test.describe('locking an open lock again', () => {
  /** On the first screen of a relock of the wallet's open lock, the one of 0.01 SOL. */
  async function startRelock(page: Page, chain: FakeChain, wallet: Address) {
    const locks = await walletWithLocks(chain, wallet);
    await page.goto('/my-locks');
    await connectWallet(page, 'Connect wallet');
    await expect(page.getByRole('button', { name: 'Lock again' })).toHaveCount(1);
    await card(page, '0.01 SOL').getByRole('button', { name: 'Lock again' }).click();
    await expect(heading(page, 'Until when?')).toBeVisible();
    return locks;
  }

  test('sets a new date on the same lock for the fee alone, and hands over a new recovery note and a receipt', async ({ page, wallet, chain, offSiteRequests }) => {
    const { open } = await startRelock(page, chain, wallet.address);
    await expect(page.getByRole('list', { name: 'Step 1 of 2' })).toBeVisible();
    await expect(page.locator('.relock-what')).toHaveText('Lock again: 0.01 SOL, open since 1 Nov 2026, 12:00 UTC. It stays in the same lock.');
    await page.getByRole('radio', { name: '5 years' }).check();
    await page.getByRole('button', { name: 'Continue' }).click();

    await expect(heading(page, 'Check and lock again')).toBeVisible();
    await expect(summary(page, 'You lock again')).toContainText('0.01 SOL');
    await expect(summary(page, 'Until')).toContainText('2 Nov 2031');
    await expect(summary(page, 'It stays in')).toContainText('The same lock, yours');
    await expect(summary(page, 'Our fee')).toContainText('0.01 SOL');
    await expect(summary(page, 'Leaves your wallet')).toContainText('0.010005 SOL');
    await page.getByText('The full transaction').click();
    await expect(page.getByText('SetLockup', { exact: true })).toBeVisible();
    await expect(page.getByText('off-curve, nobody has a key')).toBeVisible();

    const sign = page.getByRole('button', { name: 'Sign in Test Wallet' });
    await expect(sign).toBeDisabled();
    await expect(page.getByRole('group', { name: 'Before you lock' }).getByRole('checkbox')).toHaveCount(3);
    await confirmEverything(page);
    await sign.click();

    const done = page.getByRole('status').filter({ hasText: 'Locked again' });
    await expect(done).toContainText('Locked again: 0.01 SOL until 2 Nov 2031');
    expect(wallet.sent).toHaveLength(1);
    expect(readRelock(wallet.sent[0]!)).toEqual({
      feePayer: wallet.address,
      signers: [wallet.address],
      stakeInstructions: 1,
      lock: open,
      authority: wallet.address,
      unlockAt: unix('2031-11-02T00:00:00Z'),
      epoch: 0n,
      custodian: CUSTODIAN,
      payments: [{ from: wallet.address, to: DEVNET_FEE_ADDRESS, lamports: SOL / 100n }],
      memo: 'sollock v1',
    });
    expect(chain.account(open)?.lamports).toBe(SOL / 100n + LOCK_RENT);
    expect(chain.balanceOf(wallet.address)).toBe(50n * SOL - SOL / 100n);

    const lock = card(page, '0.01 SOL');
    await expect(page.getByRole('article')).toHaveCount(4);
    await expect(lock).toContainText('Opens on 2 Nov 2031, in 5 years');
    await expect(page.getByRole('button', { name: 'Withdraw' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Lock again' })).toHaveCount(0);
    await expect(lock.getByText('SOLLOCK RECOVERY NOTE')).toBeVisible();
    await expect(lock).toContainText('2 November 2031, 00:00 UTC (unix 1951344000)');
    await done.getByText('Receipt for the fee').click();
    await expect(done).toContainText('Locking a time lock again on Solana devnet, opening 2 Nov 2031');
    await expect(done).toContainText('Fee            0.01 SOL');
    expect(offSiteRequests).toEqual([]);
  });

  test('goes back to the list with Back and with the browser, and asks for the safeguards again after another date', async ({ page, wallet, chain }) => {
    await startRelock(page, chain, wallet.address);
    await page.getByRole('button', { name: 'Back' }).click();
    await expect(page.getByRole('article')).toHaveCount(4);

    await card(page, '0.01 SOL').getByRole('button', { name: 'Lock again' }).click();
    await page.getByRole('button', { name: 'Continue' }).click();
    await confirmEverything(page);
    await page.locator('dt', { hasText: 'Until' }).locator('..').getByRole('button', { name: 'Change' }).click();
    await page.getByRole('radio', { name: '10 years' }).check();
    await page.getByRole('button', { name: 'Continue' }).click();
    await expect(summary(page, 'Until')).toContainText('2 Nov 2036');
    for (const box of await page.getByRole('group', { name: 'Before you lock' }).getByRole('checkbox').all()) await expect(box).not.toBeChecked();
    await expect(page.getByLabel('Type LOCK to confirm')).toHaveValue('');

    await page.goBack();
    await expect(page.getByRole('article')).toHaveCount(4);
    await expect(card(page, '0.01 SOL')).toContainText('Open');
    expect(wallet.sent).toHaveLength(0);
  });

  test('is free for a test lock that gets another day', async ({ page, wallet, chain }) => {
    await startRelock(page, chain, wallet.address);
    await page.getByRole('radio', { name: 'A date you pick' }).check();
    await page.getByLabel('Unlock date').fill('2026-11-02');
    await page.getByRole('button', { name: 'Continue' }).click();

    await expect(summary(page, 'Free test lock, again')).toContainText('0.01 SOL');
    await expect(summary(page, 'Our fee')).toContainText('Free');
    await expect(summary(page, 'Leaves your wallet')).toContainText('0.000005 SOL');
    await confirmEverything(page);
    await page.getByRole('button', { name: 'Sign in Test Wallet' }).click();

    const done = page.getByRole('status').filter({ hasText: 'Locked again' });
    await expect(done).toContainText('Locked again: 0.01 SOL until 2 Nov 2026');
    await expect(done.getByText('Receipt for the fee')).toHaveCount(0);
    expect(readRelock(wallet.sent[0]!)).toMatchObject({ unlockAt: unix('2026-11-02T00:00:00Z'), payments: [], custodian: CUSTODIAN, epoch: 0n });
  });

  test('sends nothing when the wallet cannot pay the fee, or says no', async ({ page, wallet, chain }) => {
    await startRelock(page, chain, wallet.address);
    chain.fund(wallet.address, 1_000_000n);
    await page.getByRole('button', { name: 'Continue' }).click();
    await confirmEverything(page);
    await page.getByRole('button', { name: 'Sign in Test Wallet' }).click();
    await expect(page.getByText('Your wallet has 0.001 SOL. Locking again costs 0.010005 SOL in fees, paid from the wallet and not from the lock.')).toBeVisible();
    expect(wallet.sent).toHaveLength(0);

    chain.fund(wallet.address, 50n * SOL);
    wallet.rejectNext = true;
    await confirmEverything(page);
    await page.getByRole('button', { name: 'Sign in Test Wallet' }).click();
    await expect(page.getByText('You said no in your wallet. Nothing was sent.')).toBeVisible({ timeout: 15_000 });
    expect(wallet.sent).toHaveLength(0);
    for (const box of await page.getByRole('group', { name: 'Before you lock' }).getByRole('checkbox').all()) await expect(box).not.toBeChecked();
  });

  test('stops when the network says the lock has not opened yet', async ({ page, wallet, chain }) => {
    await startRelock(page, chain, wallet.address);
    // The device clock says open; the network's clock is still before the date.
    chain.clock = unix('2026-11-01T11:59:00Z');
    await page.getByRole('button', { name: 'Continue' }).click();
    await confirmEverything(page);
    await page.getByRole('button', { name: 'Sign in Test Wallet' }).click();
    await expect(page.getByText(/Your device's clock is .* ahead of the Solana network's/)).toBeVisible();
    expect(wallet.sent).toHaveLength(0);
  });
});

test.describe('a reminder in your own calendar', () => {
  test('is a file for the day a locked lock opens, without the amount or the full addresses', async ({ page, wallet, chain, offSiteRequests }) => {
    const { open } = await walletWithLocks(chain, wallet.address);
    await page.goto('/my-locks');
    await connectWallet(page, 'Connect wallet');
    // Three locks are still shut; the open one needs no reminder.
    await expect(page.getByRole('button', { name: 'Add to calendar' })).toHaveCount(3);
    await expect(card(page, '0.01 SOL').getByRole('button', { name: 'Add to calendar' })).toHaveCount(0);

    const download = page.waitForEvent('download');
    await card(page, '1.5 SOL').getByRole('button', { name: 'Add to calendar' }).click();
    const file = await download;
    expect(file.suggestedFilename()).toBe('sollock-opens-2031-01-01.ics');
    const text = (await readFile((await file.path())!, 'utf8')).replace(/\r\n /g, '');
    expect(text).toContain('DTSTART:20310101T000000Z');
    expect(text).toContain('SUMMARY:SolLock: your Solana lock opens (devnet test)');
    expect(text).toContain(`the wallet ${wallet.address.slice(0, 4)}…${wallet.address.slice(-4)} can take the Solana out`);
    expect(text).not.toContain(wallet.address);
    expect(text).not.toContain(open);
    expect(text).not.toContain('1.5 SOL');
    expect(offSiteRequests).toEqual([]);
  });
});
