import { addDays, clientMinutes, dayBounds, practitionerFree } from '@tbl/domain';
import { useState } from 'react';
import { Button, Choices, Field, Input, Note, Sheet } from '@/components/ui';
import { type T, useI18n } from '@/lib/i18n';
import { useBranch } from '@/lib/session';
import { duration, usePrice } from '@/site/public/catalog.ts';
import { Story } from '@/site/public/parts.tsx';
import { useToday } from '../stock/parts.tsx';
import type { Content, Version } from './data.ts';
import { useDifference } from './options.tsx';

/** The menu line and page as a client reads them, in the language chosen for this screen. */
export function Preview({ content: c }: { content: Content }) {
  const { t, pick } = useI18n();
  const price = usePrice();
  const difference = useDifference();
  const text = (k: 'name' | 'summary' | 'includes' | 'prep') => pick({ id: c[`${k}Id`], en: c[`${k}En`] });
  return (
    <div className="grid gap-5 rounded-xl border border-border bg-background p-5 text-foreground">
      <div>
        <p className="flex flex-wrap items-baseline gap-x-2">
          <span className="max-w-full break-words font-serif text-2xl font-bold">{text('name') || t('menu.no_name')}</span>
          <span aria-hidden className="mb-1 min-w-4 flex-1 self-end border-b-2 border-dotted border-input" />
          <span className="tabular ml-auto font-bold">{price(c)}</span>
        </p>
        <p className="mt-1 text-muted-foreground">
          {duration(t, clientMinutes(c.stages))}
          {text('summary') && <>. {text('summary')}</>}
        </p>
      </div>
      {c.priceType !== 'fixed' && <p>{t(c.priceType === 'range' ? 'site.range_hint' : 'site.consult_hint')}</p>}
      {text('includes') && <Story title={t('site.includes')}>{text('includes')}</Story>}
      {text('prep') && <Story title={t('site.prepare')}>{text('prep')}</Story>}
      {c.options.length > 0 && (
        <div>
          <h3>{t('site.options')}</h3>
          <ul className="divide-y divide-border">
            {c.options.map((o) => (
              <li key={o.key} className="flex flex-wrap justify-between gap-x-6 py-2">
                <span className="font-bold">{pick({ id: o.nameId, en: o.nameEn })}</span>
                <span className="tabular text-muted-foreground">{difference(o)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const WORDS = ['summary', 'includes', 'prep', 'aftercare'] as const;

/** What changes for clients and the calendar, in sentences. */
export function useChanges() {
  const { t, pick } = useI18n();
  const price = usePrice();
  const difference = useDifference();
  return (from: Content, to: Content): string[] => {
    const name = (x: { nameId: string; nameEn: string }) => pick({ id: x.nameId, en: x.nameEn });
    const out: string[] = [];
    const turn = (key: 'menu.change.price' | 'menu.change.time' | 'menu.change.name', a: string, b: string) => a !== b && out.push(t(key, { from: a, to: b }));
    turn('menu.change.name', name(from), name(to));
    if (from.nameId !== to.nameId || from.nameEn !== to.nameEn) if (name(from) === name(to)) out.push(t('menu.change.name_other'));
    turn('menu.change.price', price(from), price(to));
    turn('menu.change.time', duration(t, clientMinutes(from.stages)), duration(t, clientMinutes(to.stages)));
    for (const k of WORDS) if (from[`${k}Id`] !== to[`${k}Id`] || from[`${k}En`] !== to[`${k}En`]) out.push(t(`menu.change.${k}`));
    // Keys of options are new in every version, so they are matched by name.
    const plain = (c: Content) => {
      const names = new Map(c.options.map((o) => [o.key, name(o)]));
      return new Map(c.options.map((o) => [name(o), { ...o, key: '', groupKey: Boolean(o.groupKey), excludes: o.excludes.map((x) => names.get(x)).sort() }]));
    };
    const [a, b] = [plain(from), plain(to)];
    for (const [n, o] of b) {
      const old = a.get(n);
      if (!old) out.push(t('menu.change.option_new', { name: n, effect: difference(o) }));
      else if (difference(old) !== difference(o)) out.push(t('menu.change.option_effect', { name: n, from: difference(old), to: difference(o) }));
      else if (!same(old, o)) out.push(t('menu.change.option_rules', { name: n }));
    }
    for (const n of a.keys()) if (!b.has(n)) out.push(t('menu.change.option_gone', { name: n }));
    const work = (c: Content) => c.stages.map((s) => [s.kind, s.minutes, s.needs.map((x) => `${x.kind}:${x.capability ?? ''}`).sort()]);
    if (!same(work(from), work(to))) out.push(t('menu.change.steps', { free: freeText(t, to) }));
    if (from.rebookDays !== to.rebookDays) out.push(to.rebookDays ? t('menu.change.rebook', { n: to.rebookDays }) : t('menu.change.rebook_none'));
    return out;
  };
}
const freeText = (t: T, c: Content) => {
  const free = practitionerFree(c.stages);
  return free.length ? free.map((s) => t('menu.free_between', { from: s.from, to: s.to })).join(' ') : t('menu.never_free');
};

/** The last look before clients see it. */
export function PublishSheet({
  content,
  live,
  planned,
  busy,
  onClose,
  onPublish,
}: {
  content: Content;
  live: Content | null;
  planned: readonly Version[];
  busy: boolean;
  onClose(): void;
  /** Zero means now. */
  onPublish(at: number): void;
}) {
  const { t, date } = useI18n();
  const b = useBranch();
  const today = useToday();
  const changes = useChanges();
  const [when, setWhen] = useState<'now' | 'later'>('now');
  const [day, setDay] = useState(addDays(today, 1));
  const good = when === 'now' || (/^\d{4}-\d{2}-\d{2}$/.test(day) && day > today && day <= addDays(today, 730));
  const start = when === 'now' || !good ? 0 : dayBounds(day, b.timeZone).start;
  const after = planned.filter((v) => (v.effectiveAt ?? 0) > start);
  const list = live ? changes(live, content) : [];
  return (
    <Sheet
      open
      wide
      onOpenChange={onClose}
      title={t('menu.check')}
      description={t('menu.check_hint')}
      footer={
        <Button size="lg" busy={busy} disabled={!good} onClick={() => onPublish(start)}>
          {when === 'now' || !good ? t('menu.publish_now') : t('menu.publish_on', { date: date(start, b.timeZone, 'short') })}
        </Button>
      }
    >
      <div className="grid gap-6">
        <section className="grid gap-3">
          <h3>{t('menu.clients_see')}</h3>
          <Preview content={content} />
        </section>
        {live && (
          <section className="grid gap-2">
            <h3>{t('menu.differences')}</h3>
            {list.length ? (
              <ul className="grid list-disc gap-1 pl-5">
                {list.map((x) => (
                  <li key={x}>{x}</li>
                ))}
              </ul>
            ) : (
              <p className="text-muted-foreground">{t('menu.no_differences')}</p>
            )}
            <p className="text-muted-foreground">{t('menu.booked_keep')}</p>
          </section>
        )}
        <section className="grid gap-3">
          <h3>{t('menu.when')}</h3>
          <Choices<'now' | 'later'>
            label={t('menu.when')}
            value={when}
            onValue={setWhen}
            options={[
              { value: 'now', label: t('menu.when_now') },
              { value: 'later', label: t('menu.when_later'), hint: t('menu.when_later_hint') },
            ]}
          />
          {when === 'later' && (
            <Field label={t('menu.starts_on')} className="max-w-60" error={good ? undefined : t('menu.need.date')}>
              <Input type="date" min={addDays(today, 1)} max={addDays(today, 730)} value={day} onChange={(e) => setDay(e.target.value)} />
            </Field>
          )}
          {after[0]?.effectiveAt && <Note tone="attention">{t('menu.planned_takes_over', { date: date(after[0].effectiveAt, b.timeZone, 'full') })}</Note>}
        </section>
      </div>
    </Sheet>
  );
}
