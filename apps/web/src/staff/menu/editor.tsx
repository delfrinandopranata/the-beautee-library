import { useCallback, useEffect, useRef, useState } from 'react';
import { useBlocker, useParams } from 'react-router';
import { PageHeader } from '@/components/chrome';
import { LoadedPage, Missing } from '@/components/page';
import { Button, Confirm, Loading, Note } from '@/components/ui';
import { ApiFailure } from '@/lib/api';
import { useGoOn } from '@/lib/go';
import { useBothLanguages, useI18n } from '@/lib/i18n';
import { useBranch } from '@/lib/session';
import { useAction } from '@/lib/use-action';
import { BackLink, Section } from '../stock/parts.tsx';
import { type Category, contentOf, emptyForm, type Form, formOf, MENU_KEYS, type Menu, type MenuService, problemsOf, timeline, toSlug, unsaved, useMenu } from './data.ts';
import { CategoryField, OutletChecks, type Part, Price, Words } from './fields.tsx';
import { Options } from './options.tsx';
import { BeforeBooking, Retire, StatusBadge, useDecides, Versions, WhereShown } from './parts.tsx';
import { Preview, PublishSheet } from './review.tsx';
import { TimeAndPlace } from './steps.tsx';

export default function ServicePage() {
  const { t } = useI18n();
  const { serviceId = 'new' } = useParams();
  const query = useMenu();
  const languages = useBothLanguages();
  const [round, setRound] = useState(0);
  const again = useCallback(() => setRound((n) => n + 1), []);
  if (!languages) return <Loading />;
  return (
    <LoadedPage query={query} title={t(serviceId === 'new' ? 'menu.add' : 'menu.title')} back={<BackLink to="/team/services">{t('menu.title')}</BackLink>}>
      {(menu) => {
        const service = menu.services.find((s) => s.id === serviceId) ?? null;
        if (serviceId !== 'new' && !service)
          return (
            <Missing back={<BackLink to="/team/services">{t('menu.title')}</BackLink>} title={t('menu.gone')}>
              {t('menu.gone_hint')}
            </Missing>
          );
        // A new round starts from what the server has now. Work that is not saved yet is kept.
        return <Editor key={`${serviceId}:${round}`} first={service} service={service} menu={menu} onSaved={again} />;
      }}
    </LoadedPage>
  );
}

