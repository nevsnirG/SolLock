import {
  type Address,
  type Blockhash,
  generateKeyPairSigner,
  getTransactionEncoder,
  type Instruction,
  signTransactionMessageWithSigners,
  type TransactionSigner,
} from '@solana/kit';
import { getSetComputeUnitLimitInstruction } from '@solana-program/compute-budget';
import { getAddMemoInstruction } from '@solana-program/memo';
import { getSetLockupCheckedInstruction, getSetLockupInstruction, getWithdrawInstruction, parseSetLockupInstruction } from '@solana-program/stake';
import { getTransferSolInstruction, parseTransferSolInstruction } from '@solana-program/system';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  CUSTODIAN_ADDRESS,
  decodeInstruction,
  type LockView,
  LockRequestError,
  MEMO_PROGRAM_ADDRESS,
  newYearsDayUnlockAt,
  parseSol,
  planRelock,
  type RelockPlan,
  type RelockRequest,
  relockProblem,
  relockTransactionMessage,
  roundTripMessage,
  STAKE_PROGRAM_ADDRESS,
  testLockUnlockAt,
  utcMidnight,
  verifyRelockedAccount,
  verifyRelockInstructions,
  verifyRelockMessage,
} from '../src/index.ts';
import { decodeWireTransaction, messageSigners } from './helpers.ts';

const now = utcMidnight(2032, 1, 2);
const opened = newYearsDayUnlockAt(2032);
const unlockAt = newYearsDayUnlockAt(2037);
const RENT = 1_666_240n;

let wallet: TransactionSigner;
let stranger: TransactionSigner;
let lock: Address;
let feeAddress: Address;
let friend: Address;
let blockhash: Blockhash;

beforeAll(async () => {
  wallet = await generateKeyPairSigner();
  stranger = await generateKeyPairSigner();
  lock = (await generateKeyPairSigner()).address;
  feeAddress = (await generateKeyPairSigner()).address;
  friend = (await generateKeyPairSigner()).address;
  blockhash = (await generateKeyPairSigner()).address as unknown as Blockhash;
});

/** A SolLock lock of 2 SOL whose date has passed. */
function openLock(overrides: Partial<LockView> = {}): LockView {
  return {
    address: lock,
    state: 'initialized',
    lamports: parseSol('2') + RENT,
    lockedAmount: parseSol('2'),
    staker: wallet.address,
    withdrawer: wallet.address,
    unlockAt: opened,
    lockupEpoch: 0n,
    custodian: CUSTODIAN_ADDRESS,
    custodianIsNobody: true,
    lockedNow: false,
    canWithdraw: true,
    mustDeactivate: false,
    ...overrides,
  };
}

function request(overrides: Partial<RelockRequest> = {}): RelockRequest {
  return { wallet, view: openLock(), unlockAt, feeAddress, now, computeUnitLimit: 20_000, ...overrides };
}

function builtAndReadBack(overrides: Partial<RelockRequest> = {}) {
  const plan = planRelock(request(overrides));
  const message = roundTripMessage(relockTransactionMessage(plan, { blockhash, lastValidBlockHeight: 100n }));
  return { plan, message };
}

