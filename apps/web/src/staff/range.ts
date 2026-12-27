import { useSearchParams } from 'react-router';
import { dateOr } from '@/lib/dates';

export interface Range {
  from: string;
  to: string;
}

/** Two dates that stand in the address, so they are still there after a look at another page. `start` gives the first day for a last day. */
export function useRange(end: string, start: (end: string) => string): [Range, (r: Range) => void] {
  const [params, setParams] = useSearchParams();
  const to = dateOr(params.get('to'), end);
  const from = dateOr(params.get('from'), start(to));
  const set = (r: Range) =>
    setParams(
      (now) => {
        now.set('from', r.from);
        now.set('to', r.to);
        return now;
      },
      { replace: true, preventScrollReset: true },
    );
  // An address that was edited can hold them the wrong way round.
  return [{ from: from > to ? to : from, to }, set];
}
