import type { Page } from '@playwright/test';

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
