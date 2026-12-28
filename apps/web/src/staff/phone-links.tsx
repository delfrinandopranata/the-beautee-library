import { MessageCircle, Phone } from 'lucide-react';
import { NewTab } from '@/components/new-tab';
import { useI18n } from '@/lib/i18n';

export const contactLink = 'inline-flex min-h-11 items-center gap-2 underline underline-offset-4';

/** Call a client, or write to them in WhatsApp. */
export function PhoneLinks({ phone }: { phone: string }) {
  const { dial } = useI18n();
  return (
    <>
      <a className={contactLink} href={`tel:${phone.replace(/[^\d+]/g, '')}`}>
        <Phone className="size-5" aria-hidden /> <span className="tabular">{phone}</span>
      </a>
      <a className={contactLink} href={`https://wa.me/${dial(phone)}`} target="_blank" rel="noreferrer">
        <MessageCircle className="size-5" aria-hidden /> WhatsApp <NewTab />
      </a>
    </>
  );
}
