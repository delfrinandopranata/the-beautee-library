import { cva, type VariantProps } from 'class-variance-authority';
import { LoaderCircle } from 'lucide-react';
import { Slot } from 'radix-ui';
import type { ComponentProps } from 'react';
import { cn } from '@/lib/cn';

const buttonVariants = cva(
  'inline-flex min-h-11 max-w-full shrink-0 items-center justify-center gap-2 rounded-lg px-4 py-2 text-base font-bold transition-colors select-none disabled:opacity-55 aria-busy:cursor-progress [&_svg]:size-5 [&_svg]:shrink-0 [&_svg]:pointer-events-none',
  {
    variants: {
      variant: {
        default: 'bg-primary forced-colors:border-2 text-primary-foreground hover:bg-primary/90',
        secondary: 'bg-secondary forced-colors:border text-secondary-foreground hover:bg-accent',
        outline: 'border border-input bg-card text-foreground hover:bg-secondary',
        ghost: 'text-foreground hover:bg-secondary',
        destructive: 'bg-destructive forced-colors:border-2 text-destructive-foreground hover:bg-destructive/90',
        link: 'px-0 text-primary underline underline-offset-4',
      },
      size: { default: '', lg: 'min-h-13 px-6 text-lg', icon: 'size-11 p-0', wide: 'w-full' },
    },
    defaultVariants: { variant: 'default', size: 'default' },
  },
);

export function Button({
  className,
  variant,
  size,
  asChild,
  busy,
  children,
  disabled,
  type = 'button',
  ...props
}: ComponentProps<'button'> & VariantProps<typeof buttonVariants> & { asChild?: boolean; busy?: boolean }) {
  const classes = cn(buttonVariants({ variant, size }), className);
  if (asChild)
    return (
      <Slot.Root className={classes} {...props}>
        {children}
      </Slot.Root>
    );
  return (
    <button type={type} className={classes} disabled={disabled || busy} aria-busy={busy || undefined} {...props}>
      {busy && <LoaderCircle className="animate-spin" aria-hidden />}
      {children}
    </button>
  );
}
export { buttonVariants };
