import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { PageHeader } from '@/components/chrome';
import { Badge, Button, Empty, Field, Input, Loaded, Note, Sheet, Textarea } from '@/components/ui';
import { get } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { useBranch, useSession } from '@/lib/session';
import { useAction } from '@/lib/use-action';
import { AmountInput, List, Row, Section, type Unit, useAmount } from './parts.tsx';

interface Count {
  id: string;
  state: 'submitted' | 'approved' | 'rejected';
  reason: string;
  createdAt: number;
  decidedAt: number | null;
  countedBy: string | null;
  decidedBy: string | null;
  counted: number;
  mine: boolean;
  differences: { lotId: string; name: string; lot: string; expected: number; counted: number; cost: number | null; baseUnit: Unit; packSize: number }[];
}
interface SheetLot {
  lotId: string;
  code: string;
  expiresOn: string | null;
  productId: string;
  name: string;
  baseUnit: Unit;
  packSize: number;
}

export default function Counts() {
  const { t, date, time } = useI18n();
  const { can } = useSession();
  const branch = useBranch();
  const [counting, setCounting] = useState(false);
  const [deciding, setDeciding] = useState<Count | null>(null);
  const [result, setResult] = useState<number | null>(null);
  const query = useQuery({ queryKey: ['stock', branch.id, 'counts'], queryFn: () => get<{ counts: Count[] }>(`/v1/branches/${branch.id}/stock/counts`) });
  if (counting)
    return (
      <CountSheet
        onLeave={(n) => {
          setCounting(false);
          setResult(n);
        }}
      />
    );
  return (
    <>
      <PageHeader title={t('stock.counts')} description={t('stock.counts_hint')} actions={<Button onClick={() => setCounting(true)}>{t('stock.start_count')}</Button>} />
      {result !== null && (
        <Note live tone={result ? 'attention' : 'success'} className="mb-6">
          {result ? t('stock.count_differs', { n: result }) : t('stock.count_matches')}
        </Note>
      )}
      <Loaded query={query}>
        {({ counts }) =>
          counts.length === 0 ? (
            <Empty title={t('stock.no_counts')}>{t('stock.no_counts_hint')}</Empty>
          ) : (
            <List label={t('stock.counts')}>
              {counts.map((c) => (
                <Row
                  key={c.id}
                  title={t('stock.count_title', { date: date(c.createdAt, branch.timeZone), time: time(c.createdAt, branch.timeZone) })}
                  detail={
                    <>
                      {t('stock.count_by', { name: c.countedBy ?? '', n: c.counted })}
                      <span className="block">{c.differences.length ? t('stock.count_differences', { n: c.differences.length }) : t('stock.count_matches')}</span>
                      {c.decidedBy && <span className="block">{t('stock.decided_by', { name: c.decidedBy })}</span>}
                      {c.reason && <span className="block whitespace-pre-line">{c.reason}</span>}
                    </>
                  }
                  end={
                    <>
                      <Badge tone={c.state === 'submitted' ? 'attention' : c.state === 'approved' ? 'success' : 'neutral'}>{t(`stock.count_state.${c.state}`)}</Badge>
                      {c.state === 'submitted' && can('stock.approve') && !c.mine && <Button onClick={() => setDeciding(c)}>{t('stock.review_count')}</Button>}
                    </>
                  }
                />
              ))}
            </List>
          )
        }
      </Loaded>
      {deciding && <Decide count={deciding} onClose={() => setDeciding(null)} />}
    </>
  );
}

