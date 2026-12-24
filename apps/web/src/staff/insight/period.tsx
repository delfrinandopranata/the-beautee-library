import { addDays, daysBetween, isLocalDate } from '@tbl/domain';
import { useSearchParams } from 'react-router';
import { Field, Input, Note, Select } from '@/components/ui';
import { useI18n } from '@/lib/i18n';
import { useToday } from '../stock/parts.tsx';

export type Preset = 'today' | 'week' | 'month' | 'last_month' | 'quarter' | 'half' | 'year' | 'custom';
export interface Period {
  from: string;
  to: string;
}

const firstOf = (date: string) => `${date.slice(0, 7)}-01`;
export function presetDates(p: Exclude<Preset, 'custom'>, today: string): Period {
  if (p === 'week') return { from: addDays(today, -6), to: today };
  if (p === 'month') return { from: firstOf(today), to: today };
  if (p === 'last_month') {
    const to = addDays(firstOf(today), -1);
    return { from: firstOf(to), to };
  }
  if (p === 'quarter') return { from: addDays(today, -89), to: today };
  if (p === 'half') return { from: addDays(today, -181), to: today };
  if (p === 'year') return { from: addDays(today, -364), to: today };
  return { from: today, to: today };
}

/** The period lives in the address, so a report can be bookmarked and the back button works. */
export function usePeriod(fallback: Exclude<Preset, 'custom'>, presets: readonly Exclude<Preset, 'custom'>[], max: number) {
  const today = useToday();
  const [params, setParams] = useSearchParams();
  const preset: Preset = params.get('period') === 'custom' ? 'custom' : (presets.find((p) => p === params.get('period')) ?? fallback);
  const given = { from: params.get('from') ?? '', to: params.get('to') ?? '' };
  const range: Period = preset === 'custom' ? given : presetDates(preset, today);
  const problem = !isLocalDate(range.from) || !isLocalDate(range.to) || range.from > range.to ? 'order' : daysBetween(range.from, range.to) >= max ? 'long' : null;
  const change = (next: Record<string, string>) =>
    setParams(
      (p) => {
        for (const [k, v] of Object.entries(next)) p.set(k, v);
        if (next.period && next.period !== 'custom') {
          p.delete('from');
          p.delete('to');
        }
        return p;
      },
      { replace: true, preventScrollReset: true },
    );
  return { preset, presets, range, max, problem: problem as 'order' | 'long' | null, change };
}

export function PeriodPicker({ period: p }: { period: ReturnType<typeof usePeriod> }) {
  const { t, localDate } = useI18n();
  return (
    <div className="mb-6">
      <div className="flex flex-wrap items-end gap-x-4 gap-y-3">
        <Field label={t('insight.period')} className="basis-56">
          <Select value={p.preset} onChange={(e) => p.change(e.target.value === 'custom' ? { period: 'custom', from: p.range.from, to: p.range.to } : { period: e.target.value })}>
            {[...p.presets, 'custom' as const].map((x) => (
              <option key={x} value={x}>
                {t(`insight.period.${x}`)}
              </option>
            ))}
          </Select>
        </Field>
        {p.preset === 'custom' ? (
          <>
            <Field label={t('insight.from')}>
              <Input type="date" value={p.range.from} onChange={(e) => p.change({ from: e.target.value })} />
            </Field>
            <Field label={t('insight.to')}>
              <Input type="date" value={p.range.to} onChange={(e) => p.change({ to: e.target.value })} />
            </Field>
          </>
        ) : (
          <p className="min-h-11 content-center text-muted-foreground">
            {p.range.from === p.range.to ? localDate(p.range.from, 'full') : `${localDate(p.range.from, 'medium')} – ${localDate(p.range.to, 'medium')}`}
          </p>
        )}
      </div>
      {p.problem && (
        <Note tone="attention" live className="mt-3">
          {p.problem === 'long' ? t('insight.period_long', { n: p.max }) : t('insight.period_order')}
        </Note>
      )}
    </div>
  );
}
