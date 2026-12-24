import { Fragment } from 'react';
import { useI18n } from '@/lib/i18n';
import { CHANNEL_LABEL, percent, type Receipt } from './data.ts';
import { PaperRow, PaperRule } from './print.tsx';

/** The receipt itself, for the printer and for the client. It only shows what was frozen at issue. */
export function ReceiptPaper({ receipt: r }: { receipt: Receipt }) {
  const { t, money, number, pick, date, time } = useI18n();
  const { snapshot: s, totals: x } = r;
  const zone = s.branch.timeZone;
  return (
    <>
      <header className="text-center">
        <img src="/brand/stamp.svg" alt="" className="mx-auto h-[14mm] w-auto" />
        <p className="mt-1 text-[1.25em] font-bold">{s.salon}</p>
        <p>{s.branch.name}</p>
        {(s.branch.address || s.branch.city) && <p>{[s.branch.address, s.branch.city].filter(Boolean).join(', ')}</p>}
        {s.branch.phone && <p>{s.branch.phone}</p>}
      </header>
      <PaperRule />
      <dl>
        <PaperRow label={t('pos.r.number')} value={r.number} strong />
        <PaperRow label={t('common.date')} value={`${date(r.issuedAt, zone, 'short')} ${r.date.slice(0, 4)} ${time(r.issuedAt, zone)}`} />
        {s.visitCode && <PaperRow label={t('pos.r.visit')} value={s.visitCode} />}
        {s.cashier && <PaperRow label={t('pos.r.cashier')} value={s.cashier} />}
      </dl>
      {r.state === 'void' && <p className="my-2 border-2 border-black py-1 text-center text-[1.2em] font-bold">{t('pos.r.void')}</p>}
      <PaperRule />
      <ul className="grid gap-1.5">
        {r.lines.map((l) => (
          <li key={l.id}>
            <span className="block font-bold">{pick(l.title)}</span>
            <span className="flex justify-between gap-3 tabular-nums">
              <span>{l.prepaid ? t('pos.r.package') : `${l.qty} × ${money(l.unitPrice)}`}</span>
              <span>{money(l.amount)}</span>
            </span>
            {l.discount > 0 && (
              <span className="flex justify-between gap-3 tabular-nums">
                <span>{t('pos.discount')}</span>
                <span>−{money(l.discount)}</span>
              </span>
            )}
          </li>
        ))}
      </ul>
      <PaperRule />
      <dl>
        <PaperRow label={t('pos.subtotal')} value={money(x.subtotal)} />
        {x.discount > 0 && <PaperRow label={s.promo ? t('pos.r.discount_code', { code: s.promo.code }) : t('pos.discount')} value={`−${money(x.discount)}`} />}
        {x.serviceCharge > 0 && !x.taxInclusive && <PaperRow label={t('pos.service_charge', { rate: percent(x.serviceBps, number) })} value={money(x.serviceCharge)} />}
        {x.tax > 0 && !x.taxInclusive && <PaperRow label={t('pos.tax', { rate: percent(x.taxBps, number) })} value={money(x.tax)} />}
        {x.tip > 0 && <PaperRow label={t('pos.tip')} value={money(x.tip)} />}
        <PaperRow label={t('common.total')} value={money(x.total)} strong large />
        {x.prepaid > 0 && <PaperRow label={t('pos.prepaid')} value={`−${money(x.prepaid)}`} />}
        {r.payments.map((p) => (
          <Fragment key={`${p.id}${String(p.deposit)}`}>
            <PaperRow label={t(p.deposit ? 'pos.deposit_by' : CHANNEL_LABEL[p.channel], { way: t(CHANNEL_LABEL[p.channel]) })} value={money(p.amount)} />
            {p.rounding !== 0 && <PaperRow label={t('pos.cash_rounding')} value={`${p.rounding < 0 ? '−' : ''}${money(Math.abs(p.rounding))}`} />}
            {p.change || p.rounding !== 0 ? (
              <>
                <PaperRow label={t('pos.cash_given')} value={money(p.given ?? 0)} />
                <PaperRow label={t('pos.r.change')} value={money(p.change ?? 0)} />
              </>
            ) : null}
          </Fragment>
        ))}
        {x.writtenOff > 0 && <PaperRow label={t('pos.written_off')} value={`−${money(x.writtenOff)}`} />}
        {r.state !== 'void' && <PaperRow label={t('pos.r.due')} value={money(x.due)} strong />}
      </dl>
      {x.serviceCharge > 0 && x.taxInclusive && <p className="mt-1">{t('pos.service_inside', { rate: percent(x.serviceBps, number), amount: money(x.serviceCharge) })}</p>}
      {x.tax > 0 && x.taxInclusive && <p className="mt-1">{t('pos.tax_inside', { rate: percent(x.taxBps, number), amount: money(x.tax) })}</p>}
      {r.refunds.length > 0 && (
        <>
          <PaperRule />
          <dl>
            {r.refunds.map((f) => (
              <Fragment key={f.id}>
                <PaperRow label={t('pos.r.refund', { number: f.number })} value={`−${money(f.amount)}`} />
                {f.rounding !== 0 && <PaperRow label={t('pos.cash_rounding')} value={`${f.rounding > 0 ? '−' : ''}${money(Math.abs(f.rounding))}`} />}
              </Fragment>
            ))}
          </dl>
        </>
      )}
      {pick(s.branch.footer) && (
        <>
          <PaperRule />
          <p className="whitespace-pre-line text-center">{pick(s.branch.footer)}</p>
        </>
      )}
    </>
  );
}
