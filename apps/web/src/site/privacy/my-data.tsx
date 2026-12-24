import { useState } from 'react';
import { Button, Failed } from '@/components/ui';
import { get } from '@/lib/api';
import { homeZone } from '@/lib/currency';
import { isKey, useI18n } from '@/lib/i18n';
import { saveJson } from '@/lib/save-file';

type Value = string | number | boolean | null | Value[] | { [key: string]: Value };
type Row = { [key: string]: Value };
type Data = Row & { madeAt: number };

const PARTS = [
  'client',
  'preferences',
  'visits',
  'groups',
  'repeats',
  'queue',
  'bills',
  'choices',
  'birthday',
  'forms',
  'photos',
  'reviews',
  'complaints',
  'packages',
  'memberships',
  'credit',
  'points',
  'waitlist',
  'messages',
  'referrals',
  'tags',
  'notes',
  'requests',
  'openedByStaff',
  'outlets',
] as const;
const MONEY = new Set(['price', 'total', 'tax', 'tip', 'amount']);
const TIME = /(^at$|_at$|^starts$|^ends$)/;
/** Joined into a title, or of no use to a reader. All of it is in the file. */
const QUIET = new Set(['title_id', 'title_en', 'name_id', 'name_en', 'time_zone']);

/** The client's own data as a readable page and as a file. */
export function MyData() {
  const { t, date, time } = useI18n();
  const [data, setData] = useState<Data | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const load = async () => {
    setBusy(true);
    setError(null);
    try {
      setData(await get<Data>('/v1/me/export'));
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  if (!data)
    return (
      <div className="grid justify-items-start gap-3">
        {error !== null && <Failed error={error} />}
        <Button busy={busy} onClick={load}>
          {t('privacy.show_data')}
        </Button>
      </div>
    );
  const listed = PARTS.map((p) => ({ p, rows: rowsOf(data[p]) })).filter((x) => x.rows.length > 0);
  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <Button onClick={() => saveJson('the-beautee-library.json', data)}>{t('privacy.download_data')}</Button>
        <p className="text-muted-foreground">{t('privacy.made_at', { date: date(data.madeAt, homeZone(), 'full'), time: time(data.madeAt, homeZone()) })}</p>
      </div>
      <div className="border-t border-border">
        {listed.map(({ p, rows }) => (
          <details key={p} className="border-b border-border">
            <summary className="flex min-h-13 cursor-pointer items-center font-bold">
              <span className="underline-offset-4 hover:underline">
                {t(`privacy.data.${p}`)} {p !== 'client' && <span className="font-normal text-muted-foreground">({rows.length})</span>}
              </span>
            </summary>
            <ul className="grid gap-4 pb-4">
              {rows.map((r, i) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: a finished list that never changes order
                <li key={i} className="border-l-2 border-accent pl-4">
                  <Fields row={r} part={p} />
                </li>
              ))}
            </ul>
          </details>
        ))}
      </div>
      {Number(data.practitionerNotes) > 0 && <p className="text-muted-foreground">{t('privacy.practitioner_notes', { n: Number(data.practitionerNotes) })}</p>}
    </div>
  );
}

const rowsOf = (v: Value | undefined): Row[] =>
  Array.isArray(v) ? v.map((x) => (x !== null && typeof x === 'object' && !Array.isArray(x) ? x : { text: x })) : v && typeof v === 'object' ? [v] : [];

function Fields({ row, part, within }: { row: Row; part: string; within?: string }) {
  const { t, pick, money, number, date, time } = useI18n();
  const zone = typeof row.time_zone === 'string' ? row.time_zone : (within ?? homeZone());
  const title = pick({ id: String(row.title_id ?? row.name_id ?? ''), en: String(row.title_en ?? row.name_en ?? '') });
  const label = (k: string) => {
    const key = `privacy.field.${k}`;
    return isKey(key) ? t(key) : k.replaceAll('_', ' ');
  };
  const write = (k: string, v: Value): string => {
    if (typeof v === 'boolean') return t(v ? 'common.yes' : 'common.no');
    if (k === 'granted' || k === 'payer') return t(v ? 'common.yes' : 'common.no');
    if (typeof v === 'number') {
      if (TIME.test(k)) return `${date(v, zone, 'medium')} ${new Date(v * 1000).getUTCFullYear()}, ${time(v, zone)}`;
      return MONEY.has(k) && part !== 'points' ? money(v) : number(v);
    }
    const word = `privacy.value.${String(v)}`;
    return ['state', 'kind', 'method', 'purpose', 'contact', 'source', 'action', 'locale', 'role'].includes(k) && isKey(word)
      ? t(word)
      : Array.isArray(v)
        ? v.map(String).join(', ')
        : String(v);
  };
  const plain = Object.entries(row).filter(
    ([k, v]) =>
      !QUIET.has(k) && v !== null && v !== '' && !(Array.isArray(v) && (!v.length || v.some((x) => typeof x === 'object'))) && !(typeof v === 'object' && !Array.isArray(v)),
  );
  const nested = Object.entries(row).filter(([, v]) => v !== null && typeof v === 'object' && (!Array.isArray(v) || v.some((x) => typeof x === 'object')));
  return (
    <>
      {title && <p className="font-bold">{title}</p>}
      <dl className="grid gap-x-6 sm:grid-cols-[12rem_minmax(0,1fr)]">
        {plain.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-muted-foreground">{label(k)}</dt>
            <dd className="min-w-0 whitespace-pre-line break-words pb-1 sm:pb-0">{write(k, v)}</dd>
          </div>
        ))}
      </dl>
      {nested.map(([k, v]) => (
        <div key={k} className="mt-2">
          <p className="text-muted-foreground">{label(k)}</p>
          <ul className="grid gap-2 pl-4">
            {rowsOf(v).map((r, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: a finished list that never changes order
              <li key={i}>
                <Fields row={r} part={part} within={zone} />
              </li>
            ))}
          </ul>
        </div>
      ))}
    </>
  );
}
