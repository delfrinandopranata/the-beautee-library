import { cva, type VariantProps } from 'class-variance-authority';
import { CircleAlert, CircleCheck, Info, type LucideIcon, TriangleAlert } from 'lucide-react';
import type { ComponentProps, ReactNode } from 'react';
import { cn } from '@/lib/cn';
import { useI18n } from '@/lib/i18n';
import { Button } from './button.tsx';

// One line, unless the person's own text size leaves less room than that. The width counts in their text size.
const badge = cva('inline-flex max-w-full items-center gap-1 rounded-full px-2.5 py-0.5 text-sm font-bold min-[20rem]:whitespace-nowrap [&_svg]:size-3.5 [&_svg]:shrink-0', {
  variants: {
    tone: {
      neutral: 'bg-secondary text-secondary-foreground',
      strong: 'bg-primary text-primary-foreground',
      success: 'bg-success-soft text-success',
      attention: 'bg-attention-soft text-attention',
      destructive: 'bg-destructive-soft text-destructive',
    },
  },
  defaultVariants: { tone: 'neutral' },
});
export type Tone = NonNullable<VariantProps<typeof badge>['tone']>;

export function Badge({ tone, icon: Icon, className, children, ...props }: ComponentProps<'span'> & { tone?: Tone; icon?: LucideIcon }) {
  return (
    <span className={cn(badge({ tone }), className)} {...props}>
      {Icon && <Icon aria-hidden />}
      {children}
    </span>
  );
}

export function Card({ className, ...props }: ComponentProps<'section'>) {
  return <section className={cn('rounded-xl border border-border bg-card p-5 text-card-foreground', className)} {...props} />;
}

const NOTE = {
  info: { icon: Info, box: 'bg-secondary text-secondary-foreground' },
  success: { icon: CircleCheck, box: 'bg-success-soft text-success' },
  attention: { icon: TriangleAlert, box: 'bg-attention-soft text-attention' },
  destructive: { icon: CircleAlert, box: 'bg-destructive-soft text-destructive' },
} as const;

export function Note({
  tone = 'info',
  title,
  children,
  action,
  className,
  live,
}: {
  tone?: keyof typeof NOTE;
  title?: ReactNode;
  children?: ReactNode;
  action?: ReactNode;
  className?: string;
  live?: boolean;
}) {
  const { icon: Icon, box } = NOTE[tone];
  return (
    <div
      role={live ? (tone === 'destructive' ? 'alert' : 'status') : undefined}
      className={cn('flex flex-wrap items-start gap-3 rounded-lg px-4 py-3 forced-colors:border', box, className)}
    >
      <Icon className="mt-0.5 size-5 shrink-0" aria-hidden />
      <div className="min-w-0 flex-1 basis-48">
        {title && <p className="font-bold">{title}</p>}
        {children && <div>{children}</div>}
      </div>
      {action}
    </div>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden className={cn('animate-pulse rounded-md bg-muted', className)} />;
}

export function Loading({ rows = 4 }: { rows?: number }) {
  const { t } = useI18n();
  return (
    <div role="status" className="grid gap-3">
      <span className="sr-only">{t('common.loading')}</span>
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton key={String(i)} className="h-16" />
      ))}
    </div>
  );
}

/** An empty list says what belongs here and how to add the first one. */
export function Empty({ title, children, action }: { title: ReactNode; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="grid justify-items-start gap-2 rounded-xl border border-dashed border-input px-5 py-8">
      <p className="font-serif text-xl font-bold">{title}</p>
      {children && <div className="max-w-prose text-muted-foreground">{children}</div>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

/** `part` names what failed, where the rest of the page works and would look complete without it. */
export function Failed({ error, onRetry, part, className }: { error: unknown; onRetry?: () => void; part?: string; className?: string }) {
  const { t, problem } = useI18n();
  return (
    <Note
      tone="destructive"
      live
      {...(part ? { title: t('common.part_failed', { part }) } : {})}
      {...(className ? { className } : {})}
      action={
        onRetry && (
          <Button variant="outline" onClick={onRetry}>
            {t('common.retry')}
          </Button>
        )
      }
    >
      {problem(error)}
    </Note>
  );
}

/** For a part that is left out when there is nothing to show: a failure must not look like nothing. */
export function PartFailed({ query, part, className }: { query: { data: unknown; error: unknown; refetch(): unknown }; part: string; className?: string }) {
  if (query.data !== undefined || !query.error) return null;
  return <Failed part={part} error={query.error} onRetry={() => query.refetch()} {...(className ? { className } : {})} />;
}

/** Wrap a query: loading, failure and content in one place. */
export function Loaded<D>({
  query,
  rows,
  children,
}: {
  query: { data: D | undefined; error: unknown; isPending: boolean; refetch(): unknown };
  rows?: number;
  children(data: D): ReactNode;
}) {
  if (query.data !== undefined) return <>{children(query.data)}</>;
  if (query.error) return <Failed error={query.error} onRetry={() => query.refetch()} />;
  return <Loading {...(rows ? { rows } : {})} />;
}

/** Wide tables scroll inside their own frame, never the page. */
export function Table({
  caption,
  head,
  children,
  className,
}: {
  caption: string;
  head: { label: ReactNode; align?: 'right'; key: string }[];
  children: ReactNode;
  className?: string;
}) {
  return (
    // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrollable region must be reachable by keyboard
    <section aria-label={caption} tabIndex={0} className={cn('overflow-x-auto rounded-xl border border-border bg-card', className)}>
      <table className="w-full border-collapse text-left [&_td]:px-4 [&_td]:py-3 [&_td]:align-top [&_tbody_tr]:border-t [&_tbody_tr]:border-border [&_th]:px-4 [&_th]:py-3">
        <caption className="sr-only">{caption}</caption>
        <thead className="bg-muted text-sm text-muted-foreground">
          <tr>
            {head.map((h) => (
              <th key={h.key} scope="col" className={h.align === 'right' ? 'text-right' : ''}>
                {h.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </section>
  );
}

export function Facts({ items, className }: { items: { label: ReactNode; value: ReactNode; key: string }[]; className?: string }) {
  return (
    // A long label wraps at its spaces before it squeezes the value into pieces.
    <dl className={cn('grid grid-cols-[fit-content(55%)_1fr] gap-x-5 gap-y-2 max-[17rem]:grid-cols-1 max-[17rem]:gap-y-0 max-[17rem]:[&_dd]:mb-2', className)}>
      {items.map((i) => (
        <div key={i.key} className="contents">
          <dt className="text-muted-foreground">{i.label}</dt>
          <dd className="min-w-0 break-words font-bold">{i.value}</dd>
        </div>
      ))}
    </dl>
  );
}
