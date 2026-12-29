import { CalendarPlus, Lock, Mail, MessageCircle, X } from 'lucide-react';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { PageHeader } from '@/components/chrome';
import { LoadedPage } from '@/components/page';
import { Badge, Button, Confirm, Empty, Facts, Note } from '@/components/ui';
import { StateBadge } from '@/components/visits';
import { cn } from '@/lib/cn';
import { useI18n } from '@/lib/i18n';
import { useSession } from '@/lib/session';
import { useAction } from '@/lib/use-action';
import { More } from '../more.tsx';
import { contactLink, PhoneLinks } from '../phone-links.tsx';
import { type Shown, useShown } from '../shown.ts';
import { BackLink, List, Section } from '../stock/parts.tsx';
import { type Profile, useDay, useOutlet, useProfile } from './data.ts';
import { Points } from './points.tsx';
import { PrepaidLeft } from './prepaid-left.tsx';
import { ContactSheet, HoldSheet, MarketingSheet, NoteForm, RequestSheet, TagsForm } from './profile-forms.tsx';

type Dialog = 'contact' | 'marketing' | 'request' | 'hold' | null;

export default function ClientPage() {
  const { t } = useI18n();
  const { clientId = '' } = useParams();
  const shown = useShown(50, clientId);
  const q = useProfile(clientId, shown.n);
  return (
    <>
      <BackLink to="/team/clients">{t('crm.back')}</BackLink>
      <LoadedPage query={q} title={t('crm.title')}>
        {(c) => <Client key={c.id} c={c} shown={shown} busy={q.isPlaceholderData} />}
      </LoadedPage>
    </>
  );
}