describe('relock builder, read back field by field', () => {
  it('builds exactly: compute limit, set lockup, fee, memo', () => {
    const { plan, message } = builtAndReadBack();
    expect(message.instructions.map((ix) => decodeInstruction(ix, { feeAddress }).name)).toEqual(['SetComputeUnitLimit', 'SetLockup', 'Transfer', 'Memo']);
    expect(verifyRelockMessage(message, plan.expectation)).toEqual([]);
  });

  it('has one signer: the wallet, which also pays', () => {
    const { message } = builtAndReadBack();
    expect(message.feePayer.address).toBe(wallet.address);
    expect(messageSigners(message)).toEqual([wallet.address]);
  });

  it('sets the new date, epoch 0 and the published custodian, on the same account', () => {
    const { message } = builtAndReadBack();
    const ix = message.instructions[1] as Instruction;
    expect(ix.programAddress).toBe(STAKE_PROGRAM_ADDRESS);
    expect(ix.accounts).toHaveLength(2);
    const { accounts, data } = parseSetLockupInstruction(ix as never);
    expect(accounts.stake.address).toBe(lock);
    expect(accounts.authority.address).toBe(wallet.address);
    expect(data.unixTimestamp).toEqual({ __option: 'Some', value: 2_114_380_800n });
    expect(data.epoch).toEqual({ __option: 'Some', value: 0n });
    expect(data.custodian).toEqual({ __option: 'Some', value: CUSTODIAN_ADDRESS });
  });

  it('charges the fee of a new lock on what is in it: 0.25%, at least 0.01 SOL, from the wallet', () => {
    const small = builtAndReadBack();
    const { accounts, data } = parseTransferSolInstruction(small.message.instructions[2] as never);
    expect(accounts.source.address).toBe(wallet.address);
    expect(accounts.destination.address).toBe(feeAddress);
    expect(data.amount).toBe(parseSol('0.01'));
    expect(small.plan).toMatchObject({ amount: parseSol('2'), lamports: parseSol('2') + RENT, fee: parseSol('0.01'), testLock: false });

    const large = planRelock(request({ view: openLock({ lamports: parseSol('100') + RENT, lockedAmount: parseSol('100') }) }));
    expect(large.fee).toBe(parseSol('0.25'));
    expect(large.vat).toBe(43_388_430n);
  });

  it('moves nothing in or out of the lock', () => {
    const { message } = builtAndReadBack();
    const names = message.instructions.map((ix) => decodeInstruction(ix).name);
    expect(names).not.toContain('Withdraw');
    expect(names).not.toContain('CreateAccountWithSeed');
    const lockMetas = message.instructions.flatMap((ix) => (ix.accounts ?? []).filter((meta) => meta.address === lock));
    expect(lockMetas).toHaveLength(1);
  });

  it('is free for a test lock that is locked for another day', () => {
    const view = openLock({ lamports: parseSol('0.01') + RENT, lockedAmount: parseSol('0.01') });
    const { plan, message } = builtAndReadBack({ view, unlockAt: testLockUnlockAt(now) });
    expect(plan).toMatchObject({ testLock: true, fee: 0n });
    expect(message.instructions.map((ix) => decodeInstruction(ix).name)).toEqual(['SetComputeUnitLimit', 'SetLockup', 'Memo']);
    expect(verifyRelockMessage(message, plan.expectation)).toEqual([]);
    expect(planRelock(request({ view, unlockAt })).fee).toBe(parseSol('0.01'));
  });

  it('sets the compute-unit limit it was given, and none without one', () => {
    const bare = builtAndReadBack({ computeUnitLimit: undefined });
    expect(bare.message.instructions[0]?.programAddress).toBe(STAKE_PROGRAM_ADDRESS);
    expect(verifyRelockMessage(bare.message, bare.plan.expectation)).toEqual([]);
  });

  it('survives signing and wire encoding unchanged', async () => {
    const plan = planRelock(request());
    const signed = await signTransactionMessageWithSigners(relockTransactionMessage(plan, { blockhash, lastValidBlockHeight: 100n }));
    const { message, signatures } = decodeWireTransaction(new Uint8Array(getTransactionEncoder().encode(signed)));
    expect(Object.keys(signatures)).toEqual([wallet.address]);
    expect(verifyRelockMessage(message, plan.expectation)).toEqual([]);
  });
});

describe('which locks can be locked again', () => {
  it('an open SolLock lock, by the wallet that can withdraw it', () => {
    expect(relockProblem(openLock(), wallet.address)).toBeNull();
  });

  const cases: [string, Partial<LockView>, RegExp][] = [
    ['one that is still shut', { lockedNow: true, canWithdraw: false, unlockAt }, /still locked until 1 Jan 2037/],
    ['one with another custodian', { custodian: 'So11111111111111111111111111111111111111112' as Address, custodianIsNobody: false }, /not made the way SolLock/],
    ['one that also waits for an epoch', { lockupEpoch: 900n }, /not made the way SolLock/],
    ['a staked one', { state: 'staked' }, /staked/],
    ['one that is gone', { state: 'missing' }, /nothing at this address/],
    ['a stake account without a lockup', { state: 'uninitialized' }, /not a lock/],
    ['one with next to nothing in it', { lockedAmount: parseSol('0.000999999') }, /too little/],
  ];
  for (const [what, overrides, message] of cases) {
    it(`not ${what}`, () => {
      expect(relockProblem(openLock(overrides), wallet.address)).toMatch(message);
      expect(() => planRelock(request({ view: openLock(overrides) }))).toThrow(LockRequestError);
    });
  }

  it('not by another wallet, or without one', () => {
    expect(relockProblem(openLock(), stranger.address)).toMatch(/Only the wallet that can withdraw/);
    expect(relockProblem(openLock(), null)).toMatch(/Only the wallet that can withdraw/);
    expect(() => planRelock(request({ wallet: stranger }))).toThrow(/Only the wallet that can withdraw/);
  });
});

