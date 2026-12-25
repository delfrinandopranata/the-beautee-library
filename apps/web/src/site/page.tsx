import { type ComponentType, lazy, Suspense, useState } from 'react';
import { Spread } from '@/components/page';
import { Loading } from '@/components/ui';

/** Lets the app fetch a page before it draws anything. See openFirst in app.tsx. */
export interface PageHandle {
  open(): Promise<void>;
}

interface Source {
  Later: ComponentType;
  /** Set once the page was fetched before the first drawing. */
  opened: ComponentType | null;
}

/** A page that is here already appears at once: React holds a page back for a moment after a loading sign. */
function Page({ source, long }: { source: Source; long: boolean }) {
  // Chosen once, so a page never starts afresh while someone is using it.
  const [Ready] = useState(() => source.opened);
  if (Ready) return <Ready />;
  return (
    <Suspense
      fallback={
        <Spread className={long ? 'min-h-dvh' : ''}>
          <Loading />
        </Spread>
      }
    >
      <source.Later />
    </Suspense>
  );
}

let pages = 0;

/** A guest page in its own file. A page known to be long starts long, so the footer does not jump away when it arrives. */
export function page(load: () => Promise<{ default: ComponentType }>, long = false) {
  const source: Source = { Later: lazy(load), opened: null };
  const handle: PageHandle = {
    async open() {
      source.opened = (await load()).default;
    },
  };
  // Without a key of its own, the next page would take over the state of the last one and show it again.
  return { element: <Page key={++pages} source={source} long={long} />, handle };
}
