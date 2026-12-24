import { ask } from './api.ts';

const enc = new TextEncoder();

function b64url(bytes: ArrayBuffer): string {
  let s = '';
  for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b);
  return btoa(s).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

/** The password is stretched here and never sent. Only the result travels to the server. */
export async function passwordProof(kind: 'staff' | 'client', handle: string, password: string): Promise<string> {
  const { salt, iterations } = await ask<{ salt: string; iterations: number }>('/v1/auth/prelude', { kind, handle: handle.trim().toLowerCase() });
  return stretch(password, salt, iterations);
}

export async function stretch(password: string, salt: string, iterations: number): Promise<string> {
  const key = await crypto.subtle.importKey('raw', enc.encode(password.normalize('NFKC')), 'PBKDF2', false, ['deriveBits']);
  return b64url(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode(salt), iterations }, key, 256));
}

export function newTotpSecret(): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  return [...crypto.getRandomValues(new Uint8Array(32))].map((b) => alphabet[b % 32]).join('');
}

export function totpUri(secret: string, handle: string, salon: string): string {
  const label = encodeURIComponent(`${salon}:${handle}`);
  return `otpauth://totp/${label}?secret=${secret}&issuer=${encodeURIComponent(salon)}&algorithm=SHA1&digits=6&period=30`;
}

/** Length first, plus a refusal of the most predictable choices. */
export function passwordProblem(password: string, handle: string): 'short' | 'common' | null {
  if (password.length < 10) return 'short';
  const low = password.toLowerCase();
  const name = handle.split('@')[0]?.toLowerCase() ?? '';
  if (/^(.)\1+$/.test(low) || /^(password|qwerty|12345|beautee|salon|rahasia)/.test(low) || (name.length > 3 && low.includes(name))) return 'common';
  return null;
}
