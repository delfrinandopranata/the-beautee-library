import { useQuery } from '@tanstack/react-query';
import { addDays } from '@tbl/domain';
import { useState } from 'react';
import { Link } from 'react-router';
import { Loaded } from '@/components/ui';
import { useI18n } from '@/lib/i18n';
import { useBranch } from '@/lib/session';
import { useDay } from '../clients/data.ts';
import { List, Section, useToday } from '../stock/parts.tsx';
import { attentionQuery, type Listed, PLACES } from './attention-query.ts';
import { RecordsSheet } from './records.tsx';

export function Attention() {
  const { t } = useI18n();
  const branch = useBranch();
  const today = useToday();
  const day = useDay();
  const [open, setOpen] = useState<Listed | null>(null);
  const q = useQuery({ ...attentionQuery(branch.id), refetchInterval: 120_000 });
  const line = 'flex min-h-14 w-full flex-col justify-center gap-x-4 px-4 py-2 text-left hover:bg-secondary sm:flex-row sm:items-center sm:justify-between';
  return (
    <Section title={t('insight.attention')}>
      <Loaded query={q} rows={2}>
        {({ items }) =>
          items.length ? (
            <List label={t('insight.attention')}>
              {items.map(({ kind, n, since }) => {
                const text = (
                  <>
                    <span className="font-bold">{t(`insight.attention.${kind}`, { n })}</span>
                    {since !== null && <span className="text-sm text-muted-foreground">{t('insight.oldest', { date: day(since) })}</span>}
                  </>
                );
                return (
                  <li key={kind}>
                    {kind in PLACES ? (
                      <Link to={PLACES[kind as keyof typeof PLACES]} className={line}>
                        {text}
                      </Link>
                    ) : (
                      <button type="button" className={line} onClick={() => setOpen(kind as Listed)}>
                        {text}
                      </button>
                    )}
                  </li>
                );
              })}
            </List>
          ) : (
            <p className="text-muted-foreground">{t('insight.attention_none')}</p>
          )
        }
      </Loaded>
      {open && <RecordsSheet kind={open} label={t(`insight.kind.${open}`)} period={{ from: addDays(today, -60), to: today }} onClose={() => setOpen(null)} />}
    </Section>
  );
}
