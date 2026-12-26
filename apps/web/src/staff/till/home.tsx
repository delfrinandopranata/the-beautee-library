import { CircleCheck, Clock, FilePen, Hourglass, Undo2 } from 'lucide-react';
import { type ReactNode, useEffect, useRef } from 'react';
import { Link, useSearchParams } from 'react-router';
import { PageHeader } from '@/components/chrome';
import { More } from '@/components/page';
import { Badge, Button, Empty, Loaded, Loading, Note } from '@/components/ui';
import { useGoOn } from '@/lib/go';
import { useI18n } from '@/lib/i18n';
import { useBranch, useSession } from '@/lib/session';
import { useShown } from '@/lib/shown';
import { useAction } from '@/lib/use-action';
import { LinkRow, List, Row, Section } from '../stock/parts.tsx';
import { type Till, useMoneyKeys, useOutletPath, useTill } from './data.ts';

export default function TillHome() {
  const { t } = useI18n();
  const { can } = useSession();
  const [search] = useSearchParams();
  const visit = search.get('visit');
  const shown = useShown();
  const query = useTill(shown.n);
  const start = useStart();
  if (visit && can('pos.sell')) return <OpenVisit visitId={visit} />;
  return (
    <>
      <PageHeader
        title={t('pos.title')}
        description={t('pos.lead')}
        actions={
          can('pos.sell') && (
            <Button busy={start.busy} onClick={() => start.run({ path: start.path, body: { visitId: null } })}>
              {t('pos.new_retail')}
            </Button>
          )
        }
      />
      <Loaded query={query}>{(d) => <Lists till={d} more={(m) => <More more={m} shown={shown} busy={query.isPlaceholderData} />} />}</Loaded>
    </>
  );
}

function useStart() {
  const go = useGoOn();
  const at = useOutletPath();
  const a = useAction<{ id: string }>({ refresh: useMoneyKeys(), success: null, onDone: (r) => void go(`/team/till/${r.id}`, { replace: true }) });
  return { ...a, path: at('sales') };
}

/** Arriving from a visit opens its sale, or the one already started for it. */
function OpenVisit({ visitId }: { visitId: string }) {
  const { t, problem } = useI18n();
  const start = useStart();
  const once = useRef(false);
  useEffect(() => {
    if (once.current) return;
    once.current = true;
    start.run({ path: start.path, body: { visitId } });
  });
  if (!start.error) return <Loading />;
  return (
    <Note
      tone="attention"
      live
      action={
        <Button asChild variant="outline">
          <Link to="/team/till">{t('pos.title')}</Link>
        </Button>
      }
    >
      {problem(start.error)}
    </Note>
  );
}

/** The person who pays for the group this visit belongs to. */
function Payer({ name }: { name: string | null }) {
  const { t } = useI18n();
  return name && <span className="block text-foreground">{t('pos.group_payer', { payer: name })}</span>;
}

function Lists({ till, more }: { till: Till; more(is: boolean): ReactNode }) {
  const { t, money, time, date } = useI18n();
  const { timeZone } = useBranch();
  const { can } = useSession();
  const at = useOutletPath();
  const start = useStart();
  const sells = can('pos.sell');
  const quiet = till.ready.length + till.open.length === 0;
  return (
    <>
      {!till.drawer && can('drawer.operate') && (
        <Note
          tone="attention"
          className="mb-6"
          action={
            <Button asChild variant="outline">
              <Link to="/team/drawer">{t('pos.open_drawer')}</Link>
            </Button>
          }
        >
          {t('pos.no_drawer')}
        </Note>
      )}
      {till.refundRequests > 0 && (
        <Note
          className="mb-6"
          action={
            <Button asChild variant="outline">
              <Link to="/team/refunds">{t('pos.see_refunds')}</Link>
            </Button>
          }
        >
          {t('pos.refunds_waiting', { n: till.refundRequests })}
        </Note>
      )}
      {quiet && <Empty title={t('pos.nothing_open')}>{t('pos.nothing_open_hint')}</Empty>}
      {till.ready.length > 0 && (
        <Section title={t('pos.ready')} hint={t('pos.ready_hint')}>
          <List>
            {till.ready.map((v) => (
              <Row
                key={v.id}
                title={v.client ?? t('pos.no_client')}
                detail={
                  <>
                    <span className="tabular">
                      {v.code}, {date(v.starts, timeZone, 'short')} {time(v.starts, timeZone)}
                    </span>
                    <Payer name={v.payer} />
                    <span className="tabular block text-base font-bold text-foreground">{money(v.total)}</span>
                  </>
                }
                end={
                  sells && (
                    <Button busy={start.busy} onClick={() => start.run({ path: at('sales'), body: { visitId: v.id } })}>
                      {t('pos.check_out')}
                    </Button>
                  )
                }
              />
            ))}
          </List>
          {more(till.more.ready)}
        </Section>
      )}
      {till.open.length > 0 && (
        <Section title={t('pos.open_sales')}>
          <List>
            {till.open.map((s) => (
              <LinkRow
                key={s.id}
                to={`/team/till/${s.id}`}
                title={s.client ?? t('pos.counter_sale')}
                detail={
                  <>
                    <span className="tabular">{[s.number, s.code, `${date(s.at, timeZone, 'short')} ${time(s.at, timeZone)}`].filter(Boolean).join(', ')}</span>
                    <Payer name={s.payer} />
                  </>
                }
                end={
                  <>
                    {s.waiting && (
                      <Badge tone="attention" icon={Hourglass}>
                        {t('pos.discount_waits')}
                      </Badge>
                    )}
                    {s.closing && (
                      <Badge tone="attention" icon={Undo2}>
                        {t(s.closing === 'void' ? 'pos.void_waits' : 'pos.write_off_waits')}
                      </Badge>
                    )}
                    {s.state === 'draft' ? (
                      <Badge icon={FilePen}>{t('pos.state.draft')}</Badge>
                    ) : (
                      <Badge tone="attention" icon={Clock}>
                        {t('pos.left_to_pay', { amount: money(s.total - s.paid) })}
                      </Badge>
                    )}
                  </>
                }
              />
            ))}
          </List>
          {more(till.more.open)}
        </Section>
      )}
      {till.recent.length > 0 && (
        <Section title={t('pos.done_today')}>
          <List>
            {till.recent.map((s) => (
              <LinkRow
                key={s.id}
                to={`/team/till/${s.id}`}
                title={s.client ?? t('pos.counter_sale')}
                detail={
                  <>
                    <span className="tabular">
                      {s.number}, {time(s.at, timeZone)}
                    </span>
                    <Payer name={s.payer} />
                  </>
                }
                end={
                  <>
                    {s.state === 'void' ? (
                      <Badge tone="destructive" icon={Undo2}>
                        {t('pos.state.void')}
                      </Badge>
                    ) : (
                      <Badge tone={s.writtenOff > 0 ? 'neutral' : 'success'} icon={s.writtenOff > 0 ? Undo2 : CircleCheck}>
                        {t(s.writtenOff > 0 ? 'pos.written_off' : 'pos.state.settled')}
                      </Badge>
                    )}
                    <span className="tabular font-bold">{money(s.total)}</span>
                  </>
                }
              />
            ))}
          </List>
          {more(till.more.recent)}
        </Section>
      )}
    </>
  );
}
