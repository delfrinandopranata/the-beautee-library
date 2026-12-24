import { CircleCheck, Plus, Search, TriangleAlert } from 'lucide-react';
import { type ReactNode, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router';
import { PageHeader } from '@/components/chrome';
import {
  Badge,
  Button,
  Card,
  Checkbox,
  Choices,
  Confirm,
  Empty,
  Facts,
  Failed,
  Field,
  Input,
  Loading,
  Menu,
  MenuItem,
  MoneyInput,
  Note,
  Select,
  Sheet,
  Switch,
  Table,
  TabPanel,
  Tabs,
  Textarea,
} from '@/components/ui';
import { StateBadge } from '@/components/visits';
import { ApiFailure } from '@/lib/api';
import { type MessageKey, useI18n } from '@/lib/i18n';
import { BackLink, List, Row } from '../stock/parts.tsx';

const LOOKS = ['light', 'dark', 'contrast', 'contrast_dark'] as const;
type Look = (typeof LOOKS)[number];
/** What a keyboard user sees. Drawn here because only one real control can have focus at a time. */
const FOCUS = 'outline-3 outline-offset-2 outline-ring';

export default function Gallery() {
  const { t } = useI18n();
  const [params, setParams] = useSearchParams();
  const look = LOOKS.find((l) => l === params.get('look')) ?? null;
  useLook(look);
  return (
    <>
      <PageHeader title={t('system.gallery')} description={t('system.gallery_lead')} back={<BackLink to="/team/operations">{t('system.title')}</BackLink>} />
      <div className="mb-8">
        <Choices<Look>
          layout="chips"
          label={t('system.g.look')}
          value={look}
          onValue={(v) => setParams({ look: v }, { replace: true })}
          options={LOOKS.map((value) => ({ value, label: t(`system.g.${value}`) }))}
        />
      </div>
      <div className="grid max-w-3xl grid-cols-[minmax(0,1fr)] gap-12">
        <Buttons />
        <Fields />
        <Options />
        <Status />
        <Lists />
        <LongNames />
        <Group id="empty" title="system.g.empty">
          <Empty title={t('system.g.empty')} action={<Button variant="outline">{t('system.g.add')}</Button>}>
            {t('system.g.empty_hint')}
          </Empty>
        </Group>
        <Navigation />
        <Panels />
      </div>
    </>
  );
}

/** Preview a theme on the whole page, so panels follow it, and put the reader's own choice back afterwards. */
function useLook(look: Look | null) {
  useEffect(() => {
    if (!look) return;
    const root = document.documentElement;
    const before = root.dataset.theme;
    root.dataset.theme = look === 'dark' || look === 'contrast_dark' ? 'dark' : 'light';
    if (look.startsWith('contrast')) root.dataset.contrast = 'more';
    return () => {
      if (before) root.dataset.theme = before;
      delete root.dataset.contrast;
    };
  }, [look]);
}

function Group({ id, title, children }: { id: string; title: MessageKey; children: ReactNode }) {
  const { t } = useI18n();
  return (
    <section data-gallery={id} aria-label={t(title)}>
      <h2 className="mb-4">{t(title)}</h2>
      {children}
    </section>
  );
}

function State({ name, children }: { name: MessageKey; children: ReactNode }) {
  const { t } = useI18n();
  return (
    <div className="grid content-start justify-items-start gap-2" data-state-name={name.split('.').at(-1)}>
      <p className="text-sm text-muted-foreground">{t(name)}</p>
      {children}
    </div>
  );
}

function Buttons() {
  const { t } = useI18n();
  return (
    <Group id="buttons" title="system.g.buttons">
      <div className="mb-6 flex flex-wrap items-center gap-3">
        <Button>{t('system.g.main')}</Button>
        <Button variant="secondary">{t('system.g.second')}</Button>
        <Button variant="outline">{t('system.g.outline')}</Button>
        <Button variant="ghost">{t('system.g.quiet')}</Button>
        <Button variant="destructive">{t('system.g.danger')}</Button>
        <Button variant="link">{t('system.g.link')}</Button>
        <Button variant="outline" size="icon" aria-label={t('system.g.icon')}>
          <Search aria-hidden />
        </Button>
      </div>
      <div className="grid grid-cols-2 gap-6 sm:grid-cols-4">
        <State name="system.g.ready">
          <Button size="lg">{t('system.g.go_on')}</Button>
        </State>
        <State name="system.g.focus">
          <Button className={FOCUS}>{t('system.g.go_on')}</Button>
        </State>
        <State name="system.g.loading">
          <Button busy>{t('system.g.go_on')}</Button>
        </State>
        <State name="system.g.unavailable">
          <Button disabled aria-describedby="why-button">
            {t('system.g.go_on')}
          </Button>
          <p id="why-button" className="text-sm">
            {t('system.g.why')}
          </p>
        </State>
      </div>
    </Group>
  );
}

function Fields() {
  const { t } = useI18n();
  const [money, setMoney] = useState<number | null>(1_250_000);
  return (
    <Group id="fields" title="system.g.fields">
      <div className="grid gap-6 sm:grid-cols-2">
        <State name="system.g.ready">
          <Field label={t('system.g.text')} hint={t('system.g.hint')} optional className="w-full">
            <Input defaultValue={t('system.g.first')} />
          </Field>
        </State>
        <State name="system.g.focus">
          <Field label={t('system.g.text')} hint={t('system.g.hint')} className="w-full">
            <Input defaultValue={t('system.g.first')} className={FOCUS} />
          </Field>
        </State>
        <State name="system.g.invalid">
          <Field label={t('system.g.text')} error={t('system.g.error')} className="w-full">
            <Input />
          </Field>
        </State>
        <State name="system.g.unavailable">
          <Field label={t('system.g.text')} hint={t('system.g.why')} className="w-full">
            <Input disabled defaultValue={t('system.g.first')} />
          </Field>
        </State>
        <Field label={t('system.g.choice')}>
          <Select>
            <option>{t('system.g.first')}</option>
            <option>{t('system.g.third')}</option>
          </Select>
        </Field>
        <Field label={t('system.g.money')}>
          <MoneyInput value={money} onValue={setMoney} />
        </Field>
        <Field label={t('system.g.long_text')} className="sm:col-span-2">
          <Textarea defaultValue={t('system.g.second_option')} />
        </Field>
      </div>
    </Group>
  );
}

function Options() {
  const { t } = useI18n();
  const [rows, setRows] = useState<string>('a');
  const [on, setOn] = useState(true);
  const [ticked, setTicked] = useState(true);
  return (
    <Group id="choices" title="system.g.choices">
      <div className="grid gap-6">
        <Choices
          label={t('system.g.choice')}
          value={rows}
          onValue={setRows}
          options={[
            { value: 'a', label: t('system.g.selected') },
            { value: 'b', label: t('system.g.not_selected'), hint: t('system.g.second_option') },
            { value: 'c', label: t('system.g.unavailable'), hint: t('system.g.why'), disabled: true },
          ]}
        />
        <Choices
          layout="chips"
          label={t('system.g.choice')}
          value={rows}
          onValue={setRows}
          options={[
            { value: 'a', label: t('system.g.first') },
            { value: 'b', label: t('system.g.third') },
          ]}
        />
        <div className="grid gap-x-8 sm:grid-cols-2">
          <Checkbox label={`${t('system.g.check')}, ${t('system.g.selected')}`} checked={ticked} onCheckedChange={(v) => setTicked(v === true)} />
          <Checkbox label={`${t('system.g.check')}, ${t('system.g.unavailable')}`} hint={t('system.g.why')} disabled />
          <Switch label={`${t('system.g.switch')}, ${t('system.g.selected')}`} checked={on} onCheckedChange={setOn} />
          <Switch label={`${t('system.g.switch')}, ${t('system.g.unavailable')}`} hint={t('system.g.why')} disabled />
        </div>
      </div>
    </Group>
  );
}

function Status() {
  const { t } = useI18n();
  return (
    <Group id="status" title="system.g.status">
      <div className="mb-5 flex flex-wrap gap-2">
        <Badge>{t('system.g.neutral')}</Badge>
        <Badge tone="strong">{t('system.g.strong')}</Badge>
        <Badge tone="success" icon={CircleCheck}>
          {t('system.g.success')}
        </Badge>
        <Badge tone="attention" icon={TriangleAlert}>
          {t('system.g.warning')}
        </Badge>
        <Badge tone="destructive" icon={TriangleAlert}>
          {t('system.g.problem')}
        </Badge>
        {(['held', 'confirmed', 'arrived', 'in_service', 'completed', 'cancelled', 'no_show'] as const).map((s) => (
          <StateBadge key={s} state={s} />
        ))}
      </div>
      <div className="grid gap-3">
        <Note title={t('system.g.info')}>{t('system.g.message')}</Note>
        <Note tone="success" title={t('system.g.success')}>
          {t('system.g.message')}
        </Note>
        <Note tone="attention" title={t('system.g.warning')} action={<Button variant="outline">{t('system.g.go_on')}</Button>}>
          {t('system.g.message')}
        </Note>
        <Failed error={new ApiFailure(503, 'temporarily_unavailable', '')} onRetry={() => {}} />
        <State name="system.g.loading">
          <div className="w-full">
            <Loading rows={2} />
          </div>
        </State>
      </div>
    </Group>
  );
}

function Lists() {
  const { t, money } = useI18n();
  const names = [t('system.g.first'), t('system.g.second_option'), t('system.g.third')];
  return (
    <Group id="lists" title="system.g.lists">
      <div className="grid gap-6">
        <Table
          caption={t('system.g.lists')}
          head={[
            { key: 'name', label: t('system.g.name') },
            { key: 'state', label: t('system.g.state') },
            { key: 'amount', label: t('system.g.amount'), align: 'right' },
          ]}
        >
          {names.map((n, i) => (
            <tr key={n}>
              <td className="min-w-40">{n}</td>
              <td>
                <Badge tone={i === 1 ? 'attention' : 'success'} icon={i === 1 ? TriangleAlert : CircleCheck}>
                  {t(i === 1 ? 'system.g.warning' : 'system.g.success')}
                </Badge>
              </td>
              <td className="text-right">{money(180_000 * (i + 1))}</td>
            </tr>
          ))}
        </Table>
        <Card>
          <h3 className="mb-3">{t('system.g.total')}</h3>
          <Facts
            items={[
              { key: 'a', label: t('system.g.first'), value: money(180_000) },
              { key: 'b', label: t('system.g.total'), value: money(1_080_000) },
            ]}
          />
        </Card>
      </div>
    </Group>
  );
}

/** Real names in Indonesia are often this long, and some are a single unbroken word. */
const LONG = ['Raden Ayu Kusumaningrum Sastrowardoyo Hadikusumo Prawirodirdjo', 'Kusumawardhaningtyasprawirodirdjosastrowardoyo'];

function LongNames() {
  const { t, money } = useI18n();
  return (
    <Group id="names" title="system.g.long_names">
      <List label={t('system.g.long_names')}>
        {LONG.map((name) => (
          <Row
            key={name}
            title={<span className="wrap-anywhere">{name}</span>}
            detail={t('system.g.second_option')}
            end={
              <>
                <StateBadge state="confirmed" /> <span className="tabular">{money(12_350_000)}</span>
              </>
            }
          />
        ))}
      </List>
    </Group>
  );
}

function Navigation() {
  const { t } = useI18n();
  const [tab, setTab] = useState('a');
  return (
    <Group id="navigation" title="system.g.nav">
      <Tabs
        label={t('system.g.nav')}
        value={tab}
        onValue={setTab}
        tabs={[
          { value: 'a', label: t('system.g.first') },
          { value: 'b', label: t('system.g.long_names') },
          { value: 'c', label: t('system.g.third') },
        ]}
      >
        <TabPanel value={tab}>
          <Menu align="start" trigger={<Button variant="outline">{t('system.g.menu')}</Button>}>
            <MenuItem>
              <Plus aria-hidden /> {t('system.g.add')}
            </MenuItem>
            <MenuItem disabled>
              {t('system.g.more')} ({t('system.g.unavailable').toLowerCase()})
            </MenuItem>
          </Menu>
        </TabPanel>
      </Tabs>
    </Group>
  );
}

function Panels() {
  const { t } = useI18n();
  const [open, setOpen] = useState<'panel' | 'ask' | null>(null);
  const close = () => setOpen(null);
  return (
    <Group id="panels" title="system.g.panels">
      <div className="flex flex-wrap gap-3">
        <Button variant="outline" onClick={() => setOpen('panel')}>
          {t('system.g.open_panel')}
        </Button>
        <Button variant="outline" onClick={() => setOpen('ask')}>
          {t('system.g.open_ask')}
        </Button>
      </div>
      <Sheet
        open={open === 'panel'}
        onOpenChange={close}
        title={t('system.g.panels')}
        description={t('system.g.panel_body')}
        footer={<Button onClick={close}>{t('system.g.go_on')}</Button>}
      >
        <div className="grid gap-4">
          {Array.from({ length: 12 }, (_, i) => (
            <Field key={String(i)} label={`${t('system.g.text')} ${i + 1}`}>
              <Input />
            </Field>
          ))}
        </div>
      </Sheet>
      <Confirm
        open={open === 'ask'}
        onOpenChange={close}
        destructive={false}
        title={t('system.g.ask')}
        body={t('system.g.ask_body')}
        action={t('system.g.go_on')}
        onConfirm={close}
      />
    </Group>
  );
}
