import { useQuery } from '@tanstack/react-query';
import { KeyRound } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { PageHeader } from '@/components/chrome';
import { Badge, Button, Choices, Confirm, Empty, Field, Input, Loaded, Note, Select, Sheet, Textarea } from '@/components/ui';
import { get } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { useBranch, useSession } from '@/lib/session';
import { useCareAction, workKey } from './data.ts';
import { Line, Lines, Section } from './parts.tsx';

interface Grant {
  id: string;
  userId: string;
  person: string;
  clientId: string;
  client: string;
  purpose: string;
  expiresAt: number;
  revokedAt: number | null;
  grantedBy: string | null;
}
interface Grants {
  asOf: number;
  me: string;
  grants: Grant[];
  people: { id: string; name: string }[];
}
const HOURS = ['2', '8', '24', '72', '168'] as const;

export default function GrantsPage() {
  const { t } = useI18n();
  const { can } = useSession();
  const b = useBranch();
  const [adding, setAdding] = useState(false);
  const q = useQuery({ queryKey: [...workKey(b.id), 'grants'], queryFn: () => get<Grants>(`/v1/branches/${b.id}/care/grants`) });
  const manage = can('care.grant');
  return (
    <>
      <PageHeader
        title={t('care.grant.title')}
        description={t('care.grant.lead')}
        actions={
          manage && (
            <Button onClick={() => setAdding(true)}>
              <KeyRound aria-hidden /> {t('care.grant.add')}
            </Button>
          )
        }
      />
      <Loaded query={q}>{(d) => <List d={d} manage={manage} />}</Loaded>
      {adding && q.data && <Add people={q.data.people} onClose={() => setAdding(false)} />}
    </>
  );
}

function List({ d, manage }: { d: Grants; manage: boolean }) {
  const { t } = useI18n();
  const live = d.grants.filter((g) => g.revokedAt === null && g.expiresAt > d.asOf);
  const past = d.grants.filter((g) => !live.includes(g));
  return (
    <div className="grid gap-10">
      {live.length === 0 ? (
        <Empty title={t('care.grant.empty')}>{t(manage ? 'care.grant.empty_hint' : 'care.grant.empty_mine')}</Empty>
      ) : (
        <Lines label={t('care.grant.title')}>
          {live.map((g) => (
            <Row key={g.id} g={g} me={d.me} manage={manage} live />
          ))}
        </Lines>
      )}
      {past.length > 0 && (
        <Section title={t('care.grant.past')}>
          <Lines label={t('care.grant.past')}>
            {past.map((g) => (
              <Row key={g.id} g={g} me={d.me} manage={manage} />
            ))}
          </Lines>
        </Section>
      )}
    </div>
  );
}

function Row({ g, me, manage, live }: { g: Grant; me: string; manage: boolean; live?: boolean }) {
  const { t, date, time } = useI18n();
  const b = useBranch();
  const [asking, setAsking] = useState(false);
  const act = useCareAction({ success: 'care.grant.ended', onDone: () => setAsking(false) });
  const end = g.revokedAt ?? g.expiresAt;
  return (
    <Line
      title={t('care.grant.line', { person: g.person, client: g.client })}
      detail={
        <>
          <p>{g.purpose}</p>
          <p className="text-sm">{t('care.grant.by', { name: g.grantedBy ?? '' })}</p>
        </>
      }
      end={
        <>
          <Badge tone={live ? 'attention' : 'neutral'}>
            {t(live ? 'care.grant.until' : 'care.grant.until_past', { time: `${date(end, b.timeZone, 'short')} ${time(end, b.timeZone)}` })}
          </Badge>
          {live && g.userId === me && (
            <Button asChild>
              <Link to={`/team/care/clients/${g.clientId}`}>
                {t('care.grant.open')}
                <span className="sr-only">: {g.client}</span>
              </Link>
            </Button>
          )}
          {live && (manage || g.userId === me) && (
            <Button variant="outline" onClick={() => setAsking(true)}>
              {t('care.grant.end')}
              <span className="sr-only">: {g.person}</span>
            </Button>
          )}
        </>
      }
    >
      <Confirm
        open={asking}
        onOpenChange={setAsking}
        title={t('care.grant.end_title')}
        body={t('care.grant.end_hint', { person: g.person, client: g.client })}
        action={t('care.grant.end')}
        busy={act.busy}
        onConfirm={() => act.run({ path: `/v1/branches/${b.id}/care/grants/${g.id}/revoke` })}
      />
    </Line>
  );
}

function Add({ people, onClose }: { people: Grants['people']; onClose(): void }) {
  const { t } = useI18n();
  const b = useBranch();
  const [userId, setUser] = useState('');
  const [code, setCode] = useState('');
  const [purpose, setPurpose] = useState('');
  const [hours, setHours] = useState<(typeof HOURS)[number]>('24');
  const act = useCareAction({ success: 'care.grant.done', onDone: onClose });
  return (
    <Sheet
      open
      onOpenChange={onClose}
      title={t('care.grant.add')}
      footer={
        <Button
          busy={act.busy}
          disabled={!userId || code.trim().length < 4 || !purpose.trim()}
          onClick={() => act.run({ path: `/v1/branches/${b.id}/care/grants`, body: { userId, visitCode: code.trim(), purpose: purpose.trim(), hours: Number(hours) } })}
        >
          {t('care.grant.confirm')}
        </Button>
      }
    >
      <div className="grid gap-5">
        <Note>{t('care.grant.add_hint')}</Note>
        <Field label={t('care.grant.person')}>
          <Select value={userId} onChange={(e) => setUser(e.target.value)}>
            <option value="">{t('care.choose')}</option>
            {people.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('care.visit_code')} hint={t('care.grant.code_hint')}>
          <Input
            autoComplete="off"
            autoCapitalize="characters"
            maxLength={12}
            className="tabular max-w-48 uppercase"
            value={code}
            onChange={(e) => setCode(e.target.value.toUpperCase())}
          />
        </Field>
        <Field label={t('care.grant.purpose')} hint={t('care.grant.purpose_hint')}>
          <Textarea maxLength={300} value={purpose} onChange={(e) => setPurpose(e.target.value)} />
        </Field>
        <div className="grid gap-2">
          <p className="font-bold">{t('care.grant.hours')}</p>
          <Choices<(typeof HOURS)[number]>
            layout="chips"
            label={t('care.grant.hours')}
            value={hours}
            onValue={setHours}
            options={HOURS.map((h) => ({ value: h, label: Number(h) < 48 ? t('care.hours', { n: Number(h) }) : t('care.days', { n: Number(h) / 24 }) }))}
          />
        </div>
      </div>
    </Sheet>
  );
}
