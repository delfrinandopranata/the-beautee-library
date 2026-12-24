import { useQuery } from '@tanstack/react-query';
import { Check, X } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { Link } from 'react-router';
import { Badge, Button, Choices, Confirm, Field, Loaded, Note, Select, Textarea } from '@/components/ui';
import { get } from '@/lib/api';
import { homeZone } from '@/lib/currency';
import { type Bilingual, useI18n } from '@/lib/i18n';
import { useAction } from '@/lib/use-action';
import { MyData } from './my-data.tsx';

type Purpose = 'private_photo' | 'portfolio' | 'marketing' | 'testimonial';
type Kind = 'access' | 'correction' | 'deletion';
interface Choice {
  purpose: Purpose;
  granted: boolean;
  history: { granted: boolean; at: number }[];
  document: string | null;
  text: Bilingual | null;
}
interface Mine {
  choices: Choice[];
  birthday: { given: boolean; month: number | null; day: number | null; text: Bilingual; document: string };
  requests: {
    id: string;
    kind: Kind;
    detail: string;
    state: 'open' | 'verified' | 'done' | 'declined';
    outcome: string;
    dueAt: number;
    createdAt: number;
    doneAt: number | null;
    version: number;
  }[];
  answerDays: number;
  retention: {
    subject: 'sessions' | 'idempotency' | 'notifications' | 'guest_links' | 'invites' | 'queue_tickets' | 'expired_holds' | 'intakes' | 'care_notes' | 'photos';
    days: number;
  }[];
}
const KEY = ['my-privacy'];
// An account is not tied to one outlet, so dates here use the salon's home zone.

