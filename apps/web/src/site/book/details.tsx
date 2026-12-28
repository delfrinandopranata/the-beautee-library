import { useQuery } from '@tanstack/react-query';
import { type FormEvent, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { useMistakes } from '@/components/mistakes';
import { Button, Checkbox, Choices, Facts, Failed, Field, Input, Textarea } from '@/components/ui';
import { ApiFailure, get, unanswered } from '@/lib/api';
import { type Bilingual, useI18n } from '@/lib/i18n';
import { useSession } from '@/lib/session';
import { useAction } from '@/lib/use-action';
import type { Catalog, Outlet } from '../public/catalog.ts';
import type { Held } from './book.tsx';
import type { Plan } from './plan.ts';

type Contact = 'whatsapp' | 'phone' | 'email';
const GONE = new Set(['hold_expired', 'hold_not_found', 'resource_conflict', 'resource_blocked', 'quote_changed', 'already_submitted']);

export function Details({ held, outlet: b, catalog: c, plan, onLost }: { held: Held; outlet: Outlet; catalog: Catalog; plan: Plan; onLost(why: string): void }) {
  const { policy } = c;
  const { t, pick, date, time, zone, money, priceRange, locale, problem } = useI18n();
  const { session } = useSession();
  const go = useNavigate();
  const client = session?.user?.kind === 'client' ? session.user : null;
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [by, setBy] = useState<Contact>('whatsapp');
  const [note, setNote] = useState('');
  const [terms, setTerms] = useState(false);
  const [news, setNews] = useState(false);
  const [tried, setTried] = useState(false);
  const left = useMinutesLeft(held.expiresAt);
  const book = useAction<{ visitId: string; token: string }>({ success: null, quiet: true, refresh: [['my-visits']] });
  // Without an answer the visit may well be booked. Only asking again can tell, so the page stays.
  const unsure = unanswered(book.error);
  useEffect(() => {
    if (left <= 0 && !book.busy && !unsure) onLost(problem(new ApiFailure(409, 'hold_expired', '')));
  }, [left, book.busy, unsure, onLost, problem]);

  const badPhone = !client && !/^\+?[\d\s-]{8,20}$/.test(phone.trim());
  const mistakes = useMistakes([
    ...(client
      ? []
      : [
          { place: 'book-name', label: t('common.name'), wrong: !name.trim() },
          { place: 'book-phone', label: t('common.phone'), wrong: badPhone },
        ]),
    { place: 'book-terms', label: t('site.terms'), wrong: !terms },
  ]);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (mistakes.stop()) return;
    try {
      const r = await book.runAsync({
        path: '/v1/bookings',
        body: {
          holdId: held.holdId,
          contact: client ? null : { name: name.trim(), phone: phone.trim(), email: email.trim(), preference: by },
          policyId: held.quote.policyId,
          acceptTotal: held.quote.total,
          note: note.trim(),
          marketing: news,
          locale,
        },
      });
      // Someone signed in finds the visit in their account. Anyone else needs the private link.
      go(client ? `/visits/${r.visitId}` : `/visit#${r.token}`, { replace: true, state: { booked: !client } });
    } catch (err) {
      if (err instanceof ApiFailure && GONE.has(err.code)) onLost(problem(err));
    }
  };
  // The time is held for this client, so it already shows what their packages will pay for.
  const mine = useQuery({
    queryKey: ['held', held.holdId],
    queryFn: () => get<{ items: { id: string; title: Bilingual; pack: { nameId: string; nameEn: string } | null }[] }>(`/v1/visits/${held.holdId}`),
    enabled: client !== null,
    retry: false,
  });
  const covered = (mine.data?.items ?? []).flatMap((i) => (i.pack ? [{ id: i.id, item: pick(i.title), name: pick({ id: i.pack.nameId, en: i.pack.nameEn }) }] : []));
  const estimate = held.quote.priceState === 'estimate';
  const chosen = plan.picks.flatMap((p, n) => {
    const s = c.services.find((x) => x.id === p.serviceId);
    if (!s) return [];
    const staff = held.staff[n];
    const more = [...s.options.filter((o) => p.optionIds.includes(o.id)).map((o) => pick(o.name)), ...(staff ? [t('account.with', { staff })] : [])];
    return [
      // biome-ignore lint/suspicious/noArrayIndexKey: the same service can be chosen twice, so its place is its identity
      <li key={`${s.id}-${n}`}>
        {pick(s.name)}
        {more.length > 0 && <span className="block font-normal text-muted-foreground">{more.join(', ')}</span>}
      </li>,
    ];
  });
  return (
    <form onSubmit={submit} noValidate className="grid gap-8">
      {mistakes.list}
      <section className="grid gap-3">
        <Facts
          items={[
            {
              key: 'when',
              label: t('booking.when'),
              value: (
                <>
                  {date(held.start, b.timeZone, 'full')},{' '}
                  <span className="inline-block">
                    {time(held.start, b.timeZone)}–{time(held.end, b.timeZone)} {zone(b.timeZone)}
                  </span>
                </>
              ),
            },
            { key: 'what', label: t('booking.services'), value: <ul className="grid gap-1">{chosen}</ul> },
            { key: 'where', label: t('common.outlet'), value: b.name },
            { key: 'total', label: t(estimate ? 'booking.estimate' : 'common.total'), value: priceRange(held.quote.total, held.quote.totalMax) },
            ...(held.quote.deposit ? [{ key: 'deposit', label: t('booking.deposit'), value: money(held.quote.deposit) }] : []),
          ]}
        />
        {covered.map((c) => (
          <p key={c.id} className="font-bold">
            {t('booking.pack_pays', { item: c.item, name: c.name })}
          </p>
        ))}
        <p className="text-muted-foreground">{t('booking.held', { n: Math.max(1, left) })}</p>
        {/* Announced once near the end, not every minute. */}
        <p role="status" className="sr-only">
          {left === 2 ? t('booking.held_ending') : ''}
        </p>
      </section>
      <section className="grid gap-5">
        <h2>{t('booking.contact')}</h2>
        {client ? (
          <p>{t('booking.as_client', { name: client.name })}</p>
        ) : (
          <>
            <p className="-mt-2 text-muted-foreground">
              {t('booking.no_account')}{' '}
              <Link className="underline underline-offset-4" to="/account">
                {t('booking.sign_in')}
              </Link>
            </p>
            <div id="book-name">
              <Field label={t('common.name')} error={tried && !name.trim() ? t('booking.need_name') : undefined}>
                <Input autoComplete="name" maxLength={80} required value={name} onChange={(e) => setName(e.target.value)} />
              </Field>
            </div>
            <div id="book-phone">
              <Field label={t('common.phone')} error={tried && badPhone ? t('booking.need_phone') : undefined}>
                <Input type="tel" autoComplete="tel" maxLength={20} required value={phone} onChange={(e) => setPhone(e.target.value)} />
              </Field>
            </div>
            <Field label={t('common.email')} optional={by !== 'email'}>
              <Input type="email" autoComplete="email" maxLength={120} value={email} onChange={(e) => setEmail(e.target.value)} />
            </Field>
            <div className="grid gap-2">
              <p className="font-bold">{t('booking.reach')}</p>
              <Choices<Contact>
                layout="chips"
                label={t('booking.reach')}
                value={by}
                onValue={setBy}
                options={[
                  { value: 'whatsapp', label: 'WhatsApp' },
                  { value: 'phone', label: t('booking.call') },
                  { value: 'email', label: t('common.email') },
                ]}
              />
            </div>
          </>
        )}
        <Field label={t('booking.note')} hint={t('booking.note_hint')} optional>
          <Textarea maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
      </section>
      <section className="grid gap-3">
        <h2>{t('site.terms')}</h2>
        {policy && <p className="max-w-prose whitespace-pre-line rounded-lg bg-secondary px-4 py-3 text-secondary-foreground">{pick(policy.terms)}</p>}
        {held.quote.deposit > 0 && <p className="max-w-prose">{t('booking.deposit_hint', { amount: money(held.quote.deposit) })}</p>}
        <div id="book-terms">
          <Checkbox
            aria-invalid={tried && !terms ? true : undefined}
            label={t(estimate ? 'booking.accept_estimate' : 'booking.accept')}
            {...(tried && !terms ? { hint: <span className="font-bold text-destructive">{t('booking.need_terms')}</span> } : {})}
            checked={terms}
            onCheckedChange={(v) => setTerms(v === true)}
          />
        </div>
        <Checkbox label={t('booking.news')} hint={t('booking.news_hint')} checked={news} onCheckedChange={(v) => setNews(v === true)} />
      </section>
      {book.error && !(book.error instanceof ApiFailure && GONE.has(book.error.code)) && <Failed error={book.error} />}
      <Button type="submit" size="lg" busy={book.busy} className="sm:justify-self-start">
        {t(held.quote.deposit ? 'booking.send_deposit' : 'booking.confirm')}
      </Button>
    </form>
  );
}

function useMinutesLeft(until: string): number {
  const end = Date.parse(until);
  const read = () => Math.ceil((end - Date.now()) / 60_000);
  const [left, set] = useState(read);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `read` only depends on the end time
  useEffect(() => {
    const id = setInterval(() => set(read()), 5000);
    return () => clearInterval(id);
  }, [end]);
  return left;
}
