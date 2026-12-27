import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useParams } from 'react-router';
import { LoadedPage } from '@/components/page';
import { get } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { useBranch } from '@/lib/session';
import { BackLink } from '../stock/parts.tsx';
import { type Sale, saleKey } from './data.ts';
import { DraftPage } from './draft.tsx';
import { type GiftCode, GiftCodes } from './gift-codes.tsx';
import { IssuedPage } from './issued.tsx';

/** One sale from cart to receipt. */
export default function SalePage() {
  const { saleId = '' } = useParams();
  const { t } = useI18n();
  const { id } = useBranch();
  const [gifts, setGifts] = useState<GiftCode[]>([]);
  const query = useQuery({ queryKey: saleKey(id, saleId), queryFn: () => get<Sale>(`/v1/branches/${id}/sales/${saleId}`) });
  const show = (g: GiftCode[] | undefined) => g?.length && setGifts(g);
  return (
    <>
      <LoadedPage query={query} title={t('pos.title')} back={<BackLink to="/team/till">{t('pos.title')}</BackLink>}>
        {(s) => (s.state === 'draft' ? <DraftPage sale={s} onGifts={show} /> : <IssuedPage key={s.id} sale={s} onGifts={show} />)}
      </LoadedPage>
      <GiftCodes codes={gifts} onClose={() => setGifts([])} />
    </>
  );
}
