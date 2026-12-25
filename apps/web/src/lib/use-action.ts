import { type QueryKey, useMutation, useQueryClient } from '@tanstack/react-query';
import { useRef } from 'react';
import { toast } from 'sonner';
import { begin, send, unanswered, type Verb } from './api.ts';
import { type MessageKey, useI18n } from './i18n.tsx';

export interface Change {
  method?: Verb;
  path: string;
  body?: unknown;
}

/**
 * Run a change with feedback. Pressing again after a lost connection reuses the key of the same
 * unchanged request, so nothing is charged or booked twice.
 */
export function useAction<T = unknown>(opts: { refresh?: QueryKey[]; success?: MessageKey | null; onDone?: (result: T) => void | Promise<void>; quiet?: boolean } = {}) {
  const queries = useQueryClient();
  const { t, problem } = useI18n();
  const last = useRef<{ print: string; key: string } | null>(null);
  const m = useMutation({
    // Until the lists are fresh and the panel is closed, not only until the answer.
    onMutate: begin,
    onSettled: (_result, _error, _change, end) => end?.(),
    mutationFn: async (c: Change) => {
      const print = JSON.stringify([c.method ?? 'POST', c.path, c.body]);
      if (last.current?.print !== print) last.current = { print, key: crypto.randomUUID() };
      return send<T>(c.method ?? 'POST', c.path, c.body ?? {}, last.current.key);
    },
    onSuccess: async (result) => {
      last.current = null;
      if (opts.success !== null) toast.success(t(opts.success ?? 'common.saved'));
      await Promise.all((opts.refresh ?? []).map((queryKey) => queries.invalidateQueries({ queryKey })));
      await opts.onDone?.(result);
    },
    onError: (e) => {
      // An answered request is finished. Only an unanswered one may be repeated with its key.
      if (!unanswered(e)) last.current = null;
      if (!opts.quiet) toast.error(problem(e));
    },
  });
  return { run: m.mutate, runAsync: m.mutateAsync, busy: m.isPending, error: m.error, reset: m.reset };
}
