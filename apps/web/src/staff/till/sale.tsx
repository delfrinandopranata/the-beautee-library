import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useParams } from 'react-router';
import { Loaded } from '@/components/ui';
import { get } from '@/lib/api';
import { useBranch } from '@/lib/session';
import { type Sale, saleKey } from './data.ts';
import { DraftPage } from './draft.tsx';
import { type GiftCode, GiftCodes } from './gift-codes.tsx';
import { IssuedPage } from './issued.tsx';

/** One sale from cart to receipt. */
export default function SalePage() {
  const { saleId = '' } = useParams();
  const { id } = useBranch();
  const [gifts, setGifts] = useState<GiftCode[]>([]);
  const query = useQuery({ queryKey: saleKey(id, saleId), queryFn: () => get<Sale>(`/v1/branches/${id}/sales/${saleId}`) });
  const show = (g: GiftCode[] | undefined) => g?.length && setGifts(g);
  return (
    <>
      <Loaded query={query}>{(s) => (s.state === 'draft' ? <DraftPage sale={s} onGifts={show} /> : <IssuedPage sale={s} onGifts={show} />)}</Loaded>
      <GiftCodes codes={gifts} onClose={() => setGifts([])} />
    </>
  );
}
