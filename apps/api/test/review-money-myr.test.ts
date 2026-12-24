import { describe, it } from 'vitest';
import { trade } from './review-money-random.ts';

describe('many small sales in ringgit', () => {
  it('leave invoices, payments, prepaid balances, reports and the ledger in agreement, to the sen', () => trade('MYR', 1957, 60), 30_000);
});
