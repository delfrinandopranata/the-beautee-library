import { ask } from './api.ts';

export interface GiftBalance {
  balance: number;
  usable: boolean;
  expiresAt: number | null;
  branchId: string;
  branch: string;
  timeZone: string;
}

/** What is left on a gift card. The code works like cash, so it is sent in the request itself and the answer is not kept. */
export const giftBalance = (code: string) => ({
  queryKey: ['gift', code],
  queryFn: () => ask<GiftBalance>('/v1/gift-balance', { code }),
  staleTime: 0,
  gcTime: 0,
  retry: false,
  refetchOnWindowFocus: false,
});
