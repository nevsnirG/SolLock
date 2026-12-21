import type { Address } from '@solana/kit';
import type { UnixSeconds } from '@sollock/core';
import type { Cluster } from '../config.ts';
import { shortAddress } from './draft.ts';
import { dateInputValue } from './unlockDate.ts';

/** Whose calendar the reminder is for: the wallet that can withdraw, the one who gave the lock away, or someone looking it up. */
export type CalendarRole = 'owner' | 'giver' | 'other';

/**
 * A reminder for the day a lock opens, made in the browser for the visitor's own calendar. SolLock keeps no email
 * addresses, so it cannot send one. The amount and the full addresses stay out of it: a calendar is often shared or synced.
 */
export interface CalendarFacts {
  lock: Address;
  unlockAt: UnixSeconds;
  withdrawer: Address;
  role: CalendarRole;
  cluster: Cluster;
}

const EVENT_MINUTES = 30n;

export function calendarTitle({ role, cluster }: Pick<CalendarFacts, 'role' | 'cluster'>): string {
  const what = role === 'owner' ? 'your Solana lock opens' : role === 'giver' ? 'the Solana lock you gave opens' : 'a Solana lock opens';
  return `SolLock: ${what}${cluster === 'devnet' ? ' (devnet test)' : ''}`;
}

export function calendarText(facts: CalendarFacts, siteUrl: string): string {
  const host = siteUrl.replace(/^https?:\/\//, '');
  const wallet = shortAddress(facts.withdrawer);
  const owner = facts.role === 'owner';
  return [
    owner
      ? `From this moment the wallet ${wallet} can take the Solana out of the lock, or lock it again.`
      : `From this moment the wallet ${wallet} can take the Solana out of the lock. Only that wallet can.`,
    `How: go to ${host}/my-locks, connect that wallet and choose Withdraw${owner ? ' or Lock again' : ''}.`,
    "Type the address yourself rather than following a link from an email or a message. Nobody needs the wallet's recovery phrase for this: never type it into a website.",
    'The lock opens with or without SolLock. The recovery note says how to take it out with other tools.',
    ...(facts.cluster === 'devnet' ? ['This lock is on Solana devnet, a test network.'] : []),
  ].join('\n\n');
}

/** "20320101T000000Z": the moment in UTC, so every calendar shows it in its own time zone. */
function utcStamp(at: UnixSeconds): string {
  return new Date(Number(at) * 1000).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
}

function escapeText(text: string): string {
  return text.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
}

const utf8 = new TextEncoder();

/** iCalendar allows 75 bytes a line; longer ones continue on the next line after a space. */
function fold(line: string): string {
  const parts: string[] = [];
  let current = '';
  let size = 0;
  for (const char of line) {
    const bytes = utf8.encode(char).length;
    // A continuation line starts with a space, which counts towards its 75 bytes.
    if (size + bytes > (parts.length === 0 ? 75 : 74)) {
      parts.push(current);
      current = '';
      size = 0;
    }
    current += char;
    size += bytes;
  }
  parts.push(current);
  return parts.join('\r\n ');
}

/** An .ics file with one event at the unlock time and an alert at that moment. */
export function calendarFile(facts: CalendarFacts, siteUrl: string, writtenAt: UnixSeconds): string {
  const host = siteUrl.replace(/^https?:\/\//, '');
  const title = escapeText(calendarTitle(facts));
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//SolLock//Lock reminder//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:sollock-${facts.lock.slice(0, 8)}-${facts.unlockAt}@${host}`,
    `DTSTAMP:${utcStamp(writtenAt)}`,
    `DTSTART:${utcStamp(facts.unlockAt)}`,
    `DTEND:${utcStamp(facts.unlockAt + EVENT_MINUTES * 60n)}`,
    `SUMMARY:${title}`,
    `DESCRIPTION:${escapeText(calendarText(facts, siteUrl))}`,
    'TRANSP:TRANSPARENT',
    'BEGIN:VALARM',
    'ACTION:DISPLAY',
    `DESCRIPTION:${title}`,
    'TRIGGER:PT0M',
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
  ];
  return `${lines.map(fold).join('\r\n')}\r\n`;
}

export const calendarFilename = (unlockAt: UnixSeconds) => `sollock-opens-${dateInputValue(unlockAt)}.ics`;

/** The same event as a link that opens Google Calendar's own "new event" form, filled in. */
export function googleCalendarUrl(facts: CalendarFacts, siteUrl: string): string {
  const query = new URLSearchParams({
    action: 'TEMPLATE',
    text: calendarTitle(facts),
    dates: `${utcStamp(facts.unlockAt)}/${utcStamp(facts.unlockAt + EVENT_MINUTES * 60n)}`,
    details: calendarText(facts, siteUrl),
  });
  return `https://calendar.google.com/calendar/render?${query}`;
}
