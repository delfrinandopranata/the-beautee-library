import { useQuery } from '@tanstack/react-query';
import { addDays } from '@tbl/domain';
import { Plus } from 'lucide-react';
import { useState } from 'react';
import { PageHeader } from '@/components/chrome';
import { FormSheet } from '@/components/form-sheet';
import { Badge, Button, Confirm, Empty, Field, Input, Loaded, Select, Textarea } from '@/components/ui';
import { get } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { useBranch } from '@/lib/session';
import { useAction } from '@/lib/use-action';
import { List, Section } from '../stock/parts.tsx';

const KINDS = ['permit', 'contract', 'insurance', 'certificate', 'other'] as const;
const AHEAD = [7, 14, 30, 60, 90];
interface Item {
  id: string;
  kind: (typeof KINDS)[number];
  title: string;
  userId: string | null;
  person: string | null;
  runsOut: string;
  remindDays: number;
  remindOn: string;
  note: string;
  version: number;
}
interface Data {
  today: string;
  /** The first to run out at the top. */
  items: Item[];
  team: { id: string; name: string }[];
}

/** What has a last day: permits, contracts, insurance and certificates. */
export default function ExpiryPage() {
  const { t } = useI18n();
  const b = useBranch();
  const [open, setOpen] = useState<Item | 'new' | null>(null);
  const q = useQuery({ queryKey: ['expiry', b.id], queryFn: () => get<Data>(`/v1/branches/${b.id}/expiry-dates`) });
  return (
    <div className="max-w-3xl">
      <PageHeader
        title={t('people.expiry')}
        description={t('people.expiry_lead')}
        actions={
          <Button onClick={() => setOpen('new')}>
            <Plus aria-hidden /> {t('people.expiry_add')}
          </Button>
        }
      />
      <Loaded query={q}>{(d) => <Lists d={d} onEdit={setOpen} />}</Loaded>
      {open && q.data && <Edit d={q.data} item={open === 'new' ? null : open} onClose={() => setOpen(null)} />}
    </div>
  );
}

function Lists({ d, onEdit }: { d: Data; onEdit(item: Item): void }) {
  const { t } = useI18n();
  if (!d.items.length) return <Empty title={t('people.expiry_none')}>{t('people.expiry_none_hint')}</Empty>;
  return [
    { title: t('people.expiry_now'), list: d.items.filter((x) => x.remindOn <= d.today) },
    { title: t('people.expiry_later'), list: d.items.filter((x) => x.remindOn > d.today) },
  ].map(
    ({ title, list }) =>
      list.length > 0 && (
        <Section key={title} title={title}>
          <List label={title}>
            {list.map((x) => (
              <Row key={x.id} item={x} today={d.today} onEdit={() => onEdit(x)} />
            ))}
          </List>
        </Section>
      ),
  );
}

function Row({ item: x, today, onEdit }: { item: Item; today: string; onEdit(): void }) {
  const { t, localDate } = useI18n();
  const b = useBranch();
  const [removing, setRemoving] = useState(false);
  const remove = useAction({
    refresh: [
      ['expiry', b.id],
      ['attention', b.id],
    ],
    success: 'people.expiry_removed',
    onDone: () => setRemoving(false),
  });
  const last = localDate(x.runsOut, 'medium');
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 px-4 py-4">
      <div className="min-w-0 flex-1 basis-56">
        <p className="break-words font-bold">{x.title}</p>
        <p className="mt-1 flex flex-wrap items-center gap-x-3 text-sm text-muted-foreground">
          {x.runsOut < today ? (
            <Badge tone="destructive">{t('people.expiry_over', { date: last })}</Badge>
          ) : x.remindOn <= today ? (
            <Badge tone="attention">{t('people.expiry_until', { date: last })}</Badge>
          ) : (
            <span>{t('people.expiry_until', { date: last })}</span>
          )}
          <span>{t(`people.expiry_kind.${x.kind}`)}</span>
          {x.person && <span>{x.person}</span>}
        </p>
        {x.note && <p className="mt-1 whitespace-pre-line break-words text-sm">{x.note}</p>}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" onClick={onEdit} aria-label={`${t('common.edit')}: ${x.title}`}>
          {t('common.edit')}
        </Button>
        <Button variant="ghost" onClick={() => setRemoving(true)} aria-label={`${t('common.remove')}: ${x.title}`}>
          {t('common.remove')}
        </Button>
      </div>
      <Confirm
        open={removing}
        onOpenChange={setRemoving}
        title={t('people.expiry_remove_ask')}
        body={t('people.expiry_remove_hint')}
        action={t('common.remove')}
        busy={remove.busy}
        onConfirm={() => remove.run({ path: `/v1/branches/${b.id}/expiry-dates/${x.id}/remove` })}
      />
    </li>
  );
}

