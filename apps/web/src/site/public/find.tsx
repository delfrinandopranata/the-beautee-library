import { type ReactNode, useEffect, useState } from 'react';
import { useLocation } from 'react-router';
import { Button, Field, Input, Select } from '@/components/ui';
import { useI18n } from '@/lib/i18n';
import { matches } from '@/lib/match';
import { type Catalog, duration } from './catalog.ts';

/** A shorter menu is read faster than it is searched. */
const LONG = 8;
const TIMES = [30, 60, 90, 120, 180];

/** What was asked on each page of the history, so that going back shows the same list. Gone when the app closes. */
const asked = new Map<string, { words: string; minutes: number }>();

/** The menu, narrowed to the words and the time that the client has. `box` is empty where the menu is short. */
export function useFinder(c: Catalog): { box: ReactNode; categories: Catalog['categories']; services: Catalog['services'] } {
  const { t } = useI18n();
  const { key } = useLocation();
  const [{ words, minutes }, setAsked] = useState(() => asked.get(key) ?? { words: '', minutes: 0 });
  useEffect(() => void asked.set(key, { words, minutes }), [key, words, minutes]);
  if (c.services.length < LONG) return { box: null, categories: c.categories, services: c.services };

  // Only times that leave something out and something in. One that was chosen at another outlet stays in the list.
  const times = TIMES.filter((m) => m === minutes || (c.services.some((s) => s.minutes <= m) && c.services.some((s) => s.minutes > m)));
  const services = c.services.filter((s) => {
    const k = c.categories.find((x) => x.id === s.categoryId);
    const texts = [s.name, s.summary, s.includes, ...(k ? [k.name] : [])].flatMap((x) => [x.id, x.en]);
    return (!minutes || s.minutes <= minutes) && matches(words, ...texts);
  });
  const active = words.trim() !== '' || minutes > 0;
  return {
    services,
    categories: active ? c.categories.filter((k) => services.some((s) => s.categoryId === k.id)) : c.categories,
    box: (
      <search className="grid gap-x-4 gap-y-3 sm:grid-cols-[1fr_auto]">
        <Field label={t('site.find')}>
          <Input
            type="search"
            autoComplete="off"
            enterKeyHint="search"
            maxLength={80}
            value={words}
            onChange={(e) => setAsked({ words: e.target.value, minutes })}
            // The list is there already. Putting the keyboard away shows it.
            onKeyDown={(e) => e.key === 'Enter' && !e.nativeEvent.isComposing && e.currentTarget.blur()}
          />
        </Field>
        {times.length > 0 && (
          <Field label={t('site.find_time')}>
            <Select value={minutes} onChange={(e) => setAsked({ words, minutes: Number(e.target.value) })}>
              <option value={0}>{t('site.find_any')}</option>
              {times.map((m) => (
                <option key={m} value={m}>
                  {t('site.find_up_to', { time: duration(t, m) })}
                </option>
              ))}
            </Select>
          </Field>
        )}
        <div className="flex flex-wrap items-center gap-x-4 sm:col-span-2">
          <p role="status">{active && t(services.length ? 'site.found' : 'site.found_none', { n: services.length })}</p>
          {active && (
            <Button
              variant="link"
              onClick={(e) => {
                // This button goes away with what it clears, so the place on the page is handed to the search.
                e.currentTarget.closest('search')?.querySelector('input')?.focus();
                setAsked({ words: '', minutes: 0 });
              }}
            >
              {t('site.find_all')}
            </Button>
          )}
        </div>
      </search>
    ),
  };
}
