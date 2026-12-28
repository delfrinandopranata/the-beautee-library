import { Copy, Mail, MessageCircle } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { NewTab } from '@/components/new-tab';
import { Button, Field, Sheet, Textarea } from '@/components/ui';
import { copyText } from '@/lib/device';
import { useI18n } from '@/lib/i18n';
import { useBranch } from '@/lib/session';
import { useAction } from '@/lib/use-action';
import type { Order } from './order-parts.tsx';
import { useAmount } from './parts.tsx';

/** The contact of a supplier is free text, such as a name with a number. */
const phoneIn = (contact: string) => contact.match(/\+?\d[\d\s().-]{7,}\d/)?.[0];
const emailIn = (contact: string) => contact.match(/[^\s<>,;:]+@[^\s<>,;:]+\.[a-z]{2,}/i)?.[0];

/** The order as a message without prices or the salon's own note. Nothing leaves the app until someone sends it themselves. */
export function SendOrder({ o, onClose }: { o: Order; onClose(): void }) {
  const { t, dial, localDate } = useI18n();
  const { amount, packs } = useAmount();
  const branch = useBranch();
  const [text, setText] = useState(() =>
    [
      t('stock.send_hello', { supplier: o.supplier.name, number: o.number }),
      o.lines
        .flatMap(({ product: p, qty }) => {
          if (!p) return [];
          const line = t('stock.send_line', { name: p.name, amount: packs(qty, p.baseUnit, p.packSize) });
          return p.packSize > 1 && qty >= p.packSize ? t('stock.send_line_size', { line, size: amount(p.packSize, p.baseUnit) }) : line;
        })
        .join('\n'),
      [
        t('stock.send_to', { place: [`The Beautee Library ${branch.name}`, o.address].filter(Boolean).join(', ') }),
        o.expectedOn && t('stock.send_by', { date: localDate(o.expectedOn, 'full') }),
      ]
        .filter(Boolean)
        .join('\n'),
      t('stock.send_bye'),
    ].join('\n\n'),
  );
  const sent = useAction({ refresh: [['stock', branch.id]], success: 'stock.order_sent_done', onDone: onClose });
  const phone = phoneIn(o.supplier.contact);
  const email = emailIn(o.supplier.contact);
  const copy = async () => {
    if (await copyText(text)) toast.success(t('stock.send_copied'));
    else toast.error(t('stock.send_copy_failed'));
  };
  return (
    <Sheet
      open
      onOpenChange={onClose}
      title={t('stock.send_order')}
      description={t('stock.send_order_hint')}
      footer={
        !o.sentAt && (
          <Button busy={sent.busy} onClick={() => sent.run({ path: `/v1/branches/${branch.id}/stock/orders/${o.id}/sent` })}>
            {t('stock.mark_sent')}
          </Button>
        )
      }
    >
      <div className="grid gap-5">
        <Field label={t('stock.send_text')} hint={o.supplier.contact || t('stock.send_no_contact')}>
          <Textarea rows={12} value={text} onChange={(e) => setText(e.target.value)} />
        </Field>
        <div className="flex flex-wrap gap-2">
          {phone && (
            <Button asChild variant="outline">
              <a href={`https://wa.me/${dial(phone)}?text=${encodeURIComponent(text)}`} target="_blank" rel="noreferrer">
                <MessageCircle aria-hidden /> {t('stock.send_whatsapp')} <NewTab />
              </a>
            </Button>
          )}
          {email && (
            <Button asChild variant="outline">
              <a href={`mailto:${email}?subject=${encodeURIComponent(t('stock.order_title', { number: o.number }))}&body=${encodeURIComponent(text)}`}>
                <Mail aria-hidden /> {t('stock.send_email')}
              </a>
            </Button>
          )}
          <Button variant="outline" onClick={copy}>
            <Copy aria-hidden /> {t('stock.send_copy')}
          </Button>
        </div>
      </div>
    </Sheet>
  );
}
