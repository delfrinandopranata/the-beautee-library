import { useQuery } from '@tanstack/react-query';
import { addDays, daysBetween, toInstant, toLocal } from '@tbl/domain';
import { type FormEvent, useState } from 'react';
import { useParams } from 'react-router';
import { PageHeader } from '@/components/chrome';
import { LoadedPage, Missing } from '@/components/page';
import { Badge, Button, Checkbox, Choices, Confirm, Empty, Field, Input, Select, Sheet, Textarea } from '@/components/ui';
import { get } from '@/lib/api';
import { useGoOn } from '@/lib/go';
import { useI18n } from '@/lib/i18n';
import { useBranch, useSession } from '@/lib/session';
import { useAction } from '@/lib/use-action';
import { BackLink, List, Row, Section, useToday } from '../stock/parts.tsx';
import { equipmentQuery, split } from './equipment.tsx';
import { type Affected, AffectedVisits, TimeInput } from './parts.tsx';
import { type Topic, type Unit, UnitState } from './unit-parts.tsx';

interface Log {
  id: string;
  kind: 'check' | 'service' | 'fault' | 'repair';
  topic: Topic;
  note: string;
  reading: string;
  nextDue: string | null;
  passed: number | null;
  at: number;
  actor: string | null;
}
interface Detail {
  logs: Log[];
  visits: { id: string; visitId: string; code: string; starts: number }[];
}
type Open = 'fault' | 'log' | 'edit' | 'downtime' | 'retire' | null;

export default function UnitPage() {
  const { unitId = '' } = useParams();
  const { t } = useI18n();
  const branch = useBranch();
  const all = useQuery(equipmentQuery(branch.id));
  const detail = useQuery({ queryKey: ['equipment', branch.id, unitId], queryFn: () => get<Detail>(`/v1/branches/${branch.id}/equipment/${unitId}`) });
  return (
    <LoadedPage query={all} title={t('ops.equipment')} back={<BackLink to="/team/equipment">{t('ops.equipment')}</BackLink>}>
      {(e) => {
        const u = e.units.find((x) => x.id === unitId);
        if (!u)
          return (
            <Missing title={t('ops.unit_gone')} back={<BackLink to="/team/equipment">{t('ops.equipment')}</BackLink>}>
              {t('ops.unit_gone_hint')}
            </Missing>
          );
        return (
          <LoadedPage query={detail} title={u.name} back={<BackLink to="/team/equipment">{t('ops.equipment')}</BackLink>}>
            {(d) => <View u={u} d={d} />}
          </LoadedPage>
        );
      }}
    </LoadedPage>
  );
}

function View({ u, d }: { u: Unit; d: Detail }) {
  const { t, date, time, localDate } = useI18n();
  const { can } = useSession();
  const branch = useBranch();
  const [open, setOpen] = useState<Open>(null);
  const go = useGoOn();
  const refresh = [['equipment', branch.id]];
  const release = useAction({ refresh });
  const retire = useAction({ refresh, onDone: () => go('/team/equipment') });
  const manage = can('equipment.manage');
  const close = () => setOpen(null);
  const when = (at: number) => t('people.at_time', { date: date(at, branch.timeZone), time: time(at, branch.timeZone) });
  return (
    <>
      <PageHeader
        back={<BackLink to="/team/equipment">{t('ops.equipment')}</BackLink>}
        title={u.name}
        description={[t(`ops.unit.${u.kind}`), ...u.capabilities].join(', ')}
        actions={
          <>
            {u.condition !== 'fault' && (
              <Button variant={manage ? 'outline' : 'default'} onClick={() => setOpen('fault')}>
                {t('ops.report_fault')}
              </Button>
            )}
            {manage && <Button onClick={() => setOpen('log')}>{t('ops.write_log')}</Button>}
          </>
        }
      />
      <div className="mb-6 flex flex-wrap gap-2">
        <UnitState u={u} />
      </div>
      <AffectedVisits to={null} visits={d.visits.map((v) => ({ id: v.visitId, code: v.code, starts: v.starts }))} />
      <div className="grid gap-x-10 lg:grid-cols-[1fr_22rem]">
        <Section title={t('ops.log')}>
          {d.logs.length === 0 ? (
            <Empty title={t('ops.no_log')}>{t('ops.no_log_hint')}</Empty>
          ) : (
            <List label={t('ops.log')}>
              {d.logs.map((l) => (
                <Row
                  key={l.id}
                  title={l.topic === 'general' ? t(`ops.log.${l.kind}`) : t('ops.log_topic', { kind: t(`ops.log.${l.kind}`), topic: t(`ops.topic.${l.topic}`) })}
                  detail={
                    <>
                      {when(l.at)}
                      {l.actor && `, ${l.actor}`}
                      <span className="block whitespace-pre-line text-foreground">{l.note}</span>
                      {l.reading && <span className="block">{t('ops.reading_was', { reading: l.reading })}</span>}
                      {l.nextDue && <span className="block">{t('ops.next_due_on', { date: localDate(l.nextDue, 'full') })}</span>}
                    </>
                  }
                  end={l.passed !== null && <Badge tone={l.passed ? 'success' : 'destructive'}>{t(l.passed ? 'ops.passed' : 'ops.failed')}</Badge>}
                />
              ))}
            </List>
          )}
        </Section>
        <aside aria-label={t('ops.downtime')}>
          <Section title={t('ops.downtime')} hint={t('ops.downtime_hint')}>
            {u.blocks.length > 0 && (
              <List className="mb-3">
                {u.blocks.map((b) => (
                  <Row
                    key={b.id}
                    title={b.reason}
                    detail={t('ops.from_to', { from: when(b.starts), to: when(b.ends) })}
                    end={
                      manage && (
                        <Button variant="outline" busy={release.busy} onClick={() => release.run({ path: `/v1/branches/${branch.id}/blocks/${b.id}/release` })}>
                          {t('ops.end_downtime')}
                        </Button>
                      )
                    }
                  />
                ))}
              </List>
            )}
            {manage ? (
              <Button variant="outline" onClick={() => setOpen('downtime')}>
                {t('ops.plan_downtime')}
              </Button>
            ) : (
              u.blocks.length === 0 && <p className="text-muted-foreground">{t('ops.no_downtime')}</p>
            )}
          </Section>
          {manage && (
            <Section title={t('ops.details')}>
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" onClick={() => setOpen('edit')}>
                  {t('ops.edit_unit')}
                </Button>
                <Button variant="outline" onClick={() => setOpen('retire')}>
                  {t('ops.retire')}
                </Button>
              </div>
            </Section>
          )}
        </aside>
      </div>
      {(open === 'fault' || open === 'log') && <LogForm u={u} logs={d.logs} fault={open === 'fault'} onClose={close} />}
      {open === 'edit' && <EditUnit u={u} onClose={close} />}
      {open === 'downtime' && <Downtime u={u} onClose={close} />}
      <Confirm
        open={open === 'retire'}
        onOpenChange={close}
        title={t('ops.retire')}
        body={t('ops.retire_hint', { name: u.name })}
        action={t('ops.retire')}
        busy={retire.busy}
        onConfirm={() =>
          retire.run({
            method: 'PUT',
            path: `/v1/branches/${branch.id}/units/${u.id}`,
            body: { name: u.name, capabilities: u.capabilities, sort: u.sort, retired: true, version: u.version },
          })
        }
      />
    </>
  );
}

