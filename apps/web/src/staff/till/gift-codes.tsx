import { Printer } from 'lucide-react';
import { useState } from 'react';
import { Button, Checkbox, Note, Sheet } from '@/components/ui';
import { useI18n } from '@/lib/i18n';

export interface GiftCode {
  lineId: string;
  accountId: string;
  code: string;
  amount: number;
}

/** Codes work like cash and are shown once, so closing needs a deliberate step. */
export function GiftCodes({ codes, onClose }: { codes: GiftCode[]; onClose(): void }) {
  const { t, money } = useI18n();
  const [kept, setKept] = useState(false);
  const close = () => {
    setKept(false);
    onClose();
  };
  return (
    <Sheet
      side="center"
      open={codes.length > 0}
      onOpenChange={(o) => !o && kept && close()}
      title={t('pos.gift_ready')}
      description={t('pos.gift_ready_hint')}
      footer={
        <>
          <Button variant="outline" onClick={() => print()}>
            <Printer aria-hidden /> {t('pos.print')}
          </Button>
          <Button disabled={!kept} onClick={close}>
            {t('common.close')}
          </Button>
        </>
      }
    >
      {/* Only the codes go to the printer, not the page behind this sheet. */}
      <style>{'@media print { #root { display: none } }'}</style>
      <ul className="grid gap-3">
        {codes.map((g) => (
          <li key={g.lineId} className="rounded-lg border border-border px-4 py-3">
            <p className="tabular break-all font-mono text-2xl font-bold">{g.code}</p>
            <p>{t('pos.gift_worth', { amount: money(g.amount) })}</p>
          </li>
        ))}
      </ul>
      <Note className="mt-4">{t('pos.gift_once')}</Note>
      <Checkbox className="mt-2" label={t('pos.gift_kept')} checked={kept} onCheckedChange={(v) => setKept(v === true)} />
    </Sheet>
  );
}
