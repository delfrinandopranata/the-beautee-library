/** Absolute instants are UTC epoch seconds. Local dates are YYYY-MM-DD in the outlet's IANA zone. */
export type LocalDate = string;

const MINUTE = 60;
const DAY = 86_400;
const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(zone: string): Intl.DateTimeFormat {
  let f = formatters.get(zone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    formatters.set(zone, f);
  }
  return f;
}

export function isTimeZone(zone: string): boolean {
  try {
    formatter(zone);
    return true;
  } catch {
    return false;
  }
}

export function isLocalDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const t = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === value;
}

/** Seconds to add to UTC to obtain local wall time at this instant. */
export function zoneOffset(instant: number, zone: string): number {
  const p: Record<string, number> = {};
  for (const part of formatter(zone).formatToParts(instant * 1000)) {
    if (part.type !== 'literal') p[part.type] = Number(part.value);
  }
  const wall = Date.UTC(p.year ?? 0, (p.month ?? 1) - 1, p.day, p.hour, p.minute, p.second) / 1000;
  return wall - instant;
}

/** Convert a wall-clock minute of a local date to an instant. Skipped times move forward. */
export function toInstant(date: LocalDate, minuteOfDay: number, zone: string): number {
  if (!isLocalDate(date)) throw new RangeError('invalid_date');
  const wall = Date.parse(`${date}T00:00:00Z`) / 1000 + minuteOfDay * MINUTE;
  const first = wall - zoneOffset(wall, zone);
  const offset = zoneOffset(first, zone);
  const second = wall - offset;
  return zoneOffset(second, zone) === offset ? second : Math.max(first, second);
}

export function toLocal(instant: number, zone: string): { date: LocalDate; minute: number } {
  const wall = instant + zoneOffset(instant, zone);
  const day = Math.floor(wall / DAY);
  return {
    date: new Date(day * DAY * 1000).toISOString().slice(0, 10),
    minute: Math.floor((wall - day * DAY) / MINUTE),
  };
}

export function addDays(date: LocalDate, days: number): LocalDate {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY * 1000).toISOString().slice(0, 10);
}

export function daysBetween(from: LocalDate, to: LocalDate): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/** 0 is Sunday. */
export function weekday(date: LocalDate): number {
  return new Date(`${date}T00:00:00Z`).getUTCDay();
}

export function dayBounds(date: LocalDate, zone: string): { start: number; end: number } {
  return { start: toInstant(date, 0, zone), end: toInstant(addDays(date, 1), 0, zone) };
}

export function clock(minute: number): string {
  const h = Math.floor(minute / 60) % 24;
  return `${String(h).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
}

/** Indonesian zones have official short names that Intl does not always emit. */
export function zoneLabel(zone: string): string {
  const known: Record<string, string> = {
    'Asia/Jakarta': 'WIB',
    'Asia/Pontianak': 'WIB',
    'Asia/Makassar': 'WITA',
    'Asia/Jayapura': 'WIT',
    'Asia/Kuala_Lumpur': 'MYT',
    'Asia/Singapore': 'SGT',
  };
  return known[zone] ?? zone;
}
