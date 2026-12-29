import type { FoundBy } from '@tbl/domain';
import { type FormEvent, useId, useState } from 'react';
import { useNavigate } from 'react-router';
import { Button, Choices, Field, Input, Sheet } from '@/components/ui';
import { useI18n } from '@/lib/i18n';
import { useAction } from '@/lib/use-action';
import { SameNumber, useByPhone } from '../floor/lookup.tsx';
import { CONTACTS, type Contact, useOutlet } from './data.ts';
import { FoundByField } from './found-by.tsx';

/** Writes down a client who has not booked yet. Whoever already has the number is offered first, so nobody gets a second record. */
export function NewClient({ onClose }: { onClose(): void }) {
  const { t, locale: mine } = useI18n();
  const { branch, at } = useOutlet();
  const go = useNavigate();
  const form = useId();
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [preference, setPreference] = useState<Contact>('whatsapp');
  const [foundBy, setFoundBy] = useState<FoundBy | null>(null);
  const [locale, setLocale] = useState(mine);
  const matches = useByPhone(phone, true);
  const open = (id: string) => go(`/team/clients/${id}`);
  const save = useAction<{ id: string }>({ refresh: [['clients', branch.id]], success: 'crm.client_added', onDone: (r) => open(r.id) });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.run({ path: at('clients'), body: { contact: { name: name.trim(), phone: phone.trim(), email: email.trim(), preference }, locale, foundBy } });
  };
  return (
    <Sheet
      open
      onOpenChange={(o) => !o && onClose()}
      title={t('desk.new_client')}
      description={t('crm.new_client_hint')}
      footer={
        <Button type="submit" form={form} busy={save.busy}>
          {t('desk.add_client')}
        </Button>
      }
    >
      <form id={form} onSubmit={submit} className="grid gap-5">
        <Field label={t('common.phone')}>
          <Input type="tel" required minLength={8} maxLength={20} autoComplete="off" value={phone} onChange={(e) => setPhone(e.target.value)} />
        </Field>
        <SameNumber matches={matches} phone={phone} onPick={(c) => open(c.id)} />
        <Field label={t('common.name')}>
          <Input required maxLength={80} autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label={t('common.email')} optional={preference !== 'email'}>
          <Input type="email" required={preference === 'email'} maxLength={120} autoComplete="off" value={email} onChange={(e) => setEmail(e.target.value)} />
        </Field>
        <fieldset>
          <legend className="mb-2 font-bold">{t('crm.booking_messages')}</legend>
          <Choices
            layout="chips"
            label={t('crm.booking_messages')}
            value={preference}
            onValue={(v) => setPreference(v)}
            options={CONTACTS.filter((x) => x !== 'inbox').map((x) => ({ value: x, label: t(`crm.contact.${x}`) }))}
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
