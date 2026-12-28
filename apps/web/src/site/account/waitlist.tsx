import { useQuery } from '@tanstack/react-query';
import { addDays, toLocal } from '@tbl/domain';
import { type FormEvent, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { PageHeader } from '@/components/chrome';
import { Missing, useMistakes } from '@/components/mistakes';
import { Button, Checkbox, Choices, Empty, Failed, Field, Input, Loaded, Select } from '@/components/ui';
import { WishFields, type WishValue, wishParts } from '@/components/wish';
import { get } from '@/lib/api';
import { type Bilingual, useI18n } from '@/lib/i18n';
import { useAction } from '@/lib/use-action';
import { missingGroups, readPlan, writePlan } from '../book/plan.ts';
import { Page, useClient } from './parts.tsx';

interface Catalog {
  branches: { id: string; slug: string; name: string }[];
  branch: { id: string; slug: string; name: string; timeZone: string; onlineBooking: boolean } | null;
  services: { id: string; name: Bilingual; options: { id: string; groupKey: string | null; required: boolean; name: Bilingual }[] }[];
  specialists: { id: string; name: string; serviceIds: string[] }[];
}

/** Join the waiting list. The booking page links here with the whole plan in the address. */
export default function JoinWaitlistPage() {
  const { t } = useI18n();
  const [params, setParams] = useSearchParams();
  const slug = params.get('branch') ?? '';
  const q = useQuery({ queryKey: ['waitlist-catalog', slug], queryFn: () => get<Catalog>(`/v1/catalog${/^[a-z0-9-]+$/.test(slug) ? `?branch=${slug}` : ''}`) });
  return (
    <Page>
      <PageHeader title={t('account.join')} description={t('account.join_hint')} />
      <Loaded query={q}>
        {(c) =>
          c.branch?.onlineBooking && c.services.length ? (
            <JoinForm key={c.branch.id} catalog={c} branch={c.branch} onBranch={(s) => setParams(writePlan({ ...readPlan(params), branch: s }), { replace: true })} />
          ) : (
            <Empty title={t('account.join_closed')}>{t('account.join_closed_hint')}</Empty>
          )
        }
      </Loaded>
    </Page>
  );
}

function JoinForm({ catalog: c, branch, onBranch }: { catalog: Catalog; branch: NonNullable<Catalog['branch']>; onBranch(slug: string): void }) {
  const { t, pick, locale } = useI18n();
  const [params] = useSearchParams();
  const { client } = useClient();
  const today = toLocal(Math.floor(Date.now() / 1000), branch.timeZone).date;
  const plan = readPlan(params);
  const first = plan.date >= today ? plan.date : today;
  const offered = plan.picks.flatMap((p) => {
    const of = c.services.find((s) => s.id === p.serviceId);
    return of ? [{ ...p, of, optionIds: p.optionIds.filter((o) => of.options.some((x) => x.id === o)) }] : [];
  });
  // Several services come from the booking page as they were chosen there, and are changed there.
  const several = offered.length > 1 ? offered : null;
  const [service, setService] = useState(offered[0]?.serviceId ?? '');
  const [options, setOptions] = useState<string[]>(offered[0]?.optionIds ?? []);
  const [staff, setStaff] = useState(offered[0]?.staffId ?? '');
  const [wish, setWish] = useState<WishValue>({ dateFrom: first, dateTo: addDays(first, 6), minuteFrom: 0, minuteTo: 1440, weekdays: [0, 1, 2, 3, 4, 5, 6] });
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [by, setBy] = useState<'whatsapp' | 'phone' | 'email'>('whatsapp');
  const [ok, setOk] = useState(false);
  const [tried, setTried] = useState(false);
  const [done, setDone] = useState<'joined' | 'updated' | null>(null);
  const join = useAction<{ updated: boolean }>({ success: null, quiet: true, refresh: [['my-waitlist']], onDone: (r) => setDone(r.updated ? 'updated' : 'joined') });
  const chosen = c.services.find((s) => s.id === service);
  const list = chosen?.options.filter((o) => options.includes(o.id)).map((o) => o.id) ?? [];
  const groups = [...new Set(chosen?.options.filter((o) => o.required && o.groupKey).map((o) => o.groupKey) ?? [])];
  const wanted = several ?? (chosen ? [{ of: chosen, serviceId: service, optionIds: list, staffId: staff || null }] : []);
  const complete = wanted.length > 0 && wanted.every((w) => missingGroups(w.of, w.optionIds).length === 0);
  const people = c.specialists.filter((s) => s.serviceIds.includes(service));
  const open = groups.filter((g) => !chosen?.options.some((o) => o.groupKey === g && list.includes(o.id)));
  const mistakes = useMistakes([
    several ? { place: 'join-services', label: t('account.services'), wrong: !complete } : { place: 'join-service', label: t('account.service'), wrong: !chosen },
    ...groups.map((g) => ({ place: `join-${g}`, label: t('account.variation'), wrong: open.includes(g) })),
    ...wishParts(wish, t),
    ...(client
      ? []
      : [
          { place: 'join-name', label: t('common.name'), wrong: !name.trim() },
          { place: 'join-phone', label: t('common.phone'), wrong: phone.trim().length < 8 },
          { place: 'join-email', label: t('common.email'), wrong: by === 'email' && !/^\S+@\S+$/.test(email.trim()) },
        ]),
    { place: 'join-ok', label: t('account.join_agree'), wrong: !ok },
  ]);
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setTried(true);
    // Asking each field makes it show its own message. The list then names all that is missing, also what is no field.
    const valid = e.currentTarget.checkValidity();
    if (mistakes.stop() || !valid) return;
    join.run({
      path: '/v1/waitlist',
      body: {
        branchId: branch.id,
        selections: wanted.map((w) => ({
          serviceId: w.serviceId,
          optionIds: w.optionIds,
          staffId: c.specialists.some((p) => p.id === w.staffId && p.serviceIds.includes(w.serviceId)) ? w.staffId : null,
        })),
        ...wish,
        contact: client ? null : { name: name.trim(), phone: phone.trim(), email: by === 'email' ? email.trim() : '', preference: by },
        contactOk: true,
        locale,
      },
    });
  };
  if (done)
    return (
      <div role="status" className="grid justify-items-start gap-3">
        <h2>{t('account.join_done')}</h2>
        {done === 'updated' && <p className="max-w-prose">{t('account.join_updated')}</p>}
        <p className="max-w-prose">{t(client ? 'account.join_done_client' : 'account.join_done_guest')}</p>
        <Button asChild variant="outline">
          <Link to={client ? '/visits' : '/'}>{t(client ? 'account.my_visits' : 'account.to_services')}</Link>
        </Button>
      </div>
    );
  return (
    <form onSubmit={submit} noValidate className="grid gap-6">
      {mistakes.list}
      {join.error && <Failed error={join.error} />}
      {c.branches.length > 1 && (
        <Field label={t('common.outlet')}>
          <Select value={branch.slug} onChange={(e) => onBranch(e.target.value)}>
            {c.branches.map((b) => (
              <option key={b.id} value={b.slug}>
                {b.name}
              </option>
            ))}
          </Select>
        </Field>
      )}
      {several && (
        <section id="join-services" className="grid gap-2">
          <h2 className="text-xl">{t('account.services')}</h2>
          <ul className="border-t border-border">
            {several.map((s) => (
              <li key={s.serviceId} className="border-b border-border py-3">
                <span className="block font-bold">{pick(s.of.name)}</span>
                <span className="block text-muted-foreground">
                  {[
                    ...s.of.options.filter((o) => s.optionIds.includes(o.id)).map((o) => pick(o.name)),
                    c.specialists.find((p) => p.id === s.staffId)?.name ?? t('account.anyone'),
                  ].join(', ')}
                </span>
              </li>
            ))}
          </ul>
          <p className="text-muted-foreground">{t('account.join_together')}</p>
          <div>
            <Button asChild variant="outline">
              <Link to={`/book?${writePlan(plan)}`}>{t('booking.edit_services')}</Link>
            </Button>
          </div>
        </section>
      )}
      {!several && (
        <>
          <div id="join-service">
            <Field label={t('account.service')}>
              <Select
                required
                value={service}
                onChange={(e) => {
                  setService(e.target.value);
                  setOptions([]);
                }}
              >
                <option value="">{t('account.choose_service')}</option>
                {c.services.map((s) => (
                  <option key={s.id} value={s.id}>
                    {pick(s.name)}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          {groups.map((g) => {
            const of = chosen?.options.filter((o) => o.groupKey === g) ?? [];
            return (
              <fieldset
                key={g}
                id={`join-${g}`}
                aria-label={t('account.variation')}
                aria-describedby={tried && open.includes(g) ? `join-${g}-error` : undefined}
                className="grid gap-2"
              >
                <p className="font-bold">{t('account.variation')}</p>
                <Choices
                  layout="chips"
                  label={t('account.variation')}
                  value={of.find((o) => list.includes(o.id))?.id ?? null}
                  onValue={(v) => setOptions([...list.filter((x) => !of.some((o) => o.id === x)), v])}
                  options={of.map((o) => ({ value: o.id, label: pick(o.name) }))}
                />
                {tried && open.includes(g) && <Missing id={`join-${g}-error`}>{t('common.wrong.choose')}</Missing>}
              </fieldset>
            );
          })}
          {people.length > 0 && (
            <Field label={t('account.staff')}>
              <Select value={people.some((p) => p.id === staff) ? staff : ''} onChange={(e) => setStaff(e.target.value)}>
                <option value="">{t('account.anyone')}</option>
                {people.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </Select>
            </Field>
          )}
        </>
      )}
      <WishFields value={wish} onValue={setWish} min={today} />
      {!client && (
        <>
          <div className="grid gap-4 sm:grid-cols-2">
            <div id="join-name">
              <Field label={t('common.name')}>
                <Input required maxLength={80} autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} />
              </Field>
            </div>
            <div id="join-phone">
              <Field label={t('common.phone')}>
                <Input type="tel" required minLength={8} maxLength={20} autoComplete="tel" value={phone} onChange={(e) => setPhone(e.target.value)} />
              </Field>
            </div>
          </div>
          <div className="grid gap-2">
            <p className="font-bold">{t('account.join_by')}</p>
            <Choices<typeof by>
              layout="chips"
              label={t('account.join_by')}
              value={by}
              onValue={setBy}
              options={(['whatsapp', 'phone', 'email'] as const).map((v) => ({ value: v, label: t(`account.contact.${v}`) }))}
            />
          </div>
          {by === 'email' && (
            <div id="join-email">
              <Field label={t('common.email')}>
                <Input type="email" required maxLength={120} autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
              </Field>
            </div>
          )}
        </>
      )}
      <div id="join-ok">
        <Checkbox
          label={t('account.join_ok')}
          aria-invalid={tried && !ok ? true : undefined}
          hint={tried && !ok ? <span className="font-bold text-destructive">{t('booking.need_terms')}</span> : t('account.join_ok_hint')}
          checked={ok}
          onCheckedChange={(x) => setOk(x === true)}
        />
      </div>
      <div>
        <Button type="submit" size="lg" busy={join.busy}>
          {t('account.join_save')}
        </Button>
      </div>
    </form>
  );
}
