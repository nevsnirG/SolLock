import type { Signature } from '@solana/kit';
import { describe, expect, it, vi } from 'vitest';
import { NoWalletAppError } from '../src/lib/mobile.ts';
import { customErrorCode, runSigning, type SigningPhase, type SigningSteps, waitForConfirmation } from '../src/lib/signing.ts';
import type { SiteRpc } from '../src/lib/siteRpc.ts';

const noWait = { wait: async () => {} };

function steps(send: () => Promise<never>, landed = vi.fn(async () => false)): SigningSteps<string, string> & { landed: typeof landed } {
  return { prepare: async () => 'prepared', send, finish: async () => 'done', landed, landedMessage: 'It landed anyway.' };
}

describe('running a signing', () => {
  it('says to tap again when the phone never opened the wallet app, without looking for a transaction', async () => {
    const phases: SigningPhase[] = [];
    const run = steps(async () => {
      throw new NoWalletAppError();
    });

    const outcome = await runSigning(run, (phase) => phases.push(phase), noWait);

    expect(outcome).toEqual({ kind: 'failed' });
    expect(run.landed).not.toHaveBeenCalled();
    expect(phases.map((phase) => phase.kind)).toEqual(['preparing', 'wallet', 'error']);
    expect(phases.at(-1)).toMatchObject({ message: expect.stringMatching(/did not open the wallet app in time\. Nothing was sent/) });
  });

  it('reads a refusal in the wallet app as a no, once it is sure nothing landed', async () => {
    const phases: SigningPhase[] = [];
    const run = steps(async () => {
      throw new Error('Declined in the wallet app.');
    });

    const outcome = await runSigning(run, (phase) => phases.push(phase), noWait);

    expect(outcome).toEqual({ kind: 'failed' });
    expect(run.landed).toHaveBeenCalledTimes(3);
    expect(phases.map((phase) => phase.kind)).toEqual(['preparing', 'wallet', 'checking', 'error']);
    expect(phases.at(-1)).toMatchObject({ message: 'You said no in your wallet. Nothing was sent.' });
  });
});

describe('reading a network error', () => {
  it("finds a program's own error number, as a number or a bigint, and nothing in any other error", () => {
    expect(customErrorCode({ InstructionError: [2, { Custom: 16 }] })).toBe(16);
    expect(customErrorCode({ InstructionError: [0, { Custom: 1n }] })).toBe(1);
    expect(customErrorCode({ InstructionError: [0, 'MissingRequiredSignature'] })).toBeNull();
    expect(customErrorCode('BlockhashNotFound')).toBeNull();
    expect(customErrorCode(null)).toBeNull();
  });

  it('explains a transaction that reached the network while it was paying out staking rewards', async () => {
    const status = { slot: 1n, confirmations: null, err: { InstructionError: [2, { Custom: 16 }] }, confirmationStatus: 'confirmed' };
    const rpc = { getSignatureStatuses: () => ({ send: async () => ({ value: [status] }) }) } as unknown as SiteRpc;
    await expect(waitForConfirmation(rpc, 'signature' as Signature, 1_000n, noWait)).rejects.toThrow(
      /^The network rejected the transaction\. The network is paying out staking rewards.* Try again in a few minutes\.$/,
    );
  });
});
