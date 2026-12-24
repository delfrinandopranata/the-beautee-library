/**
 * Every shared component in every state, on one page. Open it with `pnpm gallery`.
 * It is only served while developing: the production build starts from index.html and never sees this folder.
 *   ?theme=dark   ?locale=id
 */
import '../src/styles.css';
import { CalendarPlus } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { createRoot } from 'react-dom/client';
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
import { StateBadge, TimeChoices } from '@/components/visits';
import { ApiFailure } from '@/lib/api';
import { I18nProvider, loadLocale } from '@/lib/i18n';

const params = new URLSearchParams(location.search);
const locale = params.get('locale') === 'id' ? 'id' : 'en';
localStorage.setItem('tbl.locale', locale);
if (params.get('theme') === 'dark') document.documentElement.dataset.theme = 'dark';

const LONG = 'Raden Ajeng Anindya Prameswari Kusumawardhani Suryaningrat';
const noop = () => undefined;

function Part({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section data-testid={id} aria-labelledby={`t-${id}`} className="grid gap-4 border-t border-border py-6">
      <h2 id={`t-${id}`}>{title}</h2>
      {children}
    </section>
  );
}
const Line = ({ children }: { children: ReactNode }) => <div className="flex flex-wrap items-center gap-2">{children}</div>;

