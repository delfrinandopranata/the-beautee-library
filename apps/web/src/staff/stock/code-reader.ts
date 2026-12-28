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
export type What = keyof typeof CODES;

const detectorClass = () => (globalThis as { BarcodeDetector?: DetectorClass }).BarcodeDetector;
let own: Promise<string[]> | null = null;
/** The kinds of code the browser reads by itself, or none. */
const readable = (what: What): Promise<string[]> => {
  own ??= (async () => (await detectorClass()?.getSupportedFormats()) ?? [])().catch(() => []);
  return own.then((all) => all.filter((f) => CODES[what].includes(f)));
};

/** Whether this device has a camera to point at a code. Asking this needs no permission. */
export async function hasCamera(what: What): Promise<boolean> {
  if (!navigator.mediaDevices?.getUserMedia) return false;
  if ((await readable(what)).length > 0) return true;
  const devices = await navigator.mediaDevices.enumerateDevices().catch(() => []);
  return devices.some((d) => d.kind === 'videoinput');
}

export interface CodeReader {
  /** The code in the picture of this moment, or an empty text. */
  read(video: HTMLVideoElement): Promise<string>;
  close(): void;
}

/** The phone itself reads the picture, in the browser or in a worker. It is never stored or sent. */
export async function codeReader(what: What): Promise<CodeReader> {
  const [Found, formats] = [detectorClass(), await readable(what)];
  if (Found && formats.length > 0) {
    const detector = new Found({ formats });
    // A frame that can't be read is followed by the next one.
    return { read: async (video) => (await detector.detect(video).catch(() => []))[0]?.rawValue ?? '', close: () => {} };
  }
  const worker = new Worker(new URL('./scan-worker.ts', import.meta.url), { type: 'module' });
  const canvas = document.createElement('canvas');
  const pen = canvas.getContext('2d', { willReadFrequently: true });
  return {
    read: (video) =>
      new Promise((done, fail) => {
        const size = Math.min(1, 1280 / Math.max(video.videoWidth, video.videoHeight, 1));
        canvas.width = Math.round(video.videoWidth * size);
        canvas.height = Math.round(video.videoHeight * size);
        if (!pen || !canvas.width || !canvas.height) return done('');
        pen.drawImage(video, 0, 0, canvas.width, canvas.height);
        const picture = pen.getImageData(0, 0, canvas.width, canvas.height);
        worker.onmessage = ({ data }: MessageEvent<{ text?: string; failed?: boolean }>) => (data.failed ? fail(new Error('scan')) : done(data.text ?? ''));
        worker.onerror = () => fail(new Error('scan'));
        worker.postMessage({ picture, what }, [picture.data.buffer]);
      }),
    close: () => worker.terminate(),
  };
}
