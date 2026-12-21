import { nowSeconds } from '@sollock/core';
import { SITE_URL } from '../config.ts';
import { type CalendarFacts, calendarFile, calendarFilename, googleCalendarUrl } from '../lib/calendar.ts';
import { downloadText } from '../lib/download.ts';
import { ExternalLink } from './shared.tsx';

/**
 * A reminder for the day a lock opens, in the visitor's own calendar: a file every calendar app reads and,
 * with `google`, a link to Google Calendar's own form. Both are made in the browser.
 */
export function AddToCalendar({ facts, google = false }: { facts: CalendarFacts; google?: boolean }) {
  const save = () => downloadText(calendarFile(facts, SITE_URL, nowSeconds()), calendarFilename(facts.unlockAt), 'text/calendar;charset=utf-8');
  return (
    <>
      <button type="button" className="btn ghost small" onClick={save}>
        Add to calendar
      </button>
      {google && (
        <ExternalLink className="cal-link" href={googleCalendarUrl(facts, SITE_URL)}>
          Add to Google Calendar
        </ExternalLink>
      )}
    </>
  );
}
