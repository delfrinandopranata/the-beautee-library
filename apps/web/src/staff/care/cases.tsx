import { useQuery } from '@tanstack/react-query';
import { CalendarClock, Plus } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { PageHeader } from '@/components/chrome';
import { Badge, Button, Empty, Field, Input, Loaded, Select, Sheet, TabPanel, Tabs, Textarea } from '@/components/ui';
import { get } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { useBranch, useSession } from '@/lib/session';
import { useKept } from '../memory.ts';
import { More } from '../more.tsx';
import { longer, useShown } from '../shown.ts';
import { useCareAction, workKey } from './data.ts';
import { Lines } from './parts.tsx';

interface CaseLine {
  id: string;
  summary: string;
  origin: string;
  state: 'open' | 'in_progress' | 'resolved';
  dueOn: string | null;
  at: number;
  resolvedAt: number | null;
  /** What was agreed, for whoever may read it. */
  outcome: string;
  code: string;
  client: string | null;
  assignee: string | null;
  redo: boolean;
  overdue: boolean;
}
interface Cases {
  today: string;
  timeZone: string;
  manage: boolean;
  more: boolean;
  cases: CaseLine[];
  people: { id: string; name: string }[];
}

export default function CasesPage() {
  const { t } = useI18n();
  const b = useBranch();
  const [params, setParams] = useSearchParams();
  const [kept, setKept] = useKept('cases.tab', 'active');
  // A notice about a settled complaint opens that list, whatever was open last.
  const { can } = useSession();
  const manage = can('cases.manage');
  const tab = params.get('tab') === 'resolved' ? 'resolved' : kept === 'mine' && !manage ? 'active' : kept;
  const setTab = (next: string) => {
    setKept(next);
    if (params.has('tab')) setParams({}, { replace: true, preventScrollReset: true });
  };
  const [adding, setAdding] = useState(params.has('visit'));
  const shown = useShown(50, tab, 'cases');
  const q = useQuery({
    ...longer([...workKey(b.id), 'cases', tab], shown.n),
    queryFn: () => get<Cases>(`/v1/branches/${b.id}/cases?state=${tab}&shown=${shown.n}`),
  });
  return (
    <>
      <PageHeader
        title={t('care.case.title')}
        description={t('care.case.lead')}
        actions={
          <Button onClick={() => setAdding(true)}>
            <Plus aria-hidden /> {t('care.case.add')}
          </Button>
        }
      />
      <Tabs
        label={t('care.case.title')}
        value={tab}
        onValue={setTab}
        tabs={[
          { value: 'active', label: t('care.case.active') },
          ...(manage ? [{ value: 'mine', label: t('care.case.mine') }] : []),
          { value: 'resolved', label: t('care.case.resolved') },
        ]}
      >
        <TabPanel value={tab}>
          <Loaded query={q}>{(d) => <List d={d} tab={tab} />}</Loaded>
          {q.data && <More more={q.data.more} shown={shown} busy={q.isPlaceholderData} />}
        </TabPanel>
      </Tabs>
      {adding && <NewCase people={q.data?.people ?? []} code={params.get('visit') ?? ''} manage={q.data?.manage ?? false} onClose={() => setAdding(false)} />}
    </>
  );
}

function List({ d, tab }: { d: Cases; tab: string }) {
  const { t, date, localDate } = useI18n();
  if (!d.cases.length)
    return (
      <Empty title={t(tab === 'active' ? 'care.case.empty' : tab === 'mine' ? 'care.case.empty_mine' : 'care.case.empty_resolved')}>
        {tab === 'active' && t('care.case.empty_hint')}
      </Empty>
    );
  return (
    <Lines label={t('care.case.title')}>
      {d.cases.map((c) => {
        const row = (
          <>
            <span className="min-w-0 flex-1 basis-56">
              <span className="block font-bold">{c.client ?? t('care.no_name')}</span>
              <span className="line-clamp-2">{c.summary}</span>
              <span className="block text-sm text-muted-foreground">
                {t('care.case.line', { code: c.code, date: date(c.at, d.timeZone, 'medium') })}
                {c.assignee && ` ${t('care.case.with', { name: c.assignee })}`}
              </span>
              {c.outcome && (
                <span className="mt-1 block whitespace-pre-line break-words">
                  <span className="font-bold">{t('care.case.outcome')}:</span> {c.outcome}
                </span>
              )}
            </span>
            <span className="flex flex-wrap items-center gap-2">
              {c.redo && <Badge>{t('care.case.redo_badge')}</Badge>}
              {c.dueOn && c.state !== 'resolved' && (
                <Badge tone={c.overdue ? 'destructive' : 'neutral'} icon={CalendarClock}>
                  {t(c.overdue ? 'care.case.overdue' : 'care.case.due', { date: localDate(c.dueOn, 'short') })}
                </Badge>
              )}
              {!c.assignee && c.state !== 'resolved' && <Badge tone="attention">{t('care.case.nobody')}</Badge>}
            </span>
          </>
        );
        const look = 'flex min-h-16 flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3';
        // The desk can report a complaint and see that it is being handled. The notes are for managers.
        return (
          <li key={c.id}>
            {d.manage ? (
              <Link to={`/team/cases/${c.id}`} className={`${look} hover:bg-secondary`}>
                {row}
              </Link>
            ) : (
              <div className={look}>{row}</div>
            )}
          </li>
        );
      })}
    </Lines>
  );
}

function NewCase({ people, code: given, manage, onClose }: { people: Cases['people']; code: string; manage: boolean; onClose(): void }) {
  const { t } = useI18n();
  const b = useBranch();
  const go = useNavigate();
  const [code, setCode] = useState(given);
  const [summary, setSummary] = useState('');
  const [dueOn, setDue] = useState('');
  const [assigneeId, setAssignee] = useState('');
  const act = useCareAction<{ id: string }>({ success: 'care.case.added', onDone: (r) => (manage ? go(`/team/cases/${r.id}`) : onClose()) });
  return (
    <Sheet
      open
      onOpenChange={onClose}
      title={t('care.case.add')}
      footer={
        <Button
          busy={act.busy}
          disabled={code.trim().length < 4 || !summary.trim()}
          onClick={() =>
            act.run({ path: `/v1/branches/${b.id}/cases`, body: { visitCode: code.trim(), summary: summary.trim(), dueOn: dueOn || null, assigneeId: assigneeId || null } })
          }
        >
          {t('care.case.save')}
        </Button>
      }
    >
      <div className="grid gap-5">
        <Field label={t('care.visit_code')} hint={t('care.visit_code_hint')}>
          <Input
            autoComplete="off"
            autoCapitalize="characters"
            maxLength={12}
            className="tabular max-w-48 uppercase"
            value={code}
            onChange={(e) => setCode(e.target.value.toUpperCase())}
          />
        </Field>
        <Field label={t('care.case.summary')} hint={t('care.case.summary_hint')}>
          <Textarea rows={4} maxLength={1000} value={summary} onChange={(e) => setSummary(e.target.value)} />
        </Field>
        <Field label={t('care.case.due_on')} optional>
          <Input type="date" className="max-w-52" value={dueOn} onChange={(e) => setDue(e.target.value)} />
        </Field>
        {people.length > 0 && (
          <Field label={t('care.case.owner')} optional>
            <Select value={assigneeId} onChange={(e) => setAssignee(e.target.value)}>
              <option value="">{t('care.case.nobody')}</option>
              {people.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </Select>
          </Field>
        )}
      </div>
    </Sheet>
  );
}
