import { useState } from 'react';
import { Badge, Button, Card, Confirm, Sheet } from '@/components/ui';
import { type MessageKey, useI18n } from '@/lib/i18n';
import { useAction } from '@/lib/use-action';
import type { ClientCare, ClientConsent, ClientForm, Offer } from './data.ts';
import { QuestionForm } from './questions.tsx';

/** Everything on the page follows from the visit, so an answer refreshes all of it. */
const EVERYTHING = [[]];

/** Extra work or a new price. Nothing counts until the client says yes here. */
export function Offers({ base, care }: { base: string; care: ClientCare }) {
  const { t } = useI18n();
  const open = care.changes.filter((c) => c.state === 'proposed');
  const decided = care.changes.filter((c) => c.state === 'accepted' || c.state === 'declined');
  if (!open.length && !decided.length) return null;
  return (
    <section className="grid gap-3" aria-labelledby="care-offers">
      <h2 id="care-offers">{t('care.offer.title')}</h2>
      {open.map((c) => (
        <OpenOffer key={c.id} base={base} offer={c} />
      ))}
      {decided.length > 0 && (
        <ul className="divide-y divide-border border-y border-border">
          {decided.map((c) => (
            <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
              <OfferLine offer={c} />
              <Badge tone={c.state === 'accepted' ? 'success' : 'neutral'}>{t(`care.offer.${c.state as 'accepted' | 'declined'}`)}</Badge>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function OfferLine({ offer: c }: { offer: Offer }) {
  const { t, pick, money, number } = useI18n();
  const material = c.materials.map((m) => t('care.offer.material_line', { name: m.name, amount: `${number(m.qty)} ${t(`stock.unit.${m.unit}`)}` })).join(', ');
  const price =
    c.priceDelta === 0
      ? t('care.offer.same_price')
      : c.priceDelta > 0
        ? t('care.offer.more', { price: money(c.priceDelta) })
        : t('care.offer.less', { price: money(-c.priceDelta) });
  return (
    <div className="min-w-0">
      <p className="font-bold">{pick(c.title)}</p>
      <p className="tabular">
        {price}
        {c.minutesDelta > 0 && `, ${t('care.offer.longer', { n: c.minutesDelta })}`}
      </p>
      {material && <p>{t('care.offer.material', { list: material })}</p>}
      {c.note && <p className="text-muted-foreground">{c.note}</p>}
    </div>
  );
}

function OpenOffer({ base, offer }: { base: string; offer: Offer }) {
  const { t } = useI18n();
  const decide = useAction({ refresh: EVERYTHING, success: null });
  const send = (decision: 'accept' | 'decline') => decide.run({ path: `${base}/changes/${offer.id}`, body: { decision } });
  return (
    <Card className="grid gap-4">
      <OfferLine offer={offer} />
      <p className="text-muted-foreground">{t('care.offer.hint')}</p>
      <div className="flex flex-wrap gap-2">
        <Button busy={decide.busy} onClick={() => send('accept')}>
          {t('care.offer.accept')}
        </Button>
        <Button variant="outline" disabled={decide.busy} onClick={() => send('decline')}>
          {t('care.offer.decline')}
        </Button>
      </div>
    </Card>
  );
}

const STATUS: Record<ClientForm['status'], MessageKey> = { todo: 'care.form.todo', sent: 'care.form.sent', done: 'care.form.done' };

export function Forms({ base, care }: { base: string; care: ClientCare }) {
  const { t, pick } = useI18n();
  const [open, setOpen] = useState<ClientForm | null>(null);
  const send = useAction({ refresh: EVERYTHING, success: 'care.form.thanks', onDone: () => setOpen(null) });
  if (!care.forms.length) return null;
  return (
    <section className="grid gap-3" aria-labelledby="care-forms">
      <div>
        <h2 id="care-forms">{t('care.form.title')}</h2>
        <p className="mt-1 text-muted-foreground">{t('care.form.hint')}</p>
      </div>
      <ul className="divide-y divide-border border-y border-border">
        {care.forms.map((f) => (
          <li key={f.key} className="flex flex-wrap items-center justify-between gap-3 py-3">
            <div>
              <p className="font-bold">{pick(f.title)}</p>
              <p className="text-muted-foreground">{t(f.again && f.status === 'todo' ? 'care.form.again' : STATUS[f.status])}</p>
            </div>
            <Button variant={f.status === 'todo' ? 'default' : 'outline'} onClick={() => setOpen(f)}>
              {t(f.status === 'todo' ? 'care.form.fill' : 'care.form.refill')}
              <span className="sr-only">: {pick(f.title)}</span>
            </Button>
          </li>
        ))}
      </ul>
      <Sheet open={open !== null} onOpenChange={(v) => !v && setOpen(null)} title={pick(open?.title)} description={t('care.form.privacy')}>
        {open && open.status !== 'todo' && <p className="mb-5 max-w-prose">{t('care.form.refill_hint')}</p>}
        {open && (
          <QuestionForm
            questions={open.questions}
            action={t('care.form.send')}
            busy={send.busy}
            onSend={(answers) => send.run({ path: `${base}/forms`, body: { templateId: open.templateId, answers } })}
          />
        )}
      </Sheet>
    </section>
  );
}

export function Consents({ base, care }: { base: string; care: ClientCare }) {
  const { t } = useI18n();
  if (!care.consents.length) return null;
  return (
    <section className="grid gap-3" aria-labelledby="care-consents">
      <div>
        <h2 id="care-consents">{t('care.consent.title')}</h2>
        <p className="mt-1 text-muted-foreground">{t('care.consent.hint')}</p>
      </div>
      <ul className="divide-y divide-border border-y border-border">
        {care.consents.map((c) => (
          <Permission key={c.purpose} base={base} consent={c} zone={care.timeZone} />
        ))}
      </ul>
    </section>
  );
}

function Permission({ base, consent: c, zone }: { base: string; consent: ClientConsent; zone: string }) {
  const { t, pick, date } = useI18n();
  const [asking, setAsking] = useState(false);
  const decide = useAction({ refresh: EVERYTHING, onDone: () => setAsking(false) });
  const send = (granted: boolean) => decide.run({ path: `${base}/consents`, body: { purpose: c.purpose, granted, document: c.document } });
  const title = t(`care.consent.${c.purpose}`);
  const photos = c.purpose !== 'marketing';
  return (
    <li className="grid gap-3 py-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3>{title}</h3>
        {c.granted !== null && (
          <Badge tone={c.granted ? 'success' : 'neutral'}>
            {t(c.granted ? 'care.consent.given' : 'care.consent.refused', { date: c.at === null ? '' : date(c.at, zone, 'short') })}
          </Badge>
        )}
      </div>
      <p className="max-w-prose">{pick(c.text)}</p>
      <div className="flex flex-wrap gap-2">
        {c.granted !== true && (
          <Button variant="outline" disabled={decide.busy} onClick={() => send(true)}>
            {t('care.consent.allow')}
            <span className="sr-only">: {title}</span>
          </Button>
        )}
        {c.granted === null && (
          <Button variant="ghost" disabled={decide.busy} onClick={() => send(false)}>
            {t('care.consent.deny')}
            <span className="sr-only">: {title}</span>
          </Button>
        )}
        {c.granted === true && (
          <Button variant="outline" disabled={decide.busy} onClick={() => (photos ? setAsking(true) : send(false))}>
            {t('care.consent.withdraw')}
            <span className="sr-only">: {title}</span>
          </Button>
        )}
      </div>
      <Confirm
        open={asking}
        onOpenChange={setAsking}
        title={t('care.consent.withdraw_title')}
        body={t(c.purpose === 'portfolio' ? 'care.consent.withdraw_portfolio' : 'care.consent.withdraw_photos')}
        action={t('care.consent.withdraw')}
        busy={decide.busy}
        onConfirm={() => send(false)}
      />
    </li>
  );
}
