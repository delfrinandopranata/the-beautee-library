import { financeErrors } from './finance/errors.ts';
import { ledger } from './finance/office.ts';

export const finance = { id: { ...financeErrors.id, ...ledger.id }, en: { ...financeErrors.en, ...ledger.en } };
