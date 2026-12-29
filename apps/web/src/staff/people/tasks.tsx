import { addDays } from '@tbl/domain';
import { Plus } from 'lucide-react';
import { useState } from 'react';
import { PageHeader } from '@/components/chrome';
import { FormSheet } from '@/components/form-sheet';
import { Button, Confirm, Empty, Field, Input, Loaded, Select, Textarea } from '@/components/ui';
import { useI18n } from '@/lib/i18n';
import { useBranch, useSession } from '@/lib/session';
import { useAction } from '@/lib/use-action';
import { List, Section } from '../stock/parts.tsx';
import { DoneButton, Due, REPEATS, type Repeats, type Task, type TaskList, useTasks } from './task-parts.tsx';

/** Who does what by when. */
export default function TasksPage() {
  const { t } = useI18n();
  const { can } = useSession();
  const [adding, setAdding] = useState(false);
  const tasks = useTasks();
  const manages = can('staff.manage');
  return (
    <div className="max-w-3xl">
      <PageHeader
        title={t('people.tasks')}
        description={t(manages ? 'people.tasks_lead_manager' : 'people.tasks_lead')}
        actions={
          manages && (
            <Button onClick={() => setAdding(true)}>
              <Plus aria-hidden /> {t('people.task_add')}
            </Button>
          )
        }
      />
      <Loaded query={tasks}>{(d) => <Lists d={d} manages={manages} />}</Loaded>
      {adding && tasks.data && <Add list={tasks.data} onClose={() => setAdding(false)} />}
    </div>
  );
}

function Lists({ d, manages }: { d: TaskList; manages: boolean }) {
  const { t } = useI18n();
  const now = d.open.filter((x) => x.due <= d.today);
  const later = d.open.filter((x) => x.due > d.today);
  return (
    <>
      {!d.open.length && <Empty title={t('people.tasks_none')}>{t(manages ? 'people.tasks_none_manager' : 'people.tasks_none_hint')}</Empty>}
      {[
        { title: t('people.tasks_now'), list: now },
        { title: t('people.tasks_later'), list: later },
      ].map(
        ({ title, list }) =>
          list.length > 0 && (
            <Section key={title} title={title}>
              <List label={title}>
                {list.map((x) => (
                  <Open key={x.id} task={x} today={d.today} manages={manages} />
                ))}
              </List>
            </Section>
          ),
      )}
      {d.done.length > 0 && (
        <Section title={t('people.tasks_done')} hint={t('people.tasks_done_hint')} className="mt-8">
          <List label={t('people.tasks_done')}>
            {d.done.map((x) => (
              <Done key={x.id} task={x} />
            ))}
          </List>
        </Section>
      )}
    </>
  );
}

function Open({ task: x, today, manages }: { task: Task; today: string; manages: boolean }) {
  const { t } = useI18n();
  const b = useBranch();
  const [removing, setRemoving] = useState(false);
  const remove = useAction({ refresh: [['tasks', b.id]], success: 'people.task_removed', onDone: () => setRemoving(false) });
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 px-4 py-4">
      <div className="min-w-0 flex-1 basis-56">
        <p className="whitespace-pre-line break-words font-bold">{x.body}</p>
        <p className="mt-1 flex flex-wrap items-center gap-x-3 text-sm text-muted-foreground">
          <Due task={x} today={today} />
          <span>{x.mine ? t('people.task_yours') : (x.assignee?.name ?? t('people.task_anyone'))}</span>
          {x.repeats !== 'no' && <span>{t(`people.task_repeats.${x.repeats}`)}</span>}
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        <DoneButton task={x} />
        {manages && (
          <Button variant="ghost" onClick={() => setRemoving(true)} aria-label={`${t('common.remove')}: ${x.body}`}>
            {t('common.remove')}
          </Button>
        )}
      </div>
      <Confirm
        open={removing}
        onOpenChange={setRemoving}
        title={t('people.task_remove_ask')}
        body={t(x.repeats === 'no' ? 'people.task_remove_hint' : 'people.task_remove_repeats')}
        action={t('common.remove')}
        busy={remove.busy}
        onConfirm={() => remove.run({ path: `/v1/branches/${b.id}/tasks/${x.id}/remove` })}
      />
    </li>
  );
}

function Done({ task: x }: { task: Task }) {
  const { t, date } = useI18n();
  const b = useBranch();
  const reopen = useAction({ refresh: [['tasks', b.id]] });
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3">
      <div className="min-w-0 flex-1 basis-40">
        <p className="whitespace-pre-line break-words">{x.body}</p>
        {x.doneAt !== null && <p className="text-sm text-muted-foreground">{t('people.board_by', { name: x.doneBy ?? '', date: date(x.doneAt, b.timeZone, 'short') })}</p>}
      </div>
      {x.reopens && (
        <Button
          variant="ghost"
          busy={reopen.busy}
          onClick={() => reopen.run({ path: `/v1/branches/${b.id}/tasks/${x.id}/reopen` })}
          aria-label={`${t('people.task_reopen')}: ${x.body}`}
        >
          {t('people.task_reopen')}
        </Button>
      )}
    </li>
  );
}

function Add({ list, onClose }: { list: TaskList; onClose(): void }) {
  const { t } = useI18n();
  const b = useBranch();
  const [f, setF] = useState({ body: '', due: list.today, assignee: '', repeats: 'no' as Repeats });
  const set = (patch: Partial<typeof f>) => setF((x) => ({ ...x, ...patch }));
  const add = useAction({ refresh: [['tasks', b.id]], success: 'people.task_added', onDone: onClose });
  return (
    <FormSheet
      title={t('people.task_add')}
      action={t('people.task_add')}
      busy={add.busy}
      onClose={onClose}
      onSave={() => add.run({ path: `/v1/branches/${b.id}/tasks`, body: { ...f, body: f.body.trim(), assignee: f.assignee || null } })}
    >
      <Field label={t('people.task_what')} hint={t('people.task_what_hint')}>
        <Textarea required maxLength={300} rows={3} value={f.body} onChange={(e) => set({ body: e.target.value })} />
      </Field>
      <Field label={t('people.task_who')} hint={t('people.task_who_hint')}>
        <Select value={f.assignee} onChange={(e) => set({ assignee: e.target.value })}>
          <option value="">{t('people.task_anyone')}</option>
          {list.team.map((x) => (
            <option key={x.id} value={x.id}>
              {x.name}
            </option>
          ))}
        </Select>
      </Field>
      <Field label={t('people.task_due')}>
        <Input type="date" required min={list.today} max={addDays(list.today, 366)} value={f.due} onChange={(e) => set({ due: e.target.value })} />
      </Field>
      <Field label={t('people.task_again')} hint={f.repeats === 'no' ? undefined : t('people.task_again_hint')}>
        <Select value={f.repeats} onChange={(e) => set({ repeats: e.target.value as Repeats })}>
          {REPEATS.map((x) => (
            <option key={x} value={x}>
              {t(`people.task_repeats.${x}`)}
            </option>
          ))}
        </Select>
      </Field>
    </FormSheet>
  );
}