describe('the relock builder refuses', () => {
  const cases: [string, Partial<RelockRequest>, RegExp][] = [
    ['a past date', { unlockAt: now - 1n }, /future/],
    ['less than an hour', { unlockAt: now + 3_599n }, /an hour/],
    ['after 2076', { unlockAt: utcMidnight(2077, 1, 1) }, /2076/],
    ['a compute limit of 0', { computeUnitLimit: 0 }, /Compute-unit limit/],
    ['a compute limit above 200,000', { computeUnitLimit: 200_001 }, /Compute-unit limit/],
    ['the custodian as fee address', { feeAddress: CUSTODIAN_ADDRESS }, /fee address/],
  ];
  for (const [what, overrides, message] of cases) {
    it(what, () => {
      expect(() => planRelock(request(overrides))).toThrow(LockRequestError);
      expect(() => planRelock(request(overrides))).toThrow(message);
    });
  }
});

describe('the relock verifier catches tampering', () => {
  function tampered(change: (ixs: Instruction[], plan: RelockPlan) => Instruction[]) {
    const plan = planRelock(request());
    return verifyRelockInstructions(change([...plan.instructions], plan), plan.expectation).join(' ');
  }

  type Lockup = Pick<Parameters<typeof getSetLockupInstruction>[0], 'unixTimestamp' | 'epoch' | 'custodian'>;
  const setLockup = (overrides: Partial<Lockup> & { stake?: Address; authority?: TransactionSigner } = {}) =>
    getSetLockupInstruction({ stake: lock, authority: wallet, unixTimestamp: unlockAt, epoch: 0n, custodian: CUSTODIAN_ADDRESS, ...overrides });

  it('a different custodian, or none named', () => {
    expect(tampered((ixs) => ixs.with(1, setLockup({ custodian: wallet.address })))).toMatch(/custodian is .* Someone could unlock it early/);
    expect(tampered((ixs) => ixs.with(1, setLockup({ custodian: null })))).toMatch(/custodian is not set/);
  });

  it('a lockup epoch other than 0, or none named', () => {
    expect(tampered((ixs) => ixs.with(1, setLockup({ epoch: 1n })))).toMatch(/epoch must be 0/);
    expect(tampered((ixs) => ixs.with(1, setLockup({ epoch: null })))).toMatch(/epoch must be 0/);
  });

  it('a different date, or none named', () => {
    expect(tampered((ixs) => ixs.with(1, setLockup({ unixTimestamp: unlockAt + 86_400n })))).toMatch(/not the date you picked/);
    expect(tampered((ixs) => ixs.with(1, setLockup({ unixTimestamp: null })))).toMatch(/not the date you picked/);
  });

  it('a different account', () => {
    expect(tampered((ixs) => ixs.with(1, setLockup({ stake: friend })))).toMatch(/different account/);
  });

  it('SetLockupChecked, which takes its custodian from a signer', () => {
    const checked = getSetLockupCheckedInstruction({ stake: lock, authority: wallet, unixTimestamp: unlockAt, epoch: 0n });
    expect(tampered((ixs) => ixs.with(1, checked))).toMatch(/not Stake SetLockup/);
  });

  it('a withdrawal in its place, or next to it', () => {
    const withdraw = getWithdrawInstruction({ stake: lock, recipient: wallet.address, withdrawAuthority: wallet, args: parseSol('2') });
    expect(tampered((ixs) => ixs.with(1, withdraw))).toMatch(/not Stake SetLockup/);
    expect(tampered((ixs) => ixs.toSpliced(2, 0, withdraw))).toMatch(/Expected 3 relock instructions, found 4/);
  });

  it('the fee going elsewhere, a different fee, or none', () => {
    expect(tampered((ixs) => ixs.with(2, getTransferSolInstruction({ source: wallet, destination: friend, amount: parseSol('0.01') })))).toMatch(/fee goes to/);
    expect(tampered((ixs) => ixs.with(2, getTransferSolInstruction({ source: wallet, destination: feeAddress, amount: parseSol('0.02') })))).toMatch(/fee should be/);
    expect(tampered((ixs) => ixs.toSpliced(2, 1))).toMatch(/Expected 3/);
  });

  it('another signer', () => {
    expect(tampered((ixs) => ixs.with(1, setLockup({ authority: stranger })))).toMatch(/would have to sign/);
    expect(tampered((ixs) => ixs.with(2, getTransferSolInstruction({ source: stranger, destination: feeAddress, amount: parseSol('0.01') })))).toMatch(/would have to sign/);
  });

  it('the memo on another program, or another text', () => {
    expect(tampered((ixs) => ixs.with(3, getAddMemoInstruction({ memo: 'sollock v1' })))).toMatch(/classic Memo program/);
    expect(tampered((ixs) => ixs.with(3, getAddMemoInstruction({ memo: 'hi' }, { programAddress: MEMO_PROGRAM_ADDRESS })))).toMatch(/memo should read/);
  });

  it('a huge compute-unit limit', () => {
    expect(tampered((ixs) => ixs.with(0, getSetComputeUnitLimitInstruction({ units: 1_400_000 })))).toMatch(/out of range/);
  });

  it('a different fee payer', () => {
    const { plan, message } = builtAndReadBack();
    expect(verifyRelockMessage({ ...message, feePayer: { address: stranger.address } }, plan.expectation).join(' ')).toMatch(/fee payer/);
  });

  it('a fee worked out for another amount or date', () => {
    const { plan, message } = builtAndReadBack();
    expect(verifyRelockMessage(message, { ...plan.expectation, amount: parseSol('100') }).join(' ')).toMatch(/fee should be/);
    expect(verifyRelockMessage(message, { ...plan.expectation, unlockAt: unlockAt + 86_400n }).join(' ')).toMatch(/not the date you picked/);
  });
});