function Client({ c, shown, busy }: { c: Profile; shown: Shown; busy: boolean }) {
  const { t, money } = useI18n();
  const { can } = useSession();
  const day = useDay();
  const [dialog, setDialog] = useState<Dialog>(null);
  const edit = c.may.edit && !c.anonymized;
  const close = () => setDialog(null);
  const upcoming = c.visits.some((v) => v.state === 'confirmed' && v.starts > Date.now() / 1000);
  return (
    <>
      <PageHeader
        title={c.name}
        description={t(c.completed ? 'crm.visits_so_far' : 'crm.no_visit_yet', { n: c.completed })}
        actions={
          edit &&
          can('visits.write') && (
            <Button asChild>
              <Link to="/team/calendar/new" state={{ client: { id: c.id, name: c.name } }}>
                <CalendarPlus aria-hidden /> {t('crm.book')}
              </Link>
            </Button>
          )
        }
      />
      {c.anonymized && <Note title={t('crm.anonymized')}>{t('crm.anonymized_hint')}</Note>}
      {c.held && (
        <Note tone="attention" className="mb-6" title={t('crm.on_hold')}>
          {t('crm.on_hold_hint')}
        </Note>
      )}
      {c.requests.length > 0 && (
        <Note
          tone="attention"
          className="mb-6"
          title={t('crm.request_waiting')}
          action={
            c.may.privacy && (
              <Button asChild variant="outline">
                <Link to="/team/privacy">{t('crm.open_requests')}</Link>
              </Button>
            )
          }
        >
          {c.requests.map((r) => (
            <p key={r.kind}>{t('crm.request_line', { kind: t(`privacy.kind.${r.kind}`), date: day(r.dueAt) })}</p>
          ))}
        </Note>
      )}
      <div className="grid gap-x-10 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className="min-w-0">
          <Section title={t('crm.visits')} hint={c.rebookDue && !upcoming ? t('crm.rebook_from', { date: day(c.rebookDue) }) : undefined}>
            {c.missed > 0 && <p className="mb-3">{t('crm.missed', { n: c.missed })}</p>}
            <Visits c={c} />
            <More more={c.more.visits} shown={shown} busy={busy} />
          </Section>
          <Section title={t('crm.notes')} hint={t('crm.notes_hint')}>
            <Notes c={c} edit={edit} />
            <More more={c.more.notes} shown={shown} busy={busy} />
          </Section>
        </div>
        <div className="min-w-0">
          <Section
            title={t('crm.contact')}
            action={
              edit && (
                <Button variant="outline" onClick={() => setDialog('contact')}>
                  {t('crm.edit_contact')}
                </Button>
              )
            }
          >
            <ContactFacts c={c} />
          </Section>
          {!c.anonymized && can('pos.sell') && <PrepaidLeft client={c} />}
          <Section
            title={t('crm.choices')}
            hint={t('crm.choices_hint')}
            action={
              edit && (
                <Button variant="outline" onClick={() => setDialog('marketing')}>
                  {t('crm.record_choice')}
                </Button>
              )
            }
          >
            <p className="flex flex-wrap items-center gap-2">
              <Badge tone={c.marketing?.granted ? 'success' : 'neutral'} icon={c.marketing?.granted ? MessageCircle : X}>
                {t(c.marketing?.granted ? 'crm.marketing_yes' : 'crm.marketing_no')}
              </Badge>
              <span className="text-muted-foreground">{c.marketing ? t('crm.said_on', { date: day(c.marketing.at) }) : t('crm.never_asked')}</span>
            </p>
          </Section>
          <Section title={t('crm.tags')}>
            <TagsForm c={c} edit={edit} />
          </Section>
          {c.spend && (
            <Section title={t('crm.spend')} hint={t('crm.spend_hint')}>
              <Facts
                items={[
                  { key: 'net', label: t('crm.spend_net'), value: money(c.spend.net) },
                  { key: 'bills', label: t('crm.spend_bills'), value: c.spend.invoices },
                  ...(c.spend.invoices ? [{ key: 'avg', label: t('crm.spend_average'), value: money(Math.round(c.spend.net / c.spend.invoices)) }] : []),
                ]}
              />
            </Section>
          )}
          {!c.anonymized && <Points clientId={c.id} />}
          {c.merges.length > 0 && (
            <Section title={t('crm.merged_records')}>
              <List>
                {c.merges.map((m) => (
                  <li key={m.id} className="px-4 py-3">
                    <p className="font-bold">{t('crm.merged_on', { date: day(m.at), name: m.actor ?? t('crm.someone') })}</p>
                    <p className="text-muted-foreground">{m.reason}</p>
                    <Moved moved={m.moved} />
                  </li>
                ))}
              </List>
            </Section>
          )}
          {edit && (
            <Section title={t('crm.data')}>
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" onClick={() => setDialog('request')}>
                  {t('crm.write_request')}
                </Button>
                {c.may.privacy && (
                  <Button variant="outline" onClick={() => setDialog('hold')}>
                    <Lock aria-hidden /> {t('crm.add_hold')}
                  </Button>
                )}
              </div>
            </Section>
          )}
        </div>
      </div>
      {dialog === 'contact' && <ContactSheet c={c} onClose={close} />}
      {dialog === 'marketing' && <MarketingSheet c={c} onClose={close} />}
      {dialog === 'request' && <RequestSheet c={c} onClose={close} />}
      {dialog === 'hold' && <HoldSheet c={c} onClose={close} />}
    </>
  );
}

/** How many records of each kind moved in a merge, in words. */
export function Moved({ moved }: { moved: Record<string, number> }) {
  const { t } = useI18n();
  const known = [
    'visits',
    'invoices',
    'consents',
    'packages',
    'memberships',
    'credit_accounts',
    'points',
    'intakes',
    'care_notes',
    'photos',
    'cases',
    'reviews',
    'client_notes',
  ] as const;
  const shown = known.flatMap((k) => (moved[k] ? [t(`crm.moved.${k}`, { n: moved[k] })] : []));
  const other = Object.entries(moved).reduce((a, [k, n]) => (known.some((x) => x === k) || k === 'account' ? a : a + n), 0);
  if (other) shown.push(t('crm.moved.other', { n: other }));
  if (moved.account) shown.push(t('crm.moved.account'));
  return <p>{shown.length ? shown.join(', ') : t('crm.moved.nothing')}</p>;
}

