import { Plus } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { PageHeader } from '@/components/chrome';
import { Badge, Button, Empty, Field, Input, Loaded, Select } from '@/components/ui';
import { useI18n } from '@/lib/i18n';
import { useBranch, useSession } from '@/lib/session';
import { duration, usePrice } from '@/site/public/catalog.ts';
import { useKept } from '../memory.ts';
import { LinkRow, List, Section } from '../stock/parts.tsx';
import { CategoriesSheet } from './categories.tsx';
import { face, type Menu, type MenuService, timeline, useMenu } from './data.ts';
import { StatusBadge } from './parts.tsx';
import { PricesSheet } from './prices.tsx';

const FILTERS = ['current', 'published', 'draft', 'retired'] as const;
type Filter = (typeof FILTERS)[number];

export default function ServicesPage() {
  const { t } = useI18n();
  const query = useMenu();
  const [arranging, setArranging] = useState(false);
  const [pricing, setPricing] = useState(false);
  return (
    <>
      <PageHeader
        title={t('menu.title')}
        description={t('menu.title_hint')}
        actions={
          query.data &&
          query.data.categories.length > 0 && (
            <>
              <Button variant="outline" onClick={() => setArranging(true)}>
                {t('menu.categories')}
              </Button>
              {query.data.services.some((s) => s.status === 'published') && (
                <Button variant="outline" onClick={() => setPricing(true)}>
                  {t('menu.prices')}
                </Button>
              )}
              {query.data.services.some((s) => s.status === 'published') && (
                <Button asChild variant="outline">
                  <Link to="/team/services/price-list">{t('menu.paper')}</Link>
                </Button>
              )}
              {query.data.services.length > 0 && <AddLink label={t('menu.add')} />}
            </>
          )
        }
      />
      <Loaded query={query}>
        {(menu) => (
          <>
            {menu.services.length === 0 ? (
              <Empty title={t('menu.empty')} action={<AddLink label={t('menu.add_first')} />}>
                {t('menu.empty_hint')}
              </Empty>
            ) : (
              <Library menu={menu} />
            )}
            {arranging && <CategoriesSheet categories={menu.categories} onClose={() => setArranging(false)} />}
            {pricing && <PricesSheet menu={menu} onClose={() => setPricing(false)} />}
          </>
        )}
      </Loaded>
    </>
  );
}

const AddLink = ({ label }: { label: string }) => (
  <Button asChild>
    <Link to="/team/services/new">
      <Plus aria-hidden /> {label}
    </Link>
  </Button>
);

function Library({ menu }: { menu: Menu }) {
  const { t, pick } = useI18n();
  const [q, setQ] = useKept('services.q', '');
  const [filter, setFilter] = useKept<Filter>('services.filter', 'current');
  const words = q.trim().toLowerCase();
  const found = menu.services.filter((s) => {
    if (filter === 'current' ? s.status === 'retired' : s.status !== filter) return false;
    const v = face(s);
    return !words || `${v?.name.id} ${v?.name.en}`.toLowerCase().includes(words);
  });
  const groups = menu.categories.map((c) => ({ c, list: found.filter((s) => s.categoryId === c.id) })).filter((g) => g.list.length > 0);
  return (
    <>
      <div className="mb-8 grid gap-4 sm:grid-cols-[1fr_auto]">
        <Field label={t('menu.search')}>
          <Input type="search" autoComplete="off" value={q} onChange={(e) => setQ(e.target.value)} />
        </Field>
        <Field label={t('menu.show')}>
          <Select value={filter} onChange={(e) => setFilter(e.target.value as Filter)}>
            {FILTERS.map((x) => (
              <option key={x} value={x}>
                {t(`menu.show.${x}`)}
              </option>
            ))}
          </Select>
        </Field>
      </div>
      <p role="status" className="sr-only">
        {t('menu.found', { n: found.length })}
      </p>
      {groups.length === 0 && <Empty title={t('menu.none_found')}>{t('menu.none_found_hint')}</Empty>}
      {groups.map(({ c, list }) => (
        <Section key={c.id} title={pick({ id: c.nameId, en: c.nameEn })}>
          <List label={pick({ id: c.nameId, en: c.nameEn })}>
            {list.map((s) => (
              <Line key={s.id} s={s} />
            ))}
          </List>
        </Section>
      ))}
    </>
  );
}

function Line({ s }: { s: MenuService }) {
  const { t, pick, date } = useI18n();
  const { session } = useSession();
  const b = useBranch();
  const price = usePrice();
  const v = face(s);
  const l = timeline(s);
  const outlets = session?.branches ?? [];
  const names = outlets.filter((x) => s.branchIds.includes(x.id)).map((x) => x.name);
  const next = l.current && l.planned[0]?.effectiveAt;
  return (
    <LinkRow
      to={`/team/services/${s.id}`}
      title={v ? pick(v.name) : t('menu.no_name')}
      detail={
        <>
          {v && (
            <span className="tabular block">
              {price(v)}, <span className="whitespace-nowrap">{duration(t, v.minutes)}</span>
            </span>
          )}
          {s.branchIds.length === 0 ? (
            <span className="block font-bold text-attention">{t('menu.outlets_none')}</span>
          ) : (
            outlets.length > 1 && <span className="block">{names.join(', ') || t('menu.outlets_more', { n: s.branchIds.length })}</span>
          )}
        </>
      }
      end={
        <>
          {next && <Badge tone="attention">{t('menu.changes_on', { date: date(next, b.timeZone, 'short') })}</Badge>}
          {l.draft && (l.current || l.planned.length > 0) && <Badge>{t('menu.has_draft')}</Badge>}
          <StatusBadge s={s} />
        </>
      }
    />
  );
}
