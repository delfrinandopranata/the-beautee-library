import { CURRENCIES, toDecimal } from '@tbl/domain';
import { Copy, Download } from 'lucide-react';
import { useState } from 'react';
import { MerchantQr, qrPicture } from '@/components/merchant-qr.tsx';
import { Button } from '@/components/ui';
import { copyText, saveFile } from '@/lib/device';
import { useI18n } from '@/lib/i18n';
import type { ClientVisit } from './visit-view.tsx';

type Ways = NonNullable<ClientVisit['deposit']['ways']>;

/** How the salon takes the deposit: its merchant code and its bank account, each ready to take along to a payment app. */
export function DepositWays({ ways, amount }: { ways: Ways; amount: number }) {
  const { t, money, currency } = useI18n();
  const [saved, setSaved] = useState<boolean | null>(null);
  // A bank app wants the bare number. With none or several in the text, the person chooses.
  const numbers = ways.bank.match(/\d[\d .-]{6,}\d/g) ?? [];
  const number = numbers.length === 1 ? numbers[0]?.replace(/\D/g, '') : undefined;
  const save = async () => {
    const picture = await qrPicture(ways.qris).catch(() => null);
    setSaved(picture !== null && saveFile('qris.png', picture));
  };
  return (
    <div className="mt-4 grid gap-5 rounded-lg bg-card p-4 text-card-foreground">
      <CopyLine label={t('account.pay_amount')} shown={money(amount)} text={toDecimal(amount, currency).toFixed(CURRENCIES[currency].decimals)} />
      {ways.qris && (
        <div className="grid gap-3 border-t border-border pt-4">
          <h3>{t('pos.qris')}</h3>
          <MerchantQr payload={ways.qris} name={ways.qrisName} />
          <p>{t('account.pay_qris_hint')}</p>
          <div>
            <Button variant="outline" onClick={save}>
              <Download aria-hidden /> {t('account.pay_qris_save')}
            </Button>
          </div>
          {saved !== null && <p role="status">{t(saved ? 'account.pay_qris_saved' : 'account.pay_qris_refused')}</p>}
        </div>
      )}
      {ways.bank && (
        <div className="grid gap-3 border-t border-border pt-4">
          <h3>{t('pos.transfer')}</h3>
          <CopyLine label={t(number ? 'account.pay_number' : 'account.pay_bank')} shown={ways.bank} text={number ?? ways.bank} />
        </div>
      )}
    </div>
  );
}

function CopyLine({ label, shown, text }: { label: string; shown: string; text: string }) {
  const { t } = useI18n();
  const [copied, setCopied] = useState<boolean | null>(null);
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
      <p className="tabular min-w-0 select-text whitespace-pre-line break-words text-lg font-bold">{shown}</p>
      <Button variant="outline" onClick={async () => setCopied(await copyText(text))}>
        <Copy aria-hidden /> {copied ? t('account.details_copied') : label}
      </Button>
      {copied === false && (
        <p role="status" className="basis-full text-sm">
          {t('account.pay_copy_failed')}
        </p>
      )}
    </div>
  );
}
