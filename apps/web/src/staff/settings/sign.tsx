import { Copy, Download, Printer } from 'lucide-react';
import { useState } from 'react';
import { createPortal } from 'react-dom';
import { Qr, qrPicture } from '@/components/merchant-qr.tsx';
import { Button, Note } from '@/components/ui';
import { copyText, saveFile } from '@/lib/device';
import { translate, useBothLanguages, useI18n } from '@/lib/i18n';
import { Section } from '../stock/parts.tsx';
import type { Outlet } from './data.ts';

/** What hangs in the salon. Guests of both languages read it, so it never follows the language of whoever prints it. */
function SignFace({ url, name }: { url: string; name: string }) {
  const { t } = useI18n();
  return (
    <>
      <p className="font-serif text-[1.5em] font-bold leading-tight">The Beautee Library</p>
      <p className="break-words">{name}</p>
      <Qr payload={url} label={t('settings.sign_code')} className="my-[1em] w-[14em]" />
      <p lang="id" className="font-serif text-[1.75em] font-bold leading-tight">
        {translate('id', 'settings.sign_scan')}
      </p>
      <p lang="en" className="mt-[0.25em]">
        {translate('en', 'settings.sign_scan')}
      </p>
      <p className="mt-[1em] text-[0.8em] [overflow-wrap:anywhere]">{url.replace(/^https?:\/\//, '')}</p>
    </>
  );
}

/** The booking page of this outlet as a code: to print, to post, or to send. */
export function Sign({ outlet: o }: { outlet: Outlet }) {
  const { t } = useI18n();
  const ready = useBothLanguages();
  const [said, setSaid] = useState<'copied' | 'copy_failed' | 'saved' | 'save_failed' | null>(null);
  const url = `${location.origin}/book?branch=${encodeURIComponent(o.slug)}`;
  const copy = async () => setSaid((await copyText(url)) ? 'copied' : 'copy_failed');
  const save = async () => {
    const picture = await qrPicture(url).catch(() => null);
    setSaid(picture && saveFile(`${o.slug}-qr.png`, picture) ? 'saved' : 'save_failed');
  };
  if (!ready) return null;
  return (
    <Section title={t('settings.sign')} hint={t('settings.sign_hint')}>
      {(o.settings.status !== 'open' || !o.features.online_booking) && (
        <Note tone="attention" className="mb-4 max-w-prose">
          {t(o.settings.status !== 'open' ? 'settings.sign_not_open' : 'settings.sign_not_online')}
        </Note>
      )}
      <div className="flex max-w-md flex-col items-center rounded-xl border border-border bg-white px-4 py-8 text-center text-black">
        <SignFace url={url} name={o.settings.name} />
      </div>
      <div className="mt-4 flex flex-wrap gap-2">
        <Button onClick={() => print()}>
          <Printer aria-hidden /> {t('pos.print')}
        </Button>
        <Button variant="outline" onClick={save}>
          <Download aria-hidden /> {t('settings.sign_save')}
        </Button>
        <Button variant="outline" onClick={copy}>
          <Copy aria-hidden /> {t('settings.sign_copy')}
        </Button>
      </div>
      <p role="status" className="mt-3 empty:hidden">
        {said && t(`settings.sign_${said}`)}
      </p>
      {createPortal(
        <div data-sign-paper aria-hidden className="hidden text-black">
          <style>
            {
              '@media print { @page { size: A4; margin: 15mm } body > :not([data-sign-paper]) { display: none !important } body > [data-sign-paper] { display: flex; flex-direction: column; align-items: center; justify-content: center; height: 250mm; font-size: 9mm; text-align: center } }'
            }
          </style>
          <SignFace url={url} name={o.settings.name} />
        </div>,
        document.body,
      )}
    </Section>
  );
}
