import { useQuery } from '@tanstack/react-query';
import { Check, CircleCheck, Plus, Trash2, Truck, Undo2 } from 'lucide-react';
import { useState } from 'react';
import { PageHeader } from '@/components/chrome';
import { Badge, Button, Confirm, Empty, Field, Input, Loaded, Note, PartFailed, Select, Sheet, Textarea } from '@/components/ui';
import { get } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { useBranch } from '@/lib/session';
import { useAction } from '@/lib/use-action';
import { More } from '../more.tsx';
import { longer, useShown } from '../shown.ts';
import { AmountInput, List, type Product, ProductPicker, Row, Section, type Unit, useAmount, useToday } from './parts.tsx';
import { productsQuery } from './products.tsx';

interface TransferLine {
  lotId: string;
  sent: number;
  received: number | null;
  name: string;
  lot: string;
  expiresOn: string | null;
  baseUnit: Unit;
  packSize: number;
}
interface Transfer {
  id: string;
  fromId: string;
  toId: string;
  fromName: string;
  toName: string;
  state: 'in_transit' | 'received';
  /** The sender took it back before it arrived. */
  returned: boolean;
  note: string;
  sentAt: number;
  receivedAt: number | null;
  sentBy: string | null;
  receivedBy: string | null;
  lines: TransferLine[];
}
interface Data {
  outlets: { id: string; name: string }[];
  transfers: Transfer[];
  more: boolean;
}

export default function Transfers() {
  const { t, date, time } = useI18n();
  const { packs } = useAmount();
  const branch = useBranch();
  const [open, setOpen] = useState<Transfer | 'send' | null>(null);
  const [back, setBack] = useState<Transfer | null>(null);
  const takeBack = useAction({ refresh: [['stock', branch.id]], success: 'stock.took_back', onDone: () => setBack(null) });
  const shown = useShown();
  const query = useQuery({ ...longer(['stock', branch.id, 'transfers'], shown.n), queryFn: () => get<Data>(`/v1/branches/${branch.id}/stock/transfers?shown=${shown.n}`) });
  const outlets = query.data?.outlets ?? [];
  const row = (x: Transfer) => {
    const incoming = x.toId === branch.id;
    const short = x.lines.filter((l) => l.received !== null && l.received < l.sent).length;
    return (
      <Row
        key={x.id}
        title={incoming ? t('stock.from_outlet', { name: x.fromName }) : t('stock.to_outlet', { name: x.toName })}
        detail={
          <>
            {t('stock.sent_by', { date: date(x.sentAt, branch.timeZone), time: time(x.sentAt, branch.timeZone), name: x.sentBy ?? '' })}
            {x.receivedAt !== null && (
              <span className="block">{t(x.returned ? 'stock.taken_back_by' : 'stock.received_by', { date: date(x.receivedAt, branch.timeZone), name: x.receivedBy ?? '' })}</span>
            )}
            {x.lines.map((l) => (
              <span key={l.lotId} className="block">
                {t('stock.delivery_line', { name: l.name, amount: packs(l.sent, l.baseUnit, l.packSize), lot: l.lot })}
                {l.received !== null && l.received < l.sent && (
                  <strong className="text-foreground"> {t('stock.arrived_short', { amount: packs(l.received, l.baseUnit, l.packSize) })}</strong>
                )}
              </span>
            ))}
            {x.note && <span className="block whitespace-pre-line">{x.note}</span>}
          </>
        }
        end={
          x.returned ? (
            <Badge icon={Undo2}>{t('stock.taken_back')}</Badge>
          ) : x.state === 'received' ? (
            <Badge tone={short ? 'attention' : 'success'} icon={CircleCheck}>
              {short ? t('stock.received_short') : t('stock.received')}
            </Badge>
          ) : incoming ? (
            <Button onClick={() => setOpen(x)}>{t('stock.receive_transfer')}</Button>
          ) : (
            <>
              <Badge tone="attention" icon={Truck}>
                {t('stock.on_the_way')}
              </Badge>
              <Button variant="outline" onClick={() => setBack(x)}>
                {t('stock.take_back')}
              </Button>
            </>
          )
        }
      />
    );
  };
  return (
    <>
      <PageHeader
        title={t('stock.transfers')}
        description={t('stock.transfers_hint')}
        actions={outlets.length > 0 && <Button onClick={() => setOpen('send')}>{t('stock.send_stock')}</Button>}
      />
      <Loaded query={query}>
        {(d) => {
          if (d.outlets.length === 0 && d.transfers.length === 0) return <Empty title={t('stock.one_outlet')}>{t('stock.one_outlet_hint')}</Empty>;
          const moving = d.transfers.filter((x) => x.state === 'in_transit');
          const done = d.transfers.filter((x) => x.state === 'received');
          return (
            <>
              <Section title={t('stock.on_the_way')}>
                {moving.length ? <List>{moving.map(row)}</List> : <p className="text-muted-foreground">{t('stock.nothing_moving')}</p>}
              </Section>
              {done.length > 0 && (
                <Section title={t('stock.arrived_before')}>
                  <List>{done.map(row)}</List>
                </Section>
              )}
              <More more={d.more} shown={shown} busy={query.isPlaceholderData} />
            </>
          );
        }}
      </Loaded>
      {open === 'send' && <SendForm outlets={outlets} onClose={() => setOpen(null)} />}
      <Confirm
        open={back !== null}
        onOpenChange={() => setBack(null)}
        title={t('stock.take_back_ask', { name: back?.toName ?? '' })}
        body={t('stock.take_back_hint')}
        action={t('stock.take_back')}
        busy={takeBack.busy}
        onConfirm={() => back && takeBack.run({ path: `/v1/branches/${branch.id}/stock/transfers/${back.id}/take-back` })}
      />
      {open && open !== 'send' && <ReceiveTransfer transfer={open} onClose={() => setOpen(null)} />}
    </>
  );
}

