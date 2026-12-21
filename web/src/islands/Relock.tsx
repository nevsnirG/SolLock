import { FEE_BASIS_POINTS, feeRule, formatSol, type LockView, lockViewAt, nowSeconds, relockProblem, type UnixSeconds } from '@sollock/core';
import { useEffect, useMemo, useRef, useState } from 'react';
import { FEE_ADDRESS } from '../config.ts';
import { signBlockers, termsKey } from '../lib/confirm.ts';
import { BASE_NETWORK_FEE } from '../lib/costs.ts';
import { localTime, unlockLabel } from '../lib/dates.ts';
import { type Draft, EMPTY_INPUT } from '../lib/draft.ts';
import { fiatValue, type Price, priceNote } from '../lib/money.ts';
import type { LockRow } from '../lib/myLocks.ts';
import { draftRelock, finishRelock, type PreparedRelock, prepareRelock, previewRelock, relockLanded, relockOutflow, type RelockResult } from '../lib/relockFlow.ts';
import { isBusy, runSigning, type SigningPhase, signAndSend } from '../lib/signing.ts';
import { assertServerCluster, siteRpc } from '../lib/siteRpc.ts';
import type { Step } from '../lib/steps.ts';
import { DEFAULT_CHOICE, type UnlockChoice } from '../lib/unlockDate.ts';
import { SafeguardChecks, SignButton, SignHint, SummaryRow, TransactionDetails } from './ConfirmStep.tsx';
import { DateStep } from './DateStep.tsx';
import { useConfirmations, useCurrency, useNow, usePrice } from './hooks.ts';
import { ErrorNote } from './shared.tsx';
import { StepNav, StepProgress } from './StepNavigation.tsx';
import type { SiteWallet } from './wallet.tsx';

const STEPS: readonly Step[] = ['date', 'confirm'];
type RelockStep = 'date' | 'confirm';

interface RelockProps {
  row: LockRow;
  wallet: SiteWallet;
  /** Back to the list, with nothing changed. */
  onCancel: () => void;
  /** The lock has its new date. `feeValue` is the fee in the visitor's currency, for the receipt. */
  onDone: (result: RelockResult, feeValue: string | undefined) => void;
  /** The wallet reported a problem but the new date is on the network: the list must be read again. */
  onLanded: () => void;
}

/** A new date for a lock that has opened: the lock builder's date step and its safeguards, for Solana that stays where it is. */
export function Relock({ row, wallet, onCancel, onDone, onLanded }: RelockProps) {
  const { now, refresh: refreshNow } = useNow();
  const [currency] = useCurrency();
  const price = usePrice(currency);
  const [choice, setChoice] = useState<UnlockChoice>(DEFAULT_CHOICE);
  const [step, setStep] = useState<RelockStep>('date');
  const view = lockViewAt(row.view, now);
  const draft = useMemo(() => draftRelock(row.view, choice, now), [row.view, choice, now]);
  const { confirmations, updateConfirmations, resetConfirmations } = useConfirmations(termsKey(draft));
  const signing = useRelockSigning({ view, wallet, choice, draft, price, confirmed: signBlockers(draft, confirmations).length === 0, resetConfirmations, onTimeMoved: refreshNow, onDone, onLanded });
  const busy = isBusy(signing.phase);
  const flowRef = useFocusOnStep(step);

  const problem = relockProblem(view, wallet.address);
  if (problem) {
    return (
      <div className="flow relock" ref={flowRef}>
        <div className="flow-card">
          <h2 className="step-q" tabIndex={-1}>
            Lock it again
          </h2>
          <ErrorNote message={problem} />
        </div>
        <StepNav onBack={onCancel} onContinue={null} canContinue={false} problem={null} busy={false} />
      </div>
    );
  }

  const pickChoice = (next: UnlockChoice) => {
    setChoice(next);
    signing.clearError();
  };
  return (
    <div className="flow relock" ref={flowRef}>
      <StepProgress steps={STEPS} current={step} onGo={(target) => setStep(target as RelockStep)} disabled={busy} />
      <div className="flow-card">
        {step === 'date' ? (
          <>
            <p className="relock-what">
              Lock again: <b>{formatSol(view.lockedAmount)} SOL</b>
              {view.unlockAt !== undefined && <>, open since {unlockLabel(view.unlockAt)}</>}. It stays in the same lock.
            </p>
            <DateStep input={{ ...EMPTY_INPUT, choice }} draft={draft} now={now} onChange={(next) => next.choice && pickChoice(next.choice)} />
          </>
        ) : (
          <RelockConfirm
            view={view}
            draft={draft}
            price={price}
            wallet={wallet}
            phase={signing.phase}
            confirmations={confirmations}
            onConfirmations={updateConfirmations}
            onEditDate={busy ? null : () => setStep('date')}
            onSign={() => void signing.sign()}
            now={now}
          />
        )}
      </div>
      <StepNav
        onBack={step === 'confirm' ? () => setStep('date') : onCancel}
        onContinue={step === 'date' ? () => setStep('confirm') : null}
        canContinue={draft.unlockProblem === null}
        problem={null}
        busy={busy}
      />
    </div>
  );
}

