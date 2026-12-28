import { useQuery } from '@tanstack/react-query';
import { Mail, MessageCircle, Phone } from 'lucide-react';
import { useEffect, useState } from 'react';
import { PageHeader } from '@/components/chrome';
import { NewTab } from '@/components/new-tab';
import { type Notice, useNoticeText } from '@/components/notices';
import { Button, Empty, Failed, Field, Loaded, Loading, Sheet, Textarea } from '@/components/ui';
import { get } from '@/lib/api';
import { useBothLanguages, useI18n } from '@/lib/i18n';
import { useBranch } from '@/lib/session';
import { useAction } from '@/lib/use-action';
import { More } from '../more.tsx';
import { longer, useShown } from '../shown.ts';

type Item = Notice & { contact: 'whatsapp' | 'phone' | 'email' };
interface Composed {
  name: string;
  phone: string;
  email: string;
  contact: Item['contact'];
  locale: 'id' | 'en';
  link: string | null;
}

/** The salon sends these itself. Nothing leaves the app until someone presses send in their own WhatsApp or mail. */
export default function HandoffsPage() {
  const { t, date, time } = useI18n();
  const b = useBranch();
  const text = useNoticeText();
  const languages = useBothLanguages();
  const [open, setOpen] = useState<Item | null>(null);
  const shown = useShown(50, b.id);
  const list = useQuery({
    ...longer(['handoffs', b.id, 'list'], shown.n),
    queryFn: () => get<{ items: Item[]; more: boolean }>(`/v1/branches/${b.id}/handoffs?shown=${shown.n}`),
    refetchInterval: 60_000,
  });
  return (
    <div className="max-w-3xl">
      <PageHeader title={t('desk.messages')} description={t('desk.messages_hint')} />
      <Loaded query={list}>
        {({ items }) =>
          items.length ? (
            <ul className="border-t border-border">
              {items.map((n) => (
                <li key={n.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-border py-3">
                  <span className="min-w-0 flex-1 basis-64">
                    <span className="block font-bold">{n.client}</span>
                    <span className="block">{text(n, 'handoff')}</span>
                    <span className="tabular block text-sm text-muted-foreground">
                      {t('desk.message_by', { contact: t(`desk.contact.${n.contact}`), date: date(n.at, b.timeZone, 'short'), time: time(n.at, b.timeZone) })}
                    </span>
                  </span>
                  <Button variant="outline" onClick={() => setOpen(n)}>
                    {t('desk.message_prepare')}
                  </Button>
                </li>
              ))}
            </ul>
          ) : (
            <Empty title={t('desk.messages_empty')}>{t('desk.messages_empty_hint')}</Empty>
          )
        }
      </Loaded>
      {list.data && <More more={list.data.more} shown={shown} busy={list.isPlaceholderData} />}
      {open && languages && <Compose key={open.id} item={open} onClose={() => setOpen(null)} />}
    </div>
  );
}

function Compose({ item, onClose }: { item: Item; onClose(): void }) {
  const { t, dial } = useI18n();
  const b = useBranch();
  const text = useNoticeText();
  const [c, setC] = useState<Composed | null>(null);
  const [body, setBody] = useState('');
  const lists = [['handoffs', b.id]];
  const base = `/v1/branches/${b.id}/handoffs/${item.id}`;
  const prepare = useAction<Composed>({
    success: null,
    quiet: true,
    refresh: lists,
    onDone: (r) => {
      setC(r);
      setBody(`${text({ ...item, client: r.name }, 'message', r.locale)}${r.link ? `\n\n${location.origin}${r.link}` : ''}`);
    },
  });
  const done = useAction({ refresh: lists, onDone: onClose });
  const write = () => prepare.run({ path: `${base}/compose` });
  // biome-ignore lint/correctness/useExhaustiveDependencies: written once, when the message is opened
  useEffect(write, []);
  const email = c?.contact === 'email' && c.email;
  const href = !c
    ? ''
    : email
      ? `mailto:${c.email}?subject=${encodeURIComponent('The Beautee Library')}&body=${encodeURIComponent(body)}`
      : `https://wa.me/${dial(c.phone)}?text=${encodeURIComponent(body)}`;
  return (
    <Sheet
      open
      onOpenChange={(o) => !o && onClose()}
      side="center"
      title={t('desk.message_for', { name: item.client ?? '' })}
      description={t(!c || c.link ? 'desk.message_check_link' : 'desk.message_check')}
      footer={
        c ? (
          <>
            <Button variant="ghost" busy={done.busy} onClick={() => done.run({ path: `${base}/done`, body: { sent: false } })}>
              {t('desk.message_skip')}
            </Button>
            <Button variant="outline" busy={done.busy} onClick={() => done.run({ path: `${base}/done`, body: { sent: true } })}>
              {t('desk.message_sent')}
            </Button>
            {c.contact === 'phone' ? (
              <Button asChild>
                <a href={`tel:${c.phone.replace(/[^\d+]/g, '')}`}>
                  <Phone aria-hidden /> {t('desk.message_call')}
                </a>
              </Button>
            ) : (
              <Button asChild>
                <a href={href} target="_blank" rel="noreferrer">
                  {email ? <Mail aria-hidden /> : <MessageCircle aria-hidden />} {t(email ? 'desk.message_mail' : 'desk.message_whatsapp')} <NewTab />
                </a>
              </Button>
            )}
          </>
        ) : undefined
      }
    >
      {c ? (
        <Field label={t(c.contact === 'phone' ? 'desk.message_say' : 'desk.message_text')} hint={c.contact === 'phone' ? c.phone : undefined}>
          <Textarea rows={9} lang={c.locale} value={body} onChange={(e) => setBody(e.target.value)} />
        </Field>
      ) : prepare.error ? (
        <Failed error={prepare.error} onRetry={write} />
      ) : (
        <Loading rows={3} />
      )}
    </Sheet>
  );
}
