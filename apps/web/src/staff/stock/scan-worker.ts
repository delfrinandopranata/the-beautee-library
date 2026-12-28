import { prepareZXingModule, type ReaderOptions, readBarcodes } from 'zxing-wasm/reader';
import reader from 'zxing-wasm/reader/zxing_reader.wasm?url';

/**
 * Reads codes on phones whose browser can't, such as every iPhone. It is a worker for two reasons: the camera picture stays
 * smooth, and only this file may run WebAssembly (see public/_headers), so the pages keep their strict policy.
 */
prepareZXingModule({ overrides: { locateFile: (file: string, folder: string) => (file.endsWith('.wasm') ? reader : folder + file) } });

const FORMATS: Record<string, NonNullable<ReaderOptions['formats']>> = {
  pack: ['EAN13', 'EAN8', 'UPCA', 'UPCE', 'Code128', 'Code39', 'ITF'],
  qr: ['QRCode'],
};

self.onmessage = async ({ data }: MessageEvent<{ picture: ImageData; what: string }>) => {
  try {
    const [hit] = await readBarcodes(data.picture, { formats: FORMATS[data.what] ?? [], maxNumberOfSymbols: 1 });
    self.postMessage({ text: hit?.text ?? '' });
  } catch {
    self.postMessage({ failed: true });
  }
};
