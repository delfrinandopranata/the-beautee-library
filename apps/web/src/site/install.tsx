import { useEffect, useState } from 'react';
import { Button, Sheet } from '@/components/ui';
import { useI18n } from '@/lib/i18n';

interface InstallEvent extends Event {
  prompt(): Promise<unknown>;
}

/** Installing is optional. Browsers without a prompt get short instructions instead. */
export function Install() {
  const { t } = useI18n();
  const [offer, setOffer] = useState<InstallEvent | null>(null);
  const [open, setOpen] = useState(false);
  const [installed, setInstalled] = useState(() => matchMedia('(display-mode: standalone)').matches);
  useEffect(() => {
    const keep = (e: Event) => {
      e.preventDefault();
      setOffer(e as InstallEvent);
    };
    const done = () => setInstalled(true);
    addEventListener('beforeinstallprompt', keep);
    addEventListener('appinstalled', done);
    return () => {
      removeEventListener('beforeinstallprompt', keep);
      removeEventListener('appinstalled', done);
    };
  }, []);
  if (installed) return null;
  return (
    <>
      <Button variant="link" className="min-h-11 text-muted-foreground" onClick={() => (offer ? void offer.prompt().then(() => setOffer(null)) : setOpen(true))}>
        {t('site.install')}
      </Button>
      <Sheet open={open} onOpenChange={setOpen} side="center" title={t('site.install')}>
        <p>{t('site.install_hint')}</p>
      </Sheet>
    </>
  );
}
