import { X } from 'lucide-react';
import { type FormEvent, useId, useState } from 'react';
import { FormSheet } from '@/components/form-sheet';
import { Badge, Button, Choices, Field, Group, Input, Note, Sheet, Textarea } from '@/components/ui';
import { useI18n } from '@/lib/i18n';
import { useUnsaved } from '@/lib/unsaved';
import { useAction } from '@/lib/use-action';
import { CONTACTS, type Contact, type Profile, REQUEST_KINDS, type RequestKind, useOutlet, useTags } from './data.ts';
import { FoundByField } from './found-by.tsx';

const useKeys = (c: Profile) => {
  const { branch } = useOutlet();
  return [
    ['client', branch.id, c.id],
    ['clients', branch.id],
  ];
};

export function ContactSheet({ c, onClose }: { c: Profile; onClose(): void }) {
  const { t } = useI18n();
  const { at } = useOutlet();
  const form = useId();
  const [name, setName] = useState(c.name);
  const [phone, setPhone] = useState(c.phone);
  const [email, setEmail] = useState(c.email);
  const [preference, setPreference] = useState<Contact>(c.contact);
  // A client who would rather not say is not known either, and stays that way until reception hears more.
  const known = c.foundBy === 'unsaid' ? null : c.foundBy;
  const [foundBy, setFoundBy] = useState(known);
  const [locale, setLocale] = useState(c.locale);
  const save = useAction({ refresh: useKeys(c), onDone: onClose });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.run({
      method: 'PUT',
      path: at(`clients/${c.id}`),
      body: { name: name.trim(), phone: phone.trim(), email: email.trim(), preference, locale, version: c.version, ...(foundBy === known ? {} : { foundBy }) },
    });
  };
  return (
    <Sheet
      open
      onOpenChange={(o) => !o && onClose()}
      title={t('crm.edit_contact')}
      footer={
        <Button type="submit" form={form} busy={save.busy}>
          {t('common.save')}
        </Button>
      }
    >
      <form id={form} onSubmit={submit} className="grid gap-5">
        <Field label={t('common.name')}>
          <Input required maxLength={80} autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label={t('common.phone')} optional>
          <Input type="tel" maxLength={20} autoComplete="off" value={phone} onChange={(e) => setPhone(e.target.value)} />
        </Field>
        <Field label={t('common.email')} optional>
          <Input type="email" autoComplete="off" value={email} onChange={(e) => setEmail(e.target.value)} />
        </Field>
        <fieldset>
          <legend className="mb-2 font-bold">{t('crm.booking_messages')}</legend>
          <Choices
            layout="chips"
            label={t('crm.booking_messages')}
            value={preference}
            onValue={(v) => setPreference(v)}
            options={CONTACTS.map((x) => ({ value: x, label: t(`crm.contact.${x}`) }))}
          />
        </fieldset>
        <fieldset>
          <legend className="mb-2 font-bold">{t('common.language')}</legend>
          <Choices
            layout="chips"
            label={t('common.language')}
            value={locale}
            onValue={(v) => setLocale(v)}
            options={(['id', 'en'] as const).map((x) => ({ value: x, label: t(`crm.language.${x}`) }))}
          />
        </fieldset>
        <FoundByField value={foundBy} onValue={setFoundBy} />
      </form>
    </Sheet>
  );
}

const HOW = ['in_person', 'phone', 'message'] as const;

export function MarketingSheet({ c, onClose }: { c: Profile; onClose(): void }) {
  const { t } = useI18n();
  const { at } = useOutlet();
  const [granted, setGranted] = useState<'yes' | 'no' | null>(null);
  const [how, setHow] = useState<(typeof HOW)[number] | null>(null);
  const save = useAction({ refresh: useKeys(c), onDone: onClose });
  return (
    <FormSheet
      side="center"
      title={t('crm.record_choice')}
      description={t('crm.record_choice_hint')}
      action={t('crm.record_choice')}
      busy={save.busy}
      onClose={onClose}
      onSave={() => save.run({ path: at(`clients/${c.id}/marketing`), body: { granted: granted === 'yes', how } })}
    >
      <Group label={t('crm.what_said')} needed={!granted && t('common.wrong.choose')}>
        <Choices
          label={t('crm.what_said')}
          value={granted}
          onValue={(v) => setGranted(v)}
          options={[
            { value: 'yes', label: t('crm.said_yes') },
            { value: 'no', label: t('crm.said_no') },
          ]}
        />
      </Group>
      <Group label={t('crm.how_said')} needed={!how && t('common.wrong.choose')}>
        <Choices layout="chips" label={t('crm.how_said')} value={how} onValue={(v) => setHow(v)} options={HOW.map((x) => ({ value: x, label: t(`crm.how.${x}`) }))} />
      </Group>
    </FormSheet>
  );
}

