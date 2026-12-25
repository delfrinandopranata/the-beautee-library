import { useEffect, useId } from 'react';

/** The places on the page that hold work nobody saved yet. */
const places = new Set<string>();
const heard = new Set<() => void>();

/** Say whether this form holds unsaved work. Whoever leaves the page is then asked first. */
export function useUnsaved(when: boolean) {
  const id = useId();
  useEffect(() => {
    if (!when) return;
    places.add(id);
    for (const tell of heard) tell();
    return () => {
      places.delete(id);
      for (const tell of heard) tell();
    };
  }, [id, when]);
}

export const anyUnsaved = () => places.size > 0;
export const onUnsaved = (tell: () => void) => {
  heard.add(tell);
  return () => void heard.delete(tell);
};
