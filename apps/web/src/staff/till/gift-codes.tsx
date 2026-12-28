import { Printer } from 'lucide-react';
import { useState } from 'react';
import { createPortal } from 'react-dom';
import { Qr } from '@/components/merchant-qr.tsx';
import { Button, Checkbox, Note, Sheet } from '@/components/ui';
import { useI18n } from '@/lib/i18n';
import { useBranch } from '@/lib/session';

export interface GiftCode {
  lineId: string;
  accountId: string;
  code: string;
  amount: number;
}

function GiftFace({ gift: g }: { gift: GiftCode }) {
  const { t, money } = useI18n();
  const branch = useBranch();
  return (
    <>
      <div>
        <p className="tabular break-all font-mono text-2xl font-bold">{g.code}</p>
        <p>{t('pos.gift_worth', { amount: money(g.amount) })}</p>
        <p>{t('pos.gift_at', { branch: branch.name })}</p>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        {/* The code stands after the #, which browsers keep to themselves. */}
        <Qr payload={`${location.origin}/gift#${g.code}`} label={t('pos.gift_qr')} className="w-32" />
        <p className="min-w-0 flex-1 basis-40 text-sm [overflow-wrap:anywhere]">{t('pos.gift_look_up', { address: `${location.host}/gift` })}</p>
      </div>
    </>
  );
}

/** Codes work like cash and are shown once, so closing needs a deliberate step. */
export function GiftCodes({ codes, onClose }: { codes: GiftCode[]; onClose(): void }) {
  const { t } = useI18n();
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
      {/* What the client takes home: the codes alone, without this sheet or the page behind it. */}
      {createPortal(
        <div data-gift-paper aria-hidden className="hidden text-black print:block">
          <style>{'@media print { body > :not([data-gift-paper]) { display: none !important } }'}</style>
          {codes.map((g) => (
            <article key={g.lineId} className="grid max-w-[72mm] gap-2 pb-[8mm] break-inside-avoid">
              <p className="font-display text-xl font-bold">The Beautee Library</p>
              <GiftFace gift={g} />
              <p className="text-sm">{t('fin.gift_how')}</p>
            </article>
          ))}
        </div>,
        document.body,
      )}
      <ul className="grid gap-3">
        {codes.map((g) => (
          <li key={g.lineId} className="grid gap-3 rounded-lg border border-border px-4 py-3">
            <GiftFace gift={g} />
          </li>
        ))}
      </ul>
      <Note className="mt-4">{t('pos.gift_once')}</Note>
      <Checkbox className="mt-2" label={t('pos.gift_kept')} checked={kept} onCheckedChange={(v) => setKept(v === true)} />
    </Sheet>
  );
}
