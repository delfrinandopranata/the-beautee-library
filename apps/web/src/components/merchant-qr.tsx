import qrcode from 'qrcode-generator';
import { useMemo } from 'react';
import { useI18n } from '@/lib/i18n';

/** The dark squares of a code, with the empty margin that scanners need. */
function squares(payload: string): { size: number; dark: [number, number][] } {
  const qr = qrcode(0, 'M');
  qr.addData(payload);
  qr.make();
  const n = qr.getModuleCount();
  const dark: [number, number][] = [];
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (qr.isDark(y, x)) dark.push([x + 4, y + 4]);
  return { size: n + 8, dark };
}

/** Any text as a code to scan, always black on white. */
export function Qr({ payload, label, className }: { payload: string; label: string; className: string }) {
  const { size, d } = useMemo(() => {
    const { size, dark } = squares(payload);
    return { size, d: dark.map(([x, y]) => `M${x} ${y}h1v1h-1z`).join('') };
  }, [payload]);
  return (
    <svg role="img" aria-label={label} viewBox={`0 0 ${size} ${size}`} className={`max-w-full rounded-lg bg-white ${className}`} shapeRendering="crispEdges">
      <path d={d} fill="#000" />
    </svg>
  );
}

/** The salon's own static merchant QR. The app only draws it and never talks to the provider. */
export function MerchantQr({ payload, name }: { payload: string; name: string }) {
  const { t } = useI18n();
  return (
    <figure className="grid justify-items-center gap-2">
      <Qr payload={payload} label={t('pos.qr_label')} className="w-64" />
      {name && <figcaption className="font-bold">{name}</figcaption>}
    </figure>
  );
}

/** The same code as a picture. Someone who pays on the phone that shows it cannot scan it, but payment apps read it from the photos. */
export function qrPicture(payload: string): Promise<Blob | null> {
  const { size, dark } = squares(payload);
  const scale = Math.ceil(800 / size);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size * scale;
  const c = canvas.getContext('2d');
  if (!c) return Promise.resolve(null);
  c.fillStyle = '#fff';
  c.fillRect(0, 0, canvas.width, canvas.height);
  c.fillStyle = '#000';
  for (const [x, y] of dark) c.fillRect(x * scale, y * scale, scale, scale);
  return new Promise((done) => canvas.toBlob(done, 'image/png'));
}
