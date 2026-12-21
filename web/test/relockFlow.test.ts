import {
  type Address,
  address,
  createSolanaRpcFromTransport,
  generateKeyPairSigner,
  getBase64Decoder,
  type RpcTransport,
  type TransactionSendingSigner,
} from '@solana/kit';
import { getStakeStateAccountEncoder } from '@solana-program/stake';
import { CLOCK_SYSVAR_ADDRESS, CUSTODIAN_ADDRESS, DAY, type LockView, STAKE_PROGRAM_ADDRESS, TEST_LOCK_AMOUNT, yearsFromNow } from '@sollock/core';
import { beforeEach, describe, expect, it } from 'vitest';
import { parseRequest } from '../../worker/src/rules.ts';
import { signBlockers, termsKey } from '../src/lib/confirm.ts';
import { draftRelock, finishRelock, prepareRelock, previewRelock, relockLanded, relockOutflow } from '../src/lib/relockFlow.ts';
import { FlowError, signAndSend } from '../src/lib/signing.ts';
import type { SiteRpc } from '../src/lib/siteRpc.ts';

const NOW = BigInt(Math.floor(Date.now() / 1000));
const FEE = address('DkHSfpQPDNcNkgP6f6eUfYL7JqzyJ84pb74tGEY1JyVv');
const RENT = 1_666_240;
const SOL = 1_000_000_000;
const AGAIN = yearsFromNow(NOW, 5);
const noWait = async () => {};

interface Lock {
  withdrawer: Address;
  unlockAt: bigint;
  lamports: number;
  custodian?: Address;
}

interface Chain {
  locks: Map<string, Lock>;
  balance: number;
  simulationErr: unknown;
  statuses: (null | { confirmationStatus: string; err: unknown })[];
  blockHeight: number;
  /** The network's clock; null when the network has none to give. */
  clock: bigint | null;
}

let chain: Chain;
let methods: string[];

function stakeAccountBase64(lock: Lock): string {
  const data = new Uint8Array(200);
  data.set(
    getStakeStateAccountEncoder().encode({
      state: {
        __kind: 'Initialized',
        fields: [
          {
            rentExemptReserve: 2_282_880n,
            authorized: { staker: lock.withdrawer, withdrawer: lock.withdrawer },
            lockup: { unixTimestamp: lock.unlockAt, epoch: 0n, custodian: lock.custodian ?? CUSTODIAN_ADDRESS },
          },
        ],
      },
    }),
  );
  return getBase64Decoder().decode(data);
}

/** The eight timestamp bytes the site asks for with its dataSlice. */
function clockSliceBase64(at: bigint): string {
  const bytes = new Uint8Array(8);
  new DataView(bytes.buffer).setBigInt64(0, at, true);
  return getBase64Decoder().decode(bytes);
}

const context = { slot: 1 };

function answer(method: string, params: unknown[]): unknown {
  switch (method) {
    case 'getAccountInfo': {
      if (params[0] === CLOCK_SYSVAR_ADDRESS) {
        const value = chain.clock === null ? null : { data: [clockSliceBase64(chain.clock), 'base64'], executable: false, lamports: 1_169_280, owner: 'Sysvar1111111111111111111111111111111111111', rentEpoch: 0, space: 40 };
        return { context, value };
      }
      const lock = chain.locks.get(params[0] as string);
      return { context, value: lock ? { data: [stakeAccountBase64(lock), 'base64'], executable: false, lamports: lock.lamports, owner: STAKE_PROGRAM_ADDRESS, rentEpoch: 0, space: 200 } : null };
    }
    case 'getBalance':
      return { context, value: chain.balance };
    case 'getEpochInfo':
      return { absoluteSlot: 1, blockHeight: chain.blockHeight, epoch: 1_198, slotIndex: 0, slotsInEpoch: 432_000, transactionCount: null };
    case 'getMinimumBalanceForRentExemption':
      return RENT;
    case 'getLatestBlockhash':
      return { context, value: { blockhash: '4sGjMW1sUnHzSxGspuhpqLDx6wiyjNtZAMdL4VZHirAn', lastValidBlockHeight: 1_000 } };
    case 'simulateTransaction':
      return { context, value: { err: chain.simulationErr, logs: ['Program log: test'], unitsConsumed: 15_140, accounts: null, returnData: null } };
    case 'getSignatureStatuses':
      return { context, value: [chain.statuses.length > 0 ? chain.statuses.shift() : { slot: 1, confirmations: 1, err: null, confirmationStatus: 'confirmed' }] };
    default:
      throw new Error(`The test chain does not answer ${method}`);
  }
}