describe('the decoded relock', () => {
  it('says what the lock becomes, and that nobody holds the custodian key', () => {
    const { message } = builtAndReadBack();
    const [, set, fee] = message.instructions.map((ix) => decodeInstruction(ix, { feeAddress, wallet: wallet.address }));
    expect(set?.why).toMatch(/locks it again/);
    expect(set?.fields.find((f) => f.label === 'stake account')?.value).toBe(lock);
    expect(set?.fields.find((f) => f.label === 'authority')?.note).toBe('your wallet');
    expect(set?.fields.find((f) => f.label === 'lockup.unix_timestamp')?.note).toBe('1 Jan 2037, 00:00 UTC');
    expect(set?.fields.find((f) => f.label === 'lockup.epoch')?.note).toBe('date only');
    const custodian = set?.fields.find((f) => f.label === 'lockup.custodian');
    expect(custodian).toMatchObject({ value: CUSTODIAN_ADDRESS, note: 'off-curve, nobody has a key' });
    expect(custodian?.warning).toBeUndefined();
    expect(fee?.why).toBe('Our fee. Nothing else goes to us.');
    expect(set?.unknown).toBeUndefined();
  });

  it('warns about a foreign custodian, and shows what is left as it is', () => {
    const foreign = decodeInstruction(getSetLockupInstruction({ stake: lock, authority: wallet, unixTimestamp: null, epoch: 3n, custodian: friend }));
    expect(foreign.fields.find((f) => f.label === 'lockup.custodian')).toMatchObject({ warning: true, note: 'this address could unlock it early' });
    expect(foreign.fields.find((f) => f.label === 'lockup.epoch')?.warning).toBe(true);
    expect(foreign.fields.find((f) => f.label === 'lockup.unix_timestamp')).toMatchObject({ value: 'not set', note: 'stays as it is' });
  });
});

describe('reading a lock back after a relock', () => {
  const expected = () => ({ withdrawer: wallet.address, unlockAt, lamports: parseSol('2') + RENT });
  const relocked = (overrides: Partial<LockView> = {}) => openLock({ unlockAt, lockedNow: true, canWithdraw: false, ...overrides });

  it('accepts the same lock with the new date', () => {
    expect(verifyRelockedAccount(relocked(), expected())).toEqual([]);
  });

  it('refuses the old date, another custodian, an epoch, another withdrawer, less in it, or no account', () => {
    expect(verifyRelockedAccount(relocked({ unlockAt: opened }), expected()).join(' ')).toMatch(/opens 1 Jan 2032.*not 1 Jan 2037/);
    expect(verifyRelockedAccount(relocked({ custodianIsNobody: false, custodian: friend }), expected()).join(' ')).toMatch(/custodian/);
    expect(verifyRelockedAccount(relocked({ lockupEpoch: 5n }), expected()).join(' ')).toMatch(/epoch 5/);
    expect(verifyRelockedAccount(relocked({ withdrawer: friend }), expected()).join(' ')).toMatch(/withdrawer/);
    expect(verifyRelockedAccount(relocked({ lamports: parseSol('1') }), expected()).join(' ')).toMatch(/holds 1 SOL/);
    expect(verifyRelockedAccount(relocked({ state: 'missing' }), expected())).toEqual(['The network does not show the lock account.']);
  });
});
