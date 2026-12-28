import { toLocal, zoneOffset } from '@tbl/domain';
import type { BranchRow } from './branches.ts';

const escaped = (s: string) => s.replace(/[\\;,]/g, '\\$&').replace(/\r?\n/g, '\\n');
/** Lines longer than 75 octets continue on the next line after a space. */
function fold(line: string): string {
  const out: string[] = [];
  let part = '';
  let size = 0;
  for (const ch of line) {
    const n = new TextEncoder().encode(ch).length;
    if (size + n > 74) {
      out.push(part);
      part = ' ';
      size = 1;
    }
    part += ch;
    size += n;
  }
  return [...out, part].join('\r\n');
}
const stamp = (at: number, zone: string) => {
  const { date, minute } = toLocal(at, zone);
  return `${date.replaceAll('-', '')}T${String(Math.floor(minute / 60)).padStart(2, '0')}${String(minute % 60).padStart(2, '0')}00`;
};
const offset = (seconds: number) => {
  const m = Math.abs(seconds) / 60;
  return `${seconds < 0 ? '-' : '+'}${String(Math.floor(m / 60)).padStart(2, '0')}${String(m % 60).padStart(2, '0')}`;
};

export const placeOf = (b: Pick<BranchRow, 'name' | 'address' | 'city'>) => [b.name, b.address, b.city].filter(Boolean).join(', ');

export interface CalendarEvent {
  /** Never changes for the same visit or shift, so calendars update the entry they have. */
  id: string;
  /** Rises with each change. */
  sequence: number;
  starts: number;
  ends: number;
  zone: string;
  title: string;
  note: string;
  place: string;
  cancelled?: boolean;
}

/** A calendar file in the times of each outlet. */
export function calendarFile(now: number, subject: 'Visits' | 'Shifts', events: readonly CalendarEvent[]): string {
  const zones = new Map(events.map((e) => [e.zone, offset(zoneOffset(e.starts, e.zone))]));
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    `PRODID:-//The Beautee Library//${subject}//EN`,
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    ...[...zones].flatMap(([zone, shift]) => [
      'BEGIN:VTIMEZONE',
      `TZID:${zone}`,
      'BEGIN:STANDARD',
      'DTSTART:19700101T000000',
      `TZOFFSETFROM:${shift}`,
      `TZOFFSETTO:${shift}`,
      'END:STANDARD',
      'END:VTIMEZONE',
    ]),
    ...events.flatMap((e) => [
      'BEGIN:VEVENT',
      `UID:${e.id}@the-beautee-library`,
      `SEQUENCE:${e.sequence}`,
      `DTSTAMP:${new Date(now * 1000).toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '')}`,
      `DTSTART;TZID=${e.zone}:${stamp(e.starts, e.zone)}`,
      `DTEND;TZID=${e.zone}:${stamp(e.ends, e.zone)}`,
      `SUMMARY:${escaped(e.title)}`,
      `DESCRIPTION:${escaped(e.note)}`,
      ...(e.place ? [`LOCATION:${escaped(e.place)}`] : []),
      `STATUS:${e.cancelled ? 'CANCELLED' : 'CONFIRMED'}`,
      'END:VEVENT',
    ]),
    'END:VCALENDAR',
    '',
  ]
    .map(fold)
    .join('\r\n');
}
