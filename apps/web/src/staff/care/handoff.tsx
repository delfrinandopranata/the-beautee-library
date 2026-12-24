import { UsersRound } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { Button, Choices, Field, Note, Sheet, Textarea } from '@/components/ui';
import { useI18n } from '@/lib/i18n';
import { useBranch } from '@/lib/session';
import { carePath, useCareAction, type Work } from './data.ts';

/** Give a service to a colleague. The person who gives it away loses access, so they go back to their day. */
export function Handoff({ w }: { w: Work }) {
  const { t, pick } = useI18n();
  const b = useBranch();
  const go = useNavigate();
  const items = w.items.filter((i) => w.supervisor || i.mine);
  const [open, setOpen] = useState(false);
  const [itemId, setItem] = useState(items[0]?.id ?? '');
  const [to, setTo] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const item = items.find((i) => i.id === itemId);
  const leaving = !w.supervisor && items.length === 1;
  const act = useCareAction({
    success: 'care.handoff.done',
    onDone: () => {
      setOpen(false);
      if (leaving) go('/team/my-day');
    },
  });
  if (!items.length) return null;
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        <UsersRound aria-hidden /> {t('care.handoff.action')}
      </Button>
      <Sheet
        open={open}
        onOpenChange={setOpen}
        title={t('care.handoff.title')}
        description={t(w.supervisor ? 'care.handoff.hint_supervisor' : 'care.handoff.hint')}
        footer={
          <Button
            busy={act.busy}
            disabled={!item || !to}
            onClick={() => item && act.run({ path: `${carePath(b.id, w.id)}/handoff`, body: { itemId: item.id, fromStaffId: item.staffId, toStaffId: to, note: note.trim() } })}
          >
            {t('care.handoff.action')}
          </Button>
        }
      >
        <div className="grid gap-6">
          {items.length > 1 && (
            <div className="grid gap-2">
              <p className="font-bold">{t('care.handoff.service')}</p>
              <Choices
                label={t('care.handoff.service')}
                value={itemId}
                onValue={(v) => {
                  setItem(v);
                  setTo(null);
                }}
                options={items.map((i) => ({ value: i.id, label: pick(i.title), hint: i.staff ?? undefined }))}
              />
            </div>
          )}
          {item && item.colleagues.length > 0 ? (
            <div className="grid gap-2">
              <p className="font-bold">{t('care.handoff.to')}</p>
              <Choices
                label={t('care.handoff.to')}
                value={to}
                onValue={setTo}
                options={item.colleagues.map((c) => ({ value: c.id, label: c.name, hint: c.onShift ? undefined : t('care.handoff.off_shift') }))}
              />
            </div>
          ) : (
            <Note tone="attention">{t('care.handoff.nobody')}</Note>
          )}
          <Field label={t('care.handoff.note')} hint={t('care.handoff.note_hint')} optional>
            <Textarea maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} />
          </Field>
        </div>
      </Sheet>
    </>
  );
}