function LogForm({ u, logs, fault, onClose }: { u: Unit; logs: Log[]; fault: boolean; onClose(): void }) {
  const { t } = useI18n();
  const branch = useBranch();
  const today = useToday();
  const [kind, setKind] = useState<Log['kind']>(fault ? 'fault' : u.condition === 'fault' ? 'repair' : 'check');
  const [topic, setTopic] = useState<Topic>(u.dues[0]?.topic ?? 'general');
  const [note, setNote] = useState('');
  const [reading, setReading] = useState('');
  const [passed, setPassed] = useState<'yes' | 'no' | null>(null);
  const [typed, setNextDue] = useState<string | null>(null);
  const [back, setBack] = useState(u.condition === 'fault');
  const save = useAction<{ affected: Affected[] }>({ refresh: [['equipment', branch.id]], onDone: onClose });
  const failed = kind === 'check' && passed === 'no';
  // The next check is as far ahead as it was the last time, until someone picks a date.
  const before = logs.find((l) => l.topic === topic && l.nextDue && (l.kind === 'check' || l.kind === 'service'));
  const every = before?.nextDue ? daysBetween(toLocal(before.at, branch.timeZone).date, before.nextDue) : 0;
  const nextDue = typed ?? (every > 0 && !fault && !failed && kind !== 'repair' ? addDays(today, every) : '');
  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.run({
      path: `/v1/branches/${branch.id}/equipment/${u.id}/logs`,
      body: {
        kind,
        topic: fault ? 'general' : topic,
        note,
        reading,
        passed: kind === 'check' ? passed === 'yes' : null,
        nextDue: nextDue || null,
        backInUse: u.condition === 'fault' && kind !== 'fault' && !failed && back,
      },
    });
  };
  return (
    <Sheet
      open
      onOpenChange={onClose}
      title={fault ? t('ops.report_fault') : t('ops.write_log')}
      description={fault ? t('ops.report_fault_hint') : undefined}
      footer={
        <Button type="submit" form="log" busy={save.busy} disabled={kind === 'check' && passed === null}>
          {fault ? t('ops.report_fault') : t('ops.save_log')}
        </Button>
      }
    >
      <form id="log" onSubmit={submit} className="grid gap-5">
        {!fault && (
          <>
            <Choices<Log['kind']>
              layout="chips"
              label={t('ops.what_done')}
              value={kind}
              onValue={setKind}
              options={(['check', 'service', 'repair'] as const).map((k) => ({ value: k, label: t(`ops.log.${k}`) }))}
            />
            <Field label={t('ops.about')}>
              <Select value={topic} onChange={(e) => setTopic(e.target.value as Topic)}>
                {(['general', 'safety', 'calibration'] as const).map((k) => (
                  <option key={k} value={k}>
                    {t(`ops.topic.${k}`)}
                  </option>
                ))}
              </Select>
            </Field>
          </>
        )}
        <Field label={fault ? t('ops.what_wrong') : t('ops.what_found')}>
          <Textarea required maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
        {!fault && (
          <>
            {topic === 'calibration' && (
              <Field label={t('ops.reading')} optional hint={t('ops.reading_hint')}>
                <Input maxLength={80} value={reading} onChange={(e) => setReading(e.target.value)} />
              </Field>
            )}
            {kind === 'check' && (
              <Choices<'yes' | 'no'>
                label={t('ops.result')}
                value={passed}
                onValue={setPassed}
                options={[
                  { value: 'yes', label: t('ops.passed'), hint: t('ops.passed_hint') },
                  { value: 'no', label: t('ops.failed'), hint: t('ops.failed_hint') },
                ]}
              />
            )}
            <Field label={t('ops.next_due')} optional hint={kind === 'repair' || failed ? t('ops.next_due_kept') : t('ops.next_due_hint')}>
              <Input type="date" min={today} value={nextDue} onChange={(e) => setNextDue(e.target.value)} />
            </Field>
            {u.condition === 'fault' && !failed && (
              <Checkbox label={t('ops.back_in_use')} hint={t('ops.back_in_use_hint')} checked={back} onCheckedChange={(v) => setBack(v === true)} />
            )}
          </>
        )}
      </form>
    </Sheet>
  );
}