export function RequestSheet({ c, onClose }: { c: Profile; onClose(): void }) {
  const { t } = useI18n();
  const { at } = useOutlet();
  const [kind, setKind] = useState<RequestKind | null>(null);
  const [detail, setDetail] = useState('');
  const save = useAction({ refresh: useKeys(c), success: 'crm.request_written', onDone: onClose });
  return (
    <FormSheet
      side="center"
      title={t('crm.write_request')}
      description={t('crm.write_request_hint')}
      action={t('crm.save_request')}
      busy={save.busy}
      onClose={onClose}
      onSave={() => save.run({ path: at(`clients/${c.id}/privacy-requests`), body: { kind, detail: detail.trim() } })}
    >
      <Group label={t('crm.what_asked')} needed={!kind && t('common.wrong.choose')}>
        <Choices label={t('crm.what_asked')} value={kind} onValue={(v) => setKind(v)} options={REQUEST_KINDS.map((x) => ({ value: x, label: t(`privacy.kind.${x}`) }))} />
      </Group>
      <Field label={t('crm.request_detail')} optional={kind !== 'correction'}>
        <Textarea maxLength={1000} value={detail} onChange={(e) => setDetail(e.target.value)} />
      </Field>
    </FormSheet>
  );
}

export const HOLD_REASONS = ['dispute', 'payment', 'authority', 'safety'] as const;

export function HoldSheet({ c, onClose }: { c: Profile; onClose(): void }) {
  const { t } = useI18n();
  const { at } = useOutlet();
  const [reason, setReason] = useState<(typeof HOLD_REASONS)[number] | null>(null);
  const [note, setNote] = useState('');
  const save = useAction({ refresh: useKeys(c), onDone: onClose });
  return (
    <FormSheet
      side="center"
      title={t('crm.add_hold')}
      description={t('crm.add_hold_hint')}
      action={t('crm.add_hold')}
      busy={save.busy}
      onClose={onClose}
      onSave={() => save.run({ path: at(`clients/${c.id}/legal-holds`), body: { reason, note: note.trim() } })}
    >
      <Group label={t('common.reason')} needed={!reason && t('common.wrong.choose')}>
        <Choices label={t('common.reason')} value={reason} onValue={(v) => setReason(v)} options={HOLD_REASONS.map((x) => ({ value: x, label: t(`privacy.hold.${x}`) }))} />
      </Group>
      <Field label={t('crm.hold_note')} needed={note.trim().length < 5 && t('common.wrong.short', { n: 5 })} hint={t('crm.hold_note_hint')}>
        <Textarea maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
      </Field>
    </FormSheet>
  );
}

export function TagsForm({ c, edit }: { c: Profile; edit: boolean }) {
  const { t } = useI18n();
  const { branch, at } = useOutlet();
  const [text, setText] = useState('');
  const known = useTags();
  const id = useId();
  const save = useAction({ refresh: [...useKeys(c), ['client-tags', branch.id]], success: null, onDone: () => setText('') });
  const put = (tags: string[]) => save.run({ method: 'PUT', path: at(`clients/${c.id}/tags`), body: { tags } });
  const add = (e: FormEvent) => {
    e.preventDefault();
    const tag = text.trim().toLowerCase();
    if (tag && !c.tags.includes(tag)) put([...c.tags, tag]);
    else setText('');
  };
  return (
    <>
      {c.tags.length > 0 && (
        <ul className="mb-3 flex flex-wrap gap-2" aria-label={t('crm.tags')}>
          {c.tags.map((x) => (
            <li key={x}>
              {edit ? (
                <button
                  type="button"
                  disabled={save.busy}
                  onClick={() => put(c.tags.filter((y) => y !== x))}
                  aria-label={t('crm.tag_remove', { tag: x })}
                  className="inline-flex min-h-11 items-center gap-1.5 rounded-full bg-secondary px-3 font-bold text-secondary-foreground hover:bg-accent"
                >
                  {x} <X className="size-4" aria-hidden />
                </button>
              ) : (
                <Badge>{x}</Badge>
              )}
            </li>
          ))}
        </ul>
      )}
      {edit && c.tags.length < 12 && (
        <form onSubmit={add} className="flex items-end gap-2">
          <Field label={t('crm.tag_new')} hint={t('crm.tag_hint')} className="min-w-0 flex-1">
            <Input list={id} maxLength={40} autoComplete="off" value={text} onChange={(e) => setText(e.target.value)} />
          </Field>
          <datalist id={id}>
            {known.data?.items.map((x) => (
              <option key={x.tag} value={x.tag} />
            ))}
          </datalist>
          <Button type="submit" variant="outline" busy={save.busy} disabled={!text.trim()}>
            {t('common.add')}
          </Button>
        </form>
      )}
      {!edit && !c.tags.length && <p className="text-muted-foreground">{t('common.none')}</p>}
    </>
  );
}

export function NoteForm({ c }: { c: Profile }) {
  const { t } = useI18n();
  const { at } = useOutlet();
  const [body, setBody] = useState('');
  const save = useAction({ refresh: useKeys(c), success: 'crm.note_added', onDone: () => setBody('') });
  useUnsaved(body.trim() !== '');
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (body.trim()) save.run({ path: at(`clients/${c.id}/notes`), body: { body: body.trim() } });
  };
  return (
    <form onSubmit={submit} className="grid gap-2">
      <Field label={t('crm.note_new')}>
        <Textarea rows={2} maxLength={400} value={body} onChange={(e) => setBody(e.target.value)} />
      </Field>
      {/\b(alergi|hamil|allerg|pregnan|obat|medic|sakit|diabet)/i.test(body) && <Note tone="attention">{t('crm.note_health')}</Note>}
      <div>
        <Button type="submit" variant="outline" busy={save.busy} disabled={!body.trim()}>
          {t('crm.note_add')}
        </Button>
      </div>
    </form>
  );
}
