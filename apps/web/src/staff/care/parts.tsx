import { type ReactNode, useEffect, useState } from 'react';
import { Link } from 'react-router';
import { cn } from '@/lib/cn';

export function Section({ title, hint, action, children }: { title: ReactNode; hint?: ReactNode; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="grid gap-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h2>{title}</h2>
          {hint && <p className="mt-1 max-w-prose text-muted-foreground">{hint}</p>}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

/** A dense list with hairlines. */
export const Lines = ({ label, children, className }: { label?: string; children: ReactNode; className?: string }) => (
  <ul aria-label={label} className={cn('divide-y divide-border overflow-hidden rounded-xl border border-border bg-card', className)}>
    {children}
  </ul>
);

export function Line({ title, detail, end, children }: { title: ReactNode; detail?: ReactNode; end?: ReactNode; children?: ReactNode }) {
  return (
    <li className="grid gap-3 px-4 py-3">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0 flex-1 basis-44">
          <div className="font-bold">{title}</div>
          {detail && <div className="text-muted-foreground">{detail}</div>}
        </div>
        {end && <div className="flex flex-wrap items-center gap-2">{end}</div>}
      </div>
      {children}
    </li>
  );
}

export const Back = ({ to, children }: { to: string; children: ReactNode }) => (
  <Link to={to} className="mb-1 inline-flex min-h-11 items-center underline underline-offset-4">
    {children}
  </Link>
);

/**
 * The time on the server, moving every second. The device clock is only used to count on from the last
 * answer, so a tablet with a wrong clock or a reload shows the same elapsed time.
 */
export function useServerTime(now: number, receivedAt: number): number {
  const [tick, setTick] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setTick(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return now + Math.max(0, Math.floor((tick - receivedAt) / 1000));
}

/** 754 seconds as 12:34, longer times as 1:02:03. */
export function clock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const two = (n: number) => String(n).padStart(2, '0');
  const h = Math.floor(s / 3600);
  return h ? `${h}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}` : `${Math.floor(s / 60)}:${two(s % 60)}`;
}

/** A step's name inside a sentence: "Hands-on" becomes "hands-on", an abbreviation stays as it is. */
export const inText = (name: string) => (/^\p{Lu}\p{Ll}/u.test(name) ? name.charAt(0).toLowerCase() + name.slice(1) : name);
