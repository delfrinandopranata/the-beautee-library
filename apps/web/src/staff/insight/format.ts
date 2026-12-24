import { useI18n } from '@/lib/i18n';
import { useBranch } from '@/lib/session';

/** Ways a figure is written. A share without a denominator is said to be unavailable, never zero. */
export function useFigures() {
  const { t, number, money, date, time, zone } = useI18n();
  const z = useBranch().timeZone;
  return {
    percent: (x: number | null) => (x === null ? t('common.unavailable') : `${number(Math.round(x * 1000) / 10)}%`),
    hours: (minutes: number) => t('insight.hours', { n: number(Math.round(minutes / 6) / 10) }),
    money: (n: number | null) => (n === null ? t('insight.unknown') : money(n)),
    moment: (at: number) => `${date(at, z, 'medium')}, ${time(at, z)} ${zone(z)}`,
  };
}
