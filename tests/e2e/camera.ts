import { createRequire } from 'node:module';
import type { Page } from '@playwright/test';

// The app draws its QR codes with this, so the tests need nothing of their own.
const qrcode = createRequire(new URL('../../apps/web/package.json', import.meta.url))('qrcode-generator') as (
  type: 0,
  level: 'M',
) => { addData(text: string): void; make(): void; getModuleCount(): number; isDark(y: number, x: number): boolean };

/** A camera that shows this code, or one that may not be used. The test browser has neither. */
export const camera = (page: Page, code: string | null) =>
  page.addInitScript((shown) => {
    const tracks: MediaStreamTrack[] = [];
    Object.assign(window, {
      live: () => tracks.filter((x) => x.readyState === 'live').length,
      BarcodeDetector: class {
        static getSupportedFormats = async () => ['ean_13', 'qr_code'];
        detect = async () => [{ rawValue: shown }];
      },
    });
    navigator.mediaDevices.getUserMedia = async () => {
      if (!shown) throw new DOMException('', 'NotAllowedError');
      const canvas = document.createElement('canvas');
      canvas.getContext('2d')?.fillRect(0, 0, 10, 10);
      const stream = canvas.captureStream(10);
      tracks.push(...stream.getTracks());
      return stream;
    };
  }, code);

/**
 * A phone without a barcode reader of its own, as every iPhone is, with a camera that films a printed code.
 * `rows` are the dark and light squares of the code. One long row makes a barcode.
 */
export const printed = (page: Page, rows: string[]) =>
  page.addInitScript((code) => {
    Object.assign(window, { BarcodeDetector: undefined });
    navigator.mediaDevices.enumerateDevices = async () => [{ kind: 'videoinput', deviceId: '', groupId: '', label: '' } as MediaDeviceInfo];
    navigator.mediaDevices.getUserMedia = async () => {
      const canvas = document.createElement('canvas');
      canvas.width = 640;
      canvas.height = 480;
      const pen = canvas.getContext('2d');
      const draw = () => {
        if (!pen) return;
        pen.fillStyle = '#ddd';
        pen.fillRect(0, 0, 640, 480);
        pen.fillStyle = '#222';
        const wide = Math.floor(400 / (code[0]?.length ?? 1));
        const high = code.length === 1 ? 160 : wide;
        const [left, top] = [(640 - wide * (code[0]?.length ?? 0)) / 2, (480 - high * code.length) / 2];
        code.forEach((row, y) => {
          for (const [i, x] of [...row].entries()) if (x === '1') pen.fillRect(left + i * wide, top + y * high, wide, high);
        });
      };
      draw();
      setInterval(draw, 100);
      return canvas.captureStream(10);
    };
  }, rows);

/** The bars of an EAN-13 number, as they are printed on a pack. */
export function ean13(number: string): string {
  const odd = ['0001101', '0011001', '0010011', '0111101', '0100011', '0110001', '0101111', '0111011', '0110111', '0001011'];
  const sides = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG', 'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL'][Number(number[0])] ?? '';
  const flip = (bits: string) => [...bits].map((b) => (b === '1' ? '0' : '1')).join('');
  const digits = [...number.slice(1)].map((d) => odd[Number(d)] ?? '');
  const left = digits.slice(0, 6).map((bits, i) => (sides[i] === 'L' ? bits : [...flip(bits)].reverse().join('')));
  return `101${left.join('')}01010${digits.slice(6).map(flip).join('')}101`;
}

/** The squares of a QR code. */
export function qr(text: string): string[] {
  const code = qrcode(0, 'M');
  code.addData(text);
  code.make();
  const all = [...Array(code.getModuleCount()).keys()];
  return all.map((y) => all.map((x) => (code.isDark(y, x) ? '1' : '0')).join(''));
}
