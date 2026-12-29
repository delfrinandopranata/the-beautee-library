import { addDays } from '@tbl/domain';
import { Check, Plus } from 'lucide-react';
import { useState } from 'react';
import { PageHeader } from '@/components/chrome';
import { FormSheet } from '@/components/form-sheet';
import { Button, Confirm, Empty, Field, Input, Loaded, Textarea } from '@/components/ui';
import { useI18n } from '@/lib/i18n';
import { useBranch, useSession } from '@/lib/session';
import { useAction } from '@/lib/use-action';
import { useToday } from '../stock/parts.tsx';
import { ReadButton, type TeamNote, useBoard } from './board-parts.tsx';

/** What the team of this outlet should know, for as long as it matters. */
export default function BoardPage() {
  const { t } = useI18n();
  const { can } = useSession();
  const [writing, setWriting] = useState(false);
  const board = useBoard();
  const manages = can('staff.manage');
  return (
    <>
      <PageHeader
        title={t('people.board')}
        description={t('people.board_lead')}
        actions={
          manages && (
            <Button onClick={() => setWriting(true)}>
              <Plus aria-hidden /> {t('people.board_write')}
            </Button>
          )
        }
      />
      <Loaded query={board}>
        {({ notes }) =>
          notes.length ? (
            <ul className="max-w-3xl border-t border-border">
              {notes.map((n) => (
                <Row key={n.id} note={n} manages={manages} />
              ))}
            </ul>
          ) : (
            <Empty title={t('people.board_empty')}>{t(manages ? 'people.board_empty_manager' : 'people.board_empty_hint')}</Empty>
          )
        }
      </Loaded>
      {writing && <Write onClose={() => setWriting(false)} />}
    </>
  );
}

function Row({ note: n, manages }: { note: TeamNote; manages: boolean }) {
  const { t, date, localDate } = useI18n();
  const b = useBranch();
  const [removing, setRemoving] = useState(false);
  const remove = useAction({ refresh: [['board', b.id]], success: 'people.board_removed', onDone: () => setRemoving(false) });
  return (
    <li className="grid gap-3 border-b border-border py-5">
      <div>
        <p className="max-w-prose whitespace-pre-line break-words text-lg">{n.body}</p>
        <p className="mt-1 text-sm text-muted-foreground">
          {t('people.board_by', { name: n.by, date: date(n.at, b.timeZone, 'short') })}. {t('people.board_until', { date: localDate(n.until, 'short') })}.
        </p>
      </div>
      {n.readers && n.readers.of > 0 && (
        <details>
          <summary className="inline-flex min-h-11 items-center font-bold underline underline-offset-4">
            {t('people.board_readers', { n: n.readers.read, of: n.readers.of })}
          </summary>
          <p className="max-w-prose">{n.readers.waiting.length ? t('people.board_waiting', { names: n.readers.waiting.join(', ') }) : t('people.board_all')}</p>
        </details>
      )}
      <div className="flex flex-wrap items-center gap-2 empty:hidden">
        {!n.read && <ReadButton note={n} />}
        {n.read && !n.mine && (
          <p className="inline-flex min-h-11 items-center gap-2 text-muted-foreground">
            <Check className="size-5" aria-hidden /> {t('people.board_was_read')}
          </p>
        )}
        {manages && (
          <Button variant="outline" onClick={() => setRemoving(true)}>
            {t('people.board_remove')}
          </Button>
        )}
      </div>
      <Confirm
        open={removing}
        onOpenChange={setRemoving}
        title={t('people.board_remove_ask')}
        action={t('people.board_remove')}
        body={t('people.board_remove_hint')}
        busy={remove.busy}
        onConfirm={() => remove.run({ path: `/v1/branches/${b.id}/board/${n.id}/remove` })}
      />
    </li>
  );
}

function Write({ onClose }: { onClose(): void }) {
  const { t } = useI18n();
  const b = useBranch();
  const today = useToday();
  const [body, setBody] = useState('');
  const [until, setUntil] = useState(addDays(today, 7));
  const post = useAction({ refresh: [['board', b.id]], success: 'people.board_posted', onDone: onClose });
  return (
    <FormSheet
      title={t('people.board_write')}
      description={t('people.board_write_hint', { branch: b.name })}
      action={t('people.board_post')}
      busy={post.busy}
      onClose={onClose}
      onSave={() => post.run({ path: `/v1/branches/${b.id}/board`, body: { body: body.trim(), until } })}
    >
      <Field label={t('people.board_text')} hint={t('people.board_text_hint')}>
        <Textarea required maxLength={600} rows={5} value={body} onChange={(e) => setBody(e.target.value)} />
      </Field>
      <Field label={t('people.board_last_day')}>
        <Input type="date" required min={today} max={addDays(today, 60)} value={until} onChange={(e) => setUntil(e.target.value)} />
      </Field>
    </FormSheet>
  );
}