function Gallery() {
  const [tab, setTab] = useState('one');
  const [choice, setChoice] = useState('b');
  const [open, setOpen] = useState<'sheet' | 'confirm' | null>(null);
  const [amount, setAmount] = useState<number | null>(1_250_000);
  return (
    <main className="mx-auto max-w-4xl px-4 pb-10 pt-6">
      <h1 className="mb-6">Component gallery 0123456789</h1>
      <Part id="buttons" title="Buttons">
        <Line>
          <Button>Primary</Button>
          <Button variant="secondary">Secondary</Button>
          <Button variant="outline">Outline</Button>
          <Button variant="ghost">Ghost</Button>
          <Button variant="destructive">Destructive</Button>
          <Button variant="link">Link</Button>
          <Button size="icon" variant="outline" aria-label="New visit">
            <CalendarPlus aria-hidden />
          </Button>
          <Button size="lg">Large</Button>
        </Line>
        <Line>
          <Button disabled>Primary unavailable</Button>
          <Button variant="outline" disabled>
            Outline unavailable
          </Button>
          <Button busy>Saving</Button>
          <Button variant="outline" busy>
            Saving
          </Button>
        </Line>
      </Part>
      <Part id="fields" title="Fields">
        <div className="grid gap-5 sm:grid-cols-2">
          <Field label="Name">
            <Input defaultValue={LONG} />
          </Field>
          <Field label="Booking code" hint="On the calendar and in the client's message." optional>
            <Input placeholder="YZ8J4N" />
          </Field>
          <Field label="Phone number" error="Enter a phone number with at least eight digits.">
            <Input defaultValue="0812" />
          </Field>
          <Field label="Outlet">
            <Select disabled defaultValue="a">
              <option value="a">Kemang</option>
            </Select>
          </Field>
          <Field label="Price">
            <MoneyInput value={amount} onValue={setAmount} />
          </Field>
          <Field label="Service" error="Choose a service.">
            <Select defaultValue="">
              <option value="">Choose</option>
            </Select>
          </Field>
          <Field label="Request">
            <Textarea defaultValue="Please keep the length." />
          </Field>
        </div>
      </Part>
      <Part id="choices" title="Choices">
        <Choices
          label="Variation"
          value={choice}
          onValue={setChoice}
          options={[
            { value: 'a', label: 'Short', hint: 'no extra cost' },
            { value: 'b', label: 'Long', hint: '+Rp150.000, +15 minutes' },
            { value: 'c', label: 'Extra long', hint: 'Not offered here', disabled: true },
          ]}
        />
        <Choices
          layout="chips"
          label="Day"
          value={choice}
          onValue={setChoice}
          options={[
            { value: 'a', label: 'Fri, 25 Dec' },
            { value: 'b', label: 'Sat, 26 Dec' },
            { value: 'c', label: 'Sun, 27 Dec', disabled: true },
          ]}
        />
        <TimeChoices label="Start time" starts={[1_798_160_400, 1_798_161_300, 1_798_162_200]} zone="Asia/Jakarta" value={1_798_161_300} onValue={noop} />
        <Checkbox label="Gloss" hint="+Rp120.000" />
        <Checkbox label="Terms accepted" defaultChecked />
        <Checkbox label="Unavailable" disabled />
        <Switch label="Online booking" hint="Clients can book by themselves." defaultChecked />
        <Switch label="Walk-ins" />
        <Switch label="Unavailable" disabled />
      </Part>
      <Part id="status" title="Status">
        <Line>
          <Badge>Neutral</Badge>
          <Badge tone="strong">Strong</Badge>
          <Badge tone="success">Success</Badge>
          <Badge tone="attention">Attention</Badge>
          <Badge tone="destructive">Destructive</Badge>
        </Line>
        <Line>
          {(['held', 'confirmed', 'arrived', 'in_service', 'completed', 'cancelled', 'no_show'] as const).map((s) => (
            <StateBadge key={s} state={s} deposit={false} />
          ))}
        </Line>
        <Note title="Costs counted">Materials, commission and payment fees.</Note>
        <Note tone="success">The visit was moved.</Note>
        <Note tone="attention" action={<Button variant="outline">Open</Button>}>
          3 visits need a new time.
        </Note>
        <Failed error={new ApiFailure(404, 'not_found', '')} onRetry={noop} />
        <Empty title="No visits on this day" action={<Button>New visit</Button>}>
          New bookings appear here.
        </Empty>
        <Loading rows={2} />
      </Part>
      <Part id="content" title="Content">
        <Tabs
          label="Example"
          value={tab}
          onValue={setTab}
          tabs={[
            { value: 'one', label: 'Work' },
            { value: 'two', label: 'Private notes' },
            { value: 'three', label: 'Photos' },
          ]}
        >
          <TabPanel value={tab}>Panel {tab}</TabPanel>
        </Tabs>
        <Card>
          <h3 className="mb-2">Summary</h3>
          <Facts
            items={[
              { key: 'a', label: 'Client', value: LONG },
              { key: 'b', label: 'Total', value: <span className="tabular">Rp2.400.000</span> },
            ]}
          />
        </Card>
        <Table
          caption="Hours"
          head={[
            { key: 'n', label: 'Name' },
            { key: 'h', label: 'Hours', align: 'right' },
            { key: 'r', label: 'Sales', align: 'right' },
          ]}
        >
          {['Mira', LONG].map((n, i) => (
            <tr key={n}>
              <th scope="row">{n}</th>
              <td className="tabular text-right">{i ? '168' : '7,5'}</td>
              <td className="tabular text-right">Rp{i ? '12.111.000' : '980.000'}</td>
            </tr>
          ))}
        </Table>
        <Line>
          <Button variant="outline" onClick={() => setOpen('sheet')}>
            Open a sheet
          </Button>
          <Button variant="destructive" onClick={() => setOpen('confirm')}>
            Open a question
          </Button>
        </Line>
      </Part>
      <Sheet open={open === 'sheet'} onOpenChange={() => setOpen(null)} title="Close hours" description="Nobody can book this time." footer={<Button>Close these hours</Button>}>
        <Field label="Reason">
          <Input />
        </Field>
      </Sheet>
      <Confirm
        open={open === 'confirm'}
        onOpenChange={() => setOpen(null)}
        title="Cancel this visit?"
        body="The client gets a message."
        action="Cancel visit"
        onConfirm={() => setOpen(null)}
      />
    </main>
  );
}

await loadLocale(locale);
const root = document.getElementById('root');
if (root)
  createRoot(root).render(
    <I18nProvider>
      <Gallery />
    </I18nProvider>,
  );
