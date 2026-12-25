import { isLocalDate } from '@tbl/domain';

/** A date from an address, or the fallback. Links get cut off and edited, and a day that does not exist must not break the page. */
export const dateOr = (asked: string | null | undefined, fallback: string): string => (asked && isLocalDate(asked) ? asked : fallback);
