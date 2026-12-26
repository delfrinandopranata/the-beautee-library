import { useI18n } from '@/lib/i18n';
import { More } from '../more.tsx';
import type { Shown } from '../shown.ts';
import type { Wallet } from './data.ts';

export function PointsHistory({ wallet: { history, more }, shown, busy, day }: { wallet: Wallet; shown: Shown; busy: boolean; day(at: number): string }) {
  const { t, number } = useI18n();
  if (!history.length) return null;
  return (
    <details className="mt-2">
      <summary className="inline-flex min-h-11 cursor-pointer items-center font-bold underline underline-offset-4">{t('crm.points_history')}</summary>
      <ul className="border-t border-border">
        {history.map((h) => (
          <li key={h.id} className="flex justify-between gap-4 border-b border-border py-2">
            <span>
              {t(`crm.points_kind.${h.kind}`)} <span className="text-muted-foreground">{day(h.at)}</span>
            </span>
            <span className="tabular font-bold">{h.amount > 0 ? `+${number(h.amount)}` : `−${number(-h.amount)}`}</span>
          </li>
        ))}
      </ul>
      <More more={more} shown={shown} busy={busy} />
    </details>
  );
}