/** The expected quantity is never shown here, so people count instead of confirming. */
function CountSheet({ onLeave }: { onLeave(differences: number | null): void }) {
  const { t, localDate } = useI18n();
  const branch = useBranch();
  const [counted, setCounted] = useState<Record<string, number | null>>({});
  const [q, setQ] = useState('');
  const [reason, setReason] = useState('');
  const query = useQuery({
    queryKey: ['stock', branch.id, 'count-sheet'],
    queryFn: () => get<{ lots: SheetLot[] }>(`/v1/branches/${branch.id}/stock/count-sheet`),
    staleTime: Number.POSITIVE_INFINITY,
  });
  const save = useAction<{ differences: number }>({ refresh: [['stock', branch.id]], success: 'stock.count_sent', onDone: (r) => onLeave(r.differences) });
  const lines = Object.entries(counted).flatMap(([lotId, n]) => (n === null ? [] : [{ lotId, counted: n }]));
  return (
    <>
      <PageHeader
        title={t('stock.count_now')}
        description={t('stock.count_now_hint')}
        actions={
          <Button variant="outline" onClick={() => onLeave(null)}>
            {t('stock.leave_count')}
          </Button>
        }
      />
      <Loaded query={query}>
        {({ lots }) => {
          if (lots.length === 0) return <Empty title={t('stock.nothing_to_count')}>{t('stock.no_lots_hint')}</Empty>;
          const shown = lots.filter((l) => l.name.toLowerCase().includes(q.trim().toLowerCase()) || l.code.toLowerCase().includes(q.trim().toLowerCase()));
          const products = [...new Map(shown.map((l) => [l.productId, l.name]))];
          return (
            <div className="max-w-3xl">
              <Field label={t('stock.find_in_count')} className="mb-6">
                <Input type="search" autoComplete="off" value={q} onChange={(e) => setQ(e.target.value)} />
              </Field>
              <div className="grid gap-6">
                {products.map(([id, name]) => (
                  <Section key={id} title={name} className="mb-0">
                    <List>
                      {shown
                        .filter((l) => l.productId === id)
                        .map((l) => (
                          <li key={l.lotId} className="px-4 py-3">
                            <AmountInput
                              label={t('stock.lot', { code: l.code })}
                              hint={l.expiresOn ? t('stock.expires_on', { date: localDate(l.expiresOn, 'full') }) : undefined}
                              value={counted[l.lotId] ?? null}
                              unit={l.baseUnit}
                              packSize={l.packSize}
                              onValue={(n) => setCounted((c) => ({ ...c, [l.lotId]: n }))}
                            />
                          </li>
                        ))}
                    </List>
                  </Section>
                ))}
              </div>
              <Field label={t('common.note')} optional className="my-6">
                <Textarea maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />
              </Field>
              <div className="flex flex-wrap items-center gap-4">
                <Button busy={save.busy} disabled={lines.length === 0} onClick={() => save.run({ path: `/v1/branches/${branch.id}/stock/counts`, body: { reason, lines } })}>
                  {t('stock.hand_in')}
                </Button>
                <p role="status">{t('stock.counted_of', { n: lines.length, total: lots.length })}</p>
              </div>
            </div>
          );
        }}
      </Loaded>
    </>
  );
}

function Decide({ count, onClose }: { count: Count; onClose(): void }) {
  const { t, money } = useI18n();
  const { amount } = useAmount();
  const branch = useBranch();
  const [reason, setReason] = useState('');
  const save = useAction({ refresh: [['stock', branch.id]], onDone: onClose });
  const decide = (approve: boolean) => save.run({ path: `/v1/branches/${branch.id}/stock/counts/${count.id}/decide`, body: { approve, reason } });
  return (
    <Sheet
      open
      wide
      onOpenChange={onClose}
      title={t('stock.review_count')}
      description={t('stock.review_count_hint')}
      footer={
        <>
          <Button variant="outline" busy={save.busy} disabled={!reason.trim()} onClick={() => decide(false)}>
            {t('stock.count_again')}
          </Button>
          <Button busy={save.busy} disabled={!reason.trim()} onClick={() => decide(true)}>
            {t('stock.accept_count')}
          </Button>
        </>
      }
    >
      <List className="mb-5">
        {count.differences.map((l) => {
          const d = l.counted - l.expected;
          return (
            <Row
              key={l.lotId}
              title={l.name}
              detail={
                <>
                  {t('stock.lot', { code: l.lot })}
                  <span className="block">{t('stock.count_line', { expected: amount(l.expected, l.baseUnit), counted: amount(l.counted, l.baseUnit) })}</span>
                </>
              }
              end={
                <span className="tabular text-right font-bold">
                  {t(d > 0 ? 'stock.too_many' : 'stock.missing', { amount: amount(Math.abs(d), l.baseUnit) })}
                  {l.cost !== null && <span className="block text-sm font-normal text-muted-foreground">{money(l.cost)}</span>}
                </span>
              }
            />
          );
        })}
      </List>
      <Field label={t('stock.explain')} hint={t('stock.explain_hint')}>
        <Textarea maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />
      </Field>
    </Sheet>
  );
}
