import { DropdownMenu as M, Tabs as T } from 'radix-ui';
import { type ComponentProps, type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { cn } from '@/lib/cn';

export function Tabs({
  label,
  tabs,
  value,
  onValue,
  children,
}: {
  label: string;
  tabs: { value: string; label: ReactNode }[];
  value: string;
  onValue(v: string): void;
  children: ReactNode;
}) {
  const strip = useRef<HTMLDivElement>(null);
  // On a phone the strip scrolls, so a tab opened from a link is brought into view.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the strip moves when another tab becomes active
  useEffect(() => {
    const list = strip.current;
    const on = list?.querySelector<HTMLElement>('[data-state=active]');
    if (list && on) list.scrollLeft = on.offsetLeft - list.offsetLeft - (list.clientWidth - on.clientWidth) / 2;
  }, [value]);
  const [hidden, setHidden] = useState('');
  // A strip that is cut off fades out on that side, so nobody takes the tabs in view for all of them.
  const look = useCallback(() => {
    const s = strip.current;
    if (s) setHidden(`${s.scrollLeft > 4 ? 'before' : ''} ${s.scrollLeft + s.clientWidth < s.scrollWidth - 4 ? 'after' : ''}`);
  }, []);
  useEffect(() => {
    const s = strip.current;
    if (!s) return;
    const sizes = new ResizeObserver(look);
    for (const e of [s, ...s.children]) sizes.observe(e);
    return () => sizes.disconnect();
  }, [look]);
  return (
    <T.Root value={value} onValueChange={onValue}>
      <T.List
        ref={strip}
        aria-label={label}
        data-hidden={hidden}
        onScroll={look}
        className="mb-5 flex scroll-px-10 gap-1 overflow-x-auto border-b border-border [mask-image:linear-gradient(to_right,transparent,#000_var(--before),#000_calc(100%-var(--after)),transparent)] [--after:0px] [--before:0px] data-[hidden~=after]:[--after:2.5rem] data-[hidden~=before]:[--before:2.5rem]"
      >
        {tabs.map((t) => (
          <T.Trigger
            key={t.value}
            value={t.value}
            className="min-h-11 shrink-0 border-b-3 border-transparent px-4 font-bold text-muted-foreground hover:text-foreground data-[state=active]:border-primary data-[state=active]:text-foreground"
          >
            {t.label}
          </T.Trigger>
        ))}
      </T.List>
      {children}
    </T.Root>
  );
}
/** With `keep`, a panel that was opened once stays behind the others, so half-written words survive a look at another tab. */
export function TabPanel({ keep, className, children, ...props }: ComponentProps<typeof T.Content> & { keep?: boolean }) {
  const [opened, setOpened] = useState(false);
  return (
    <T.Content {...props} {...(keep && opened ? { forceMount: true } : {})} className={cn('data-[state=inactive]:hidden', className)}>
      {keep && <Opened tell={setOpened} />}
      {children}
    </T.Content>
  );
}

function Opened({ tell }: { tell(opened: boolean): void }) {
  useEffect(() => tell(true), [tell]);
  return null;
}

export function Menu({ trigger, children, align = 'end' }: { trigger: ReactNode; children: ReactNode; align?: 'start' | 'end' }) {
  return (
    <M.Root>
      <M.Trigger asChild>{trigger}</M.Trigger>
      <M.Portal>
        <M.Content
          align={align}
          sideOffset={6}
          collisionPadding={8}
          className="z-50 max-h-[70dvh] min-w-52 overflow-y-auto rounded-lg border border-border bg-popover p-1.5 text-popover-foreground shadow-lg"
        >
          {children}
        </M.Content>
      </M.Portal>
    </M.Root>
  );
}
export function MenuItem({ className, ...props }: ComponentProps<typeof M.Item>) {
  return (
    <M.Item
      className={cn(
        'flex min-h-11 cursor-pointer items-center gap-2 rounded-md px-3 py-2 outline-none data-[disabled]:opacity-50 data-[highlighted]:bg-secondary [&_svg]:size-5',
        className,
      )}
      {...props}
    />
  );
}
export const MenuLabel = (props: ComponentProps<typeof M.Label>) => <M.Label className="px-3 py-2 text-sm text-muted-foreground" {...props} />;
export const MenuSeparator = () => <M.Separator data-ink className="my-1 h-px bg-border" />;
export function MenuRadio({ value, onValue, options }: { value: string; onValue(v: string): void; options: { value: string; label: ReactNode }[] }) {
  return (
    <M.RadioGroup value={value} onValueChange={onValue}>
      {options.map((o) => (
        <M.RadioItem
          key={o.value}
          value={o.value}
          className="flex min-h-11 cursor-pointer items-center justify-between gap-3 rounded-md px-3 py-2 outline-none data-[highlighted]:bg-secondary"
        >
          {o.label}
          <M.ItemIndicator aria-hidden>✓</M.ItemIndicator>
        </M.RadioItem>
      ))}
    </M.RadioGroup>
  );
}
