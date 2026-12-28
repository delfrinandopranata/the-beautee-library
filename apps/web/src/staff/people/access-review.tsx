import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { FormSheet } from '@/components/form-sheet';
import { Badge, Button, Choices, Field, Loaded, Note, Sheet, Textarea } from '@/components/ui';
import { ApiFailure, get } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { useBranch, useSession } from '@/lib/session';
import { useAction } from '@/lib/use-action';
import { List, Row, Section } from '../stock/parts.tsx';
import { type Grant, Roles } from './parts.tsx';

type Decision = 'keep' | 'change' | 'end';
interface Account {
  id: string;
  name: string;
  grants: Grant[];
  onTeam: boolean;
  self: boolean;
  unused: boolean;
  seenAt: number | null;
}
interface Past {
  id: string;
  at: number;
  by: string;
  note: string;
  accounts: { id: string; name: string; grants: Grant[]; decision: Decision }[];
}
interface Review {
  stamp: string;
  accounts: Account[];
  unused: { id: string; name: string }[];
  unplaced: { id: string; name: string; branchIds: string[] }[];
  reviews: Past[];
}

const LABEL = { keep: 'people.review_keep', change: 'people.review_change', end: 'people.review_end' } as const;

/** Accounts worth a second look, the reviews done so far, and a new one. */
export function AccessReview() {
  const { t, date, time } = useI18n();
  const { timeZone } = useBranch();
  const { session } = useSession();
  const [open, setOpen] = useState<Review | null>(null);
  const [past, setPast] = useState<Past | null>(null);
  const query = useQuery({ queryKey: ['access', 'review'], queryFn: () => get<Review>('/v1/access/review') });
  const outlet = (id: string) => session?.branches.find((b) => b.id === id)?.name ?? '';
  const count = (r: Past, what: Decision) => r.accounts.filter((a) => a.decision === what).length;
  return (
    <>
      <Loaded query={query}>
        {(d) => (
          <>
            {d.unused.length > 0 && (
              <Note tone="attention" className="mb-6" title={t('people.unused', { n: d.unused.length })}>
                {t('people.unused_hint', { names: d.unused.map((u) => u.name).join(', ') })}
              </Note>
            )}
            {d.unplaced.length > 0 && (
              <Note className="mb-6" title={t('people.unplaced', { n: d.unplaced.length })}>
                {t('people.unplaced_hint', { names: d.unplaced.map((u) => t('people.unplaced_one', { name: u.name, outlets: u.branchIds.map(outlet).join(', ') })).join(', ') })}
              </Note>
            )}
            <Section title={t('people.review')} hint={t(d.reviews.length ? 'people.review_hint' : 'people.review_none')}>
              {d.reviews.length > 0 && (
                <List label={t('people.review')}>
                  {d.reviews.map((r) => (
                    <Row
                      key={r.id}
                      title={t('people.review_by', { date: date(r.at, timeZone), time: time(r.at, timeZone), name: r.by })}
                      detail={t('people.review_sum', { n: r.accounts.length, keep: count(r, 'keep'), change: count(r, 'change'), end: count(r, 'end') })}
                      end={
                        <Button variant="outline" aria-label={t('people.review_open_of', { date: date(r.at, timeZone), time: time(r.at, timeZone) })} onClick={() => setPast(r)}>
                          {t('people.review_open')}
                        </Button>
                      }
                    />
                  ))}
                </List>
              )}
              <Button variant="outline" className="mt-4" onClick={() => setOpen(d)}>
                {t('people.review_start')}
              </Button>
            </Section>
          </>
        )}
      </Loaded>
      {open && <ReviewForm review={open} onReview={setOpen} onClose={() => setOpen(null)} />}
      {past && (
        <Sheet
          open
          onOpenChange={() => setPast(null)}
          title={t('people.review_done')}
          description={t('people.review_by', { date: date(past.at, timeZone), time: time(past.at, timeZone), name: past.by })}
        >
          {past.note && <p className="break-words">{past.note}</p>}
          <List label={t('people.accounts')}>
            {past.accounts.map((a) => (
              <Row
                key={a.id}
                title={a.name}
                detail={<Roles grants={a.grants} />}
                end={<Badge tone={a.decision === 'keep' ? undefined : 'attention'}>{t(LABEL[a.decision])}</Badge>}
              />
            ))}
          </List>
          {/* Inside the scrolling part, so a long list can be read with the keyboard. */}
          <Button variant="outline" onClick={() => setPast(null)}>
            {t('common.close')}
          </Button>
        </Sheet>
      )}
    </>
  );
}

