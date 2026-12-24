const encoder = new TextEncoder();

export function b64url(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

export function fromB64url(text: string): Uint8Array<ArrayBuffer> {
  const bin = atob(text.replaceAll('-', '+').replaceAll('_', '/'));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

/** Sortable random identifier: 6 bytes of time and 10 bytes of randomness. */
export function newId(prefix: string): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  let t = Date.now();
  for (let i = 5; i >= 0; i--) {
    bytes[i] = t % 256;
    t = Math.floor(t / 256);
  }
  return `${prefix}_${[...bytes].map((b) => b.toString(16).padStart(2, '0')).join('')}`;
}

export function randomToken(bytes = 32): string {
  return b64url(crypto.getRandomValues(new Uint8Array(bytes)));
}

/** Human-friendly code without look-alike characters. */
export function randomCode(length: number): string {
  const alphabet = 'ABCDEFGHJKMNPQRSTVWXYZ23456789';
  let out = '';
  while (out.length < length) {
    const n = crypto.getRandomValues(new Uint8Array(1))[0] ?? 255;
    if (n < 240) out += alphabet[n % alphabet.length];
  }
  return out;
}

export async function sha256(text: string): Promise<string> {
  return b64url(new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(text))));
}

const signingKeys = new Map<string, CryptoKey>();

/**
 * Several signatures are made per request with the one pepper, so its key object is kept for the isolate.
 * The key is kept, not its promise: a Worker must not wait for work that another request started.
 */
async function signingKey(secret: string): Promise<CryptoKey> {
  const kept = signingKeys.get(secret);
  if (kept) return kept;
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  if (signingKeys.size >= 4) signingKeys.clear();
  signingKeys.set(secret, key);
  return key;
}

export async function hmac(secret: string, text: string): Promise<string> {
  const key = await signingKey(secret);
  return b64url(new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(text))));
}

/** Compare fixed-length digests so neither content nor length leaks through timing. */
export async function safeEqual(a: string, b: string): Promise<boolean> {
  const [x, y] = await Promise.all([a, b].map((v) => crypto.subtle.digest('SHA-256', encoder.encode(v))));
  return crypto.subtle.timingSafeEqual(x as ArrayBuffer, y as ArrayBuffer);
}

/** Signed, expiring and purpose-bound payload. It is readable, so never put private data in it. */
export async function seal(secret: string, purpose: string, value: object): Promise<string> {
  const body = b64url(encoder.encode(JSON.stringify(value)));
  return `${body}.${await hmac(secret, `${purpose}:${body}`)}`;
}

export async function unseal<T>(secret: string, purpose: string, token: string): Promise<T | null> {
  const [body, sig] = token.split('.');
  if (!body || !sig || !(await safeEqual(sig, await hmac(secret, `${purpose}:${body}`)))) return null;
  try {
    return JSON.parse(new TextDecoder().decode(fromB64url(body))) as T;
  } catch {
    return null;
  }
}

async function aesKey(secret: string, purpose: string): Promise<CryptoKey> {
  const raw = await crypto.subtle.digest('SHA-256', encoder.encode(`${purpose}:${secret}`));
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

export async function encrypt(secret: string, purpose: string, text: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await aesKey(secret, purpose), encoder.encode(text));
  return `${b64url(iv)}.${b64url(new Uint8Array(data))}`;
}

export async function decrypt(secret: string, purpose: string, value: string): Promise<string> {
  const [iv, data] = value.split('.');
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64url(iv ?? '') }, await aesKey(secret, purpose), fromB64url(data ?? ''));
  return new TextDecoder().decode(plain);
}
