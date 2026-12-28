import { useQuery } from '@tanstack/react-query';
import { Mail, MessageCircle, Phone } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { PageHeader } from '@/components/chrome';
import { NewTab } from '@/components/new-tab';
import { Badge, Button, Empty, Field, Loaded, Note, Sheet, Textarea } from '@/components/ui';
import { get } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { useAction } from '@/lib/use-action';
import { More } from '../more.tsx';
import { longer, useShown } from '../shown.ts';
import { List, Row } from '../stock/parts.tsx';
import { type Contact, useDay, useOutlet } from './data.ts';

interface Item {
  id: string;
  kind: 'campaign' | 'checkin' | 'rebooking' | 'missed_visit' | 'birthday';
  clientId: string;
  name: string;
  phone: string;
  email: string;
  contact: Contact;
  readyAt: number;
  text: string;
}

/** Messages to clients without an account. A person sends them, from the salon's own phone or mail. */
export default function ByHandPage() {
  const { t, time } = useI18n();
  const { branch, at } = useOutlet();
  const day = useDay();
  const [open, setOpen] = useState<Item | null>(null);
  const shown = useShown();
  const q = useQuery({
    ...longer(['by-hand', branch.id], shown.n),
    queryFn: () => get<{ quietUntil: number | null; more: boolean; items: Item[] }>(at(`outreach/by-hand?shown=${shown.n}`)),
    refetchInterval: 120_000,
  });
  return (
    <div className="max-w-3xl">
      <PageHeader title={t('crm.by_hand')} description={t('crm.by_hand_hint')} />
      <Loaded query={q}>
        {({ items, quietUntil }) =>
          items.length ? (
            <>
              {quietUntil && (
                <Note tone="attention" className="mb-4">
                  {t('crm.by_hand_quiet', { time: time(quietUntil, branch.timeZone) })}
                </Note>
              )}
              <List label={t('crm.by_hand')}>
                {items.map((i) => (
                  <Row
                    key={i.id}
                    title={<Link to={`/team/clients/${i.clientId}`}>{i.name}</Link>}
                    detail={t('crm.by_hand_since', { date: day(i.readyAt) })}
                    end={
                      <>
                        <Badge>{t(`crm.outreach_kind.${i.kind}`)}</Badge>
                        <Button variant="outline" onClick={() => setOpen(i)} aria-label={t('crm.by_hand_open', { name: i.name })}>
                          {t('crm.by_hand_read')}
                        </Button>
                      </>
                    }
                  />
                ))}
              </List>
            </>
          ) : (
            <Empty title={t('crm.by_hand_none')}>{t('crm.by_hand_none_hint')}</Empty>
          )
        }
      </Loaded>
      {q.data && <More more={q.data.more} shown={shown} busy={q.isPlaceholderData} />}
      {open && <PassOn key={open.id} item={open} onClose={() => setOpen(null)} />}
    </div>
  );
}

function PassOn({ item, onClose }: { item: Item; onClose(): void }) {
  const { t, dial } = useI18n();
  const { branch, at } = useOutlet();
  const [text, setText] = useState(item.text);
  const done = useAction({ refresh: [['by-hand', branch.id]], success: 'crm.by_hand_saved', onDone: onClose });
  const finish = (sent: boolean) => done.run({ path: at(`outreach/${item.id}/done`), body: { sent } });
  const mail = item.email && (item.contact === 'email' || !item.phone);
  const call = !mail && item.contact === 'phone';
  return (
    <Sheet
      open
      onOpenChange={(o) => !o && onClose()}
      side="center"
      title={t('crm.by_hand_for', { name: item.name })}
      description={t('crm.by_hand_check')}
      footer={
        <>
          <Button variant="ghost" busy={done.busy} onClick={() => finish(false)}>
            {t('crm.by_hand_skip')}
          </Button>
          <Button variant="outline" busy={done.busy} onClick={() => finish(true)}>
            {t('crm.by_hand_done')}
          </Button>
          <Button asChild>
            {mail ? (
              <a href={`mailto:${item.email}?subject=${encodeURIComponent('The Beautee Library')}&body=${encodeURIComponent(text)}`}>
                <Mail aria-hidden /> {t('crm.by_hand_mail')}
              </a>
            ) : call ? (
              <a href={`tel:${item.phone.replace(/[^\d+]/g, '')}`}>
                <Phone aria-hidden /> {t('crm.by_hand_call')}
              </a>
            ) : (
              <a href={`https://wa.me/${dial(item.phone)}?text=${encodeURIComponent(text)}`} target="_blank" rel="noreferrer">
                <MessageCircle aria-hidden /> {t('crm.by_hand_whatsapp')} <NewTab />
              </a>
            )}
          </Button>
        </>
      }
    >
      <Field label={t('crm.message')} hint={t('crm.by_hand_link')}>
        <Textarea rows={9} value={text} onChange={(e) => setText(e.target.value)} />
      </Field>
    </Sheet>
  );
}
