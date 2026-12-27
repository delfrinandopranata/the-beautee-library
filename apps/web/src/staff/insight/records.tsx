import { useQuery } from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';
import { Link } from 'react-router';
import { Empty, Loaded, Note, Sheet } from '@/components/ui';
import type { VisitState } from '@/components/visits';
import { get } from '@/lib/api';
import { cn } from '@/lib/cn';
import { isKey, type MessageKey, useI18n } from '@/lib/i18n';
import { useSession } from '@/lib/session';
import { useOutlet } from '../clients/data.ts';
import type { Period } from './period.tsx';

export type RecordKind =
  | 'net'
  | 'service'
  | 'retail'
  | 'other_income'
  | 'goods'
  | 'commission'
  | 'other_direct'
  | 'expenses'
  | 'result'
  | 'bookings'
  | Exclude<VisitState, 'held' | 'expired'>
  | 'future'
  | 'received'
  | 'returned'
  | 'outstanding'
  | 'deposits'
  | 'unbilled'
  | 'unposted'
  | 'unverified'
  | 'uncosted'
  | 'visits_decide'
  | 'cases'
  | 'unpaid';

interface Entry {
  date: string | null;
  at: number | null;
  ref: string;
  what: string;
  state: string;
  amount: number | null;
  visitId: string | null;
  invoiceId: string | null;
}
interface Records {
  count: number;
  amount: number | null;
  items: Entry[];
}

/** A figure that opens the records it was added up from. */
export function Figure({ kind, label, period, children, className }: { kind: RecordKind; label: string; period: Period; children: ReactNode; className?: string }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={cn(
          'tabular inline-flex min-h-11 min-w-11 items-center rounded-sm text-left font-bold underline decoration-input decoration-1 underline-offset-4 hover:decoration-2',
          className,
        )}
      >
        {children}
        <span className="sr-only">. {t('insight.open_records', { name: label })}</span>
      </button>
      {open && <RecordsSheet kind={kind} label={label} period={period} onClose={() => setOpen(false)} />}
    </>
  );
}

export function RecordsSheet({ kind, label, period, onClose }: { kind: RecordKind; label: string; period: Period; onClose(): void }) {
  const { t, money, number } = useI18n();
  const { branch, at } = useOutlet();
  const q = useQuery({
    queryKey: ['records', branch.id, kind, period.from, period.to],
    queryFn: () => get<Records>(at(`reports/records?kind=${kind}&from=${period.from}&to=${period.to}`)),
  });
  return (
    <Sheet open wide onOpenChange={(o) => !o && onClose()} title={label} description={t('insight.records_hint')}>
      <Loaded query={q}>
        {(d) => (
          <>
            <p className="mb-3">
              {t('insight.records_count', { n: number(d.count) })}
              {d.amount !== null && (
                <>
                  {' '}
                  <strong className="tabular">{t('insight.records_total', { amount: money(d.amount) })}</strong>
                </>
              )}
            </p>
            {d.items.length ? (
              <ul className="border-t border-border">
                {d.items.map((r, i) => (
                  <EntryRow key={`${r.ref}${r.at ?? r.date}${String(i)}`} r={r} onOpen={onClose} />
                ))}
              </ul>
            ) : (
              <Empty title={t('insight.no_records')} />
            )}
            {d.count > d.items.length && <Note className="mt-4">{t('insight.records_more', { shown: d.items.length, total: number(d.count) })}</Note>}
          </>
        )}
      </Loaded>
    </Sheet>
  );
}

const word = (key: string): MessageKey | null => (isKey(key) ? key : null);

function EntryRow({ r, onOpen }: { r: Entry; onOpen(): void }) {
  const { t, money, date, time, localDate } = useI18n();
  const { can } = useSession();
  const { branch } = useOutlet();
  const what = word(`insight.record.${r.what}`) ?? 'insight.record.other';
  const state = r.state ? word(`insight.state.${r.state}`) : null;
  const when = r.at !== null ? `${date(r.at, branch.timeZone, 'medium')}, ${time(r.at, branch.timeZone)}` : r.date ? localDate(r.date, 'medium') : '';
  const link = r.visitId && can('visits.read') ? `/team/calendar?visit=${r.visitId}` : null;
  return (
    <li className="flex items-start justify-between gap-4 border-b border-border py-3 max-[20rem]:flex-wrap">
      <span className="min-w-0 max-[20rem]:basis-full">
        {link ? (
          <Link to={link} onClick={onOpen} className="font-bold underline underline-offset-4">
            {r.ref || t('insight.record.visit')}
          </Link>
        ) : (
          <span className="font-bold">{r.ref || t(what)}</span>
        )}
        <span className="block text-sm text-muted-foreground">
          {t(what)}
          {state ? `, ${t(state)}` : ''}. {when}
        </span>
      </span>
      {r.amount !== null && <span className="tabular shrink-0 font-bold">{money(r.amount)}</span>}
    </li>
  );
}
