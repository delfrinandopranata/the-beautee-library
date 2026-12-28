import { QrCode, ScanBarcode } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Button, Note, Sheet } from '@/components/ui';
import { cn } from '@/lib/cn';
import { useI18n } from '@/lib/i18n';

/** Not in every browser, and not yet in TypeScript's own list. */
interface Detector {
  detect(source: HTMLVideoElement): Promise<{ rawValue: string }[]>;
}
interface DetectorClass {
  new (options: { formats: string[] }): Detector;
  getSupportedFormats(): Promise<string[]>;
}
/** What is printed on packs. A QR code there leads to a website, not to a product. */
const CODES = { pack: ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'itf'], qr: ['qr_code'] };
type What = keyof typeof CODES;
const WORDS = {
  pack: { how: 'stock.scan_how', denied: 'stock.scan_denied', missing: 'stock.scan_missing' },
  qr: { how: 'stock.scan_qr_how', denied: 'stock.scan_qr_denied', missing: 'stock.scan_qr_missing' },
} as const;

const detectorClass = () => (globalThis as { BarcodeDetector?: DetectorClass }).BarcodeDetector;
let formats: Promise<string[]> | null = null;
/** The kinds of code this device can read, or none. The device reads them itself, so no picture is stored or sent. */
function readable(): Promise<string[]> {
  formats ??= (async () => {
    const found = detectorClass();
    if (!found || !navigator.mediaDevices?.getUserMedia) return [];
    return await found.getSupportedFormats();
  })().catch(() => []);
  return formats;
}

/** Read a barcode, or a QR code, with the camera of a phone. Where the browser can't, there is no button and typing or a scanner still works. */
export function ScanButton({ onCode, what = 'pack', className }: { onCode(code: string): void; what?: What; className?: string }) {
  const { t } = useI18n();
  const [kinds, setKinds] = useState<string[]>([]);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    let here = true;
    readable().then((all) => here && setKinds(all.filter((f) => CODES[what].includes(f))));
    return () => {
      here = false;
    };
  }, [what]);
  if (kinds.length === 0) return null;
  return (
    <>
      <Button variant="outline" className={className} onClick={() => setOpen(true)}>
        {what === 'qr' ? <QrCode aria-hidden /> : <ScanBarcode aria-hidden />} {t('stock.scan')}
      </Button>
      {open && (
        <Scanner
          kinds={kinds}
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

function Scanner({ kinds, what, onCode, onClose }: { kinds: string[]; what: What; onCode(code: string): void; onClose(): void }) {
  const { t } = useI18n();
  const video = useRef<HTMLVideoElement>(null);
  const [problem, setProblem] = useState<'denied' | 'missing' | null>(null);
  const found = useRef(onCode);
  useEffect(() => {
    found.current = onCode;
  });
  useEffect(() => {
    let stream: MediaStream | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let over = false;
    const stop = () => {
      over = true;
      clearTimeout(timer);
      for (const track of stream?.getTracks() ?? []) track.stop();
    };
    const start = async () => {
      const Found = detectorClass();
      if (!Found) return;
      const detector = new Found({ formats: kinds });
      stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: 'environment', width: { ideal: 1280 } } });
      const picture = video.current;
      if (over || !picture) return stop();
      picture.srcObject = stream;
      await picture.play();
      let last = '';
      const look = async () => {
        // A frame that can't be read is followed by the next one.
        const [hit] = await detector.detect(picture).catch(() => []);
        if (over) return;
        const code = hit?.rawValue.trim() ?? '';
        // Not every kind of barcode can check itself, so the same code has to be read twice in a row.
        if (code && code === last) {
          stop();
          navigator.vibrate?.(60);
          found.current(code);
          return;
        }
        last = code;
        timer = setTimeout(look, 150);
      };
      await look();
    };
    start().catch((e: unknown) => {
      if (over) return;
      stop();
      setProblem(e instanceof DOMException && e.name === 'NotAllowedError' ? 'denied' : 'missing');
    });
    return stop;
  }, [kinds]);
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
