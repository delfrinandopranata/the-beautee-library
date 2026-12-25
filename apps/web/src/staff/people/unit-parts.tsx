import { CalendarClock, CircleCheck, Sparkles, TriangleAlert, Wrench } from 'lucide-react';
import { Badge } from '@/components/ui';
import { useI18n } from '@/lib/i18n';
import { useBranch } from '@/lib/session';

export const UNIT_KINDS = ['chair', 'basin', 'station', 'room', 'device'] as const;
export type UnitKind = (typeof UNIT_KINDS)[number];
export type Topic = 'general' | 'safety' | 'calibration';
export interface Block {
  id: string;
  kind: string;
  starts: number;
  ends: number;
  reason: string;
}
export interface Unit {
  id: string;
  kind: UnitKind;
  name: string;
  capabilities: string[];
  condition: 'ready' | 'fault' | string;
  sort: number;
  version: number;
  resets: number;
  dues: { topic: Topic; nextDue: string }[];
  blocks: Block[];
  affected: number;
}
export interface Equipment {
  today: string;
  units: Unit[];
}

export function UnitState({ u }: { u: Unit }) {
  const { t, date } = useI18n();
  const branch = useBranch();
  const now = Date.now() / 1000;
  const down = u.blocks.find((b) => b.starts <= now);
  const planned = u.blocks.find((b) => b.starts > now);
  return (
    <>
      {u.affected > 0 && (
        <Badge tone="attention" icon={TriangleAlert}>
          {t('ops.visits_affected', { n: u.affected })}
        </Badge>
      )}
      {planned && <Badge icon={CalendarClock}>{t('ops.planned_from', { date: date(planned.starts, branch.timeZone, 'short') })}</Badge>}
      {u.condition === 'fault' || down ? (
        <Badge tone="destructive" icon={Wrench}>
          {t('ops.out_of_use')}
        </Badge>
      ) : u.resets > 0 ? (
        <Badge tone="attention" icon={Sparkles}>
          {t('ops.needs_reset')}
        </Badge>
      ) : (
        <Badge tone="success" icon={CircleCheck}>
          {t('ops.ready')}
        </Badge>
      )}
    </>
  );
}
