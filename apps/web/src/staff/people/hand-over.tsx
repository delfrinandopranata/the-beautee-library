import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button, Field, Loaded, Note, Select, Sheet } from '@/components/ui';
import { ApiFailure, get } from '@/lib/api';
import { type Bilingual, useI18n } from '@/lib/i18n';
import { useBranch } from '@/lib/session';
import { useAction } from '@/lib/use-action';

interface Handed {
  id: string;
  starts: number;
  ends: number;
  version: number;
  client: string | null;
  titles: Bilingual[];
  people: { id: string; name: string }[];
  proposal: string | null;
}

/** All visits of one person on one day, each with someone proposed. Every visit is still a change of its own. */
export function HandOver({ staffId, name, date, onClose }: { staffId: string; name: string; date: string; onClose(): void }) {
  const { t, pick, time, localDate, problem } = useI18n();
  const branch = useBranch();
  const queries = useQueryClient();
  const [picks, setPicks] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<Record<string, string>>({});
  const query = useQuery({
    queryKey: ['reassign', branch.id, 'day', staffId, date],
    queryFn: () => get<{ visits: Handed[]; more: boolean }>(`/v1/branches/${branch.id}/reassign-day/${staffId}?date=${date}`),
  });
  const give = useAction({ success: null, quiet: true });
  const visits = query.data?.visits ?? [];
  const toOf = (v: Handed) => {
    const chosen = picks[v.id] ?? v.proposal ?? '';
    return v.people.some((p) => p.id === chosen) ? chosen : '';
  };
  const chosen = visits.filter((v) => toOf(v));
  /** Two visits at the same time cannot go to one person. */
  const twice = (v: Handed) => chosen.some((o) => o.id !== v.id && toOf(o) === toOf(v) && o.starts < v.ends && v.starts < o.ends);
  const clash = chosen.some(twice);

  const save = async () => {
    setBusy(true);
    const problems: Record<string, string> = {};
    for (const v of chosen) {
      try {
        await give.runAsync({ path: `/v1/branches/${branch.id}/reassign/${v.id}/${staffId}`, body: { toStaffId: toOf(v), version: v.version } });
      } catch (e) {
        problems[v.id] = e instanceof ApiFailure && e.code === 'slot_unavailable' ? t('people.person_taken') : problem(e);
      }
    }
    const moved = chosen.length - Object.keys(problems).length;
    if (moved) toast.success(t('people.handed_over', { n: moved }));
    await queries.invalidateQueries({ queryKey: ['reassign'] });
    // Nobody is proposed again for a visit that was refused, so the next choice is a person's own.
    setPicks(Object.fromEntries(Object.keys(problems).map((id) => [id, ''])));
    setFailed(problems);
    setBusy(false);
    // What could not be given away stays open, with the reason.
    if (!Object.keys(problems).length) onClose();
  };

  return (
    <Sheet
      open
      onOpenChange={onClose}
      title={t('people.hand_over_of', { name })}
      description={localDate(date, 'full')}
      footer={
        <Button busy={busy} disabled={!chosen.length || clash} onClick={save}>
          {t('people.hand_over_n', { n: chosen.length })}
        </Button>
      }
    >
      <Loaded query={query} rows={3}>
        {({ more }) =>
          visits.length === 0 ? (
            <Note tone="success">{t('people.reassign_none')}</Note>
          ) : (
            <div className="grid gap-5">
              <p className="text-muted-foreground">{t('people.hand_over_hint')}</p>
              {visits.map((v) => (
                <Field
                  key={v.id}
                  label={t('people.hand_over_visit', { time: time(v.starts, branch.timeZone), client: v.client ?? t('people.guest') })}
                  hint={v.people.length ? v.titles.map(pick).join(', ') : `${v.titles.map(pick).join(', ')}. ${t('people.nobody_free')}.`}
                  error={toOf(v) && twice(v) ? t('people.given_twice') : failed[v.id] || undefined}
                >
                  <Select
                    value={toOf(v)}
                    disabled={busy || !v.people.length}
                    onChange={(e) => {
                      setPicks({ ...picks, [v.id]: e.target.value });
                      setFailed({ ...failed, [v.id]: '' });
                    }}
                  >
                    <option value="">{t('people.decide_later')}</option>
                    {v.people.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </Select>
                </Field>
              ))}
              {more && <p className="text-muted-foreground">{t('people.hand_over_more')}</p>}
              <p className="text-muted-foreground">{t('people.client_is_told')}</p>
            </div>
          )
        }
      </Loaded>
    </Sheet>
  );
}