function EditUnit({ u, onClose }: { u: Unit; onClose(): void }) {
  const { t } = useI18n();
  const branch = useBranch();
  const [name, setName] = useState(u.name);
  const [capabilities, setCapabilities] = useState(u.capabilities.join(', '));
  const save = useAction({ refresh: [['equipment', branch.id]], onDone: onClose });
  return (
    <Sheet
      open
      onOpenChange={onClose}
      title={t('ops.edit_unit')}
      footer={
        <Button
          busy={save.busy}
          disabled={!name.trim()}
          onClick={() =>
            save.run({
              method: 'PUT',
              path: `/v1/branches/${branch.id}/units/${u.id}`,
              body: { name, capabilities: split(capabilities), sort: u.sort, retired: false, version: u.version },
            })
          }
        >
          {t('common.save')}
        </Button>
      }
    >
      <div className="grid gap-5">
        <Field label={t('common.name')}>
          <Input maxLength={60} autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label={t('ops.capabilities')} optional hint={t('ops.capabilities_hint')}>
          <Input value={capabilities} onChange={(e) => setCapabilities(e.target.value)} />
        </Field>
      </div>
    </Sheet>
  );
}

function Downtime({ u, onClose }: { u: Unit; onClose(): void }) {
  const { t } = useI18n();
  const branch = useBranch();
  const today = useToday();
  const [d, setD] = useState({ from: addDays(today, 1), start: 540, to: addDays(today, 1), end: 1080, reason: '' });
  const starts = d.from ? toInstant(d.from, d.start, branch.timeZone) : 0;
  const ends = d.to ? (d.end === 1440 ? toInstant(addDays(d.to, 1), 0, branch.timeZone) : toInstant(d.to, d.end, branch.timeZone)) : 0;
  const save = useAction({ refresh: [['equipment', branch.id]], onDone: onClose });
  const wrong = Boolean(d.from && d.to) && starts >= ends;
  return (
    <Sheet
      open
      onOpenChange={onClose}
      title={t('ops.plan_downtime')}
      description={t('ops.plan_downtime_hint')}
      footer={
        <Button
          busy={save.busy}
          disabled={!starts || !ends || wrong || !d.reason.trim()}
          onClick={() => save.run({ path: `/v1/branches/${branch.id}/blocks`, body: { resourceId: u.id, kind: 'maintenance', starts, ends, reason: d.reason } })}
        >
          {t('ops.plan_downtime')}
        </Button>
      }
    >
      <div className="grid gap-5">
        <div className="grid grid-cols-2 gap-4">
          <Field label={t('ops.from_date')}>
            <Input type="date" min={today} value={d.from} onChange={(e) => setD({ ...d, from: e.target.value, ...(d.to < e.target.value ? { to: e.target.value } : {}) })} />
          </Field>
          <TimeInput label={t('ops.from_time')} value={d.start} onValue={(start) => setD({ ...d, start })} />
          <Field label={t('ops.to_date')} error={wrong ? t('error.date_order') : undefined}>
            <Input type="date" min={d.from} value={d.to} onChange={(e) => setD({ ...d, to: e.target.value })} />
          </Field>
          <TimeInput end label={t('ops.to_time')} value={d.end} onValue={(end) => setD({ ...d, end })} />
        </div>
        <Field label={t('common.reason')}>
          <Input maxLength={200} value={d.reason} onChange={(e) => setD({ ...d, reason: e.target.value })} />
        </Field>
      </div>
    </Sheet>
  );
}