const transport = (async ({ payload }: { payload: unknown }) => {
  const text = JSON.stringify(payload, (_, v) => (typeof v === 'bigint' ? Number(v) : v));
  const { request } = parseRequest(text); // throws, failing the test, if the proxy would refuse it
  methods.push(request.method);
  return { jsonrpc: '2.0', id: request.id, result: answer(request.method, request.params) };
}) as RpcTransport;
const rpc = createSolanaRpcFromTransport(transport) as unknown as SiteRpc;

/** A wallet whose "send" does to the lock what `effect` says, as the confirmed transaction would on chain. */
async function wallet(effect: () => void = () => {}): Promise<TransactionSendingSigner> {
  const { address: addr } = await generateKeyPairSigner();
  return {
    address: addr,
    async signAndSendTransactions(transactions) {
      effect();
      return transactions.map(() => new Uint8Array(64).fill(9) as never);
    },
  };
}

/** A 2 SOL lock that opened a minute ago, and a wallet that sets the new date when it sends. */
async function openLock(overrides: Partial<Lock> = {}) {
  const lock = (await generateKeyPairSigner()).address;
  const signer = await wallet(() => {
    const account = chain.locks.get(lock);
    if (account) account.unlockAt = AGAIN;
  });
  chain.locks.set(lock, { withdrawer: signer.address, unlockAt: NOW - 60n, lamports: 2 * SOL + RENT, ...overrides });
  return { lock, signer };
}

const ctx = (signer: TransactionSendingSigner) => ({ rpc, signer, feeAddress: FEE, now: NOW });

beforeEach(() => {
  chain = { locks: new Map(), balance: 5 * SOL, simulationErr: null, statuses: [], blockHeight: 900, clock: NOW };
  methods = [];
});

describe('the draft of a relock', () => {
  const view = (lockedAmount: bigint): LockView => ({ address: FEE, state: 'initialized', lamports: lockedAmount + BigInt(RENT), lockedAmount, lockedNow: false, canWithdraw: true });

  it('takes the amount from the lock and the fee from the rule for a new lock', () => {
    const draft = draftRelock(view(2n * BigInt(SOL)), { kind: 'years', years: 5 }, NOW);
    expect(draft).toMatchObject({ amount: 2n * BigInt(SOL), unlockAt: AGAIN, gift: false, testLock: false, fee: 10_000_000n, vat: 1_735_537n, problems: [] });
    expect(draftRelock(view(100n * BigInt(SOL)), { kind: 'years', years: 1 }, NOW).fee).toBe(250_000_000n);
    expect(relockOutflow(draft.fee)).toBe(10_005_000n);
  });

  it('asks for the same safeguards as a new lock, and a new date asks for them again', () => {
    const draft = draftRelock(view(2n * BigInt(SOL)), { kind: 'years', years: 5 }, NOW);
    const ticked = { noEarlyUnlock: true, recoveryPhraseBackedUp: true, recipientHoldsWallet: false, withdrawalRightWaived: true, typedWord: 'lock' };
    expect(signBlockers(draft, ticked)).toEqual([]);
    expect(signBlockers(draft, { ...ticked, typedWord: '' })).toEqual(['Type LOCK in the box.']);
    expect(signBlockers(draft, { ...ticked, withdrawalRightWaived: false })).toEqual(['Tick every box above.']);
    expect(termsKey(draftRelock(view(2n * BigInt(SOL)), { kind: 'years', years: 10 }, NOW))).not.toBe(termsKey(draft));
  });

  it('warns about a long lock and refuses a date that is no date', () => {
    expect(draftRelock(view(2n * BigInt(SOL)), { kind: 'custom', date: '2060-06-01' }, NOW).longLock).toBe(true);
    expect(draftRelock(view(2n * BigInt(SOL)), { kind: 'custom', date: '' }, NOW)).toMatchObject({ unlockAt: null, unlockProblem: 'Pick a date.', problems: ['Pick a date.'] });
    expect(draftRelock(view(2n * BigInt(SOL)), { kind: 'custom', date: '2020-01-01' }, NOW).unlockProblem).toBe('Pick a date in the future.');
  });

  it('is free for a test lock that gets another day', () => {
    const tomorrow = new Date(Number(NOW + DAY) * 1000).toISOString().slice(0, 10);
    const draft = draftRelock(view(TEST_LOCK_AMOUNT), { kind: 'custom', date: tomorrow }, NOW);
    expect(draft).toMatchObject({ testLock: true, fee: 0n });
    expect(draftRelock(view(TEST_LOCK_AMOUNT), { kind: 'years', years: 1 }, NOW)).toMatchObject({ testLock: false, fee: 10_000_000n });
  });
});

