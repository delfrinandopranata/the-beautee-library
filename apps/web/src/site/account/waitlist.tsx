import { useQuery } from '@tanstack/react-query';
import { addDays, toLocal } from '@tbl/domain';
import { type FormEvent, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { PageHeader } from '@/components/chrome';
import { Button, Checkbox, Choices, Empty, Failed, Field, Input, Loaded, Select } from '@/components/ui';
import { WishFields, type WishValue, wishProblem } from '@/components/wish';
import { get } from '@/lib/api';
import { dateOr } from '@/lib/dates';
import { type Bilingual, useI18n } from '@/lib/i18n';
import { useAction } from '@/lib/use-action';
import { Page, useClient } from './parts.tsx';

interface Catalog {
  branches: { id: string; slug: string; name: string }[];
  branch: { id: string; slug: string; name: string; timeZone: string; onlineBooking: boolean } | null;
  services: { id: string; name: Bilingual; options: { id: string; groupKey: string | null; required: boolean; name: Bilingual }[] }[];
  specialists: { id: string; name: string; serviceIds: string[] }[];
}

/** Join the waiting list. The booking page links here with ?branch, ?service, ?options, ?staff and ?date. */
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
            <JoinForm key={c.branch.id} catalog={c} branch={c.branch} onBranch={(s) => setParams({ branch: s }, { replace: true })} />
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
  const asked = params.get('date') ?? '';
  const first = asked >= today ? dateOr(asked, today) : today;
  const [service, setService] = useState(c.services.find((s) => s.id === params.get('service'))?.id ?? '');
  const [options, setOptions] = useState<string[]>((params.get('options') ?? '').split(',').filter(Boolean));
  const [staff, setStaff] = useState(params.get('staff') ?? '');
  const [wish, setWish] = useState<WishValue>({ dateFrom: first, dateTo: addDays(first, 6), minuteFrom: 0, minuteTo: 1440, weekdays: [0, 1, 2, 3, 4, 5, 6] });
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [by, setBy] = useState<'whatsapp' | 'phone' | 'email'>('whatsapp');
  const [ok, setOk] = useState(false);
  const [done, setDone] = useState<'joined' | 'updated' | null>(null);
  const join = useAction<{ updated: boolean }>({ success: null, quiet: true, refresh: [['my-waitlist']], onDone: (r) => setDone(r.updated ? 'updated' : 'joined') });
  const chosen = c.services.find((s) => s.id === service);
  const list = chosen?.options.filter((o) => options.includes(o.id)).map((o) => o.id) ?? [];
  const groups = [...new Set(chosen?.options.filter((o) => o.required && o.groupKey).map((o) => o.groupKey) ?? [])];
  const complete = chosen && groups.every((g) => chosen.options.some((o) => o.groupKey === g && list.includes(o.id)));
  const people = c.specialists.filter((s) => s.serviceIds.includes(service));
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!complete || !ok || wishProblem(wish)) return;
    join.run({
      path: '/v1/waitlist',
      body: {
        branchId: branch.id,
        selections: [{ serviceId: service, optionIds: list, staffId: people.some((p) => p.id === staff) ? staff : null }],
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
    <form onSubmit={submit} className="grid gap-6">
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
      {groups.map((g) => {
        const of = chosen?.options.filter((o) => o.groupKey === g) ?? [];
        return (
          <div key={g} className="grid gap-2">
            <p className="font-bold">{t('account.variation')}</p>
            <Choices
              layout="chips"
              label={t('account.variation')}
              value={of.find((o) => list.includes(o.id))?.id ?? null}
              onValue={(v) => setOptions([...list.filter((x) => !of.some((o) => o.id === x)), v])}
              options={of.map((o) => ({ value: o.id, label: pick(o.name) }))}
            />
          </div>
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
      <WishFields value={wish} onValue={setWish} min={today} />
      {!client && (
        <>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t('common.name')}>
              <Input required maxLength={80} autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} />
            </Field>
            <Field label={t('common.phone')}>
              <Input type="tel" required minLength={8} maxLength={20} autoComplete="tel" value={phone} onChange={(e) => setPhone(e.target.value)} />
            </Field>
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
            <Field label={t('common.email')}>
              <Input type="email" required maxLength={120} autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
            </Field>
          )}
        </>
      )}
      <Checkbox label={t('account.join_ok')} hint={t('account.join_ok_hint')} checked={ok} onCheckedChange={(x) => setOk(x === true)} />
      <div>
        <Button type="submit" size="lg" busy={join.busy} disabled={!complete || !ok || wishProblem(wish) !== null}>
          {t('account.join_save')}
        </Button>
      </div>
    </form>
  );
}
