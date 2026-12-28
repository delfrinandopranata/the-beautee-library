import { useQuery } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { PageHeader } from '@/components/chrome';
import { Badge, Button, Choices, Confirm, Empty, Field, Input, Loaded, Note, Sheet, Textarea } from '@/components/ui';
import { get } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { useBranch, useSession } from '@/lib/session';
import { useUnsaved } from '@/lib/unsaved';
import { useAction } from '@/lib/use-action';
import { type CountDraft, countLine, emptyCount, keepCount, readCount } from './count-draft.ts';
import { AmountInput, List, matches, Row, Section, type Unit, useAmount } from './parts.tsx';
import { ScanButton } from './scan.tsx';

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
  sku: string;
  barcode: string;
  baseUnit: Unit;
  packSize: number;
}

export default function Counts() {
  const { t, date, time } = useI18n();
  const { can, session } = useSession();
  const me = session?.user?.kind === 'staff' ? session.user.id : '';
  const branch = useBranch();
  const [counting, setCounting] = useState(false);
  const [deciding, setDeciding] = useState<Count | null>(null);
  const [result, setResult] = useState<number | null>(null);
  const query = useQuery({ queryKey: ['stock', branch.id, 'counts'], queryFn: () => get<{ counts: Count[] }>(`/v1/branches/${branch.id}/stock/counts`) });
  if (counting)
    return (
      <CountSheet
        userId={me}
        onLeave={(n) => {
          setCounting(false);
          setResult(n);
        }}
      />
    );
  const open = readCount(branch.id, me);
  return (
    <>
      <PageHeader title={t('stock.counts')} description={t('stock.counts_hint')} actions={!open && <Button onClick={() => setCounting(true)}>{t('stock.start_count')}</Button>} />
      {open && (
        <Note className="mb-6" title={t('stock.count_open')} action={<Button onClick={() => setCounting(true)}>{t('stock.count_continue')}</Button>}>
          {t('stock.count_open_hint', { n: Object.keys(open.lots).length, time: time(open.startedAt, branch.timeZone) })}
        </Note>
      )}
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
                      {/* Someone who has to count again must not see what the system expects. */}
                      {c.differences.length > 0 && (c.state === 'approved' || (c.state === 'rejected' && can('stock.approve'))) && (
                        <Button variant="outline" onClick={() => setDeciding(c)}>
                          {t('stock.see_differences')}
                        </Button>
                      )}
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
function CountSheet({ userId, onLeave }: { userId: string; onLeave(differences: number | null): void }) {
  const { t, localDate } = useI18n();
  const branch = useBranch();
  const [draft, setDraft] = useState(() => readCount(branch.id, userId) ?? emptyCount());
  const [kept, setKept] = useState(true);
  const [q, setQ] = useState('');
  /** The lots that were not counted when this was chosen, so a lot stays in place while its number is typed. */
  const [left, setLeft] = useState<Set<string> | null>(null);
  const [dropping, setDropping] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const query = useQuery({
    queryKey: ['stock', branch.id, 'count-sheet'],
    queryFn: () => get<{ lots: SheetLot[] }>(`/v1/branches/${branch.id}/stock/count-sheet`),
    staleTime: Number.POSITIVE_INFINITY,
  });
  const change = (next: CountDraft) => {
    setDraft(next);
    setKept(keepCount(branch.id, userId, next));
  };
  const count = (lotId: string, n: number | null) => {
    const { [lotId]: _, ...others } = draft.lots;
    change({ ...draft, lots: n === null ? others : { ...others, [lotId]: countLine(n) } });
  };
  const leave = (differences: number | null) => {
    keepCount(branch.id, userId, null);
    onLeave(differences);
  };
  const save = useAction<{ differences: number }>({ refresh: [['stock', branch.id]], success: 'stock.count_sent', onDone: (r) => leave(r.differences) });
  const any = Object.keys(draft.lots).length;
  useUnsaved(any > 0 && !kept);
  return (
    <>
      <PageHeader
        title={t('stock.count_now')}
        description={t('stock.count_now_hint')}
        actions={
          <Button variant="outline" onClick={() => onLeave(null)}>
            {any ? t('stock.count_later') : t('common.back')}
          </Button>
        }
      />
      <Loaded query={query}>
        {({ lots }) => {
          if (lots.length === 0) return <Empty title={t('stock.nothing_to_count')}>{t('stock.no_lots_hint')}</Empty>;
          const typed = q.trim().toLowerCase();
          const shown = lots.filter((l) => (!left || left.has(l.lotId)) && (matches(l, q) || l.code.toLowerCase().includes(typed)));
          const products = [...new Map(shown.map((l) => [l.productId, l.name]))];
          // A lot that left the shelf since it was counted is no longer on the sheet.
          const lines = lots.flatMap((l) => {
            const c = draft.lots[l.lotId];
            return c ? [{ lotId: l.lotId, counted: c.counted, at: c.at }] : [];
          });
          return (
            <div className="max-w-3xl">
              <Field label={t('stock.find_in_count')} hint={t('stock.scan_hint')} className="mb-4">
                <Input
                  type="search"
                  autoComplete="off"
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  // The next scan takes the place of the last one.
                  onFocus={(e) => e.target.select()}
                  onKeyDown={(e) => {
                    if (e.key !== 'Enter' || !typed) return;
                    e.preventDefault();
                    list.current?.querySelector('input')?.focus();
                  }}
                />
              </Field>
              <ScanButton
                className="mb-4"
                onCode={(code) => {
                  flushSync(() => setQ(code));
                  list.current?.querySelector('input')?.focus();
                }}
              />
              <Choices<'all' | 'left'>
                layout="chips"
                label={t('stock.count_show')}
                className="mb-6"
                value={left ? 'left' : 'all'}
                onValue={(v) => setLeft(v === 'left' ? new Set(lots.filter((l) => !draft.lots[l.lotId]).map((l) => l.lotId)) : null)}
                options={[
                  { value: 'all', label: t('stock.count_show_all') },
                  { value: 'left', label: t('stock.count_show_left') },
                ]}
              />
              <div ref={list} className="grid gap-6">
                {shown.length === 0 && <p role="status">{t(left?.size === 0 ? 'stock.count_none_left' : 'stock.nothing_found')}</p>}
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
                              value={draft.lots[l.lotId]?.counted ?? null}
                              unit={l.baseUnit}
                              packSize={l.packSize}
                              onValue={(n) => count(l.lotId, n)}
                            />
                          </li>
                        ))}
                    </List>
                  </Section>
                ))}
              </div>
              <Field label={t('common.note')} optional className="my-6">
                <Textarea maxLength={300} value={draft.reason} onChange={(e) => change({ ...draft, reason: e.target.value })} />
              </Field>
              <div className="flex flex-wrap items-center gap-4">
                <Button
                  busy={save.busy}
                  disabled={lines.length === 0}
                  onClick={() => save.run({ path: `/v1/branches/${branch.id}/stock/counts`, body: { reason: draft.reason, lines } })}
                >
                  {t('stock.hand_in')}
                </Button>
                {any > 0 && (
                  <Button variant="ghost" onClick={() => setDropping(true)}>
                    {t('stock.count_drop')}
                  </Button>
                )}
                <p role="status">{t('stock.counted_of', { n: lines.length, total: lots.length })}</p>
              </div>
            </div>
          );
        }}
      </Loaded>
      <Confirm
        open={dropping}
        onOpenChange={setDropping}
        title={t('stock.count_drop_ask')}
        body={t('stock.count_drop_hint', { n: any })}
        action={t('stock.count_drop')}
        onConfirm={() => leave(null)}
      />
    </>
  );
}

