import { type Address, createNoopSigner, type Signature, type TransactionSendingSigner } from '@solana/kit';
import {
  clockSkewProblem,
  type DecodedInstruction,
  decodeInstruction,
  fetchChainTime,
  fetchLock,
  formatSol,
  isLongLock,
  isTestLock,
  lockFee,
  LockRequestError,
  type LockView,
  nowSeconds,
  planRelock,
  type RelockPlan,
  type RelockRequest,
  relockTransactionMessage,
  roundTripMessage,
  type UnixSeconds,
  unlockTimeProblem,
  vatShare,
  verifyRelockedAccount,
  verifyRelockMessage,
} from '@sollock/core';
import { BASE_NETWORK_FEE } from './costs.ts';
import type { Draft } from './draft.ts';
import { computeUnitLimit, FlowError, type PollOptions, sleep, TestRunError, testRun, waitForConfirmation } from './signing.ts';
import type { SiteRpc } from './siteRpc.ts';
import { type UnlockChoice, unlockAtFor } from './unlockDate.ts';

/**
 * The lock builder's draft for a lock that already exists: the amount is what is in it, it stays with its owner,
 * and only the date is new. The fee follows from the amount and the date exactly as for a new lock.
 */
export function draftRelock(view: LockView, choice: UnlockChoice, now: UnixSeconds): Draft {
  const amount = view.lockedAmount;
  const unlockAt = unlockAtFor(choice, now);
  const unlockProblem = unlockAt === null ? 'Pick a date.' : unlockTimeProblem(unlockAt, now);
  const testLock = unlockAt !== null && isTestLock(amount, unlockAt, now);
  const fee = amount > 0n ? lockFee(amount, testLock) : 0n;
  return {
    amount,
    amountProblem: null,
    unlockAt: unlockProblem ? null : unlockAt,
    unlockProblem,
    longLock: unlockAt !== null && !unlockProblem && isLongLock(unlockAt, now),
    gift: false,
    recipient: null,
    giftProblem: null,
    testLock,
    fee,
    vat: vatShare(fee),
    problems: unlockProblem ? [unlockProblem] : [],
  };
}

/** What leaves the wallet: the lock itself is not touched, so only the two fees. */
export const relockOutflow = (fee: bigint) => fee + BASE_NETWORK_FEE;

export interface RelockPreview {
  plan: RelockPlan;
  instructions: DecodedInstruction[];
}

/** The transaction as it will be built, for the page to show before anything is asked of the wallet. */
export function previewRelock(view: LockView, unlockAt: UnixSeconds, ctx: { wallet: Address; feeAddress: Address; now: UnixSeconds }): RelockPreview | null {
  try {
    const plan = planRelock({ wallet: createNoopSigner(ctx.wallet), view, unlockAt, feeAddress: ctx.feeAddress, now: ctx.now });
    return { plan, instructions: plan.instructions.map((ix) => decodeInstruction(ix, { feeAddress: ctx.feeAddress, wallet: ctx.wallet })) };
  } catch (error) {
    if (error instanceof LockRequestError) return null;
    throw error;
  }
}

export interface PreparedRelock {
  plan: RelockPlan;
  message: ReturnType<typeof relockTransactionMessage>;
  instructions: DecodedInstruction[];
  lastValidBlockHeight: bigint;
}

export interface RelockResult {
  plan: RelockPlan;
  signature: Signature;
  lockedAt: UnixSeconds;
  after: LockView;
}

interface PrepareContext {
  rpc: SiteRpc;
  signer: TransactionSendingSigner;
  feeAddress: Address;
  now: UnixSeconds;
  /** What the page showed before the click: the relock stops when the network now says otherwise. */
  shown?: { amount: bigint; fee: bigint } | undefined;
  /** How far `now` may be from the network's clock; the default is the core's half hour. */
  clockTolerance?: UnixSeconds | undefined;
}

export async function prepareRelock(lock: Address, unlockAt: UnixSeconds, ctx: PrepareContext): Promise<PreparedRelock> {
  const { rpc, signer } = ctx;
  const [view, balance, chainNow] = await Promise.all([
    fetchLock(rpc, lock),
    rpc.getBalance(signer.address, { commitment: 'confirmed' }).send(),
    fetchChainTime(rpc).catch(() => {
      throw new FlowError("We couldn't read the network's clock, so nothing was sent. Try again.");
    }),
  ]);
  // The new unlock time is worked out from the device clock, so a wrong one stops the relock.
  const skew = clockSkewProblem(chainNow, ctx.now, ctx.clockTolerance);
  if (skew) throw new FlowError(skew);

  const request: RelockRequest = { wallet: signer, view, unlockAt, feeAddress: ctx.feeAddress, now: ctx.now };
  const trialPlan = asFlowError(() => planRelock(request));
  assertUnchanged(trialPlan, ctx.shown);
  assertCanAfford(trialPlan, balance.value);

  const { value: lifetime } = await rpc.getLatestBlockhash({ commitment: 'confirmed' }).send();
  const simulation = await simulateRelock(rpc, relockTransactionMessage(trialPlan, lifetime));
  const plan = asFlowError(() => planRelock({ ...request, computeUnitLimit: computeUnitLimit(simulation.unitsConsumed) }));
  const message = relockTransactionMessage(plan, lifetime);
  return { plan, message, instructions: verifiedInstructions(message, plan, ctx.feeAddress), lastValidBlockHeight: lifetime.lastValidBlockHeight };
}

