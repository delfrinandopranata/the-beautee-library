import { Printer } from 'lucide-react';
import { type ReactNode, useLayoutEffect, useRef, useState } from 'react';
import { Button, Choices } from '@/components/ui';
import { useI18n } from '@/lib/i18n';
import { recall, remember } from '@/lib/store';

export type Width = '58' | '80';

/** Paper in one colour, as wide as the roll. The same element is what the printer gets. */
export function Paper({ width, children }: { width: Width; children: ReactNode }) {
  const paper = useRef<HTMLElement>(null);
  const [length, setLength] = useState(200);
  // A roll has no fixed length and CSS has no "auto" for one side, so the page is cut to the measured content.
  useLayoutEffect(() => {
    const el = paper.current;
    if (!el) return;
    const measure = () => el.offsetHeight > 0 && setLength(Math.ceil((el.offsetHeight * 25.4) / 96) + 4);
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  return (
    <div className="flex justify-center rounded-xl bg-secondary p-4 print:block print:bg-white print:p-0">
      <style>{`@media print { @page { size: ${width}mm ${length}mm; margin: 0 } html, body { width: ${width}mm } main { padding: 0 !important; margin: 0 !important; max-width: none !important } }`}</style>
      <article
        ref={paper}
        style={{ width: `${width}mm` }}
        className={`receipt max-w-full bg-white font-sans leading-snug text-black print:shadow-none ${width === '58' ? 'px-[3mm] py-[4mm] text-[11px]' : 'px-[5mm] py-[5mm] text-[13px]'}`}
      >
        {children}
      </article>
    </div>
  );
}

export function PrintButton() {
  const { t } = useI18n();
  return (
    <Button onClick={() => print()}>
      <Printer aria-hidden /> {t('pos.print')}
    </Button>
  );
}

/** Roll width, remembered on this device, and the print button. */
export function usePaper() {
  const { t } = useI18n();
  const [width, set] = useState<Width>(() => (recall('paper') === '58' ? '58' : '80'));
  const setWidth = (w: Width) => {
    remember('paper', w);
    set(w);
  };
  const controls = (
    <div className="no-print mb-6 flex flex-wrap items-center gap-3">
      <Choices
        layout="chips"
        label={t('pos.paper')}
        value={width}
        onValue={setWidth}
        options={[
          { value: '58', label: '58 mm' },
          { value: '80', label: '80 mm' },
        ]}
      />
      <PrintButton />
    </div>
  );
  return { width, controls };
}

export function PaperRow({ label, value, strong, large }: { label: ReactNode; value: ReactNode; strong?: boolean; large?: boolean }) {
  return (
    <div className={`flex justify-between gap-3 ${strong ? 'font-bold' : ''} ${large ? 'my-1 text-[1.25em]' : ''}`}>
      <dt className="min-w-0">{label}</dt>
      <dd className="shrink-0 tabular-nums">{value}</dd>
    </div>
  );
}
export const PaperRule = () => <hr className="my-2 border-0 border-t border-dashed border-black" />;