describe('the preview of a relock', () => {
  it('shows the transaction before the wallet is asked, and nothing for a lock that cannot be locked again', async () => {
    const { address: me } = await generateKeyPairSigner();
    const view: LockView = { address: FEE, state: 'initialized', lamports: 2n * BigInt(SOL + RENT), lockedAmount: 2n * BigInt(SOL), withdrawer: me, unlockAt: NOW - 60n, lockupEpoch: 0n, custodian: CUSTODIAN_ADDRESS, custodianIsNobody: true, lockedNow: false, canWithdraw: true };
    const preview = previewRelock(view, AGAIN, { wallet: me, feeAddress: FEE, now: NOW });
    expect(preview?.instructions.map((ix) => ix.name)).toEqual(['SetLockup', 'Transfer', 'Memo']);
    expect(previewRelock({ ...view, lockedNow: true, canWithdraw: false }, AGAIN, { wallet: me, feeAddress: FEE, now: NOW })).toBeNull();
  });
});

describe('preparing a relock', () => {
  it('measures, verifies and decodes the final transaction, through the proxy rules only', async () => {
    const { lock, signer } = await openLock();
    const prepared = await prepareRelock(lock, AGAIN, ctx(signer));

    expect(prepared.plan).toMatchObject({ lockAddress: lock, wallet: signer.address, amount: 2n * BigInt(SOL), fee: 10_000_000n, unlockAt: AGAIN });
    expect(prepared.plan.computeUnitLimit).toBeGreaterThan(15_140);
    expect(prepared.instructions.map((i) => i.name)).toEqual(['SetComputeUnitLimit', 'SetLockup', 'Transfer', 'Memo']);
    const setLockup = prepared.instructions[1]!;
    expect(setLockup.fields.find((f) => f.label === 'stake account')?.value).toBe(lock);
    expect(setLockup.fields.find((f) => f.label === 'authority')).toMatchObject({ value: signer.address, note: 'your wallet' });
    expect(setLockup.fields.find((f) => f.label === 'lockup.custodian')).toMatchObject({ value: CUSTODIAN_ADDRESS, note: 'off-curve, nobody has a key' });
    expect(prepared.instructions[2]?.fields.find((f) => f.label === 'to (fee)')?.value).toBe(FEE);
    expect(prepared.lastValidBlockHeight).toBe(1_000n);
    expect(methods).toContain('simulateTransaction');
    expect(methods).not.toContain('sendTransaction');
  });

  it('refuses before the date, without a test run', async () => {
    const { lock, signer } = await openLock({ unlockAt: BigInt(Date.UTC(2032, 0, 1) / 1000) });
    await expect(prepareRelock(lock, AGAIN, ctx(signer))).rejects.toThrow('It is still locked until 1 Jan 2032, 00:00 UTC.');
    expect(methods).not.toContain('simulateTransaction');
  });

  it('refuses a wallet that is not the withdrawer, a lock with another custodian and one that is gone', async () => {
    const { lock } = await openLock();
    await expect(prepareRelock(lock, AGAIN, ctx(await wallet()))).rejects.toThrow(/Connect that wallet/);
    const foreign = await openLock({ custodian: FEE });
    await expect(prepareRelock(foreign.lock, AGAIN, ctx(foreign.signer))).rejects.toThrow(/not made the way SolLock makes them/);
    const gone = (await generateKeyPairSigner()).address;
    await expect(prepareRelock(gone, AGAIN, ctx(await wallet()))).rejects.toThrow(/withdrawn already/);
  });

  it('stops when the wallet cannot pay the fee, and says the lock does not pay it', async () => {
    const { lock, signer } = await openLock();
    chain.balance = 10_004_999;
    await expect(prepareRelock(lock, AGAIN, ctx(signer))).rejects.toThrow(
      'Your wallet has 0.010004999 SOL. Locking again costs 0.010005 SOL in fees, paid from the wallet and not from the lock. Add some Solana to the wallet first.',
    );
    chain.balance = 10_005_000;
    await expect(prepareRelock(lock, AGAIN, ctx(signer))).resolves.toBeDefined();
  });

  it('stops when the lock is not what the page showed', async () => {
    const { lock, signer } = await openLock();
    const shown = { amount: 1n * BigInt(SOL), fee: 10_000_000n };
    await expect(prepareRelock(lock, AGAIN, { ...ctx(signer), shown })).rejects.toThrow(/The lock changed since the preview: it now holds 2 SOL/);
    await expect(prepareRelock(lock, AGAIN, { ...ctx(signer), shown: { amount: 2n * BigInt(SOL), fee: 10_000_000n } })).resolves.toBeDefined();
  });

  it('stops when the device clock is far from the network clock, or the network has no clock to give', async () => {
    const { lock, signer } = await openLock();
    chain.clock = NOW - 3n * DAY;
    await expect(prepareRelock(lock, AGAIN, ctx(signer))).rejects.toThrow(/Your device's clock is 3 days ahead of the Solana network's/);
    chain.clock = null;
    await expect(prepareRelock(lock, AGAIN, ctx(signer))).rejects.toThrow(/couldn't read the network's clock/);
    expect(methods).not.toContain('simulateTransaction');
  });

  it('refuses a date that is no good', async () => {
    const { lock, signer } = await openLock();
    await expect(prepareRelock(lock, NOW + 60n, ctx(signer))).rejects.toThrow(FlowError);
    await expect(prepareRelock(lock, NOW + 60n, ctx(signer))).rejects.toThrow('Pick a time at least an hour from now.');
  });

  it("explains a network clock that is still a little behind, and passes on any other refusal", async () => {
    const { lock, signer } = await openLock();
    chain.simulationErr = { InstructionError: [0, 'MissingRequiredSignature'] };
    await expect(prepareRelock(lock, AGAIN, ctx(signer))).rejects.toThrow(/network's clock has not reached the unlock time yet/);
    chain.simulationErr = { InstructionError: [1, { Custom: 1 }] };
    await expect(prepareRelock(lock, AGAIN, ctx(signer))).rejects.toThrow(/refused this lock in a test run/);
  });

  it('says so when the network is paying out staking rewards', async () => {
    const { lock, signer } = await openLock();
    chain.simulationErr = { InstructionError: [1, { Custom: 16 }] };
    await expect(prepareRelock(lock, AGAIN, ctx(signer))).rejects.toThrow(/paying out staking rewards.* Try again in a few minutes\.$/);
  });
});

describe('finishing a relock', () => {
  it('reads the lock back with its new date, and everything else as it was', async () => {
    const { lock, signer } = await openLock();
    const prepared = await prepareRelock(lock, AGAIN, ctx(signer));
    const result = await finishRelock(rpc, prepared, await signAndSend(prepared.message), { wait: noWait });
    expect(result.plan.lockAddress).toBe(lock);
    expect(result.after).toMatchObject({ unlockAt: AGAIN, lockedNow: true, custodianIsNobody: true, withdrawer: signer.address, lamports: 2n * BigInt(SOL) + BigInt(RENT) });
    expect(methods).not.toContain('sendTransaction');
  });

  it('reports a confirmed relock that did not take', async () => {
    const lock = (await generateKeyPairSigner()).address;
    const signer = await wallet(); // its "send" changes nothing
    chain.locks.set(lock, { withdrawer: signer.address, unlockAt: NOW - 60n, lamports: 2 * SOL + RENT });
    const prepared = await prepareRelock(lock, AGAIN, ctx(signer));
    expect(await relockLanded(rpc, prepared)).toBe(false);
    await expect(finishRelock(rpc, prepared, await signAndSend(prepared.message), { wait: noWait })).rejects.toThrow(/still shows its old date/);
  });

  it('says nothing changed when the transaction expired', async () => {
    const lock = (await generateKeyPairSigner()).address;
    const signer = await wallet();
    chain.locks.set(lock, { withdrawer: signer.address, unlockAt: NOW - 60n, lamports: 2 * SOL + RENT });
    const prepared = await prepareRelock(lock, AGAIN, ctx(signer));
    chain.statuses = [null];
    chain.blockHeight = 1_001;
    await expect(finishRelock(rpc, prepared, await signAndSend(prepared.message), { wait: noWait })).rejects.toThrow(/expired before the network accepted it. Nothing changed/);
  });

  it('counts a relock that landed although it looked expired', async () => {
    const { lock, signer } = await openLock();
    const prepared = await prepareRelock(lock, AGAIN, ctx(signer));
    const signature = await signAndSend(prepared.message);
    chain.statuses = [null];
    chain.blockHeight = 1_001;
    expect(await relockLanded(rpc, prepared)).toBe(true);
    await expect(finishRelock(rpc, prepared, signature, { wait: noWait })).resolves.toMatchObject({ signature });
  });

  it('refuses a lock that came back with another custodian, or with less in it', async () => {
    const { lock, signer } = await openLock();
    const prepared = await prepareRelock(lock, AGAIN, ctx(signer));
    const signature = await signAndSend(prepared.message);
    chain.locks.get(lock)!.custodian = FEE;
    await expect(finishRelock(rpc, prepared, signature, { wait: noWait })).rejects.toThrow(/not what we built.*custodian/);
    chain.locks.get(lock)!.custodian = CUSTODIAN_ADDRESS;
    chain.locks.get(lock)!.lamports = SOL;
    await expect(finishRelock(rpc, prepared, signature, { wait: noWait })).rejects.toThrow(/not what we built.*holds 1 SOL/);
  });
});
