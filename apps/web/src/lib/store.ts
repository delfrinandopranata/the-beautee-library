/** Small preferences, and a stock count that is not handed in yet. Nothing about a client, visit or payment is ever written to device storage. */
export function remember(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(`tbl.${key}`);
    else localStorage.setItem(`tbl.${key}`, value);
  } catch {
    // Private browsing can refuse storage. They then last for this page only.
  }
}

export function recall(key: string): string | null {
  try {
    return localStorage.getItem(`tbl.${key}`);
  } catch {
    return null;
  }
}
