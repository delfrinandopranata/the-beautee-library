import { keepPreviousData, useInfiniteQuery } from '@tanstack/react-query';
import { CalendarClock, CopyCheck, UserPlus } from 'lucide-react';
import { type FormEvent, useEffect, useState } from 'react';
import { Link } from 'react-router';
import { PageHeader } from '@/components/chrome';
import { Badge, Button, Choices, Empty, Field, Input, Loaded, PartFailed, Select } from '@/components/ui';
import { ask } from '@/lib/api';
import { cn } from '@/lib/cn';
import { useI18n } from '@/lib/i18n';
import { useSession } from '@/lib/session';
import { useKept } from '../memory.ts';
import { ShowMore } from '../more.tsx';
import { LinkRow, List } from '../stock/parts.tsx';
import { type ClientRow, useDay, useOutlet, useTags } from './data.ts';
import { NewClient } from './new-client.tsx';

const SHOW = ['all', 'due', 'lapsed', 'new'] as const;
type Show = (typeof SHOW)[number];
type Cursor = { name: string; id: string } | null;
interface Page {
  items: ClientRow[];
  next: Cursor;
}

export default function ClientsPage() {
  const { t } = useI18n();
  const { can } = useSession();
  const { branch, at } = useOutlet();
  // The search text never goes into the address, because it can hold a name or a phone number.
  const [text, setText] = useKept('clients.q', '');
  const [q, setQ] = useState(text);
  const [tag, setTag] = useKept('clients.tag', '');
  const [show, setShow] = useKept<Show>('clients.show', 'all');
  const [adding, setAdding] = useState(false);
  const tags = useTags();
  useEffect(() => {
    const wait = setTimeout(() => setQ(text.trim()), 300);
    return () => clearTimeout(wait);
  }, [text]);
  const list = useInfiniteQuery({
    queryKey: ['clients', branch.id, q, tag, show],
    queryFn: ({ pageParam }) => ask<Page>(at('clients/search'), { q, tag, show, after: pageParam }),
    initialPageParam: null as Cursor,
    getNextPageParam: (p) => p.next,
    placeholderData: keepPreviousData,
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setQ(text.trim());
  };
  const filtered = q !== '' || tag !== '' || show !== 'all';
  return (
    <>
      <PageHeader
        title={t('crm.title')}
        description={t('crm.lead')}
        actions={
          <>
            {can('clients.merge') && (
              <Button asChild variant="outline">
                <Link to="/team/clients/duplicates">
                  <CopyCheck className="max-sm:hidden" aria-hidden /> {t('crm.duplicates')}
                </Link>
              </Button>
            )}
            {can('clients.write') && (
              <Button onClick={() => setAdding(true)}>
                <UserPlus aria-hidden /> {t('desk.new_client')}
              </Button>
            )}
          </>
        }
      />
      <search>
        <form onSubmit={submit} className="mb-4 flex flex-wrap items-end gap-x-4 gap-y-3">
          <Field label={t('crm.find')} className="min-w-0 flex-1 basis-64">
            <Input type="search" autoComplete="off" maxLength={80} value={text} onChange={(e) => setText(e.target.value)} />
          </Field>
          {(tags.data?.items.length ?? 0) > 0 && (
            <Field label={t('crm.tag')} className="max-sm:flex-1 max-sm:basis-36 sm:basis-48">
              <Select value={tag} onChange={(e) => setTag(e.target.value)}>
                <option value="">{t('crm.any_tag')}</option>
                {tags.data?.items.map((x) => (
                  <option key={x.tag} value={x.tag}>
                    {x.tag} ({x.clients})
                  </option>
                ))}
              </Select>
            </Field>
          )}
          {/* As chips these take a line each on a phone, and push the clients off the screen. */}
          <Field label={t('crm.show')} className="flex-1 basis-36 sm:hidden">
            <Select value={show} onChange={(e) => setShow(e.target.value as Show)}>
              {SHOW.map((s) => (
                <option key={s} value={s}>
                  {t(`crm.show.${s}`)}
                </option>
              ))}
            </Select>
          </Field>
        </form>
        <PartFailed className="mb-4" query={tags} part={t('crm.tags')} />
        <Choices
          layout="chips"
          label={t('crm.show')}
          value={show}
          onValue={(v) => setShow(v)}
          options={SHOW.map((s) => ({ value: s, label: t(`crm.show.${s}`) }))}
          className={cn('max-sm:hidden', show === 'all' ? 'mb-5' : 'mb-3')}
        />
        {show !== 'all' && <p className="mb-5 text-muted-foreground">{t(`crm.show_hint.${show}`)}</p>}
      </search>
      <Loaded query={list}>
        {({ pages }) => {
          const items = pages.flatMap((p) => p.items);
          return items.length ? (
            <div aria-busy={list.isPlaceholderData || undefined} className={list.isPlaceholderData ? 'opacity-60' : ''}>
              <List label={t('crm.title')}>
                {items.map((c) => (
                  <Row key={c.id} client={c} />
                ))}
              </List>
              <ShowMore more={list.hasNextPage} busy={list.isFetchingNextPage} onMore={() => list.fetchNextPage()} />
            </div>
          ) : (
            <Empty title={t(filtered ? 'crm.none_found' : 'crm.empty')}>{t(filtered ? 'crm.none_found_hint' : 'crm.empty_hint')}</Empty>
          );
        }}
      </Loaded>
      {adding && <NewClient onClose={() => setAdding(false)} />}
    </>
  );
}

function Row({ client: c }: { client: ClientRow }) {
  const { t } = useI18n();
  const day = useDay();
  const due = c.due !== null && c.due <= Date.now() / 1000 + 7 * 86_400 && c.next === null;
  return (
    <LinkRow
      to={`/team/clients/${c.id}`}
      title={c.name}
      detail={
        <span className="flex flex-wrap gap-x-4">
          {c.phone && <span className="tabular">{c.phone}</span>}
          <span>{c.last ? t('crm.last_visit', { n: c.visits, date: day(c.last) }) : t('crm.no_visit_yet')}</span>
        </span>
      }
      end={
        <>
          {c.next !== null && <span className="text-sm">{t('crm.next_visit', { date: day(c.next) })}</span>}
          {due && (
            <Badge tone="attention" icon={CalendarClock}>
              {t('crm.due')}
            </Badge>
          )}
          {c.tags.slice(0, 3).map((x) => (
            <Badge key={x}>{x}</Badge>
          ))}
        </>
      }
    />
  );
}
