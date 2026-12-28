import { useQuery } from '@tanstack/react-query';
import { Download } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { toast } from 'sonner';
import { SmallForm } from '@/components/form-sheet';
import { Badge, Button, Checkbox, Choices, Facts, Field, Loaded, Note, Sheet, Textarea } from '@/components/ui';
import { get } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { saveJson } from '@/lib/save-file';
import { useAction } from '@/lib/use-action';
import { useDay, useOutlet } from '../clients/data.ts';
import type { HOLD_REASONS } from '../clients/profile-forms.tsx';
import type { PrivacyRequest } from './privacy.tsx';

type Blocker = 'visits' | 'bills' | 'refunds' | 'deposits' | 'complaints' | 'holds';
interface Detail extends PrivacyRequest {
  account: boolean;
  effect: { blockers: { kind: Blocker; n: number }[]; remaining: { credit: number; packages: number; memberships: number }; kept: { bills: number; visits: number } } | null;
  holds: { id: string; reason: (typeof HOLD_REASONS)[number]; note: string; at: number }[];
}
const HOW = ['document', 'signed_in', 'call_back'] as const;

export function RequestSheet({ id, onClose }: { id: string; onClose(): void }) {
  const { t } = useI18n();
  const { branch, at } = useOutlet();
  const q = useQuery({ queryKey: ['privacy-request', branch.id, id], queryFn: () => get<Detail>(at(`privacy/requests/${id}`)), staleTime: 0 });
  return (
    <Sheet open wide onOpenChange={(o) => !o && onClose()} title={q.data ? t(`privacy.kind.${q.data.kind}`) : t('privacy.request')}>
      <Loaded query={q}>{(r) => <Body key={r.version} r={r} onClose={onClose} />}</Loaded>
    </Sheet>
  );
}

