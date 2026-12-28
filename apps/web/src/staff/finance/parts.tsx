import { addDays, type Currency, moneyDigits, parseMoney, toLocal } from '@tbl/domain';
import { Download } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button, Field, Input } from '@/components/ui';
import { ApiFailure } from '@/lib/api';
import { saveFile } from '@/lib/device';
import { useI18n } from '@/lib/i18n';
import { useBranch } from '@/lib/session';
import { type Range, useRange } from '../range.ts';

export type { Range };
export function useToday(): string {
  return toLocal(Math.floor(Date.now() / 1000), useBranch().timeZone).date;
}
/** The running month up to today, or the dates in the address. */
export const useMonthRange = () => useRange(useToday(), (to) => `${to.slice(0, 7)}-01`);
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

/** The columns by the names that Indonesian, Malaysian and English statements give them. */
const COLUMNS = [
  /^(rrn|retrieval.*|.*\b(ref|reference|referensi|no\.? ?ref)\b.*)$/i,
  /^(gross|amount|jumlah|nominal|amaun|.*\b(gross|kotor)\b.*|(transaction|trx) amount|(jumlah|nominal) transaksi)$/i,
  /^(fee|mdr|biaya|caj|yuran|.*\b(fee|mdr|biaya|caj)\b.*)$/i,
] as const;

/** One line in cells. A comma inside quotes belongs to the amount. */
function cellsOf(line: string, separator: string): string[] {
  const cells = [''];
  let quoted = false;
  for (const c of line) {
    if (c === '"') quoted = !quoted;
    else if (c === separator && !quoted) cells.push('');
    else cells[cells.length - 1] += c;
  }
  return cells.map((c) => c.trim());
}

/**
 * Read "reference, gross, fee" rows from a statement. Separators can be a tab, semicolon or comma. With a heading
 * that names the three, the other columns of a provider's own file are passed over.
 */
export function parseStatement(text: string, currency: Currency): { rows: { reference: string; gross: number; fee: number }[]; bad: number[] } {
  const rows: { reference: string; gross: number; fee: number }[] = [];
  const bad: number[] = [];
  let places: number[] | null = null;
  // A spreadsheet writes whole rupiah as 180000.00.
  const amount = (v: string) => parseMoney(currency === 'IDR' ? v.replace(/[.,]00$/, '') : v, currency) ?? Number.NaN;
  text
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .forEach((line, i) => {
      if (!line.trim()) return;
      const all = cellsOf(line, line.includes('\t') ? '\t' : line.includes(';') ? ';' : ',');
      if (!rows.length && !places) {
        const found = COLUMNS.map((name) => all.findIndex((c) => name.test(c)));
        if (found.every((at, n) => at >= 0 && found.indexOf(at) === n)) {
          places = found;
          // Whatever stood above the heading, such as the name of the provider, is no payment.
          bad.length = 0;
          return;
        }
      }
      const cells = places ? places.map((at) => all[at] ?? '') : all;
      const [reference = '', gross = '', fee = '0'] = cells;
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
