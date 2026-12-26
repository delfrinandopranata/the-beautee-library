import { addDays, type Currency, moneyDigits, parseMoney, toLocal } from '@tbl/domain';
import { Download } from 'lucide-react';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { toast } from 'sonner';
import { Button, Field, Input } from '@/components/ui';
import { ApiFailure } from '@/lib/api';
import { dateOr } from '@/lib/dates';
import { saveFile } from '@/lib/device';
import { useI18n } from '@/lib/i18n';
import { useBranch } from '@/lib/session';

export interface Range {
  from: string;
  to: string;
}
export function useToday(): string {
  return toLocal(Math.floor(Date.now() / 1000), useBranch().timeZone).date;
}
/** The running month up to today, or the dates in the address, which are still there after a look at another page. */
export function useMonthRange(): [Range, (r: Range) => void] {
  const today = useToday();
  const [params, setParams] = useSearchParams();
  const to = dateOr(params.get('to'), today);
  const from = dateOr(params.get('from'), `${to.slice(0, 7)}-01`);
  // An address that was edited can hold them the wrong way round.
  const set = (r: Range) =>
    setParams(
      (now) => {
        now.set('from', r.from);
        now.set('to', r.to);
        return now;
      },
      { replace: true },
    );
  return [{ from: from > to ? to : from, to }, set];
}
/** Amounts for table columns: written like every other amount, without repeating the symbol. */
export function useDigits(): (amount: number) => string {
  const { currency } = useI18n();
  return (amount) => `${amount < 0 ? '−' : ''}${moneyDigits(amount, currency)}`;
}
export const yearBack = (today: string) => addDays(today, -365);

export function RangeFields({ range, onRange }: { range: Range; onRange(r: Range): void }) {
  const { t } = useI18n();
  const set = (change: Partial<Range>) => {
    const next = { ...range, ...change };
    if (next.from && next.to) onRange(next.from > next.to ? { from: next.from, to: next.from } : next);
  };
  return (
    <div className="mb-6 flex flex-wrap gap-4">
      <Field label={t('fin.from')} className="min-w-36 flex-1 sm:flex-none">
        <Input type="date" value={range.from} onChange={(e) => set({ from: e.target.value })} />
      </Field>
      <Field label={t('fin.to')} className="min-w-36 flex-1 sm:flex-none">
        <Input type="date" min={range.from} value={range.to} onChange={(e) => set({ to: e.target.value })} />
      </Field>
    </div>
  );
}

/** Fetch a file with the session of this page and hand it to the browser as a download. */
export function DownloadButton({ path, name }: { path: string; name: string }) {
  const { t, problem, locale } = useI18n();
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    try {
      const res = await fetch(path, { credentials: 'same-origin', headers: { 'X-Locale': locale } });
      if (!res.ok) {
        const e = (await res.json().catch(() => ({}))) as { code?: string; requestId?: string };
        throw new ApiFailure(res.status, e.code ?? 'internal_error', e.requestId ?? '');
      }
      saveFile(`${name}.csv`, await res.blob());
    } catch (e) {
      toast.error(problem(e instanceof ApiFailure ? e : new ApiFailure(0, 'network', '')));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Button variant="outline" busy={busy} onClick={run}>
      <Download aria-hidden /> {t('fin.download')}
    </Button>
  );
}

/** Read "reference, gross, fee" rows pasted from a statement. Separators can be a tab, semicolon or comma. */
export function parseStatement(text: string, currency: Currency): { rows: { reference: string; gross: number; fee: number }[]; bad: number[] } {
  const rows: { reference: string; gross: number; fee: number }[] = [];
  const bad: number[] = [];
  text.split(/\r?\n/).forEach((line, i) => {
    if (!line.trim()) return;
    const cells = line.split(line.includes('\t') ? '\t' : line.includes(';') ? ';' : ',').map((c) => c.trim().replace(/^"|"$/g, ''));
    const [reference = '', gross = '', fee = '0'] = cells;
    const amount = (v: string) => parseMoney(v, currency) ?? Number.NaN;
    const g = amount(gross);
    const f = amount(fee || '0');
    if (cells.length > 3 || !/^[\w\s./-]{4,80}$/.test(reference) || !(g > 0) || Number.isNaN(f)) {
      // A first line without any amount is the heading of the table.
      if (!(i === 0 && !/\d/.test(gross))) bad.push(i + 1);
      return;
    }
    rows.push({ reference, gross: g, fee: f });
  });
  return { rows, bad };
}
