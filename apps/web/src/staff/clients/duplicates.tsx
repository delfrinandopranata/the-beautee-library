import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';
import { PageHeader } from '@/components/chrome';
import { More } from '@/components/page';
import { Badge, Button, Choices, Empty, Field, Input, Loaded, Note, Sheet } from '@/components/ui';
import { get } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { longer, useShown } from '@/lib/shown';
import { useAction } from '@/lib/use-action';
import { BackLink } from '../stock/parts.tsx';
import { useDay, useOutlet } from './data.ts';
import { Moved } from './profile.tsx';

interface Person {
  id: string;
  name: string;
  phone: string;
  email: string;
  account: boolean;
  version: number;
  createdAt: number;
  visits: number;
  last: number | null;
}
interface Pair {
  a: Person;
  b: Person;
  why: ('phone' | 'email')[];
  sameName: boolean;
}

export default function DuplicatesPage() {
  const { t } = useI18n();
  const { branch, at } = useOutlet();
  const [review, setReview] = useState<Pair | null>(null);
  const shown = useShown(40);
  const q = useQuery({ ...longer(['duplicates', branch.id], shown.n), queryFn: () => get<{ items: Pair[]; more: boolean }>(at(`duplicates?shown=${shown.n}`)) });
  const dismiss = useAction({ refresh: [['duplicates', branch.id]], success: 'crm.kept_apart' });
  return (
    <div className="max-w-4xl">
      <BackLink to="/team/clients">{t('crm.back')}</BackLink>
      <PageHeader title={t('crm.duplicates')} description={t('crm.duplicates_hint')} />
      <Loaded query={q}>
        {({ items }) =>
          items.length ? (
            <ul className="grid gap-6">
              {items.map((p) => (
                <li key={`${p.a.id}${p.b.id}`} className="rounded-xl border border-border bg-card">
                  <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-3">
                    {p.why.map((w) => (
                      <Badge key={w}>{t(`crm.same.${w}`)}</Badge>
                    ))}
                    {!p.sameName && <Badge tone="attention">{t('crm.other_name')}</Badge>}
                  </div>
                  <div className="grid sm:grid-cols-2 sm:divide-x sm:divide-border">
                    <PersonFacts p={p.a} />
                    <PersonFacts p={p.b} />
                  </div>
                  <div className="flex flex-wrap gap-2 border-t border-border px-4 py-3">
                    <Button variant="outline" onClick={() => setReview(p)}>
                      {t('crm.review_merge')}
                    </Button>
                    <Button variant="ghost" busy={dismiss.busy} onClick={() => dismiss.run({ path: at('duplicates/dismiss'), body: { a: p.a.id, b: p.b.id } })}>
                      {t('crm.keep_apart')}
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <Empty title={t('crm.no_duplicates')}>{t('crm.no_duplicates_hint')}</Empty>
          )
        }
      </Loaded>
      {q.data && <More more={q.data.more} shown={shown} busy={q.isPlaceholderData} />}
      {review && <Merge pair={review} onClose={() => setReview(null)} />}
    </div>
  );
}

function PersonFacts({ p }: { p: Person }) {
  const { t } = useI18n();
  const day = useDay();
  return (
    <div className="min-w-0 px-4 py-3">
      <Link className="inline-flex min-h-11 items-center text-lg font-bold underline underline-offset-4" to={`/team/clients/${p.id}`}>
        {p.name}
      </Link>
      {p.phone && <p className="tabular">{p.phone}</p>}
      {p.email && <p className="break-all">{p.email}</p>}
      <p className="text-muted-foreground">{p.last ? t('crm.last_visit', { n: p.visits, date: day(p.last) }) : t('crm.bookings', { n: p.visits })}</p>
      <p className="text-muted-foreground">{t(p.account ? 'crm.since_account' : 'crm.since', { date: day(p.createdAt) })}</p>
    </div>
  );
}

interface Preview {
  from: { id: string; version: number };
  into: { id: string; version: number };
  moves: Record<string, number>;
  marketingRefused: boolean;
  blocked: ('merge_two_accounts' | 'merge_two_memberships')[];
}

function Merge({ pair, onClose }: { pair: Pair; onClose(): void }) {
  const { t } = useI18n();
  const { branch, at } = useOutlet();
  // The record with an account, or else the one with more visits, is the likely one to keep.
  const [keep, setKeep] = useState(pair.b.account !== pair.a.account ? (pair.b.account ? pair.b.id : pair.a.id) : pair.b.visits > pair.a.visits ? pair.b.id : pair.a.id);
  const [reason, setReason] = useState('');
  const into = keep === pair.a.id ? pair.a : pair.b;
  const from = keep === pair.a.id ? pair.b : pair.a;
  const q = useQuery({
    queryKey: ['merge-preview', branch.id, from.id, into.id],
    queryFn: () => get<Preview>(at(`merge-preview?from=${from.id}&into=${into.id}`)),
    staleTime: 0,
  });
  const save = useAction({
    refresh: [
      ['duplicates', branch.id],
      ['clients', branch.id],
      ['client', branch.id],
    ],
    success: 'crm.merged',
    onDone: onClose,
  });
  const p = q.data;
  return (
    <Sheet
      open
      onOpenChange={(o) => !o && onClose()}
      title={t('crm.merge_title')}
      description={t('crm.merge_hint')}
      footer={
        <Button
          variant="destructive"
          disabled={!p || p.blocked.length > 0 || !reason.trim()}
          busy={save.busy}
          onClick={() =>
            save.run({ path: at('merges'), body: { from: from.id, into: into.id, fromVersion: p?.from.version, intoVersion: p?.into.version, reason: reason.trim() } })
          }
        >
          {t('crm.merge_do', { name: into.name })}
        </Button>
      }
    >
      <div className="grid gap-5">
        <fieldset>
          <legend className="mb-2 font-bold">{t('crm.merge_keep')}</legend>
          <Choices
            label={t('crm.merge_keep')}
            value={keep}
            onValue={setKeep}
            options={[pair.a, pair.b].map((x) => ({ value: x.id, label: x.name, hint: [x.phone, x.email, t('crm.bookings', { n: x.visits })].filter(Boolean).join(', ') }))}
          />
        </fieldset>
        <Loaded query={q} rows={1}>
          {(d) => (
            <>
              <section>
                <h3 className="mb-1">{t('crm.merge_moves', { name: from.name })}</h3>
                <Moved moved={d.moves} />
                <p className="mt-2 text-muted-foreground">{t('crm.merge_money')}</p>
              </section>
              {d.marketingRefused && <Note>{t('crm.merge_refused')}</Note>}
              {d.blocked.map((b) => (
                <Note key={b} tone="destructive">
                  {t(`error.${b}`)}
                </Note>
              ))}
            </>
          )}
        </Loaded>
        <Field label={t('crm.merge_why')} hint={t('crm.merge_why_hint')}>
          <Input required maxLength={200} autoComplete="off" value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        <Note tone="attention">{t('crm.merge_final')}</Note>
      </div>
    </Sheet>
  );
}
