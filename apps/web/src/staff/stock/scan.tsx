import { QrCode, ScanBarcode } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Button, Note, Sheet } from '@/components/ui';
import { cn } from '@/lib/cn';
import { useI18n } from '@/lib/i18n';
import { type CodeReader, codeReader, hasCamera, type What } from './code-reader.ts';

const WORDS = {
  pack: { how: 'stock.scan_how', denied: 'stock.scan_denied', missing: 'stock.scan_missing' },
  qr: { how: 'stock.scan_qr_how', denied: 'stock.scan_qr_denied', missing: 'stock.scan_qr_missing' },
} as const;

/** Read a barcode, or a QR code, with the camera of a phone. Without a camera there is no button, and typing or a scanner still works. */
export function ScanButton({ onCode, what = 'pack', className }: { onCode(code: string): void; what?: What; className?: string }) {
  const { t } = useI18n();
  const [able, setAble] = useState(false);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    let here = true;
    hasCamera(what).then((yes) => here && setAble(yes));
    return () => {
      here = false;
    };
  }, [what]);
  if (!able) return null;
  return (
    <>
      <Button variant="outline" className={className} onClick={() => setOpen(true)}>
        {what === 'qr' ? <QrCode aria-hidden /> : <ScanBarcode aria-hidden />} {t('stock.scan')}
      </Button>
      {open && (
        <Scanner
          what={what}
          onClose={() => setOpen(false)}
          onCode={(code) => {
            setOpen(false);
            // The closing panel first gives focus back to the button. What the code leads to may then take it.
            setTimeout(() => onCode(code), 50);
          }}
        />
      )}
    </>
  );
}

function Scanner({ what, onCode, onClose }: { what: What; onCode(code: string): void; onClose(): void }) {
  const { t } = useI18n();
  const video = useRef<HTMLVideoElement>(null);
  const [problem, setProblem] = useState<'denied' | 'missing' | null>(null);
  const found = useRef(onCode);
  useEffect(() => {
    found.current = onCode;
  });
  useEffect(() => {
    let stream: MediaStream | null = null;
    let reader: CodeReader | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let over = false;
    const stop = () => {
      over = true;
      clearTimeout(timer);
      for (const track of stream?.getTracks() ?? []) track.stop();
      reader?.close();
    };
    const lost = (e: unknown) => {
      if (over) return;
      stop();
      setProblem(e instanceof DOMException && e.name === 'NotAllowedError' ? 'denied' : 'missing');
    };
    const start = async () => {
      stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: 'environment', width: { ideal: 1280 } } });
      const picture = video.current;
      if (over || !picture) return stop();
      picture.srcObject = stream;
      await picture.play();
      const eyes = await codeReader(what);
      reader = eyes;
      if (over) return stop();
      let last = '';
      const look = async () => {
        const code = (await eyes.read(picture)).trim();
        if (over) return;
        // Not every kind of barcode can check itself, so the same code has to be read twice in a row.
        if (code && code === last) {
          stop();
          navigator.vibrate?.(60);
          found.current(code);
          return;
        }
        last = code;
        timer = setTimeout(() => look().catch(lost), 150);
      };
      await look();
    };
    start().catch(lost);
    return stop;
  }, [what]);
  return (
    <Sheet open side="center" onOpenChange={onClose} title={t('stock.scan')} description={problem ? undefined : t(WORDS[what].how)}>
      {problem ? (
        <Note tone="attention" live>
          {t(WORDS[what][problem])}
        </Note>
      ) : (
        <div className="relative overflow-hidden rounded-lg bg-black">
          <video ref={video} muted playsInline aria-hidden className="aspect-[4/3] w-full object-cover" />
          <span
            aria-hidden
            className={cn('pointer-events-none absolute rounded-lg border-2 border-white/90', what === 'qr' ? 'inset-x-[25%] inset-y-[16%]' : 'inset-x-[10%] inset-y-[30%]')}
          />
        </div>
      )}
    </Sheet>
  );
}
