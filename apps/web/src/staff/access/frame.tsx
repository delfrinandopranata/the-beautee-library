import type { ReactNode } from 'react';
import { PageHeader, Preferences, StatusStrip, Wordmark } from '@/components/chrome';

export function AccessFrame({ title, description, children }: { title: string; description?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col">
      <StatusStrip />
      <header className="mx-auto flex w-full max-w-lg items-center justify-between px-5 pb-4 pt-[max(1rem,env(safe-area-inset-top))]">
        <a href="/" className="flex min-h-11 items-center">
          <Wordmark />
        </a>
        <Preferences />
      </header>
      <main id="main" className="mx-auto w-full max-w-lg flex-1 px-5 pb-16 pt-6">
        <PageHeader title={title} description={description} />
        {children}
      </main>
    </div>
  );
}