/** Each step starts at its question, as in the lock builder: scrolled into view and focused for screen readers. */
function useFocusOnStep(step: RelockStep) {
  const flowRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    flowRef.current?.scrollIntoView({ block: 'start' });
    flowRef.current?.querySelector<HTMLElement>('.step-q')?.focus({ preventScroll: true });
  }, [step]);
  return flowRef;
}

interface RelockConfirmProps {
  view: LockView;
  draft: Draft;
  price: Price | null;
  wallet: SiteWallet;
  phase: SigningPhase;
  confirmations: ReturnType<typeof useConfirmations>['confirmations'];
  onConfirmations: ReturnType<typeof useConfirmations>['updateConfirmations'];
  onEditDate: (() => void) | null;
  onSign: () => void;
  now: UnixSeconds;
}

function RelockConfirm({ view, draft, price, wallet, phase, confirmations, onConfirmations, onEditDate, onSign, now }: RelockConfirmProps) {
  const busy = isBusy(phase);
  const blocked = signBlockers(draft, confirmations).length > 0;
  const preview = useMemo(
    () => (draft.unlockAt !== null && wallet.address ? previewRelock(view, draft.unlockAt, { wallet: wallet.address, feeAddress: FEE_ADDRESS, now }) : null),
    [view, draft.unlockAt, wallet.address, now],
  );
  const submit = () => {
    if (!blocked && !busy && !wallet.signerProblem) onSign();
  };
  return (
    <>
      <h2 className="step-q" tabIndex={-1}>
        Check and lock again
      </h2>
      <RelockSummary draft={draft} price={price} onEditDate={onEditDate} />
      <RelockCosts draft={draft} price={price} />
      {preview && <TransactionDetails preview={preview} />}
      <form
        className="safeguards"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <SafeguardChecks draft={draft} confirmations={confirmations} onChange={onConfirmations} disabled={busy} again />
        <SignButton wallet={wallet} busy={busy} blocked={blocked} />
        <div className="why-disabled" id="whyDisabled" aria-live="polite">
          <SignHint wallet={wallet} phase={phase} blocked={blocked} problem={draft.problems[0]} />
        </div>
      </form>
    </>
  );
}

function RelockSummary({ draft, price, onEditDate }: { draft: Draft; price: Price | null; onEditDate: (() => void) | null }) {
  const amount = draft.amount ?? 0n;
  const fiat = (lamports: bigint) => (price ? <small>{fiatValue(lamports, price)}</small> : null);
  const total = relockOutflow(draft.fee);
  return (
    <dl className="recap">
      <SummaryRow term={draft.testLock ? 'Free test lock, again' : 'You lock again'} value={`${formatSol(amount)} SOL`} note={fiat(amount)} />
      <SummaryRow
        term="Until"
        value={draft.unlockAt === null ? '…' : unlockLabel(draft.unlockAt)}
        note={draft.unlockAt !== null && <small>{localTime(draft.unlockAt)} your time</small>}
        onChange={onEditDate}
      />
      <SummaryRow term="It stays in" value="The same lock, yours" note={<small>Nothing moves in or out of it</small>} />
      <SummaryRow term="Our fee" value={draft.testLock ? 'Free' : `${formatSol(draft.fee)} SOL`} note={draft.testLock ? null : fiat(draft.fee)} />
      <div className="total">
        <dt>Leaves your wallet</dt>
        <dd>
          <b>≈ {formatSol(total)} SOL</b>
          {fiat(total)}
        </dd>
      </div>
    </dl>
  );
}

