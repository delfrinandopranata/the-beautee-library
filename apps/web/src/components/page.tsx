import { type ReactNode, useEffect } from 'react';
import { Failed, Loading } from '@/components/ui';
import { PageHeader } from './chrome.tsx';

/**
 * A page whose heading comes from its data. The tab is named while it loads, and a failure still has
 * a heading and a way back, so it is announced like every other page.
 */
export function LoadedPage<D>({
  query,
  title,
  back,
  rows,
  children,
}: {
  query: { data: D | undefined; error: unknown; isPending: boolean; refetch(): unknown };
  title: string;
  back?: ReactNode;
  rows?: number;
  children(data: D): ReactNode;
}) {
  const waiting = query.data === undefined;
  useEffect(() => {
    if (waiting) document.title = `${title} | The Beautee Library`;
  }, [waiting, title]);
  if (query.data !== undefined) return <>{children(query.data)}</>;
  if (query.error)
    return (
      <>
        <PageHeader title={title} back={back} />
        <Failed error={query.error} onRetry={() => query.refetch()} />
      </>
    );
  return <Loading {...(rows ? { rows } : {})} />;
}

/** The page exists but what it was about does not. */
export function Missing({ title, children, back, action }: { title: string; children?: ReactNode; back?: ReactNode; action?: ReactNode }) {
  return (
    <>
      <PageHeader title={title} description={children} back={back} />
      {action}
    </>
  );
}
