/** Offer text made in the page as a download. */
export function saveText(name: string, text: string, type: string): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
export const saveJson = (name: string, data: unknown): void => saveText(name, JSON.stringify(data, null, 2), 'application/json');