function Body({ r, onClose }: { r: Detail; onClose(): void }) {
  const { t, problem } = useI18n();
  const { branch, at } = useOutlet();
  const day = useDay();
  const refresh = [
    ['privacy-request', branch.id, r.id],
    ['privacy-requests', branch.id],
    ['client', branch.id, r.clientId],
    ['attention', branch.id],
  ];
  const [how, setHow] = useState<(typeof HOW)[number] | null>(null);
  const [outcome, setOutcome] = useState('');
  const [reason, setReason] = useState('');
  const [declining, setDeclining] = useState(false);
  const [sure, setSure] = useState(false);
  const [forfeits, setForfeits] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const act = useAction({ refresh });
  const end = useAction({ refresh, success: 'privacy.closed', onDone: onClose });
  const base = at(`privacy/requests/${r.id}`);
  const closed = r.state === 'done' || r.state === 'declined';
  const left = r.effect?.remaining;
  const loses = Boolean(left && (left.credit > 0 || left.packages > 0 || left.memberships > 0));
  const download = async () => {
    setDownloading(true);
    try {
      saveJson('client-data.json', await get<unknown>(`${base}/export`));
    } catch (e) {
      toast.error(problem(e));
    } finally {
      setDownloading(false);
    }
  };
  return (
    <div className="grid gap-7">
      <section>
        <Facts
          items={[
            {
              key: 'c',
              label: t('privacy.client'),
              value: (
                <Link className="underline underline-offset-4" to={`/team/clients/${r.clientId}`}>
                  {r.client}
                </Link>
              ),
            },
            { key: 'a', label: t('privacy.asked'), value: day(r.createdAt) },
            { key: 'd', label: t(closed ? 'privacy.closed_on' : 'privacy.due'), value: day(closed ? (r.doneAt ?? r.dueAt) : r.dueAt) },
            ...(r.verifiedAt && r.verifiedHow
              ? [
                  {
                    key: 'v',
                    label: t('privacy.identity'),
                    value: t('privacy.checked_by', { how: t(`privacy.how.${r.verifiedHow}`), name: r.verifier ?? t('crm.someone'), date: day(r.verifiedAt) }),
                  },
                ]
              : []),
            ...(closed ? [] : [{ key: 'h', label: t('privacy.handler'), value: r.assignee ?? t('privacy.nobody_yet') }]),
          ]}
        />
        {r.detail && <blockquote className="mt-4 whitespace-pre-line rounded-lg bg-secondary px-4 py-3 text-secondary-foreground">{r.detail}</blockquote>}
        {!closed && (
          <Button variant="outline" className="mt-4" busy={act.busy} onClick={() => act.run({ path: `${base}/assign`, body: { mine: !r.assigneeId, version: r.version } })}>
            {t(r.assigneeId ? 'privacy.hand_back' : 'privacy.take')}
          </Button>
        )}
      </section>

      {closed && (
        <section>
          <Badge tone={r.state === 'done' ? 'success' : 'neutral'}>{t(`privacy.state.${r.state}`)}</Badge>
          {r.outcome && (
            <p className="mt-2 whitespace-pre-line">{r.outcome === 'taken_back' ? t('privacy.taken_back') : r.outcome === 'merged' ? t('privacy.merged') : r.outcome}</p>
          )}
        </section>
      )}

      {r.holds.length > 0 && (
        <section>
          <h3 className="mb-2">{t('privacy.holds')}</h3>
          <ul className="grid gap-3">
            {r.holds.map((h) => (
              <li key={h.id}>
                <Note
                  tone="attention"
                  title={t(`privacy.hold.${h.reason}`)}
                  action={
                    <Button variant="outline" busy={act.busy} onClick={() => act.run({ path: at(`legal-holds/${h.id}/release`) })}>
                      {t('privacy.hold_end')}
                    </Button>
                  }
                >
                  {h.note} ({day(h.at)})
                </Note>
              </li>
            ))}
          </ul>
        </section>
      )}

      {r.state === 'open' && (
        <section className="grid gap-3">
          <h3>{t('privacy.check_identity')}</h3>
          <p className="text-muted-foreground">{t('privacy.check_identity_hint')}</p>
          <SmallForm className="grid gap-3" onSave={() => act.run({ path: `${base}/verify`, body: { how, version: r.version } })}>
            <Choices
              label={t('privacy.check_identity')}
              value={how}
              onValue={(v) => setHow(v)}
              needed={!how && t('common.wrong.choose')}
              options={HOW.map((x) => ({ value: x, label: t(`privacy.how.${x}`), disabled: x === 'signed_in' && !r.account }))}
            />
            <Button type="submit" className="justify-self-start" busy={act.busy}>
              {t('privacy.identity_ok')}
            </Button>
          </SmallForm>
        </section>
      )}

      {r.kind === 'deletion' && r.effect && !closed && (
        <section className="grid gap-3">
          <h3>{t('privacy.what_happens')}</h3>
          {r.effect.blockers.length > 0 && (
            <Note tone="destructive" title={t('privacy.first_finish')}>
              <ul className="list-disc pl-5">
                {r.effect.blockers.map((b) => (
                  <li key={b.kind}>{t(`privacy.blocker.${b.kind}`, { n: b.n })}</li>
                ))}
              </ul>
            </Note>
          )}
          <p>{t('privacy.erase_explains')}</p>
          <p>{t('privacy.erase_keeps', { bills: r.effect.kept.bills, visits: r.effect.kept.visits })}</p>
          {loses && (
            <Note tone="attention" title={t('privacy.loses')}>
              <Remaining r={r.effect.remaining} />
            </Note>
          )}
        </section>
      )}

      {r.state === 'verified' && (
        <section className="grid gap-4">
          <h3>{t('privacy.finish')}</h3>
          {r.kind === 'access' && (
            <>
              <p className="text-muted-foreground">{t('privacy.export_hint')}</p>
              <Button variant="outline" className="justify-self-start" busy={downloading} onClick={download}>
                <Download aria-hidden /> {t('privacy.export_file')}
              </Button>
            </>
          )}
          {r.kind === 'correction' && <p className="text-muted-foreground">{t('privacy.correct_hint')}</p>}
          <SmallForm className="grid gap-4" onSave={() => end.run({ path: `${base}/complete`, body: { outcome: outcome.trim(), forfeits, version: r.version } })}>
            <Field label={t('privacy.outcome')} hint={t('privacy.outcome_hint')} optional>
              <Textarea maxLength={500} value={outcome} onChange={(e) => setOutcome(e.target.value)} />
            </Field>
            {r.kind === 'deletion' && (
              <div>
                {loses && (
                  <Checkbox label={t('privacy.forfeits')} needed={!forfeits && t('booking.need_terms')} checked={forfeits} onCheckedChange={(on) => setForfeits(on === true)} />
                )}
                <Checkbox
                  label={t('privacy.erase_sure', { name: r.client })}
                  needed={!sure && t('booking.need_terms')}
                  checked={sure}
                  onCheckedChange={(on) => setSure(on === true)}
                />
              </div>
            )}
            <Button
              type="submit"
              className="justify-self-start"
              variant={r.kind === 'deletion' ? 'destructive' : 'default'}
              // What has to be finished first stands above.
              disabled={r.kind === 'deletion' && Boolean(r.effect?.blockers.length)}
              busy={end.busy}
            >
              {t(r.kind === 'deletion' ? 'privacy.erase_do' : 'privacy.mark_done')}
            </Button>
          </SmallForm>
        </section>
      )}

      {!closed && (
        <section className="grid gap-3 border-t border-border pt-5">
          {declining ? (
            <SmallForm className="grid gap-3" onSave={() => end.run({ path: `${base}/decline`, body: { reason: reason.trim(), version: r.version } })}>
              <Field label={t('privacy.decline_why')} hint={t('privacy.decline_hint')} needed={reason.trim().length < 5 && t('common.wrong.short', { n: 5 })}>
                <Textarea maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
              </Field>
              <Button type="submit" variant="outline" className="justify-self-start" busy={end.busy}>
                {t('privacy.decline')}
              </Button>
            </SmallForm>
          ) : (
            <Button variant="ghost" className="justify-self-start" onClick={() => setDeclining(true)}>
              {t('privacy.decline')}
            </Button>
          )}
        </section>
      )}
    </div>
  );
}

function Remaining({ r }: { r: { credit: number; packages: number; memberships: number } }) {
  const { t, money } = useI18n();
  return (
    <ul className="list-disc pl-5">
      {r.credit > 0 && <li>{t('privacy.left_credit', { amount: money(r.credit) })}</li>}
      {r.packages > 0 && <li>{t('privacy.left_packages', { n: r.packages })}</li>}
      {r.memberships > 0 && <li>{t('privacy.left_memberships', { n: r.memberships })}</li>}
    </ul>
  );
}
