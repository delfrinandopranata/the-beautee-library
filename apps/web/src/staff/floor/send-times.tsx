import { toLocal } from '@tbl/domain';
import type { Locale } from '@tbl/i18n';
import { Copy, MessageCircle, Send } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { NewTab } from '@/components/new-tab';
import { Button, Field, Sheet, Textarea } from '@/components/ui';
import { copyText } from '@/lib/device';
import { type Bilingual, tags, translate, useBothLanguages, useI18n } from '@/lib/i18n';
import { useBranch } from '@/lib/session';
import { spans } from './spans.ts';

interface Offer {
  /** The client's language, not the one of the person at the desk. */
  language: Locale;
  name: string;
  phone: string;
  services: Bilingual[];
  starts: number[];
}

/** The free times on screen as a message, for a client who asks in a chat. */
export function SendTimes(offer: Offer) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const ready = useBothLanguages();
  return (
    <>
      <Button className="justify-self-start" variant="outline" disabled={!ready} onClick={() => setOpen(true)}>
        <Send aria-hidden /> {t('desk.send_times')}
      </Button>
      {open && <Message {...offer} onClose={() => setOpen(false)} />}
    </>
  );
}

function Message({ language, name, phone, services, starts, onClose }: Offer & { onClose(): void }) {
  const { t, time, dial } = useI18n();
  const b = useBranch();
  const [text, setText] = useState(() => {
    const say = (key: string, params?: Record<string, string>) => translate(language, key, params);
    const list = new Intl.ListFormat(tags[language], { type: 'conjunction' }).format(services.map((s) => s[language] || s.id || s.en));
    const day = new Intl.DateTimeFormat(tags[language], { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }).format(
      new Date(`${toLocal(starts[0] ?? 0, b.timeZone).date}T00:00:00Z`),
    );
    return [
      name ? say('desk.send_times_hello', { name }) : say('desk.send_times_hello_anyone'),
      say('desk.send_times_intro', { services: list, place: `The Beautee Library ${b.name}`, date: day }),
      spans(starts)
        .map((s) => `• ${s.from === s.to ? time(s.from, b.timeZone) : say('desk.send_times_span', { from: time(s.from, b.timeZone), to: time(s.to, b.timeZone) })}`)
        .join('\n'),
      say('desk.send_times_bye'),
    ].join('\n\n');
  });
  const copy = async () => {
    if (await copyText(text)) toast.success(t('desk.send_times_copied'));
    else toast.error(t('desk.send_times_copy_failed'));
  };
  return (
    <Sheet open onOpenChange={onClose} title={t('desk.send_times')} description={t('desk.send_times_hint')}>
      <div className="grid gap-5">
        <Field label={t('desk.send_times_text')}>
          <Textarea lang={language} rows={12} value={text} onChange={(e) => setText(e.target.value)} />
        </Field>
        <div className="flex flex-wrap gap-2">
          {phone && (
            <Button asChild variant="outline">
              <a href={`https://wa.me/${dial(phone)}?text=${encodeURIComponent(text)}`} target="_blank" rel="noreferrer">
                <MessageCircle aria-hidden /> {t('desk.message_whatsapp')} <NewTab />
              </a>
            </Button>
          )}
          <Button variant="outline" onClick={copy}>
            <Copy aria-hidden /> {t('desk.send_times_copy')}
          </Button>
        </div>
      </div>
    </Sheet>
  );
}
