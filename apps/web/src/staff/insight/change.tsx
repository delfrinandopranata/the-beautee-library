import { useI18n } from '@/lib/i18n';

/** "up 12% from Rp4.000.000". Without something to divide by it only names the earlier figure. */
export function Change({ now, was, amount }: { now: number; was: number; amount?: boolean }) {
  const { t, money, number } = useI18n();
  const write = amount ? money : number;
  if (now === was) return t('insight.same_as_before');
  if (was <= 0) return t('insight.was', { was: write(was) });
  const share = Math.round(((now - was) / was) * 100);
  return t(share >= 0 ? 'insight.up' : 'insight.down', { n: number(Math.abs(share)), was: write(was) });
}
