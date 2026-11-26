import { CUSTODIAN_ADDRESS } from '@sollock/core';
import { isOffCurveAddress } from '@solana/kit';
import { describe, expect, it } from 'vitest';
import { clusterFrom, explorerAddressUrl, feeAddressFor, isLive, liveOffer, PROMOS, type Promo, promoToBuild } from '../src/config.ts';

describe('site config', () => {
  it('builds for devnet unless told otherwise, and refuses unknown clusters', () => {
    expect(clusterFrom(undefined)).toBe('devnet');
    expect(clusterFrom('mainnet')).toBe('mainnet');
    expect(() => clusterFrom('mainnet-beta')).toThrow(/devnet" or "mainnet/);
  });

  it("pays mainnet fees to our wallet, which can sign, and never to the custodian", () => {
    expect(feeAddressFor('mainnet')).toBe('77xiaSmtDYTQXhWoEFbKa232CXrws7SHrDhXuAWZa4HS');
    for (const cluster of ['devnet', 'mainnet'] as const) {
      expect(isOffCurveAddress(feeAddressFor(cluster)), cluster).toBe(false);
      expect(feeAddressFor(cluster)).not.toBe(CUSTODIAN_ADDRESS);
    }
  });

  it('shows an exchange offer until the day it stops', () => {
    const exchange = { name: 'X', url: 'https://x.example', offer: { text: 'A bonus', endsOn: '2027-01-01' } };
    expect(liveOffer(exchange, new Date('2026-12-31T23:59:59Z'))).toBe('A bonus');
    expect(liveOffer(exchange, new Date('2027-01-01T00:00:00Z'))).toBeNull();
    expect(liveOffer({ ...exchange, offer: { text: 'For now' } }, new Date('2040-01-01'))).toBe('For now');
    expect(liveOffer({ name: 'Y', url: 'https://y.example' }, new Date())).toBeNull();
  });

  it('shows a seasonal promo from its first day until the day it stops, in UTC', () => {
    const promo: Promo = { href: '/learn/x', label: 'X', text: 'About x.', startsOn: '2026-11-20', endsOn: '2026-12-26' };
    expect(isLive(promo, new Date('2026-11-19T23:59:59Z'))).toBe(false);
    expect(isLive(promo, new Date('2026-11-20T00:00:00Z'))).toBe(true);
    expect(isLive(promo, new Date('2026-12-25T23:59:59Z'))).toBe(true);
    expect(isLive(promo, new Date('2026-12-26T00:00:00Z'))).toBe(false);
  });

  it('builds the live promo into the page, or the next one so the page can show it on its day, and never one that is over', () => {
    const early: Promo = { href: '/a', label: 'A', text: 'A.', startsOn: '2026-11-20', endsOn: '2026-12-26' };
    const later: Promo = { href: '/b', label: 'B', text: 'B.', startsOn: '2027-02-01', endsOn: '2027-02-15' };
    expect(promoToBuild(new Date('2026-12-01'), [later, early])).toBe(early);
    expect(promoToBuild(new Date('2026-11-01'), [later, early])).toBe(early);
    expect(promoToBuild(new Date('2027-01-10'), [later, early])).toBe(later);
    expect(promoToBuild(new Date('2027-03-01'), [later, early])).toBeNull();
  });

  it('points every promo at a page on this site, with dates that make sense', () => {
    for (const promo of PROMOS) {
      expect(promo.href).toMatch(/^\/[a-z0-9/-]+$/);
      expect(Date.parse(promo.startsOn)).toBeLessThan(Date.parse(promo.endsOn));
    }
  });

  it('links devnet addresses to the devnet explorer', () => {
    expect(explorerAddressUrl('abc', 'devnet')).toBe('https://explorer.solana.com/address/abc?cluster=devnet');
    expect(explorerAddressUrl('abc', 'mainnet')).toBe('https://explorer.solana.com/address/abc');
  });
});
