import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';
import { Badge, Button, Confirm, Failed, Field, Note, Select } from '@/components/ui';
import { useI18n } from '@/lib/i18n';
import { useBranch, useSession } from '@/lib/session';
import { useAction } from '@/lib/use-action';
import { duration, usePrice } from '@/site/public/catalog.ts';
import { equipmentQuery } from '../people/equipment.tsx';
import { teamQuery } from '../people/team.tsx';
import { useLaunch } from '../settings/data.ts';
import { List, Row, Section } from '../stock/parts.tsx';
import { type Category, contentOf, formOf, MENU_KEYS, type MenuService, PLACES, timeline, type Version } from './data.ts';
import { OutletChecks } from './fields.tsx';

export function StatusBadge({ s }: { s: MenuService }) {
  const { t } = useI18n();
  const l = timeline(s);
  const state = s.status !== 'published' ? s.status : l.current ? 'published' : 'planned';
  return <Badge tone={state === 'published' ? 'success' : state === 'retired' ? 'neutral' : 'attention'}>{t(`menu.status.${state}`)}</Badge>;
}

/** Category and outlets belong to the service itself, so they change at once and not with a version. */
/** The words, price and steps are the same in every outlet that sells a service, so they need someone who manages the menu in all of them. */
export function useDecides(s: MenuService | null): boolean {
  const { session } = useSession();
  return s?.branchIds.every((id) => session?.branches.some((b) => b.id === id && b.permissions.includes('catalog.manage'))) ?? true;
}

export function WhereShown({ s, categories, onDone }: { s: MenuService; categories: readonly Category[]; onDone(): void }) {
  const { t, pick } = useI18n();
  const [categoryId, setCategory] = useState(s.categoryId);
  const [branchIds, setBranches] = useState(s.branchIds);
  const save = useAction({ refresh: MENU_KEYS, onDone });
  const shared = useDecides(s);
  const moved = categoryId !== s.categoryId;
  const changed = moved || [...branchIds].sort().join() !== [...s.branchIds].sort().join();
  return (
    <Section title={t('menu.where_shown')} hint={t('menu.where_shown_hint')}>
      <div className="grid gap-4">
        <Field label={t('menu.category')} className="sm:max-w-sm">
          <Select value={categoryId} disabled={!shared} onChange={(e) => setCategory(e.target.value)}>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {pick({ id: c.nameId, en: c.nameEn })}
              </option>
            ))}
          </Select>
        </Field>
        <OutletChecks value={branchIds} onValue={setBranches} />
        <Button
          variant="outline"
          className="justify-self-start"
          disabled={!changed}
          busy={save.busy}
          onClick={() => save.run({ method: 'PATCH', path: `/v1/services/${s.id}`, body: { ...(moved ? { categoryId } : {}), branchIds, version: s.version } })}
        >
          {t('menu.where_save')}
        </Button>
      </div>
    </Section>
  );
}

/** Which version applies when, and the way out of a planned change or a draft. */
export function Versions({ s, onDone }: { s: MenuService; onDone(): void }) {
  const { t, date, locale } = useI18n();
  const b = useBranch();
  const price = usePrice();
  const l = timeline(s);
  const decides = useDecides(s);
  const [asking, setAsking] = useState<Version | null>(null);
  const done = () => {
    setAsking(null);
    onDone();
  };
  const act = useAction({ refresh: MENU_KEYS, onDone: done });
  const on = (v: Version) => date(v.effectiveAt ?? 0, b.timeZone, 'full');
  const detail = (v: Version) => (
    <span className="tabular">
      {price(v)}, <span className="whitespace-nowrap">{duration(t, v.minutes)}</span>
    </span>
  );
  const drop = (v: Version) => {
    if (v.state === 'draft') act.run({ path: `/v1/services/${s.id}/drafts/${v.versionId}/discard` });
    // A planned version cannot be edited. The one in use now is planned again for the same moment, so nothing changes then.
    else if (l.current)
      act.run({ path: `/v1/services/${s.id}/versions`, body: { content: contentOf(formOf(s, l.current, locale)), publishAt: v.effectiveAt, version: s.version } });
  };
  return (
    <Section title={t('menu.versions')} hint={t('menu.versions_hint')}>
      <List label={t('menu.versions')}>
        {l.draft && (
          <Row
            title={t('menu.version_draft')}
            detail={detail(l.draft)}
            end={
              decides &&
              (l.current || l.planned.length > 0) && (
                <Button variant="ghost" onClick={() => setAsking(l.draft)}>
                  {t('menu.discard_draft')}
                </Button>
              )
            }
          />
        )}
        {[...l.planned].reverse().map((v) => (
          <Row
            key={v.versionId}
            title={t('menu.version_from', { date: on(v) })}
            detail={detail(v)}
            end={
              decides &&
              l.current && (
                <Button variant="ghost" onClick={() => setAsking(v)}>
                  {t('menu.cancel_planned')}
                </Button>
              )
            }
          />
        ))}
        {l.current && <Row title={t(s.status === 'retired' ? 'menu.version_last' : 'menu.version_now', { date: on(l.current) })} detail={detail(l.current)} />}
        {l.past.slice(0, 10).map((v) => (
          <Row key={v.versionId} title={<span className="font-normal">{t('menu.version_was', { date: on(v) })}</span>} detail={detail(v)} />
        ))}
      </List>
      {asking && (
        <Confirm
          open
          onOpenChange={() => setAsking(null)}
          busy={act.busy}
          title={t(asking.state === 'draft' ? 'menu.discard_ask' : 'menu.cancel_planned_ask', { date: on(asking) })}
          body={t(asking.state === 'draft' ? 'menu.discard_body' : 'menu.cancel_planned_body')}
          action={t(asking.state === 'draft' ? 'menu.discard_draft' : 'menu.cancel_planned')}
          onConfirm={() => drop(asking)}
        />
      )}
    </Section>
  );
}