function assertUnchanged(plan: RelockPlan, shown: PrepareContext['shown']) {
  if (!shown || (plan.amount === shown.amount && plan.fee === shown.fee)) return;
  throw new FlowError(
    `The lock changed since the preview: it now holds ${formatSol(plan.amount)} SOL and the fee is ${formatSol(plan.fee)} SOL. Check it and confirm again.`,
  );
}

function assertCanAfford(plan: RelockPlan, balance: bigint) {
  const needed = relockOutflow(plan.fee);
  if (balance >= needed) return;
  throw new FlowError(
    `Your wallet has ${formatSol(balance)} SOL. Locking again costs ${formatSol(needed)} SOL in fees, paid from the wallet and not from the lock. Add some Solana to the wallet first.`,
  );
}

async function simulateRelock(rpc: SiteRpc, message: Parameters<typeof testRun>[1]) {
  try {
    return await testRun(rpc, message, 'this lock');
  } catch (error) {
    if (error instanceof TestRunError && isMissingSignature(error.networkError)) {
      throw new FlowError("The network's clock has not reached the unlock time yet. It can run a little behind; try again in a few minutes.", error.logs);
    }
    throw error;
  }
}

/** While a lockup is in force only its custodian may change it, so the network reports the wallet's signature as the wrong one. */
function isMissingSignature(networkError: unknown): boolean {
  const failure = (networkError as { InstructionError?: [unknown, unknown] } | null)?.InstructionError?.[1];
  return failure === 'MissingRequiredSignature';
}

/** Verifies and decodes the compiled bytes, not the plan, so the page shows exactly what the wallet signs. */
function verifiedInstructions(message: PreparedRelock['message'], plan: RelockPlan, feeAddress: Address): DecodedInstruction[] {
  const compiled = roundTripMessage(message);
  const problems = verifyRelockMessage(compiled, plan.expectation);
  if (problems.length > 0) throw new FlowError(`The transaction failed our own check, so nothing was sent. ${problems.join(' ')}`);
  const instructions = compiled.instructions.map((ix) => decodeInstruction(ix, { feeAddress, wallet: plan.wallet }));
  if (instructions.some((ix) => ix.unknown)) throw new FlowError('The transaction contains something we do not recognise, so nothing was sent.');
  return instructions;
}

function asFlowError<T>(work: () => T): T {
  try {
    return work();
  } catch (error) {
    if (error instanceof LockRequestError) throw new FlowError(error.message);
    throw error;
  }
}

const READ_BACK_TRIES = 4;

/** The lock with its new date, checked against what was built; null while the network still shows the old date. */
async function readBackRelock(rpc: SiteRpc, plan: RelockPlan): Promise<LockView | null> {
  const view = await fetchLock(rpc, plan.lockAddress);
  if (view.unlockAt !== plan.unlockAt) return null;
  const problems = verifyRelockedAccount(view, { withdrawer: plan.wallet, unlockAt: plan.unlockAt, lamports: plan.lamports });
  if (problems.length > 0) throw new FlowError(`The lock on the network is not what we built. ${problems.join(' ')}`);
  return view;
}

/** The lock account has the last word: a transaction that looked expired but landed still counts. */
export async function finishRelock(rpc: SiteRpc, prepared: PreparedRelock, signature: Signature, options: PollOptions = {}): Promise<RelockResult> {
  const outcome = await waitForConfirmation(rpc, signature, prepared.lastValidBlockHeight, options);
  const { tries = outcome === 'confirmed' ? READ_BACK_TRIES : 1, intervalMs = 1_500, wait = sleep } = options;
  for (let attempt = 0; attempt < tries; attempt++) {
    if (attempt > 0) await wait(intervalMs);
    const after = await readBackRelock(rpc, prepared.plan);
    if (after) return { plan: prepared.plan, signature, lockedAt: nowSeconds(), after };
  }
  throw new FlowError(
    outcome === 'expired'
      ? 'The transaction expired before the network accepted it. Nothing changed and nothing left your wallet. Try again.'
      : 'The network confirmed the transaction, but the lock still shows its old date. Reload in a minute.',
  );
}

export async function relockLanded(rpc: SiteRpc, prepared: PreparedRelock): Promise<boolean> {
  return (await fetchLock(rpc, prepared.plan.lockAddress)).unlockAt === prepared.plan.unlockAt;
}
