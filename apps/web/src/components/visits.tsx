import { CalendarCheck, CalendarX, CheckCheck, CircleSlash, Hourglass, type LucideIcon, Scissors, UserCheck } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Badge, Choices, type Tone } from '@/components/ui';
import { type MessageKey, useI18n } from '@/lib/i18n';

export type VisitState = 'held' | 'confirmed' | 'arrived' | 'in_service' | 'completed' | 'cancelled' | 'expired' | 'no_show';

export const STATE_ICON: Record<VisitState, LucideIcon> = {
  held: Hourglass,
  confirmed: CalendarCheck,
  arrived: UserCheck,
  in_service: Scissors,
  completed: CheckCheck,
  cancelled: CalendarX,
  expired: CalendarX,
  no_show: CircleSlash,
};
const TONE: Record<VisitState, Tone> = {
  held: 'attention',
  confirmed: 'neutral',
  arrived: 'success',
  in_service: 'strong',
  completed: 'neutral',
  cancelled: 'destructive',
  expired: 'destructive',
  no_show: 'destructive',
};

export function StateBadge({ state, deposit }: { state: VisitState; deposit?: boolean }) {
  const { t } = useI18n();
  return (
    <Badge tone={TONE[state]} icon={STATE_ICON[state]}>
      {t(state === 'held' && deposit ? 'visit.state.deposit' : `visit.state.${state}`)}
    </Badge>
  );
}

const PARTS = ['morning', 'afternoon', 'evening'] as const;
type Part = (typeof PARTS)[number];
const PART_LABEL: Record<Part, MessageKey> = { morning: 'visit.part.morning', afternoon: 'visit.part.afternoon', evening: 'visit.part.evening' };

/** Start times of one day. A long day is split into parts, so nobody scrolls through a hundred buttons. Until a time is chosen, the part around `near` is open. */
export function TimeChoices({
  label,
  starts,
  zone,
  near,
  value,
  onValue,
}: {
  label: string;
  starts: readonly number[];
  zone: string;
  near?: number;
  value: number | null;
  onValue(v: number): void;
}) {
  const { t, time } = useI18n();
  const partOf = (s: number): Part => {
    const h = Number(time(s, zone).slice(0, 2));
    return h < 12 ? 'morning' : h < 17 ? 'afternoon' : 'evening';
  };
  const split = starts.length > 20;
  const parts = PARTS.filter((p) => starts.some((s) => partOf(s) === p));
  const [chosen, setPart] = useState<Part | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new day or a time picked elsewhere opens its own part
  useEffect(() => setPart(null), [value, starts[0]]);
  const usual = near === undefined ? undefined : parts.find((p) => p === partOf(near));
  const part = chosen && parts.includes(chosen) ? chosen : value !== null && starts.includes(value) ? partOf(value) : (usual ?? parts[0] ?? 'morning');
  const shown = split ? starts.filter((s) => partOf(s) === part) : starts;
  return (
    <div className="grid gap-3">
      {split && parts.length > 1 && (
        <Choices<Part> layout="chips" label={t('visit.part')} value={part} onValue={setPart} options={parts.map((p) => ({ value: p, label: t(PART_LABEL[p]) }))} />
      )}
      <Choices
        layout="chips"
        label={label}
        // Equal columns, so that the times stand in rows and nothing moves when the tick appears.
        className="tabular grid grid-cols-[repeat(auto-fill,minmax(5rem,1fr))] sm:max-w-2xl [&>button]:justify-center [&>button]:gap-1 [&>button]:px-2 [&>button>span]:flex-none"
        value={value === null ? null : String(value)}
        onValue={(v) => onValue(Number(v))}
        options={shown.map((s) => ({ value: String(s), label: time(s, zone) }))}
      />
    </div>
  );
}