interface Line {
  productId: string;
  lotId: string;
  name: string;
  code: string;
  expiresOn: string | null;
  baseUnit: Unit;
  packSize: number;
  here: number;
  qty: number | null;
}

function SendForm({ outlets, onClose }: { outlets: Data['outlets']; onClose(): void }) {
  const { t, localDate } = useI18n();
  const { packs } = useAmount();
  const branch = useBranch();
  const today = useToday();
  const products = useQuery(productsQuery(branch.id));
  const [toBranchId, setTo] = useState(outlets.length === 1 ? (outlets[0]?.id ?? '') : '');
  const [note, setNote] = useState('');
  const [lines, setLines] = useState<Line[]>([]);
  const save = useAction({ refresh: [['stock', branch.id]], success: 'stock.sent_done', onDone: onClose });
  const add = async (p: Product) => {
    const d = await get<{ lots: { id: string; code: string; expiresOn: string | null; state: string; qty: number }[] }>(`/v1/branches/${branch.id}/stock/products/${p.id}?limit=1`);
    const usable = d.lots.filter((l) => l.state === 'ok' && l.qty > 0 && (l.expiresOn === null || l.expiresOn >= today));
    setLines((all) => [
      ...all,
      ...usable
        .filter((l) => !all.some((x) => x.lotId === l.id))
        .map((l) => ({ productId: p.id, lotId: l.id, name: p.name, code: l.code, expiresOn: l.expiresOn, baseUnit: p.baseUnit, packSize: p.packSize, here: l.qty, qty: null })),
    ]);
  };
  const filled = lines.filter((l) => l.qty);
  const over = filled.some((l) => (l.qty ?? 0) > l.here);
  return (
    <Sheet
      open
      wide
      onOpenChange={onClose}
      title={t('stock.send_stock')}
      description={t('stock.send_hint')}
      footer={
        <Button
          busy={save.busy}
          disabled={!toBranchId || filled.length === 0 || over}
          onClick={() => save.run({ path: `/v1/branches/${branch.id}/stock/transfers`, body: { toBranchId, note, lines: filled.map((l) => ({ lotId: l.lotId, qty: l.qty })) } })}
        >
          {t('stock.send_stock')}
        </Button>
      }
    >
      <div className="grid gap-6">
        <Field label={t('stock.to')}>
          <Select value={toBranchId} onChange={(e) => setTo(e.target.value)}>
            <option value="">{t('stock.choose_outlet')}</option>
            {outlets.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </Select>
        </Field>
        <PartFailed query={products} part={t('pos.products')} />
        <ProductPicker label={t('stock.add_line')} products={(products.data?.products ?? []).filter((p) => p.usable > 0)} onPick={add} hint={t('stock.only_in_stock')} />
        {toBranchId && (
          <Wanted
            key={toBranchId}
            to={toBranchId}
            name={outlets.find((o) => o.id === toBranchId)?.name ?? ''}
            taken={lines.map((l) => l.productId)}
            onAdd={(id) => {
              const p = products.data?.products.find((x) => x.id === id);
              if (p) void add(p);
            }}
          />
        )}
        {lines.length > 0 && (
          <ul className="divide-y divide-border border-y border-border">
            {lines.map((l) => (
              <li key={l.lotId} className="grid gap-3 py-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h3>{l.name}</h3>
                    <p className="text-sm text-muted-foreground">
                      {t('stock.lot_amount', { lot: l.code, amount: packs(l.here, l.baseUnit, l.packSize) })}
                      {l.expiresOn && <span className="block">{t('stock.expires_on', { date: localDate(l.expiresOn) })}</span>}
                    </p>
                  </div>
                  <Button variant="ghost" size="icon" aria-label={t('stock.remove_line', { name: l.name })} onClick={() => setLines(lines.filter((x) => x !== l))}>
                    <Trash2 aria-hidden />
                  </Button>
                </div>
                <AmountInput
                  label={t('stock.quantity')}
                  value={l.qty}
                  unit={l.baseUnit}
                  packSize={l.packSize}
                  onValue={(qty) => setLines((all) => all.map((x) => (x.lotId === l.lotId ? { ...x, qty } : x)))}
                />
                {(l.qty ?? 0) > l.here && (
                  <Note tone="destructive" live>
                    {t('stock.more_than_lot')}
                  </Note>
                )}
              </li>
            ))}
          </ul>
        )}
        <Field label={t('common.note')} optional>
          <Input maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
      </div>
    </Sheet>
  );
}

interface WantedProduct {
  id: string;
  name: string;
  baseUnit: Unit;
  packSize: number;
  there: number;
  reorderAt: number;
}

/** What the other outlet runs low on and this one can spare, so nobody has to call to ask. */
function Wanted({ to, name, taken, onAdd }: { to: string; name: string; taken: string[]; onAdd(productId: string): void }) {
  const { t } = useI18n();
  const { packs } = useAmount();
  const branch = useBranch();
  const query = useQuery({
    queryKey: ['stock', branch.id, 'wanted', to],
    queryFn: () => get<{ products: WantedProduct[] }>(`/v1/branches/${branch.id}/stock/transfers/wanted?to=${to}`),
  });
  const left = query.data?.products.filter((p) => !taken.includes(p.id)) ?? [];
  if (query.isError) return <PartFailed query={query} part={t('stock.wanted', { name })} />;
  if (!left.length) return null;
  return (
    <section className="grid gap-2">
      <h3>{t('stock.wanted', { name })}</h3>
      <List label={t('stock.wanted', { name })}>
        {left.map((p) => (
          <Row
            key={p.id}
            title={p.name}
            detail={t('stock.wanted_line', { there: packs(p.there, p.baseUnit, p.packSize), min: packs(p.reorderAt, p.baseUnit, p.packSize) })}
            end={
              <Button variant="outline" aria-label={t('stock.wanted_add', { name: p.name })} onClick={() => onAdd(p.id)}>
                <Plus aria-hidden /> {t('common.add')}
              </Button>
            }
          />
        ))}
      </List>
    </section>
  );
}

function ReceiveTransfer({ transfer, onClose }: { transfer: Transfer; onClose(): void }) {
  const { t } = useI18n();
  const { packs } = useAmount();
  const branch = useBranch();
  const [got, setGot] = useState<Record<string, number | null>>({});
  /** Lines filled in with one tap. A new key lets their boxes start from that amount. */
  const [whole, setWhole] = useState<ReadonlySet<string>>(new Set());
  const [reason, setReason] = useState('');
  const save = useAction({ refresh: [['stock', branch.id]], success: 'stock.received_done', onDone: onClose });
  const all = transfer.lines.every((l) => got[l.lotId] !== undefined && got[l.lotId] !== null);
  const over = transfer.lines.some((l) => (got[l.lotId] ?? 0) > l.sent);
  const short = all && transfer.lines.some((l) => (got[l.lotId] ?? 0) < l.sent);
  return (
    <Sheet
      open
      onOpenChange={onClose}
      title={t('stock.receive_transfer')}
      description={t('stock.receive_transfer_hint')}
      footer={
        <Button
          busy={save.busy}
          disabled={!all || over || (short && !reason.trim())}
          onClick={() =>
            save.run({
              path: `/v1/branches/${branch.id}/stock/transfers/${transfer.id}/receive`,
              body: { reason: short ? reason : '', lines: transfer.lines.map((l) => ({ lotId: l.lotId, received: got[l.lotId] })) },
            })
          }
        >
          {t('stock.receive_save')}
        </Button>
      }
    >
      <div className="grid gap-6">
        {transfer.lines.map((l) => (
          <div key={l.lotId} tabIndex={-1} className="grid gap-2 focus:outline-none">
            <h3>{l.name}</h3>
            <p className="text-sm text-muted-foreground">{t('stock.lot_sent', { lot: l.lot, amount: packs(l.sent, l.baseUnit, l.packSize) })}</p>
            {(got[l.lotId] ?? null) === null && (
              <Button
                variant="outline"
                className="justify-self-start"
                aria-label={t('stock.all_arrived_of', { name: l.name })}
                onClick={(e) => {
                  // The button goes away, so focus stays with the product.
                  e.currentTarget.parentElement?.focus({ preventScroll: true });
                  setWhole((x) => new Set(x).add(l.lotId));
                  setGot((x) => ({ ...x, [l.lotId]: l.sent }));
                }}
              >
                <Check aria-hidden /> {t('stock.all_arrived')}
              </Button>
            )}
            <AmountInput
              key={String(whole.has(l.lotId))}
              label={t('stock.arrived')}
              value={got[l.lotId] ?? null}
              unit={l.baseUnit}
              packSize={l.packSize}
              onValue={(v) => setGot((x) => ({ ...x, [l.lotId]: v }))}
            />
            {(got[l.lotId] ?? 0) > l.sent && (
              <Note tone="destructive" live>
                {t('error.more_than_sent')}
              </Note>
            )}
          </div>
        ))}
        {short && (
          <Field label={t('stock.what_happened')} hint={t('stock.what_happened_hint')}>
            <Textarea maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} />
          </Field>
        )}
      </div>
    </Sheet>
  );
}
