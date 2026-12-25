import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';
import { PageHeader } from '@/components/chrome';
import { Badge, Button, Choices, Empty, Loaded, Note, Sheet } from '@/components/ui';
import { get } from '@/lib/api';
import { type Bilingual, useI18n } from '@/lib/i18n';
import { useBranch } from '@/lib/session';
import { useAction } from '@/lib/use-action';
import { List, Row } from '../stock/parts.tsx';

interface Visit {
  id: string;
  code: string;
  state: string;
  starts: number;
  ends: number;
  version: number;
  client: string | null;
  reason: 'closure' | 'leave' | 'skill' | 'staff_ended' | 'maintenance' | 'overrun' | 'roster';
  staffId: string;
  staff: string;
  titles: Bilingual[];
}

export default function Reassign() {
  const { t, pick, date, time } = useI18n();
  const branch = useBranch();
  const [open, setOpen] = useState<Visit | null>(null);
  const query = useQuery({ queryKey: ['reassign', branch.id], queryFn: () => get<{ visits: Visit[] }>(`/v1/branches/${branch.id}/reassign`) });
  return (
    <>
      <PageHeader title={t('people.reassign')} description={t('people.reassign_hint')} />
      <Loaded query={query}>
        {({ visits }) =>
          visits.length === 0 ? (
            <Empty title={t('people.reassign_none')}>{t('people.reassign_none_hint')}</Empty>
          ) : (
            <List label={t('people.reassign')}>
              {visits.map((v) => (
                <Row
                  key={`${v.id}${v.staffId}`}
                  title={t('people.at_time', { date: date(v.starts, branch.timeZone), time: time(v.starts, branch.timeZone) })}
                  detail={
                    <>
                      <span className="block text-foreground">
                        {v.client ?? t('people.guest')}, {v.titles.map(pick).join(', ')}
                      </span>
                      {t('people.was_with', { name: v.staff, code: v.code })}
                    </>
                  }
                  end={
                    <>
                      <Badge tone="attention">{t(`people.why.${v.reason}`)}</Badge>
                      <Button variant="outline" asChild>
                        <Link to={`/team/calendar?visit=${v.id}`}>{t('people.open_visit')}</Link>
                      </Button>
                      {v.state === 'confirmed' && <Button onClick={() => setOpen(v)}>{t('people.choose_person')}</Button>}
                    </>
                  }
                />
              ))}
            </List>
          )
        }
      </Loaded>
      {open && <Choose v={open} onClose={() => setOpen(null)} />}
    </>
  );
}

function Choose({ v, onClose }: { v: Visit; onClose(): void }) {
  const { t, date, time } = useI18n();
  const branch = useBranch();
  const [to, setTo] = useState<string | null>(null);
  const path = `/v1/branches/${branch.id}/reassign/${v.id}/${v.staffId}`;
  const query = useQuery({ queryKey: ['reassign', branch.id, v.id, v.staffId], queryFn: () => get<{ people: { id: string; name: string }[] }>(path) });
  const save = useAction({ refresh: [['reassign']], success: 'people.reassigned', onDone: onClose });
  return (
    <Sheet
      open
      onOpenChange={onClose}
      title={t('people.choose_person')}
      description={t('people.at_time', { date: date(v.starts, branch.timeZone, 'full'), time: time(v.starts, branch.timeZone) })}
      footer={
        <Button busy={save.busy} disabled={!to} onClick={() => save.run({ path, body: { toStaffId: to, version: v.version } })}>
          {t('people.give_visit')}
        </Button>
      }
    >
      <Loaded query={query} rows={2}>
        {({ people }) =>
          people.length === 0 ? (
            <Note
              tone="attention"
              title={t('people.nobody_free')}
              action={
                <Button variant="outline" asChild>
                  <Link to={`/team/calendar?visit=${v.id}`}>{t('people.open_visit')}</Link>
                </Button>
              }
            >
              {t('people.nobody_free_hint')}
            </Note>
          ) : (
            <>
              <p className="mb-3 text-muted-foreground">{t('people.free_people')}</p>
              <Choices label={t('people.choose_person')} value={to} onValue={setTo} options={people.map((p) => ({ value: p.id, label: p.name }))} />
              <p className="mt-4 text-muted-foreground">{t('people.client_is_told')}</p>
            </>
          )
        }
      </Loaded>
    </Sheet>
  );
}
