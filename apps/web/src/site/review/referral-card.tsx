import { useQuery } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { Button, Field, Input } from '@/components/ui';
import { get } from '@/lib/api';
import { copyText } from '@/lib/device';
import { useI18n } from '@/lib/i18n';
import { useAction } from '@/lib/use-action';

interface Referral {
  enabled: boolean;
  reward: number;
  minSale: number;
  code: string | null;
  canShare: boolean;
  canEnter: boolean;
  entered: 'pending' | 'rewarded' | 'rejected' | null;
  friends: number;
}

/** Bring a friend: a code to pass on after a first visit, or a friend's code to enter before one. */
export function ReferralCard({ visitId }: { visitId: string }) {
  const { t, money } = useI18n();
  const [code, setCode] = useState('');
  const [copied, setCopied] = useState<boolean | null>(null);
  const path = `/v1/visits/${encodeURIComponent(visitId)}/referral`;
  const key = ['my-referral', visitId];
  const q = useQuery({ queryKey: key, queryFn: () => get<Referral>(path), retry: false });
  const make = useAction({ refresh: [key], success: null });
  const enter = useAction({ refresh: [key], success: 'crm.friend_code_saved' });
  const r = q.data;
  if (!r?.enabled || (!r.canShare && !r.canEnter && r.entered !== 'pending')) return null;
  const reward = money(r.reward);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    enter.run({ path, body: { code: code.trim().toUpperCase() } });
  };
  return (
    <section className="mt-2">
      <h2>{t(r.canShare ? 'crm.friend_share' : 'crm.friend_enter')}</h2>
      {r.canShare && (
        <>
          <p className="mb-3 max-w-prose">{r.minSale ? t('crm.friend_share_min', { reward, min: money(r.minSale) }) : t('crm.friend_share_hint', { reward })}</p>
          {r.code ? (
            <div className="flex flex-wrap items-center gap-3">
              <span className="tabular select-all rounded-lg border border-dashed border-input bg-card px-4 py-2 text-xl font-bold tracking-widest">{r.code}</span>
              <Button variant="outline" onClick={async () => setCopied(await copyText(r.code ?? ''))}>
                {t(copied ? 'crm.code_copied' : 'crm.code_copy')}
              </Button>
              <p role="status" className={copied === false ? 'basis-full' : 'sr-only'}>
                {copied === null ? '' : t(copied ? 'crm.code_copied' : 'crm.code_copy_failed')}
              </p>
              {r.friends > 0 && <p className="basis-full text-muted-foreground">{t('crm.friends_so_far', { n: r.friends })}</p>}
            </div>
          ) : (
            <Button variant="outline" busy={make.busy} onClick={() => make.run({ path: `${path}/code` })}>
              {t('crm.friend_code_make')}
            </Button>
          )}
        </>
      )}
      {!r.canShare && r.entered === 'pending' && <p>{t('crm.friend_waiting')}</p>}
      {!r.canShare && r.canEnter && (
        <form onSubmit={submit} className="mt-2 flex flex-wrap items-end gap-3">
          <Field label={t('crm.friend_code')} hint={t('crm.friend_enter_hint')} className="basis-72">
            <Input
              required
              minLength={6}
              maxLength={12}
              autoComplete="off"
              autoCapitalize="characters"
              className="uppercase"
              value={code}
              onChange={(e) => setCode(e.target.value)}
            />
          </Field>
          <Button type="submit" variant="outline" busy={enter.busy}>
            {t('crm.friend_code_save')}
          </Button>
        </form>
      )}
    </section>
  );
}
