import { type Address, type Instruction, isAddress, type TransactionSigner, unwrapOption } from '@solana/kit';
import { getSetComputeUnitLimitInstruction } from '@solana-program/compute-budget';
import { getAddMemoInstruction } from '@solana-program/memo';
import { getSetLockupInstruction, identifyStakeInstruction, parseSetLockupInstruction, StakeInstruction } from '@solana-program/stake';
import { getTransferSolInstruction } from '@solana-program/system';
import { MIN_LOCK_AMOUNT, LockRequestError } from './builder.ts';
import { LOCK_MEMO, MAX_LOCK_COMPUTE_UNITS, MEMO_PROGRAM_ADDRESS, STAKE_PROGRAM_ADDRESS } from './constants.ts';
import { CUSTODIAN_ADDRESS } from './custodian.ts';
import { isTestLock, lockFee, vatShare } from './fee.ts';
import { type BlockhashLifetime, type FullInstruction, foreignSignerProblems, splitComputeBudget, transactionMessage } from './instructions.ts';
import { formatSol } from './money.ts';
import { isPlainLock, type LockView } from './stakeAccount.ts';
import { formatUtc, type UnixSeconds, unlockTimeProblem } from './time.ts';
import { checkFeeTransfer, checkLockMemo, type VerifiableMessage } from './verify.ts';

/**
 * Why this lock cannot be locked again by this wallet, or null when it can.
 * Before the date only the custodian could move it, and nobody has that key, so a new date is possible only once the lock has opened.
 */
export function relockProblem(view: LockView, wallet: Address | null): string | null {
  if (view.state === 'missing') return 'There is nothing at this address any more. It may have been withdrawn already.';
  if (view.state === 'staked') return 'This lock is staked, so it cannot be locked again here.';
  if (view.state !== 'initialized') return 'This is not a lock.';
  if (!isPlainLock(view)) return 'This lock was not made the way SolLock makes them, so it cannot be locked again here.';
  if (view.withdrawer !== wallet) return 'Only the wallet that can withdraw this lock can lock it again. Connect that wallet.';
  if (view.lockedNow || !view.canWithdraw) {
    return view.unlockAt === undefined ? 'It is still locked.' : `It is still locked until ${formatUtc(view.unlockAt)}.`;
  }
  if (view.lockedAmount < MIN_LOCK_AMOUNT) return `It holds ${formatSol(view.lockedAmount)} SOL, which is too little to lock again.`;
  return null;
}

export interface RelockRequest {
  /** The lock's withdraw authority. It signs, and pays the fee. */
  wallet: TransactionSigner;
  /** The lock as the network shows it now. */
  view: LockView;
  unlockAt: UnixSeconds;
  feeAddress: Address;
  now: UnixSeconds;
  computeUnitLimit?: number | undefined;
}

/** Only what the user asked for; the verifier works out the fee itself. */
export interface RelockExpectation {
  wallet: Address;
  lock: Address;
  /** Lamports in the lock, excluding the rent deposit. */
  amount: bigint;
  unlockAt: UnixSeconds;
  feeAddress: Address;
  now: UnixSeconds;
}

export interface RelockPlan {
  signer: TransactionSigner;
  wallet: Address;
  lockAddress: Address;
  /** Lamports that stay in the lock, excluding the rent deposit. Nothing moves in or out of it. */
  amount: bigint;
  /** Everything in the account, rent deposit included. */
  lamports: bigint;
  /** The only lamports leaving the wallet, apart from the network fee. */
  fee: bigint;
  vat: bigint;
  testLock: boolean;
  unlockAt: UnixSeconds;
  computeUnitLimit: number | undefined;
  instructions: readonly Instruction[];
  expectation: RelockExpectation;
}

export function planRelock(req: RelockRequest): RelockPlan {
  const wallet = req.wallet.address;
  const problem = relockProblem(req.view, wallet) ?? unlockTimeProblem(req.unlockAt, req.now);
  if (problem) throw new LockRequestError(problem);
  if (!isAddress(req.feeAddress) || req.feeAddress === CUSTODIAN_ADDRESS) {
    throw new LockRequestError('The fee address in the configuration is not valid.');
  }
  const units = req.computeUnitLimit;
  if (units !== undefined && (!Number.isInteger(units) || units < 1 || units > MAX_LOCK_COMPUTE_UNITS)) {
    throw new LockRequestError(`Compute-unit limit must be 1 to ${MAX_LOCK_COMPUTE_UNITS}.`);
  }

  const amount = req.view.lockedAmount;
  const testLock = isTestLock(amount, req.unlockAt, req.now);
  const fee = lockFee(amount, testLock);

  const instructions: Instruction[] = [];
  if (units !== undefined) instructions.push(getSetComputeUnitLimitInstruction({ units }));
  // All three fields are spelled out, so the transaction says by itself what the lock becomes.
  instructions.push(
    getSetLockupInstruction({ stake: req.view.address, authority: req.wallet, unixTimestamp: req.unlockAt, epoch: 0n, custodian: CUSTODIAN_ADDRESS }),
  );
  if (fee > 0n) instructions.push(getTransferSolInstruction({ source: req.wallet, destination: req.feeAddress, amount: fee }));
  instructions.push(getAddMemoInstruction({ memo: LOCK_MEMO }, { programAddress: MEMO_PROGRAM_ADDRESS }));

  const expectation: RelockExpectation = { wallet, lock: req.view.address, amount, unlockAt: req.unlockAt, feeAddress: req.feeAddress, now: req.now };
  const problems = verifyRelockInstructions(instructions, expectation);
  if (problems.length > 0) throw new Error(`The built relock failed its own check: ${problems.join(' ')}`);

  return {
    signer: req.wallet,
    wallet,
    lockAddress: req.view.address,
    amount,
    lamports: req.view.lamports,
    fee,
    vat: vatShare(fee),
    testLock,
    unlockAt: req.unlockAt,
    computeUnitLimit: units,
    instructions,
    expectation,
  };
}

