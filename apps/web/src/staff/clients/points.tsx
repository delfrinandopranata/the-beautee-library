import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';
import { Button, Choices, Facts, Failed, Field, Note, Sheet } from '@/components/ui';
import { get } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { useSession } from '@/lib/session';
import { useAction } from '@/lib/use-action';
import { longer, useShown } from '../shown.ts';
import { NumberInput, Section } from '../stock/parts.tsx';
import { useDay, useOutlet, type Wallet } from './data.ts';
import { PointsHistory } from './points-history.tsx';

interface DeskWallet extends Wallet {
  visits: { id: string; code: string; starts: number; total: number; maxPoints: number }[];
}

/** Points of one client. Nothing is shown at outlets that do not run a points programme. */
export function Points({ clientId }: { clientId: string }) {
  const { t, number, money } = useI18n();
  const { can } = useSession();
  const { branch, at } = useOutlet();
  const day = useDay();
  const [open, setOpen] = useState(false);
  const shown = useShown(30, clientId);
  const q = useQuery({ ...longer(['client-points', branch.id, clientId], shown.n), queryFn: () => get<DeskWallet>(at(`clients/${clientId}/points?shown=${shown.n}`)) });
  const w = q.data;
  if (!w && q.error) return <Failed className="mb-8" part={t('crm.points')} error={q.error} onRetry={() => q.refetch()} />;
  if (!w || (!w.history.length && (!w.enabled || !w.policy))) return null;
  const usable = w.enabled && w.policy && w.points > 0 && w.visits.length > 0 && can('pos.sell');
  return (
    <Section
      title={t('crm.points')}
      action={
        usable && (
          <Button variant="outline" onClick={() => setOpen(true)}>
            {t('crm.points_use')}
          </Button>
        )
      }
    >
      <Facts
        items={[
          { key: 'n', label: t('crm.points_left'), value: number(w.points) },
          ...(w.policy ? [{ key: 'v', label: t('crm.points_worth'), value: money(w.points * w.policy.pointValue) }] : []),
          ...(w.nextExpiry && w.points > 0 ? [{ key: 'e', label: t('crm.points_next_expiry'), value: day(w.nextExpiry) }] : []),
        ]}
      />
      {w.enabled && w.points > 0 && !w.visits.length && <p className="mt-2 text-muted-foreground">{t('crm.points_when')}</p>}
      <PointsHistory wallet={w} shown={shown} busy={q.isPlaceholderData} day={day} />
      {open && w.policy && <Redeem wallet={w} clientId={clientId} onClose={() => setOpen(false)} />}
    </Section>
  );
}

function Redeem({ wallet: w, clientId, onClose }: { wallet: DeskWallet; clientId: string; onClose(): void }) {
  const { t, money, number, time } = useI18n();
  const { branch, at } = useOutlet();
  const day = useDay();
  const [visitId, setVisit] = useState(w.visits[0]?.id ?? '');
  const visit = w.visits.find((v) => v.id === visitId);
  const most = Math.min(w.points, visit?.maxPoints ?? 0);
  const [points, setPoints] = useState<number | null>(most || null);
  const [done, setDone] = useState<number | null>(null);
  const value = (points ?? 0) * (w.policy?.pointValue ?? 0);
  const over = (points ?? 0) > most;
  const save = useAction<{ value: number }>({ refresh: [['client-points', branch.id, clientId]], success: null, onDone: (r) => setDone(r.value) });
  return (
    <Sheet
      open
      onOpenChange={(o) => !o && onClose()}
      side="center"
      title={t('crm.points_use')}
      footer={
        done === null ? (
          <Button disabled={!points || over} busy={save.busy} onClick={() => save.run({ path: at(`clients/${clientId}/points/redeem`), body: { visitId, points } })}>
            {points && !over ? t('crm.points_turn', { amount: money(value) }) : t('crm.points_use')}
          </Button>
        ) : (
          <Button asChild>
            <Link to={`/team/till?visit=${visitId}`}>{t('crm.points_to_bill')}</Link>
          </Button>
        )
      }
    >
      {done === null ? (
        <div className="grid gap-5">
          <Choices
            label={t('crm.points_visit')}
            value={visitId}
            onValue={(v) => {
              setVisit(v);
              setPoints(Math.min(w.points, w.visits.find((x) => x.id === v)?.maxPoints ?? 0) || null);
            }}
            options={w.visits.map((v) => ({ value: v.id, label: `${day(v.starts)}, ${time(v.starts, branch.timeZone)}`, hint: money(v.total) }))}
          />
          <Field
            label={t('crm.points_how_many')}
            hint={t('crm.points_most', { n: number(most), amount: money(most * (w.policy?.pointValue ?? 0)) })}
            error={over ? t('crm.points_too_many') : undefined}
          >
            <NumberInput value={points} onValue={setPoints} />
          </Field>
        </div>
      ) : (
        <Note tone="success" live title={t('crm.points_turned', { amount: money(done) })}>
          {t('crm.points_turned_hint')}
        </Note>
      )}
    </Sheet>
  );
}
