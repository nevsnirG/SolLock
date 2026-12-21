import { formatSol } from '@sollock/core';
import { type ReactNode, type RefObject, useEffect, useRef } from 'react';
import { BUSINESS, CLUSTER, explorerAddressUrl, explorerTxUrl, SITE_URL } from '../config.ts';
import { localTime, unlockLabel, unlockLabelLong, utcDayLabel } from '../lib/dates.ts';
import { shortAddress } from '../lib/draft.ts';
import { durationText } from '../lib/duration.ts';
import type { LockResult } from '../lib/lockFlow.ts';
import { fiatValue, type Price, priceNote } from '../lib/money.ts';
import { type LockedFacts, noteFactsFromLock, receiptFilename, receiptText, recoveryNote, recoveryNoteFilename } from '../lib/recovery.ts';
import { AddToCalendar } from './AddToCalendar.tsx';
import { useNow } from './hooks.ts';
import { ExternalLink } from './shared.tsx';
import { printPart, TextPanel } from './TextPanel.tsx';

/** `art` is the picture on the card, drawn by the page that holds the lock builder. */
export function Success({ result, price, art, onAnother }: { result: LockResult; price: Price | null; art?: ReactNode; onAnother: () => void }) {
  const { now } = useNow(60_000);
  const heading = useRef<HTMLHeadingElement>(null);
  const { plan } = result;
  const facts: LockedFacts = { ...result, cluster: CLUSTER };
  const feeValue = price && plan.fee > 0n ? `${fiatValue(plan.fee, price)} ${priceNote(price)}` : undefined;
  const receipt = receiptText(facts, BUSINESS, feeValue);

  useEffect(() => {
    heading.current?.focus();
    window.scrollTo(0, 0);
  }, []);

  return (
    <section className="done-screen" aria-labelledby="successTitle">
      <KeepCard facts={facts} art={art} heading={heading} />
      <p className="done-lede">
        {formatSol(plan.amount)} SOL is locked{plan.gift ? ` as a gift for ${shortAddress(plan.withdrawer)}` : ''}, and the network confirms it. It
        opens in {durationText(now, plan.unlockAt)}, on {localTime(plan.unlockAt)} your time.
      </p>

      <RecoveryNoteCard facts={facts} />
      <p className="remind-row">
        <AddToCalendar
          facts={{ lock: plan.lockAddress, unlockAt: plan.unlockAt, withdrawer: plan.withdrawer, role: plan.gift ? 'giver' : 'owner', cluster: CLUSTER }}
          google
        />
        <span>A reminder for the day it opens, kept in your own calendar.</span>
      </p>
      {plan.testLock && <p className="opens">Come back after {unlockLabel(plan.unlockAt)} and withdraw it on My locks, so you know how that works.</p>}

      <div className="done-actions">
        <a className="btn big cta" href="/my-locks">
          See it on My locks
        </a>
        <button type="button" className="btn big ghost" onClick={onAnother}>
          Make another lock
        </button>
      </div>

      <LockDetails result={result} />
      {receipt && (
        <details className="more">
          <summary>Receipt for the fee</summary>
          <TextPanel text={receipt} filename={receiptFilename(plan.lockAddress)} part="receipt" />
        </details>
      )}
    </section>
  );
}

/** The lock as something to keep: the picture, the date, the amount and where it is. The same card prints, with how to take it out. */
function KeepCard({ facts, art, heading }: { facts: LockedFacts; art?: ReactNode; heading: RefObject<HTMLHeadingElement | null> }) {
  const { plan } = facts;
  const owner = shortAddress(plan.withdrawer);
  const network = facts.cluster === 'mainnet' ? 'confirmed by the Solana network' : `confirmed on Solana ${facts.cluster}, a test network`;
  const kind = plan.gift ? 'A gift, ' : plan.testLock ? 'A test lock, ' : '';
  const seal = `${kind}${network}`;
  return (
    <>
      <div className="keep-card print-card">
        <div className="keep-art">{art}</div>
        <div className="keep-body">
          <p className="keep-seal">
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M5 12.5l4.5 4.5L19 7.5" />
            </svg>
            {seal.charAt(0).toUpperCase() + seal.slice(1)}
          </p>
          <h1 id="successTitle" tabIndex={-1} ref={heading}>
            Locked until {unlockLabel(plan.unlockAt)}
          </h1>
          <p className="keep-amount">{formatSol(plan.amount)} SOL</p>
          <dl className="keep-facts">
            <div>
              <dt>Opens</dt>
              <dd>{unlockLabelLong(plan.unlockAt)}</dd>
            </div>
            <div>
              <dt>Belongs to</dt>
              <dd>
                {plan.gift ? 'the wallet ' : 'your wallet, '}
                <span className="keep-owner">{owner}</span>
              </dd>
            </div>
            <div>
              <dt>Made</dt>
              <dd>{utcDayLabel(facts.lockedAt)}</dd>
            </div>
            <div className="wide">
              <dt>Lock address</dt>
              <dd className="addr">{plan.lockAddress}</dd>
            </div>
          </dl>
          <p className="keep-foot">The Solana network keeps this lock shut until that date. Nobody can open it early, SolLock included.</p>
          <div className="keep-how">
            <p>
              <strong>How to take it out, from {unlockLabel(plan.unlockAt)}</strong>
            </p>
            <ol>
              <li>Go to {SITE_URL.replace(/^https?:\/\//, '')}/my-locks.</li>
              <li>Connect the wallet {owner}.</li>
              <li>Click Withdraw.</li>
            </ol>
            <p>Nobody needs your wallet's recovery phrase for this. Never type it into a website and never give it to anyone.</p>
          </div>
        </div>
      </div>
      <p className="keep-print">
        <button type="button" className="btn ghost small" onClick={() => printPart('card')}>
          Print this card
        </button>
        <span>{plan.gift ? 'To hand over with the gift, together with the recovery note.' : 'To keep with your important papers.'}</span>
      </p>
    </>
  );
}

function RecoveryNoteCard({ facts }: { facts: LockedFacts }) {
  return (
    <div className="flow-card">
      <h2 className="card-title">Save your recovery note</h2>
      <p className="step-hint">It says where this lock is and how to take it out, even without SolLock. Keep it in a password manager or with your important papers.</p>
      <TextPanel text={recoveryNote(noteFactsFromLock(facts), SITE_URL)} filename={recoveryNoteFilename(facts.plan.lockAddress)} part="note" folded />
      {facts.plan.gift && <p className="opens">Send the recipient a copy too, so they can find their gift.</p>}
      <p className="help">Keep your wallet's recovery phrase somewhere else, offline.</p>
    </div>
  );
}

function LockDetails({ result: { plan, signature } }: { result: LockResult }) {
  return (
    <details className="more">
      <summary>Lock details</summary>
      <dl className="facts">
        <dt>Lock address</dt>
        <dd>
          <ExternalLink className="addr" href={explorerAddressUrl(plan.lockAddress)}>
            {plan.lockAddress}
          </ExternalLink>
        </dd>
        {plan.gift && (
          <>
            <dt>Goes to</dt>
            <dd>
              <span className="addr">{plan.withdrawer}</span>
            </dd>
          </>
        )}
        <dt>Transaction</dt>
        <dd>
          <ExternalLink className="addr" href={explorerTxUrl(signature)}>
            {signature}
          </ExternalLink>
        </dd>
      </dl>
    </details>
  );
}
