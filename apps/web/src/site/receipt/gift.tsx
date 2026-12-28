import { useQuery } from '@tanstack/react-query';
import { type FormEvent, useLayoutEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { PageHeader } from '@/components/chrome';
import { Spread } from '@/components/page';
import { Button, Failed, Field, Input, Note } from '@/components/ui';
import { ApiFailure } from '@/lib/api';
import { giftBalance } from '@/lib/gift';
import { useI18n } from '@/lib/i18n';

/** What is left on a gift card, for whoever holds it. The card carries a code to scan that leads here (/gift#…). */
export default function GiftPage() {
  const { t, money, date } = useI18n();
  const { hash, pathname } = useLocation();
  const navigate = useNavigate();
  const [code, setCode] = useState('');
  const [asked, setAsked] = useState('');
  const given = /^#([\w-]{8,40})$/.exec(hash)?.[1];
  // The code works like cash, so it does not stay in the address or the history.
  useLayoutEffect(() => {
    if (!given) return;
    setCode(given);
    setAsked(given);
    navigate(pathname, { replace: true });
  }, [given, navigate, pathname]);
  const q = useQuery({ ...giftBalance(asked), enabled: asked !== '' });
  const unknown = q.error instanceof ApiFailure && q.error.code === 'credit_unknown';
  const g = q.isFetching || asked !== code.trim() ? undefined : q.data;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (asked === code.trim()) void q.refetch();
    else setAsked(code.trim());
  };
  return (
    <Spread>
      <PageHeader title={t('fin.gift_title')} description={t('fin.gift_lead')} />
      <div className="max-w-md">
        <form onSubmit={submit} className="grid gap-5">
          <Field label={t('pos.gift_code')} hint={t('pos.gift_code_hint')} error={unknown && asked === code.trim() ? t('error.credit_unknown') : undefined}>
            <Input
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              className="font-mono"
              required
              maxLength={40}
              value={code}
              onChange={(e) => setCode(e.target.value)}
            />
          </Field>
          <Button type="submit" size="lg" busy={q.isFetching}>
            {t('fin.gift_see')}
          </Button>
        </form>
        {q.error && !unknown && !q.isFetching && (
          <div className="mt-6">
            <Failed error={q.error} />
          </div>
        )}
        <div role="status" className="mt-8">
          {g && (
            <>
              <h2>{t('fin.gift_left')}</h2>
              <p className="tabular font-display text-4xl font-bold">{money(g.balance)}</p>
              <p className="mt-1">{t('pos.gift_at', { branch: g.branch })}</p>
              {g.expiresAt && <p>{t('fin.valid_until', { date: date(g.expiresAt, g.timeZone, 'medium') })}</p>}
              {g.usable ? g.balance > 0 && <p className="mt-3 text-muted-foreground">{t('fin.gift_how')}</p> : <Note className="mt-3">{t('fin.gift_blocked')}</Note>}
            </>
          )}
        </div>
      </div>
    </Spread>
  );
}
