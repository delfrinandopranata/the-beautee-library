import { CircleCheck, CircleDashed } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { Button, Confirm, Loaded, Note } from '@/components/ui';
import type { MessageKey } from '@/lib/i18n';
import { useI18n } from '@/lib/i18n';
import { useBranch } from '@/lib/session';
import { useAction } from '@/lib/use-action';
import { type Launch, type OutletValues, STEPS, type Step, useLaunch, useOutlet, useOutletKeys } from './data.ts';

const WHERE: Record<Step, string> = {
  contact: '/team/outlet?tab=details',
  hours: '/team/outlet?tab=hours',
  terms: '/team/outlet?tab=terms',
  services: '/team/services',
  places: '/team/equipment',
  people: '/team/people',
  online: '/team/outlet?tab=features',
};
/** The server refuses to open an outlet without these. The rest is advice. */
const NEEDED: readonly Step[] = ['hours', 'terms'];

export function LaunchList() {
  const query = useLaunch();
  return <Loaded query={query}>{(d) => <List launch={d} />}</Loaded>;
}

function List({ launch: d }: { launch: Launch }) {
  const { t } = useI18n();
  const [asking, setAsking] = useState<'open' | 'closed' | null>(null);
  const missing = STEPS.filter((s) => !d.steps[s]);
  return (
    <div className="grid max-w-2xl gap-6">
      {d.status === 'open' ? (
        <Note
          tone="success"
          title={t('settings.is_open')}
          action={
            <Button asChild variant="outline">
              <a href={`/?branch=${d.slug}`} target="_blank" rel="noreferrer">
                {t('settings.see_site')}
              </a>
            </Button>
          }
        >
          {t(missing.length ? 'settings.is_open_missing' : 'settings.is_open_hint')}
        </Note>
      ) : (
        <Note tone="attention" title={t(d.status === 'draft' ? 'settings.is_draft' : 'settings.is_closed')}>
          {t(missing.length ? 'settings.still_to_do' : 'settings.all_ready', { n: missing.length })}
        </Note>
      )}
      <ol className="divide-y divide-border border-y border-border">
        {STEPS.map((s) => {
          const done = d.steps[s];
          const Icon = done ? CircleCheck : CircleDashed;
          const detail: MessageKey = done ? 'settings.done' : `settings.step.${s}_hint`;
          return (
            <li key={s} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-4">
              <Icon className={done ? 'size-6 shrink-0 text-success' : 'size-6 shrink-0 text-muted-foreground'} aria-hidden />
              <div className="min-w-0 flex-1 basis-56">
                <p className="font-bold">{t(`settings.step.${s}`)}</p>
                <p className="text-muted-foreground">
                  {s === 'places' && !done && d.missingPlaces.length > 0
                    ? t('settings.places_missing', { list: d.missingPlaces.map((k) => t(`settings.place.${k}` as MessageKey)).join(', ') })
                    : t(detail)}
                </p>
              </div>
              {s !== 'services' && (
                <Button asChild variant={done ? 'ghost' : 'outline'}>
                  <Link to={WHERE[s]} aria-label={`${t(done ? 'settings.view' : 'settings.set_up')}: ${t(`settings.step.${s}`)}`}>
                    {t(done ? 'settings.view' : 'settings.set_up')}
                  </Link>
                </Button>
              )}
            </li>
          );
        })}
      </ol>
      {d.status === 'open' ? (
        <Button variant="outline" className="justify-self-start" onClick={() => setAsking('closed')}>
          {t('settings.close_outlet')}
        </Button>
      ) : (
        <Button size="lg" className="justify-self-start" disabled={NEEDED.some((s) => !d.steps[s])} onClick={() => setAsking('open')}>
          {t('settings.open_outlet')}
        </Button>
      )}
      {asking && <StatusChange to={asking} missing={missing} onClose={() => setAsking(null)} />}
    </div>
  );
}

function StatusChange({ to, missing, onClose }: { to: 'open' | 'closed'; missing: Step[]; onClose(): void }) {
  const { t } = useI18n();
  const b = useBranch();
  const outlet = useOutlet();
  const save = useAction({ refresh: useOutletKeys(), success: to === 'open' ? 'settings.now_open' : 'settings.now_closed', onDone: onClose });
  const values = outlet.data?.settings;
  return (
    <Confirm
      open
      onOpenChange={onClose}
      destructive={to === 'closed'}
      busy={save.busy || !values}
      title={t(to === 'open' ? 'settings.open_ask' : 'settings.close_ask', { name: b.name })}
      body={t(to === 'open' ? 'settings.open_body' : 'settings.close_body')}
      action={t(to === 'open' ? 'settings.open_outlet' : 'settings.close_outlet')}
      onConfirm={() => values && save.run({ method: 'PUT', path: `/v1/branches/${b.id}/settings`, body: { ...values, status: to } satisfies OutletValues })}
    >
      {to === 'open' && missing.length > 0 && <Note tone="attention">{t('settings.open_missing', { list: missing.map((s) => t(`settings.step.${s}`)).join(', ') })}</Note>}
    </Confirm>
  );
}
