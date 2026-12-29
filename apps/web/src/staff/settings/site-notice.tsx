import { addDays } from '@tbl/domain';
import { useState } from 'react';
import { Button, Confirm, Field, Input, Note } from '@/components/ui';
import { firstWrong } from '@/lib/first-wrong';
import { useI18n } from '@/lib/i18n';
import { useBranch } from '@/lib/session';
import { useAction } from '@/lib/use-action';
import { TwoLanguages } from '../menu/fields.tsx';
import { Section, useToday } from '../stock/parts.tsx';
import { type Outlet, useOutletKeys } from './data.ts';

/** One short message for clients, such as other hours before a holiday. It goes away by itself after its last day. */
export function SiteNotice({ outlet: o }: { outlet: Outlet }) {
  const { t, localDate } = useI18n();
  const b = useBranch();
  const today = useToday();
  const n = o.notice;
  const there = Boolean(n?.textId);
  const [f, setF] = useState({
    id: n?.textId ?? '',
    en: n && n.textEn !== n.textId ? n.textEn : '',
    from: there && n ? n.from : today,
    to: there && n ? n.to : addDays(today, 7),
  });
  const [tried, setTried] = useState(false);
  const [removing, setRemoving] = useState(false);
  const save = useAction({ refresh: useOutletKeys(), onDone: () => setRemoving(false) });
  const put = (textId: string, textEn: string, dates: { from: string; to: string }) =>
    save.run({ method: 'PUT', path: `/v1/branches/${b.id}/notice`, body: { textId, textEn, from: dates.from, to: dates.to, version: n?.version ?? 0 } });
  const [id, en] = [f.id.trim() || f.en.trim(), f.en.trim() || f.id.trim()];
  const wrongDates = !f.from || !f.to || f.from > f.to;
  const state = !there || !n ? null : n.to < today ? 'over' : n.from > today ? 'waiting' : 'now';
  return (
    <Section title={t('settings.notice')} hint={t('settings.notice_hint')}>
      {state && n && (
        <Note className="mb-5" tone={state === 'over' ? 'attention' : 'info'}>
          {t(`settings.notice_${state}`, { from: localDate(n.from, 'medium'), to: localDate(n.to, 'medium') })}
        </Note>
      )}
      <form
        noValidate
        className="@container grid gap-5"
        onSubmit={(e) => {
          e.preventDefault();
          setTried(true);
          if (!id || wrongDates) return firstWrong(e.currentTarget);
          put(id, en, f);
        }}
      >
        <TwoLanguages
          label={t('settings.notice_text')}
          max={300}
          long
          id={f.id}
          en={f.en}
          onId={(v) => setF((x) => ({ ...x, id: v }))}
          onEn={(v) => setF((x) => ({ ...x, en: v }))}
          error={tried && !id ? t('settings.notice_needed') : undefined}
        />
        <div className="grid gap-5 sm:grid-cols-2">
          <Field label={t('settings.notice_from')}>
            <Input type="date" value={f.from} onChange={(e) => setF((x) => ({ ...x, from: e.target.value }))} />
          </Field>
          <Field label={t('settings.notice_to')} error={tried && wrongDates ? t('settings.notice_dates') : undefined}>
            <Input type="date" value={f.to} onChange={(e) => setF((x) => ({ ...x, to: e.target.value }))} />
          </Field>
        </div>
        <div className="flex flex-wrap gap-3">
          <Button type="submit" busy={save.busy}>
            {t('settings.notice_save')}
          </Button>
          {there && (
            <Button variant="outline" onClick={() => setRemoving(true)}>
              {t('settings.notice_remove')}
            </Button>
          )}
        </div>
      </form>
      <Confirm
        open={removing}
        onOpenChange={setRemoving}
        title={t('settings.notice_remove_ask')}
        body={t('settings.notice_remove_hint')}
        action={t('settings.notice_remove')}
        busy={save.busy}
        onConfirm={() => n && put('', '', n)}
      />
    </Section>
  );
}
