import { address } from '@solana/kit';
import { newYearsDayUnlockAt } from '@sollock/core';
import { describe, expect, it } from 'vitest';
import { type CalendarFacts, calendarFile, calendarFilename, calendarText, calendarTitle, googleCalendarUrl } from '../src/lib/calendar.ts';

const LOCK = address('J25CTTarrkbvpzX2W8yhmq85ybb9XFY2Ki33D1bdHD1c');
const WALLET = address('9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM');
const WRITTEN = BigInt(Date.UTC(2026, 11, 21, 19, 30) / 1000);
const SITE = 'https://sollock.io';

const facts = (overrides: Partial<CalendarFacts> = {}): CalendarFacts => ({ lock: LOCK, unlockAt: newYearsDayUnlockAt(2032), withdrawer: WALLET, role: 'owner', cluster: 'mainnet', ...overrides });

/** The file as a calendar app reads it: folded lines joined again. */
const unfolded = (file: string) => file.replace(/\r\n /g, '').split('\r\n');

describe('the calendar reminder', () => {
  it('is one event at the unlock moment, in UTC, with an alert at that moment', () => {
    const lines = unfolded(calendarFile(facts(), SITE, WRITTEN));
    expect(lines.slice(0, 2)).toEqual(['BEGIN:VCALENDAR', 'VERSION:2.0']);
    expect(lines).toContain('DTSTART:20320101T000000Z');
    expect(lines).toContain('DTEND:20320101T003000Z');
    expect(lines).toContain('DTSTAMP:20261221T193000Z');
    expect(lines).toContain('SUMMARY:SolLock: your Solana lock opens');
    expect(lines).toContain('TRIGGER:PT0M');
    expect(lines.filter((line) => line === 'BEGIN:VEVENT')).toHaveLength(1);
    expect(lines.slice(-3)).toEqual(['END:VEVENT', 'END:VCALENDAR', '']);
  });

  it('says where to go and which wallet, and warns about links and the recovery phrase', () => {
    const text = calendarText(facts(), SITE);
    expect(text).toContain('the wallet 9WzD…AWWM can take the Solana out of the lock, or lock it again');
    expect(text).toContain('go to sollock.io/my-locks, connect that wallet and choose Withdraw or Lock again');
    expect(text).toContain('Type the address yourself rather than following a link');
    expect(text).toContain("Nobody needs the wallet's recovery phrase for this: never type it into a website.");
    expect(text).toContain('The lock opens with or without SolLock.');
  });

  it('keeps the amount and the full addresses out', () => {
    const file = calendarFile(facts(), SITE, WRITTEN);
    expect(file).not.toContain(LOCK);
    expect(file).not.toContain(WALLET);
    expect(file).not.toMatch(/\d SOL\b/);
    expect(unfolded(file)).toContain('UID:sollock-J25CTTar-1956528000@sollock.io');
  });

  it('speaks to the giver of a gift, and to someone who only looked the lock up', () => {
    expect(calendarTitle({ role: 'giver', cluster: 'mainnet' })).toBe('SolLock: the Solana lock you gave opens');
    expect(calendarTitle({ role: 'other', cluster: 'mainnet' })).toBe('SolLock: a Solana lock opens');
    const text = calendarText(facts({ role: 'giver' }), SITE);
    expect(text).toContain('the wallet 9WzD…AWWM can take the Solana out of the lock. Only that wallet can.');
    expect(text).not.toContain('Lock again');
  });

  it('marks a lock on the test network', () => {
    expect(calendarTitle({ role: 'owner', cluster: 'devnet' })).toBe('SolLock: your Solana lock opens (devnet test)');
    expect(calendarText(facts({ cluster: 'devnet' }), SITE)).toContain('This lock is on Solana devnet, a test network.');
  });

  it('follows the file format: CRLF lines of at most 75 bytes, with commas and line breaks escaped', () => {
    const file = calendarFile(facts(), SITE, WRITTEN);
    expect(file.replace(/\r\n/g, '')).not.toMatch(/[\r\n]/);
    for (const line of file.split('\r\n')) expect(new TextEncoder().encode(line).length, line).toBeLessThanOrEqual(75);
    const description = unfolded(file).find((line) => line.startsWith('DESCRIPTION:From'));
    expect(description).toContain('out of the lock\\, or lock it again.\\n\\nHow: go to');
    expect(description).toContain('recovery phrase for this: never type');
    expect(description?.replace(/\\n/g, '\n').replace(/\\,/g, ',').replace(/\\;/g, ';')).toBe(`DESCRIPTION:${calendarText(facts(), SITE)}`);
  });

  it('is named after the day it opens', () => {
    expect(calendarFilename(newYearsDayUnlockAt(2032))).toBe('sollock-opens-2032-01-01.ics');
  });

  it('opens the same event in Google Calendar', () => {
    const url = new URL(googleCalendarUrl(facts(), SITE));
    expect(url.origin + url.pathname).toBe('https://calendar.google.com/calendar/render');
    expect(url.searchParams.get('action')).toBe('TEMPLATE');
    expect(url.searchParams.get('text')).toBe('SolLock: your Solana lock opens');
    expect(url.searchParams.get('dates')).toBe('20320101T000000Z/20320101T003000Z');
    expect(url.searchParams.get('details')).toBe(calendarText(facts(), SITE));
    expect(url.href).not.toContain(LOCK);
    expect(url.href).not.toContain(WALLET);
  });
});
