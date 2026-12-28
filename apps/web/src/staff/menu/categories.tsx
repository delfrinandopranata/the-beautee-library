import { ArrowDown, ArrowUp, Plus } from 'lucide-react';
import { useState } from 'react';
import { Button, Sheet } from '@/components/ui';
import { firstWrong } from '@/lib/first-wrong';
import { useI18n } from '@/lib/i18n';
import { useAction } from '@/lib/use-action';
import { List, Row } from '../stock/parts.tsx';
import { type Category, MENU_KEYS, toSlug } from './data.ts';
import { TwoLanguages } from './fields.tsx';

/** Name the parts of the menu and put them in the order clients see. */
export function CategoriesSheet({ categories, onClose }: { categories: readonly Category[]; onClose(): void }) {
  const { t, pick } = useI18n();
  const [editing, setEditing] = useState<Category | 'new' | null>(categories.length ? null : 'new');
  const order = useAction({ refresh: MENU_KEYS, success: 'menu.order_saved' });
  const nameOf = (c: Category) => pick({ id: c.nameId, en: c.nameEn });
  const move = (i: number, by: number) => {
    const ids = categories.map((c) => c.id);
    const [x] = ids.splice(i, 1);
    if (x) ids.splice(i + by, 0, x);
    order.run({ path: '/v1/categories/order', body: { ids } });
  };
  if (editing)
    return (
      <CategoryForm
        key={editing === 'new' ? 'new' : editing.id}
        category={editing === 'new' ? null : editing}
        all={categories}
        onClose={categories.length ? () => setEditing(null) : onClose}
        onSaved={() => setEditing(null)}
      />
    );
  return (
    <Sheet
      open
      onOpenChange={onClose}
      title={t('menu.categories')}
      description={t('menu.categories_hint')}
      footer={
        <Button onClick={() => setEditing('new')}>
          <Plus aria-hidden /> {t('menu.category_add')}
        </Button>
      }
    >
      <List label={t('menu.categories')}>
        {categories.map((c, i) => (
          <Row
            key={c.id}
            title={nameOf(c)}
            end={
              <>
                <Button variant="ghost" size="icon" aria-label={t('menu.step_up', { name: nameOf(c) })} disabled={i === 0 || order.busy} onClick={() => move(i, -1)}>
                  <ArrowUp aria-hidden />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={t('menu.step_down', { name: nameOf(c) })}
                  disabled={i === categories.length - 1 || order.busy}
                  onClick={() => move(i, 1)}
                >
                  <ArrowDown aria-hidden />
                </Button>
                <Button variant="ghost" aria-label={`${t('menu.rename')}: ${nameOf(c)}`} onClick={() => setEditing(c)}>
                  {t('menu.rename')}
                </Button>
              </>
            }
          />
        ))}
      </List>
    </Sheet>
  );
}

function CategoryForm({ category: c, all, onClose, onSaved }: { category: Category | null; all: readonly Category[]; onClose(): void; onSaved(): void }) {
  const { t } = useI18n();
  const [id, setId] = useState(c?.nameId ?? '');
  const [en, setEn] = useState(c && c.nameEn !== c.nameId ? c.nameEn : '');
  const [tried, setTried] = useState(false);
  const save = useAction({ refresh: MENU_KEYS, onDone: onSaved });
  const nameId = id.trim() || en.trim();
  const names = { nameId, nameEn: en.trim() || nameId };
  return (
    <Sheet
      open
      onOpenChange={onClose}
      title={t(c ? 'menu.category_rename' : 'menu.category_add')}
      footer={
        <Button type="submit" form="category" busy={save.busy}>
          {t(c ? 'menu.rename' : 'menu.category_add')}
        </Button>
      }
    >
      <form
        id="category"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          setTried(true);
          if (!nameId) return firstWrong(e.currentTarget);
          if (c) save.run({ method: 'PUT', path: `/v1/categories/${c.id}`, body: { ...names, sort: c.sort } });
          else
            save.run({
              path: '/v1/categories',
              body: {
                ...names,
                slug: toSlug(
                  nameId,
                  all.map((x) => x.slug),
                  'kategori',
                ),
                sort: Math.min(999, Math.max(-1, ...all.map((x) => x.sort)) + 1),
              },
            });
        }}
      >
        <TwoLanguages
          label={t('common.name')}
          hint={t('menu.category_hint')}
          max={60}
          id={id}
          en={en}
          onId={setId}
          onEn={setEn}
          error={tried && !nameId ? t('menu.need.name') : undefined}
        />
      </form>
    </Sheet>
  );
}
