/** Small preferences only. Nothing about a client, visit or payment is ever written to device storage. */
export function remember(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(`tbl.${key}`);
    else localStorage.setItem(`tbl.${key}`, value);
  } catch {
    // Private browsing can refuse storage. Preferences then last for this page only.
  }
}

export function recall(key: string): string | null {
  try {
    return localStorage.getItem(`tbl.${key}`);
  } catch {
    return null;
  }
}