function relockFeeDescription(draft: Draft): string {
  if (draft.amount === null || draft.testLock) return 'Free for a test lock';
  const basis = feeRule(draft.amount, draft.testLock) === 'minimum' ? 'The minimum fee' : `${Number(FEE_BASIS_POINTS) / 100}% of the amount`;
  return `${basis}, as for a new lock, VAT included (${formatSol(draft.vat)} SOL)`;
}

function RelockCosts({ draft, price }: { draft: Draft; price: Price | null }) {
  return (
    <details className="more">
      <summary>What's in the total</summary>
      <table className="ledger">
        <tbody>
          <tr>
            <td>
              Our fee
              <small>{relockFeeDescription(draft)}</small>
            </td>
            <td>{formatSol(draft.fee)} SOL</td>
          </tr>
          <tr>
            <td>
              Network fee
              <small>To Solana's validators</small>
            </td>
            <td>≈ {formatSol(BASE_NETWORK_FEE)} SOL</td>
          </tr>
        </tbody>
      </table>
      <p className="help">Both are paid from your wallet. The Solana in the lock and its rent deposit stay where they are.</p>
      {price && (
        <p className="help">
          Values in {price.currency} {priceNote(price)}
        </p>
      )}
    </details>
  );
}

interface RelockSigningInput {
  view: LockView;
  wallet: SiteWallet;
  choice: UnlockChoice;
  draft: Draft;
  price: Price | null;
  /** Every box ticked and LOCK typed. */
  confirmed: boolean;
  resetConfirmations: () => void;
  onTimeMoved: () => void;
  onDone: RelockProps['onDone'];
  onLanded: () => void;
}

const IDLE: SigningPhase = { kind: 'idle' };
const TIME_MOVED = 'The time moved on while you were confirming, so the unlock time changed. Check it and confirm again.';

function useRelockSigning({ view, wallet, choice, draft, price, confirmed, resetConfirmations, onTimeMoved, onDone, onLanded }: RelockSigningInput) {
  const [phase, setPhase] = useState<SigningPhase>(IDLE);

  const sign = async () => {
    const signer = wallet.signer;
    if (!signer || isBusy(phase) || !confirmed) return;
    const fresh = draftRelock(view, choice, nowSeconds());
    if (fresh.unlockAt === null || termsKey(fresh) !== termsKey(draft)) {
      onTimeMoved();
      setPhase({ kind: 'error', message: TIME_MOVED });
      return;
    }
    const unlockAt = fresh.unlockAt;
    const rpc = siteRpc();
    const outcome = await runSigning<PreparedRelock, RelockResult>(
      {
        prepare: async () => {
          await assertServerCluster();
          return prepareRelock(view.address, unlockAt, { rpc, signer, feeAddress: FEE_ADDRESS, now: nowSeconds(), shown: { amount: view.lockedAmount, fee: fresh.fee } });
        },
        send: (prepared) => signAndSend(prepared.message),
        finish: (prepared, signature) => finishRelock(rpc, prepared, signature),
        landed: (prepared) => relockLanded(rpc, prepared),
        landedMessage: 'Your wallet reported a problem, but the new date is on the network. Go back to My locks to see it.',
      },
      setPhase,
    );
    // Safeguards are redone after every attempt, so a second relock is never one click away.
    resetConfirmations();
    if (outcome.kind === 'done') {
      const { fee } = outcome.result.plan;
      onDone(outcome.result, price && fee > 0n ? `${fiatValue(fee, price)} ${priceNote(price)}` : undefined);
    }
    if (outcome.kind === 'landed') onLanded();
  };

  return { phase, sign, clearError: () => setPhase((current) => (current.kind === 'error' ? IDLE : current)) };
}
