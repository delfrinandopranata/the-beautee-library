import { Plus } from 'lucide-react';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { PageHeader } from '@/components/chrome';
import { asTyped, Badge, Button, Field, Input, Loaded, Select, Sheet, TabPanel, Tabs } from '@/components/ui';
import { useI18n } from '@/lib/i18n';
import { useBranch, useSession } from '@/lib/session';
import { useAction } from '@/lib/use-action';
import { place, ZONES } from '@/lib/zones';
import { onSubmit, useOutlet } from './data.ts';
import { Details } from './details.tsx';
import { Features } from './features.tsx';
import { Hours } from './hours.tsx';
import { LaunchList } from './launch.tsx';
import { Questions } from './questions.tsx';
import { Sign } from './sign.tsx';
import { SiteNotice } from './site-notice.tsx';
import { TermsPanel } from './terms.tsx';

const TABS = ['start', 'details', 'hours', 'booking', 'terms', 'questions', 'features', 'sign'] as const;
type Tab = (typeof TABS)[number];

export default function OutletSettings() {
  const { t } = useI18n();
  const { can } = useSession();
  const b = useBranch();
  const [params, setParams] = useSearchParams();
  const [adding, setAdding] = useState(false);
  const query = useOutlet();
  const tab = TABS.find((x) => x === params.get('tab')) ?? 'start';
  const go = (v: string) => setParams(v === 'start' ? {} : { tab: v }, { replace: true });
  return (
    <>
      <PageHeader
        title={t('settings.outlet')}
        description={
          <span className="flex flex-wrap items-center gap-2">
            {b.name} <Badge tone={b.status === 'open' ? 'success' : 'attention'}>{t(`settings.status.${b.status}`)}</Badge>
          </span>
        }
        actions={
          can('access.manage') && (
            <Button variant="outline" onClick={() => setAdding(true)}>
              <Plus aria-hidden /> {t('settings.add_outlet')}
            </Button>
          )
        }
      />
      <Tabs label={t('settings.outlet')} value={tab} onValue={go} tabs={TABS.map((value) => ({ value, label: t(`settings.tab.${value}`) }))}>
        <TabPanel value={tab satisfies Tab}>
          {tab === 'start' && <LaunchList />}
          {tab !== 'start' && (
            <Loaded query={query}>
              {(o) => (
                <>
                  {tab === 'details' && <Details key="details" outlet={o} part="details" />}
                  {tab === 'booking' && <Details key="booking" outlet={o} part="booking" />}
                  {tab === 'hours' && <Hours outlet={o} />}
                  {tab === 'terms' && <TermsPanel outlet={o} />}
                  {tab === 'questions' && (
                    <div className="grid max-w-2xl gap-4">
                      {/* A saved or newer version fills the form again. */}
                      <SiteNotice key={o.notice?.version ?? 0} outlet={o} />
                      <Questions outlet={o} />
                    </div>
                  )}
                  {tab === 'features' && <Features outlet={o} />}
                  {tab === 'sign' && <Sign outlet={o} />}
                </>
              )}
            </Loaded>
          )}
        </TabPanel>
      </Tabs>
      {adding && <AddOutlet onClose={() => setAdding(false)} />}
    </>
  );
}

const toSlug = (v: string) =>
  v
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);

function AddOutlet({ onClose }: { onClose(): void }) {
  const { t, zone } = useI18n();
  const { setBranch, refresh } = useSession();
  const b = useBranch();
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [timeZone, setZone] = useState(b.timeZone);
  const add = useAction<{ id: string }>({
    success: 'settings.outlet_added',
    onDone: async (r) => {
      await refresh();
      onClose();
      setBranch(r.id);
    },
  });
  return (
    <Sheet
      open
      onOpenChange={onClose}
      title={t('settings.add_outlet')}
      description={t('settings.add_outlet_hint')}
      footer={
        <Button type="submit" form="add-outlet" busy={add.busy}>
          {t('settings.add_outlet')}
        </Button>
      }
    >
      <form id="add-outlet" className="grid gap-5" onSubmit={onSubmit(() => add.run({ path: '/v1/branches', body: { name, slug: slug || toSlug(name), timeZone } }))}>
        <Field label={t('settings.outlet_name')}>
          <Input required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label={t('settings.address_page')} hint={t('settings.address_page_hint')}>
          <Input {...asTyped} pattern="[a-z0-9]+(-[a-z0-9]+)*" maxLength={40} placeholder={toSlug(name)} value={slug} onChange={(e) => setSlug(e.target.value.toLowerCase())} />
        </Field>
        <Field label={t('staff.time_zone')}>
          <Select value={timeZone} onChange={(e) => setZone(e.target.value)}>
            {ZONES.map((z) => (
              <option key={z} value={z}>
                {zone(z)} ({place(z)})
              </option>
            ))}
          </Select>
        </Field>
      </form>
    </Sheet>
  );
}
