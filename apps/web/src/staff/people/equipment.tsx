import { useQuery } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { useNavigate } from 'react-router';
import { PageHeader } from '@/components/chrome';
import { Button, Empty, Field, Input, Loaded, Select, Sheet } from '@/components/ui';
import { get } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { useBranch, useSession } from '@/lib/session';
import { useAction } from '@/lib/use-action';
import { LinkRow, List, Section } from '../stock/parts.tsx';
import { FindName, useFind } from './find-name.tsx';
import { type Equipment, UNIT_KINDS, type Unit, type UnitKind, UnitState } from './unit-parts.tsx';

export const equipmentQuery = (branchId: string) => ({ queryKey: ['equipment', branchId], queryFn: () => get<Equipment>(`/v1/branches/${branchId}/equipment`) });

export default function EquipmentPage() {
  const { t } = useI18n();
  const { can } = useSession();
  const branch = useBranch();
  const [adding, setAdding] = useState(false);
  const query = useQuery(equipmentQuery(branch.id));
  const find = useFind('equipment');
  const units = (query.data?.units ?? []).filter((u) => find.fits(u.name));
  const manage = can('equipment.manage');
  return (
    <>
      <PageHeader title={t('ops.equipment')} description={t('ops.equipment_hint')} actions={manage && <Button onClick={() => setAdding(true)}>{t('ops.add_unit')}</Button>} />
      <Loaded query={query}>
        {(d) =>
          d.units.length === 0 ? (
            <Empty title={t('ops.no_units')}>{t('ops.no_units_hint')}</Empty>
          ) : (
            <>
              <FindName find={find} among={d.units.length} shown={units.length} />
              <div className="md:grid md:grid-cols-2 md:items-start md:gap-x-8">
                {UNIT_KINDS.filter((k) => units.some((u) => u.kind === k)).map((k) => (
                  <Section key={k} title={t(`ops.units.${k}`)}>
                    <List>
                      {units
                        .filter((u) => u.kind === k)
                        .map((u) => (
                          <LinkRow key={u.id} to={`/team/equipment/${u.id}`} title={u.name} detail={<Dues u={u} today={d.today} />} end={<UnitState u={u} />} />
                        ))}
                    </List>
                  </Section>
                ))}
              </div>
            </>
          )
        }
      </Loaded>
      {adding && <AddUnit onClose={() => setAdding(false)} />}
    </>
  );
}

function Dues({ u, today }: { u: Unit; today: string }) {
  const { t, localDate } = useI18n();
  if (u.dues.length === 0) return null;
  return u.dues.map((d) => (
    <span key={d.topic} className={d.nextDue <= today ? 'block font-bold text-attention' : 'block'}>
      {t(d.nextDue < today ? 'ops.check_overdue' : d.nextDue === today ? 'ops.check_today' : 'ops.check_due', { topic: t(`ops.topic.${d.topic}`), date: localDate(d.nextDue) })}
    </span>
  ));
}

function AddUnit({ onClose }: { onClose(): void }) {
  const { t } = useI18n();
  const branch = useBranch();
  const go = useNavigate();
  const [kind, setKind] = useState<UnitKind>('chair');
  const [name, setName] = useState('');
  const [capabilities, setCapabilities] = useState('');
  const save = useAction<{ id: string }>({ refresh: [['equipment', branch.id]], onDone: (r) => go(`/team/equipment/${r.id}`) });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.run({ path: `/v1/branches/${branch.id}/units`, body: { kind, name, capabilities: split(capabilities) } });
  };
  return (
    <Sheet
      open
      onOpenChange={onClose}
      title={t('ops.add_unit')}
      description={t('ops.add_unit_hint')}
      footer={
        <Button type="submit" form="unit" busy={save.busy}>
          {t('ops.add_unit')}
        </Button>
      }
    >
      <form id="unit" onSubmit={submit} className="grid gap-5">
        <Field label={t('ops.unit_kind')}>
          <Select value={kind} onChange={(e) => setKind(e.target.value as UnitKind)}>
            {UNIT_KINDS.map((k) => (
              <option key={k} value={k}>
                {t(`ops.unit.${k}`)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('common.name')} hint={t('ops.unit_name_hint')}>
          <Input required maxLength={60} autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label={t('ops.capabilities')} optional hint={t('ops.capabilities_hint')}>
          <Input value={capabilities} onChange={(e) => setCapabilities(e.target.value)} />
        </Field>
      </form>
    </Sheet>
  );
}

export const split = (v: string) =>
  v
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean)
    .slice(0, 12);
