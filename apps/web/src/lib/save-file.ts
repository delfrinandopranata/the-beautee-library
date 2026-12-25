import { saveFile } from './device.ts';

/** Offer text made in the page as a download. */
export function saveText(name: string, text: string, type: string): void {
  saveFile(name, new Blob([text], { type }));
}
export const saveJson = (name: string, data: unknown): void => saveText(name, JSON.stringify(data, null, 2), 'application/json');