function Visits({ c }: { c: Profile }) {
  const { t, time, pick } = useI18n();
  const day = useDay();
  const { can } = useSession();
  const { branch } = useOutlet();
  if (!c.visits.length) return <Empty title={t('crm.no_visits')}>{t('crm.no_visits_hint')}</Empty>;
  return (
    <List label={t('crm.visits')}>
      {c.visits.map((v) => {
        const when = `${day(v.starts)}, ${time(v.starts, branch.timeZone)}`;
        const inner = (
          <>
            <span className="min-w-0 flex-1 basis-52">
              <span className="block font-bold">{v.items.map(pick).join(', ')}</span>
              <span className="tabular block text-sm text-muted-foreground">{when}</span>
              {v.staff && <span className="block text-sm text-muted-foreground">{t('crm.with', { staff: v.staff.split(',').join(', ') })}</span>}
            </span>
            <StateBadge state={v.state} />
          </>
        );
        const row = 'flex min-h-14 flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-3';
        return (
          <li key={v.id}>
            {can('visits.read') ? (
              <Link to={`/team/calendar?visit=${v.id}`} className={cn(row, 'hover:bg-secondary')}>
                {inner}
              </Link>
            ) : (
              <div className={row}>{inner}</div>
            )}
          </li>
        );
      })}
    </List>
  );
}

function Notes({ c, edit }: { c: Profile; edit: boolean }) {
  const { t } = useI18n();
  const day = useDay();
  const { branch, at } = useOutlet();
  const [going, setGoing] = useState<Profile['notes'][number] | null>(null);
  const remove = useAction({ refresh: [['client', branch.id, c.id]], success: 'crm.note_removed', onDone: () => setGoing(null) });
  return (
    <div className="grid gap-4">
      {edit && <NoteForm c={c} />}
      {c.notes.length > 0 && (
        <List label={t('crm.notes')}>
          {c.notes.map((n) => (
            <li key={n.id} className="flex items-start justify-between gap-3 py-2 pl-4 pr-1">
              <div className="min-w-0 py-1">
                <p className="whitespace-pre-line break-words">{n.body}</p>
                <p className="text-sm text-muted-foreground">{t('crm.note_by', { name: n.author ?? t('crm.someone'), date: day(n.at) })}</p>
              </div>
              {edit && (
                <Button variant="ghost" size="icon" aria-label={t('crm.note_remove', { date: day(n.at) })} onClick={() => setGoing(n)}>
                  <X aria-hidden />
                </Button>
              )}
            </li>
          ))}
        </List>
      )}
      <Confirm
        open={going !== null}
        onOpenChange={() => setGoing(null)}
        destructive
        title={t('crm.note_remove_ask')}
        body={going?.body ?? ''}
        action={t('crm.note_remove_do')}
        busy={remove.busy}
        onConfirm={() => going && remove.run({ method: 'DELETE', path: at(`client-notes/${going.id}`) })}
      />
    </div>
  );
}

function ContactFacts({ c }: { c: Profile }) {
  const { t } = useI18n();
  return (
    <>
      <div className="flex flex-wrap gap-x-5">
        {c.phone && <PhoneLinks phone={c.phone} />}
        {c.email && (
          <a className={cn(contactLink, 'min-w-0 break-all')} href={`mailto:${c.email}`}>
            <Mail className="size-5 shrink-0" aria-hidden /> {c.email}
          </a>
        )}
        {!c.phone && !c.email && <p className="text-muted-foreground">{t('crm.no_contact')}</p>}
      </div>
      <Facts
        className="mt-2"
        items={[
          { key: 'by', label: t('crm.booking_messages'), value: t(`crm.contact.${c.contact}`) },
          ...(c.foundBy && c.foundBy !== 'unsaid' ? [{ key: 'found', label: t('crm.found_by'), value: t(`account.found.${c.foundBy}`) }] : []),
          { key: 'lang', label: t('common.language'), value: t(`crm.language.${c.locale}`) },
          { key: 'account', label: t('crm.account'), value: t(c.account ? 'common.yes' : 'common.no') },
        ]}
      />
    </>
  );
}