function Decide({ count, onClose }: { count: Count; onClose(): void }) {
  const { t, money } = useI18n();
  const { amount } = useAmount();
  const branch = useBranch();
  const [reason, setReason] = useState('');
  const open = count.state === 'submitted';
  const save = useAction({ refresh: [['stock', branch.id]], onDone: onClose });
  const decide = (approve: boolean) => save.run({ path: `/v1/branches/${branch.id}/stock/counts/${count.id}/decide`, body: { approve, reason } });
  return (
    <Sheet
      open
      wide
      onOpenChange={onClose}
      title={t(open ? 'stock.review_count' : 'stock.see_differences')}
      description={open ? t('stock.review_count_hint') : t(`stock.count_state.${count.state}`)}
      footer={
        open && (
          <>
            <Button variant="outline" busy={save.busy} disabled={!reason.trim()} onClick={() => decide(false)}>
              {t('stock.count_again')}
            </Button>
            <Button busy={save.busy} disabled={!reason.trim()} onClick={() => decide(true)}>
              {t('stock.accept_count')}
            </Button>
          </>
        )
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
      {open ? (
        <Field label={t('stock.explain')} hint={t('stock.explain_hint')}>
          <Textarea maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
      ) : (
        count.reason && <p className="whitespace-pre-line">{count.reason}</p>
      )}
    </Sheet>
  );
}