function Editor({ first, service, menu, onSaved }: { first: MenuService | null; service: MenuService | null; menu: Menu; onSaved(): void }) {
  const { t, pick, date, locale } = useI18n();
  const b = useBranch();
  const go = useGoOn();
  const at = service?.id ?? 'new';
  // What this round started from. A refresh in the background never moves the ground under someone typing.
  const [base] = useState(first);
  const [start] = useState<Form>(() => {
    const l = base && timeline(base);
    const from = l && (l.draft ?? l.current ?? l.planned[0]);
    return base && from ? formOf(base, from, locale) : emptyForm(b.id, menu.categories[0]?.id ?? '');
  });
  const [f, setF] = useState<Form>(() => unsaved.get(at) ?? start);
  const [tried, setTried] = useState(false);
  const [checking, setChecking] = useState(false);
  const leaving = useRef(false);
  const dirty = JSON.stringify(f) !== JSON.stringify(start);
  const problems = problemsOf(f, !base);
  const ready = Object.keys(problems).length === 0;
  const l = base ? timeline(base) : null;
  const content = contentOf(f);

  useEffect(() => {
    if (dirty && !leaving.current) unsaved.set(at, f);
    else unsaved.delete(at);
  }, [at, dirty, f]);
  useEffect(() => {
    if (!dirty) return;
    const ask = (e: BeforeUnloadEvent) => e.preventDefault();
    addEventListener('beforeunload', ask);
    return () => removeEventListener('beforeunload', ask);
  }, [dirty]);
  const blocker = useBlocker(({ currentLocation, nextLocation }) => dirty && !leaving.current && currentLocation.pathname !== nextLocation.pathname);

  const added = useRef<Category | null>(null);
  const addCategory = useAction<{ id: string }>({ refresh: [], success: null });
  const save = useAction<{ id?: string }>({
    refresh: MENU_KEYS,
    success: null,
    onDone: (r) => {
      leaving.current = true;
      unsaved.delete(at);
      if (r.id) go(`/team/services/${r.id}`, { replace: true });
      else onSaved();
    },
  });
  const stale = save.error instanceof ApiFailure && save.error.code === 'stale_version';
  const busy = save.busy || addCategory.busy;

  const store = async (publishAt: number | null) => {
    if (base) {
      save.run({ path: `/v1/services/${base.id}/versions`, body: { content, publishAt, replaces: l?.draft?.versionId ?? null, version: base.version } });
      return;
    }
    let categoryId = f.categoryId;
    if (!categoryId) {
      const nameId = f.newCategoryId.trim() || f.newCategoryEn.trim();
      const nameEn = f.newCategoryEn.trim() || nameId;
      const slug = toSlug(
        nameId,
        menu.categories.map((c) => c.slug),
        'kategori',
      );
      try {
        categoryId = (await addCategory.runAsync({ path: '/v1/categories', body: { slug, nameId, nameEn, sort: menu.categories.length } })).id;
      } catch {
        // The reason is already on the screen. Nothing was saved.
        return;
      }
      // If the service itself fails, the next try uses this category instead of adding another.
      added.current = { id: categoryId, slug, nameId, nameEn, sort: menu.categories.length };
      setF((x) => ({ ...x, categoryId }));
    }
    const slug = toSlug(
      content.nameId,
      menu.services.map((s) => s.slug),
      'layanan',
    );
    save.run({ path: '/v1/services', body: { slug, categoryId, branchIds: f.branchIds, content, publishAt } });
  };
  const categories = added.current && !menu.categories.some((c) => c.id === added.current?.id) ? [...menu.categories, added.current] : menu.categories;

  const attempt = (then: () => void) => {
    setTried(true);
    if (ready) return then();
    // Show the first thing that is missing, also when it is folded away.
    requestAnimationFrame(() => {
      const bad = document.querySelector<HTMLElement>('#service [aria-invalid=true]') ?? document.querySelector<HTMLElement>('#service [data-problem]');
      bad?.closest('details')?.setAttribute('open', '');
      bad?.scrollIntoView({ block: 'center' });
      bad?.focus({ preventScroll: true });
    });
  };
  const drop = () => {
    setF(start);
    setTried(false);
  };
  const part: Part = { f, set: (patch) => setF((x) => ({ ...x, ...patch })), problems: tried ? problems : {} };
  const name = pick({ id: f.nameId, en: f.nameEn });
  const retired = base?.status === 'retired';
  const locked = !useDecides(service);
  const actions = (
    <>
      <Button variant="outline" busy={busy && !checking} disabled={!dirty} onClick={() => attempt(() => store(null))}>
        {t('menu.save_draft')}
      </Button>
      <Button className="flex-1 lg:flex-none" disabled={base !== null && !dirty && !l?.draft} onClick={() => attempt(() => setChecking(true))}>
        {t('menu.check')}
      </Button>
    </>
  );
  return (
    <>
      <PageHeader
        back={<BackLink to="/team/services">{t('menu.title')}</BackLink>}
        title={base ? name || t('menu.no_name') : t('menu.add')}
        description={base ? <StatusBadge s={base} /> : t('menu.add_hint')}
      />
      {service && <BeforeBooking s={service} />}
      {stale && (
        <Note
          tone="destructive"
          live
          className="mb-6"
          title={t('menu.changed_elsewhere')}
          action={
            <Button
              variant="outline"
              onClick={() => {
                leaving.current = true;
                unsaved.delete(at);
                onSaved();
              }}
            >
              {t('menu.load_latest')}
            </Button>
          }
        >
          {t('menu.changed_elsewhere_hint')}
        </Note>
      )}
      {retired || locked ? (
        <div className="grid max-w-2xl gap-8">
          <Note>{t(locked ? 'menu.shared_note' : 'menu.retired_note')}</Note>
          <Preview content={content} />
        </div>
      ) : (
        <div className="grid items-start gap-x-8 gap-y-8 lg:grid-cols-[minmax(0,1fr)_18rem] xl:gap-x-12 xl:grid-cols-[minmax(0,1fr)_24rem]">
          {/* Beside the preview the form can be narrower than on a phone, so its columns follow its own width. */}
          <form id="service" className="@container min-w-0" noValidate onSubmit={(e) => e.preventDefault()}>
            {l?.draft && l.current && <Note className="mb-6">{t('menu.draft_waiting')}</Note>}
            {l?.planned[0]?.effectiveAt && (
              <Note tone="attention" className="mb-6">
                {t('menu.planned_note', { date: date(l.planned[0].effectiveAt, b.timeZone, 'full') })}
              </Note>
            )}
            <Section title={t('menu.words')}>
              <div className="grid gap-6">
                {!base && <CategoryField {...part} categories={categories} />}
                <Words {...part} />
              </div>
            </Section>
            <Section title={t('menu.price')}>
              <Price {...part} />
            </Section>
            <Section title={t('menu.time_and_place')} hint={t('menu.time_hint')}>
              <TimeAndPlace {...part} />
            </Section>
            <Section title={t('menu.options')} hint={t('menu.options_hint')}>
              <Options {...part} />
            </Section>
            {!base && (
              <Section title={t('menu.where_shown')}>
                <OutletChecks value={f.branchIds} onValue={(branchIds) => part.set({ branchIds })} />
              </Section>
            )}
          </form>
          <aside aria-label={t('menu.clients_see')} className="hidden gap-4 lg:sticky lg:top-24 lg:grid">
            <h2>{t('menu.clients_see')}</h2>
            <Preview content={content} />
            <div className="flex flex-wrap gap-2">{actions}</div>
            <Unsaved shown={dirty} missing={tried && !ready} onDrop={drop} />
          </aside>
        </div>
      )}
      {base && service && (
        <div className="mt-10 max-w-2xl border-t border-border pt-8">
          <WhereShown key={service.version} s={service} categories={menu.categories} onDone={onSaved} />
          <Versions s={service} onDone={onSaved} />
          {!locked && <Retire s={service} name={name} onDone={onSaved} />}
        </div>
      )}
      {!retired && !locked && (dirty || l?.draft || !base) && (
        <div data-dock className="fixed inset-x-0 bottom-0 z-30 grid gap-1 border-t border-border bg-card px-4 pb-safe pt-3 lg:hidden">
          <Unsaved shown={dirty} missing={tried && !ready} onDrop={drop} />
          <div className="flex gap-2 max-[20rem]:flex-wrap">{actions}</div>
        </div>
      )}
      {checking && (
        <PublishSheet
          content={content}
          live={base && l?.current ? contentOf(formOf(base, l.current, locale)) : null}
          planned={l?.planned ?? []}
          busy={busy}
          onClose={() => setChecking(false)}
          onPublish={(when) => store(when)}
        />
      )}
      {blocker.state === 'blocked' && (
        <Confirm
          open
          onOpenChange={() => blocker.reset()}
          title={t('menu.leave_ask')}
          body={t('menu.leave_body')}
          action={t('menu.leave')}
          onConfirm={() => {
            leaving.current = true;
            unsaved.delete(at);
            blocker.proceed();
          }}
        />
      )}
    </>
  );
}

function Unsaved({ shown, missing, onDrop }: { shown: boolean; missing: boolean; onDrop(): void }) {
  const { t } = useI18n();
  return (
    <div role="status" className="flex flex-wrap items-center justify-between gap-x-4 text-sm">
      {missing ? <span className="font-bold text-destructive">{t('menu.missing')}</span> : shown ? <span>{t('menu.unsaved')}</span> : null}
      {shown && (
        <Button variant="link" className="min-h-11 text-sm" onClick={onDrop}>
          {t('menu.undo_all')}
        </Button>
      )}
    </div>
  );
}