/** Everything a decision was based on. */
const basis = (a: Account) => JSON.stringify([a.onTeam, a.grants.map((g) => `${g.role}@${g.branchId ?? ''}`).sort()]);

/** The accounts stay as they were when this opened. If any changes meanwhile, saving is refused and only those are asked again. */
function ReviewForm({ review: r, onReview, onClose }: { review: Review; onReview(r: Review): void; onClose(): void }) {
  const { t, date, time } = useI18n();
  const { timeZone } = useBranch();
  const queries = useQueryClient();
  const [made, setMade] = useState<Record<string, Decision>>({});
  const [note, setNote] = useState('');
  const save = useAction({ refresh: [['access'], ['team']], success: 'people.review_saved', onDone: onClose });
  const names = (what: Decision) => r.accounts.filter((a) => made[a.id] === what).map((a) => a.name);
  const left = r.accounts.filter((a) => !made[a.id]);
  const ending = names('end');
  const changing = names('change');
  const submit = () =>
    save.runAsync({ path: '/v1/access/reviews', body: { stamp: r.stamp, note: note.trim(), accounts: r.accounts.map((a) => ({ id: a.id, decision: made[a.id] })) } }).catch((e) => {
      if (!(e instanceof ApiFailure && e.code === 'review_changed')) return;
      // The current list takes the place of the older one. A decision stays where nothing about the account has changed.
      return queries.fetchQuery({ queryKey: ['access', 'review'], queryFn: () => get<Review>('/v1/access/review'), staleTime: 0 }).then(
        (now) => {
          const before = new Map(r.accounts.map((a) => [a.id, basis(a)]));
          setMade((m) => Object.fromEntries(now.accounts.flatMap((a) => (m[a.id] && before.get(a.id) === basis(a) ? [[a.id, m[a.id] as Decision]] : []))));
          onReview(now);
        },
        () => undefined,
      );
    });
  return (
    <FormSheet
      title={t('people.review')}
      description={t('people.review_lead')}
      action={ending.length ? t('people.review_save_end', { n: ending.length }) : t('people.review_save')}
      busy={save.busy}
      onClose={onClose}
      onSave={submit}
    >
      <ul className="border-t border-border">
        {r.accounts.map((a) => (
          <li key={a.id} className="grid gap-2 border-b border-border py-4">
            <div>
              <p className="break-words font-bold">{a.name}</p>
              <p className="text-sm text-muted-foreground">
                <Roles grants={a.grants} />
              </p>
              <p className="text-sm text-muted-foreground">
                {[
                  a.seenAt ? t('people.device_seen', { date: date(a.seenAt, timeZone), time: time(a.seenAt, timeZone) }) : t('people.never_seen'),
                  a.unused && t('people.review_unused'),
                  !a.onTeam && t('people.review_off_team'),
                ]
                  .filter(Boolean)
                  .join('. ')}
              </p>
            </div>
            <Choices
              layout="chips"
              label={t('people.review_for', { name: a.name })}
              value={made[a.id] ?? null}
              needed={!made[a.id] && t('common.wrong.choose')}
              onValue={(v) => setMade((m) => ({ ...m, [a.id]: v }))}
              // People on the team list leave through their last day, and nobody closes their own account.
              options={(a.onTeam || a.self ? (['keep', 'change'] as const) : (['keep', 'change', 'end'] as const)).map((v) => ({ value: v, label: t(LABEL[v]) }))}
            />
          </li>
        ))}
      </ul>
      {left.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p>{t('people.review_left', { n: left.length })}</p>
          <Button variant="outline" onClick={() => setMade((m) => ({ ...Object.fromEntries(left.map((a) => [a.id, 'keep' as const])), ...m }))}>
            {t('people.review_rest')}
          </Button>
        </div>
      )}
      <Field label={t('people.review_note')} optional>
        <Textarea maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
      </Field>
      {changing.length > 0 && <Note live>{t('people.review_changing', { names: changing.join(', ') })}</Note>}
      {ending.length > 0 && (
        <Note tone="attention" live>
          {t('people.review_ending', { names: ending.join(', ') })}
        </Note>
      )}
    </FormSheet>
  );
}
