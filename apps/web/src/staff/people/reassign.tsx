import { useQuery } from '@tanstack/react-query';
import { toLocal } from '@tbl/domain';
import { useState } from 'react';
import { Link } from 'react-router';
import { PageHeader } from '@/components/chrome';
import { FormSheet } from '@/components/form-sheet';
import { Badge, Button, Choices, Empty, Loaded, Note } from '@/components/ui';
import { get } from '@/lib/api';
import { type Bilingual, useI18n } from '@/lib/i18n';
import { useBranch } from '@/lib/session';
import { useAction } from '@/lib/use-action';
import { List, Row, Section } from '../stock/parts.tsx';
import { HandOver } from './hand-over.tsx';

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

interface Day {
  staffId: string;
  staff: string;
  date: string;
  count: number;
}

/** People with more than one visit on a day that can be given to someone else. */
function fullDays(visits: readonly Visit[], zone: string): Day[] {
  const days = new Map<string, Day>();
  for (const v of visits) {
    if (v.state !== 'confirmed') continue;
    const { date } = toLocal(v.starts, zone);
    const day = days.get(`${v.staffId}${date}`) ?? { staffId: v.staffId, staff: v.staff, date, count: 0 };
    day.count += 1;
    days.set(`${v.staffId}${date}`, day);
  }
  return [...days.values()].filter((d) => d.count > 1);
}

export default function Reassign() {
  const { t, pick, date, time, localDate } = useI18n();
  const branch = useBranch();
  const [open, setOpen] = useState<Visit | null>(null);
  const [day, setDay] = useState<Day | null>(null);
  const query = useQuery({ queryKey: ['reassign', branch.id], queryFn: () => get<{ visits: Visit[] }>(`/v1/branches/${branch.id}/reassign`) });
  return (
    <>
      <PageHeader title={t('people.reassign')} description={t('people.reassign_hint')} />
      <Loaded query={query}>
        {({ visits }) => {
          const days = fullDays(visits, branch.timeZone);
          return visits.length === 0 ? (
            <Empty title={t('people.reassign_none')}>{t('people.reassign_none_hint')}</Empty>
          ) : (
            <>
              {days.length > 0 && (
                <Section title={t('people.hand_over')}>
                  <List label={t('people.hand_over')}>
                    {days.map((d) => (
                      <Row
                        key={`${d.staffId}${d.date}`}
                        title={d.staff}
                        detail={t('people.hand_over_day', { date: localDate(d.date, 'full'), n: d.count })}
                        end={
                          <Button aria-label={t('people.hand_over_of', { name: d.staff })} onClick={() => setDay(d)}>
                            {t('people.hand_over_open')}
                          </Button>
                        }
                      />
                    ))}
                  </List>
                </Section>
              )}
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
            </>
          );
        }}
      </Loaded>
      {day && <HandOver staffId={day.staffId} name={day.staff} date={day.date} onClose={() => setDay(null)} />}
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
    <FormSheet
      title={t('people.choose_person')}
      description={t('people.at_time', { date: date(v.starts, branch.timeZone, 'full'), time: time(v.starts, branch.timeZone) })}
      action={query.data?.people.length ? t('people.give_visit') : null}
      busy={save.busy}
      onClose={onClose}
      onSave={() => save.run({ path, body: { toStaffId: to, version: v.version } })}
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
              <Choices
                label={t('people.choose_person')}
                value={to}
                onValue={setTo}
                needed={!to && t('common.wrong.choose')}
                options={people.map((p) => ({ value: p.id, label: p.name }))}
              />
              <p className="mt-4 text-muted-foreground">{t('people.client_is_told')}</p>
            </>
          )
        }
      </Loaded>
    </FormSheet>
  );
}