export function relockTransactionMessage(plan: RelockPlan, lifetime: BlockhashLifetime) {
  return transactionMessage(plan.signer, lifetime, plan.instructions);
}

export function verifyRelockMessage(message: VerifiableMessage, expected: RelockExpectation): string[] {
  const problems = message.feePayer.address === expected.wallet ? [] : [`The fee payer is ${message.feePayer.address}, not your wallet.`];
  return [...problems, ...verifyRelockInstructions(message.instructions, expected)];
}

export function verifyRelockInstructions(instructions: readonly Instruction[], expected: RelockExpectation): string[] {
  const problems = foreignSignerProblems(instructions, expected.wallet);
  const fee = lockFee(expected.amount, isTestLock(expected.amount, expected.unlockAt, expected.now));

  const budget = splitComputeBudget(instructions);
  problems.push(...budget.problems);
  const count = fee > 0n ? 3 : 2;
  if (budget.rest.length !== count) return [...problems, `Expected ${count} relock instructions, found ${budget.rest.length}.`];

  const [setLockup, ...tail] = budget.rest as [FullInstruction, ...FullInstruction[]];
  checkSetLockup(setLockup, expected, problems);
  if (fee > 0n) checkFeeTransfer(tail[0] as FullInstruction, { funder: expected.wallet, feeAddress: expected.feeAddress }, fee, problems, 2);
  checkLockMemo(tail.at(-1) as FullInstruction, problems);
  return problems;
}

function checkSetLockup(ix: FullInstruction, expected: RelockExpectation, problems: string[]) {
  if (ix.programAddress !== STAKE_PROGRAM_ADDRESS) {
    problems.push('Instruction 1 should set the new date with the Stake program.');
    return;
  }
  try {
    if (identifyStakeInstruction(ix) !== StakeInstruction.SetLockup) {
      problems.push('Instruction 1 is not Stake SetLockup, so it would set no new date.');
      return;
    }
    if (ix.accounts.length !== 2) problems.push('Stake SetLockup lists unexpected accounts.');
    const { accounts, data } = parseSetLockupInstruction(ix);
    if (accounts.stake.address !== expected.lock) problems.push('It sets the date on a different account.');
    if (accounts.authority.address !== expected.wallet) problems.push('Your wallet is not the authority in it.');
    if (unwrapOption(data.unixTimestamp) !== expected.unlockAt) problems.push('The lockup date is not the date you picked.');
    if (unwrapOption(data.epoch) !== 0n) problems.push('The lockup epoch must be 0.');
    const custodian = unwrapOption(data.custodian);
    if (custodian !== CUSTODIAN_ADDRESS) {
      problems.push(`The custodian is ${custodian ?? 'not set'}, not the published address nobody has a key for. Someone could unlock it early.`);
    }
  } catch {
    problems.push('Instruction 1 could not be read.');
  }
}

export interface RelockedAccountExpectation {
  withdrawer: Address;
  unlockAt: UnixSeconds;
  /** Everything the account held before, rent deposit included. */
  lamports: bigint;
}

/** The account after a relock: the same lock, the same Solana, the new date, and still nobody who can lift it. */
export function verifyRelockedAccount(view: LockView, expected: RelockedAccountExpectation): string[] {
  if (view.state === 'missing') return ['The network does not show the lock account.'];
  if (view.state !== 'initialized') return [`The account is not an unstaked lock (it is ${view.state}).`];
  const problems: string[] = [];
  if (view.unlockAt !== expected.unlockAt) {
    const at = (t: UnixSeconds) => `${formatUtc(t)} (unix ${t})`;
    problems.push(`The lock opens ${view.unlockAt === undefined ? 'at an unknown time' : at(view.unlockAt)}, not ${at(expected.unlockAt)}.`);
  }
  if (view.lockupEpoch !== 0n) problems.push(`The lockup also waits for epoch ${view.lockupEpoch}.`);
  if (!view.custodianIsNobody) problems.push(`The custodian is ${view.custodian}, not the published address nobody has a key for.`);
  if (view.withdrawer !== expected.withdrawer) problems.push(`The withdrawer is ${view.withdrawer}, not ${expected.withdrawer}.`);
  if (view.lamports < expected.lamports) problems.push(`The lock holds ${formatSol(view.lamports)} SOL, not ${formatSol(expected.lamports)} SOL.`);
  return problems;
}