function Edit({ d, item, onClose }: { d: Data; item: Item | null; onClose(): void }) {
  const { t } = useI18n();
  const b = useBranch();
  const [f, setF] = useState({
    kind: item?.kind ?? KINDS[0],
    title: item?.title ?? '',
    userId: item?.userId ?? '',
    runsOut: item?.runsOut ?? '',
    remindDays: item?.remindDays ?? 30,
    note: item?.note ?? '',
  });
  const set = (patch: Partial<typeof f>) => setF((x) => ({ ...x, ...patch }));
  const save = useAction({ refresh: [['expiry', b.id], ['attention', b.id], ['notices']], success: 'people.expiry_saved', onDone: onClose });
  const path = `/v1/branches/${b.id}/expiry-dates`;
  const body = { ...f, title: f.title.trim(), note: f.note.trim(), userId: f.userId || null };
  // Someone who has left stays on what is about them.
  const team = item?.userId && !d.team.some((x) => x.id === item.userId) ? [...d.team, { id: item.userId, name: item.person ?? '' }] : d.team;
  const title = t(item ? 'people.expiry_edit' : 'people.expiry_add');
  return (
    <FormSheet
      title={title}
      description={item ? t('people.expiry_edit_hint') : undefined}
      action={t('common.save')}
      busy={save.busy}
      onClose={onClose}
      onSave={() => save.run(item ? { path: `${path}/${item.id}`, method: 'PUT', body: { ...body, version: item.version } } : { path, body })}
    >
      <Field label={t('people.expiry_title')} hint={t('people.expiry_title_hint')}>
        <Input required maxLength={120} value={f.title} onChange={(e) => set({ title: e.target.value })} />
      </Field>
      <Field label={t('people.expiry_what')}>
        <Select value={f.kind} onChange={(e) => set({ kind: e.target.value as Item['kind'] })}>
          {KINDS.map((x) => (
            <option key={x} value={x}>
              {t(`people.expiry_kind.${x}`)}
            </option>
          ))}
        </Select>
      </Field>
      <Field label={t('people.expiry_whose')}>
        <Select value={f.userId} onChange={(e) => set({ userId: e.target.value })}>
          <option value="">{t('people.expiry_outlet')}</option>
          {team.map((x) => (
            <option key={x.id} value={x.id}>
              {x.name}
            </option>
          ))}
        </Select>
      </Field>
      <Field label={t('people.expiry_last')}>
        <Input type="date" required max={addDays(d.today, 366 * 30)} value={f.runsOut} onChange={(e) => set({ runsOut: e.target.value })} />
      </Field>
      <Field label={t('people.expiry_ahead')} hint={t('people.expiry_ahead_hint')}>
        <Select value={f.remindDays} onChange={(e) => set({ remindDays: Number(e.target.value) })}>
          {AHEAD.map((n) => (
            <option key={n} value={n}>
              {t('people.expiry_days', { n })}
            </option>
          ))}
        </Select>
      </Field>
      <Field label={t('people.expiry_note')} hint={t('people.expiry_note_hint')} optional>
        <Textarea maxLength={300} rows={2} value={f.note} onChange={(e) => set({ note: e.target.value })} />
      </Field>
    </FormSheet>
  );
}