export function Retire({ s, name, onDone }: { s: MenuService; name: string; onDone(): void }) {
  const { t } = useI18n();
  const [asking, setAsking] = useState(false);
  const back = s.status === 'retired';
  const l = timeline(s);
  const to = !back ? 'retired' : l.current || l.planned.length ? 'published' : 'draft';
  const save = useAction({
    refresh: MENU_KEYS,
    success: back ? 'menu.back_done' : 'menu.retired_done',
    onDone: () => {
      setAsking(false);
      onDone();
    },
  });
  return (
    <Section title={t(back ? 'menu.bring_back' : 'menu.retire')} hint={t(back ? 'menu.bring_back_hint' : 'menu.retire_hint')}>
      <Button variant="outline" onClick={() => setAsking(true)}>
        {t(back ? 'menu.bring_back' : 'menu.retire')}
      </Button>
      <Confirm
        open={asking}
        onOpenChange={setAsking}
        destructive={!back}
        busy={save.busy}
        title={t(back ? 'menu.bring_back_ask' : 'menu.retire_ask', { name })}
        body={t(!back ? 'menu.retire_body' : to === 'published' ? 'menu.bring_back_body' : 'menu.bring_back_draft')}
        action={t(back ? 'menu.bring_back' : 'menu.retire')}
        onConfirm={() => save.run({ method: 'PATCH', path: `/v1/services/${s.id}`, body: { status: to, version: s.version } })}
      />
    </Section>
  );
}

/** A published service still needs a person and a place before anyone can book it. */
export function BeforeBooking({ s }: { s: MenuService }) {
  const { t } = useI18n();
  const b = useBranch();
  const team = useQuery(teamQuery(b.id));
  const units = useQuery(equipmentQuery(b.id));
  const launch = useLaunch();
  const v = timeline(s).current;
  const failed = [team, units, launch].filter((q) => !q.data && q.error);
  if (s.status === 'published' && v && failed[0])
    return <Failed className="mb-8" part={t('menu.booking_check')} error={failed[0].error} onRetry={() => failed.forEach((q) => void q.refetch())} />;
  if (s.status !== 'published' || !v || !team.data || !units.data || !launch.data) return null;
  if (!s.branchIds.includes(b.id)) return <Note className="mb-8">{t('menu.not_here', { outlet: b.name })}</Note>;
  const kinds = PLACES.filter((k) => v.stages.some((x) => x.needs.some((n) => n.kind === k)) && !units.data.units.some((u) => u.kind === k));
  const nobody = !team.data.skills.some((k) => k.serviceId === s.id);
  const closed = launch.data.status !== 'open';
  if (!kinds.length && !nobody && !closed) return null;
  const link = (to: string, label: string) => (
    <Link to={to} className="inline-flex min-h-11 items-center font-bold underline underline-offset-4">
      {label}
    </Link>
  );
  return (
    <Note tone="attention" className="mb-8" title={t('menu.before_booking')}>
      <ul>
        {nobody && (
          <li>
            {t('menu.nobody')} {link('/team/people', t('menu.nobody_do'))}
          </li>
        )}
        {kinds.length > 0 && (
          <li>
            {t('menu.no_place', { list: kinds.map((k) => t(`menu.unit.${k}`)).join(', ') })} {link('/team/equipment', t('menu.no_place_do'))}
          </li>
        )}
        {closed && (
          <li>
            {t('menu.outlet_closed', { outlet: b.name })} {link('/team/outlet', t('menu.outlet_closed_do'))}
          </li>
        )}
      </ul>
    </Note>
  );
}