export function Center() {
  const { t } = useI18n();
  const q = useQuery({ queryKey: KEY, queryFn: () => get<Mine>('/v1/me/privacy') });
  return (
    <Loaded query={q}>
      {(d) => (
        <div className="mb-12 grid gap-10">
          <section>
            <h2>{t('privacy.choices')}</h2>
            <p className="mb-4 text-muted-foreground">{t('privacy.choices_hint')}</p>
            <ul className="border-t border-border">
              {d.choices.map((c) => (
                <ChoiceRow key={c.purpose} c={c} />
              ))}
              <Birthday key={`${d.birthday.month}-${d.birthday.day}`} b={d.birthday} />
            </ul>
          </section>
          <section>
            <h2>{t('privacy.your_data')}</h2>
            <p className="mb-4 text-muted-foreground">{t('privacy.your_data_hint')}</p>
            <MyData />
          </section>
          <Requests d={d} />
          {d.retention.length > 0 && (
            <section>
              <h2>{t('privacy.kept_for')}</h2>
              <ul className="mt-3 border-t border-border">
                {d.retention.map((r) => (
                  <li key={r.subject} className="flex justify-between gap-4 border-b border-border py-2">
                    <span>{t(`privacy.subject.${r.subject}`)}</span>
                    <span className="tabular font-bold">{t('crm.n_days', { n: r.days })}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      )}
    </Loaded>
  );
}

function State({ on }: { on: boolean }) {
  const { t } = useI18n();
  return (
    <Badge tone={on ? 'success' : 'neutral'} icon={on ? Check : X}>
      {t(on ? 'privacy.allowed' : 'privacy.not_allowed')}
    </Badge>
  );
}

function ChoiceRow({ c }: { c: Choice }) {
  const { t, pick, date } = useI18n();
  const save = useAction({ refresh: [KEY] });
  // Publishing a review is agreed to beside the review itself, so here it can only be taken back.
  const only = c.purpose === 'testimonial';
  return (
    <li className="border-b border-border py-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3>{t(`privacy.purpose.${c.purpose}`)}</h3>
        <State on={c.granted} />
      </div>
      <p className="mt-1 max-w-prose">{c.text ? pick(c.text) : t('privacy.testimonial_text')}</p>
      <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2">
        {(c.granted || !only) && (
          <Button
            variant="outline"
            busy={save.busy}
            aria-label={`${t(c.granted ? 'privacy.withdraw' : 'privacy.allow')}: ${t(`privacy.purpose.${c.purpose}`)}`}
            onClick={() => save.run({ path: '/v1/me/privacy/choices', body: { purpose: c.purpose, granted: !c.granted, document: c.document ?? '' } })}
          >
            {t(c.granted ? 'privacy.withdraw' : 'privacy.allow')}
          </Button>
        )}
        {c.history.length > 0 && (
          <details>
            <summary className="inline-flex min-h-11 cursor-pointer items-center underline underline-offset-4">{t('privacy.history')}</summary>
            <ul>
              {c.history.map((h, i) => (
                <li key={`${h.at}${String(i)}`}>{t(h.granted ? 'privacy.history_yes' : 'privacy.history_no', { date: date(h.at, homeZone(), 'full') })}</li>
              ))}
            </ul>
          </details>
        )}
      </div>
    </li>
  );
}

function Birthday({ b }: { b: Mine['birthday'] }) {
  const { t, pick, locale } = useI18n();
  const [open, setOpen] = useState(false);
  const [day, setDay] = useState(String(b.day ?? ''));
  const [month, setMonth] = useState(String(b.month ?? ''));
  const save = useAction({ refresh: [KEY], onDone: () => setOpen(false) });
  const tag = locale === 'en' ? 'en-ID' : 'id-ID';
  const name = (m: number) => new Intl.DateTimeFormat(tag, { month: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(2024, m - 1, 1)));
  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.run({ method: 'PUT', path: '/v1/me/birthday', body: { birthday: { month: Number(month), day: Number(day) }, document: b.document } });
  };
  return (
    <li className="border-b border-border py-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3>{t('privacy.purpose.birthday')}</h3>
        <State on={b.given} />
      </div>
      <p className="mt-1 max-w-prose">{pick(b.text)}</p>
      {b.given && b.day && b.month && (
        <p className="mt-1 font-bold">
          {b.day} {name(b.month)}
        </p>
      )}
      {open && !b.given ? (
        <form onSubmit={submit} className="mt-3 flex flex-wrap items-end gap-3">
          <Field label={t('privacy.day')}>
            <Select required value={day} onChange={(e) => setDay(e.target.value)}>
              <option value="">{t('privacy.pick')}</option>
              {Array.from({ length: 31 }, (_, i) => (
                <option key={String(i)}>{i + 1}</option>
              ))}
            </Select>
          </Field>
          <Field label={t('privacy.month')}>
            <Select required value={month} onChange={(e) => setMonth(e.target.value)}>
              <option value="">{t('privacy.pick')}</option>
              {Array.from({ length: 12 }, (_, i) => (
                <option key={String(i)} value={i + 1}>
                  {name(i + 1)}
                </option>
              ))}
            </Select>
          </Field>
          <Button type="submit" busy={save.busy}>
            {t('privacy.birthday_allow')}
          </Button>
        </form>
      ) : (
        <Button
          variant="outline"
          className="mt-3"
          busy={save.busy}
          onClick={() => (b.given ? save.run({ method: 'PUT', path: '/v1/me/birthday', body: { birthday: null, document: '' } }) : setOpen(true))}
        >
          {t(b.given ? 'privacy.birthday_remove' : 'privacy.birthday_add')}
        </Button>
      )}
    </li>
  );
}

const KINDS: readonly Kind[] = ['correction', 'deletion', 'access'];

function Requests({ d }: { d: Mine }) {
  const { t, date } = useI18n();
  const [kind, setKind] = useState<Kind | null>(null);
  const [detail, setDetail] = useState('');
  const [cancel, setCancel] = useState<Mine['requests'][number] | null>(null);
  const send = useAction({
    refresh: [KEY],
    success: 'privacy.request_sent',
    onDone: () => {
      setKind(null);
      setDetail('');
    },
  });
  const back = useAction({ refresh: [KEY], success: 'privacy.request_back_done', onDone: () => setCancel(null) });
  const day = (at: number) => date(at, homeZone(), 'full');
  const open = (k: Kind) => d.requests.some((r) => r.kind === k && (r.state === 'open' || r.state === 'verified'));
  const submit = (e: FormEvent) => {
    e.preventDefault();
    send.run({ path: '/v1/me/privacy/requests', body: { kind, detail: detail.trim() } });
  };
  return (
    <section>
      <h2>{t('privacy.ask_us')}</h2>
      <p className="mb-4 text-muted-foreground">
        {t('privacy.ask_us_hint', { n: d.answerDays })}{' '}
        <Link className="underline underline-offset-4" to="/account?tab=details">
          {t('privacy.change_yourself')}
        </Link>
      </p>
      {d.requests.length > 0 && (
        <ul className="mb-6 border-t border-border" aria-label={t('privacy.your_requests')}>
          {d.requests.map((r) => (
            <li key={r.id} className="flex flex-wrap items-start justify-between gap-3 border-b border-border py-3">
              <div className="min-w-0 flex-1 basis-60">
                <p className="font-bold">{t(`privacy.ask.${r.kind}`)}</p>
                <p className="text-muted-foreground">
                  {t('privacy.asked_on', { date: day(r.createdAt) })}{' '}
                  {r.state === 'open' || r.state === 'verified'
                    ? t('privacy.answer_until', { date: day(r.dueAt) })
                    : r.doneAt
                      ? t('privacy.answered_on', { date: day(r.doneAt) })
                      : ''}
                </p>
                {r.outcome && r.outcome !== 'merged' && <p className="mt-1 whitespace-pre-line">{r.outcome === 'taken_back' ? t('privacy.you_took_back') : r.outcome}</p>}
              </div>
              <Badge tone={r.state === 'done' ? 'success' : r.state === 'declined' ? 'neutral' : 'attention'}>{t(`privacy.state.${r.state}`)}</Badge>
              {(r.state === 'open' || r.state === 'verified') && (
                <Button variant="outline" onClick={() => setCancel(r)}>
                  {t('privacy.take_back')}
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      <form onSubmit={submit} className="grid gap-4">
        <Choices
          label={t('privacy.ask_us')}
          value={kind}
          onValue={(v) => setKind(v)}
          options={KINDS.map((k) => ({ value: k, label: t(`privacy.ask.${k}`), hint: t(open(k) ? 'privacy.already_asked' : `privacy.ask_hint.${k}`), disabled: open(k) }))}
        />
        {kind && (
          <>
            {kind === 'deletion' && <Note tone="attention">{t('privacy.delete_warning')}</Note>}
            <Field label={t(kind === 'correction' ? 'privacy.what_wrong' : 'privacy.anything_else')} optional={kind !== 'correction'}>
              <Textarea
                required={kind === 'correction'}
                minLength={kind === 'correction' ? 5 : undefined}
                maxLength={1000}
                value={detail}
                onChange={(e) => setDetail(e.target.value)}
              />
            </Field>
            <Button type="submit" className="justify-self-start" busy={send.busy}>
              {t('privacy.send_request')}
            </Button>
          </>
        )}
      </form>
      {cancel && (
        <Confirm
          open
          onOpenChange={(o) => !o && setCancel(null)}
          title={t('privacy.take_back_title')}
          body={t('privacy.take_back_body')}
          action={t('privacy.take_back')}
          destructive={false}
          busy={back.busy}
          onConfirm={() => back.run({ path: `/v1/me/privacy/requests/${cancel.id}/cancel`, body: { version: cancel.version } })}
        />
      )}
    </section>
  );
}
