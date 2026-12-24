import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Each run gets its own port, database and sessions, so several can run side by side. */
export const PORT = process.env.E2E_PORT ?? '8799';
export const BASE = `http://localhost:${PORT}`;
export const STATE = process.env.E2E_STATE ?? resolve(fileURLToPath(new URL('../../test-results', import.meta.url)), `state-${PORT}`);
export const AUTH = resolve(STATE, 'auth');

export type RoleName = 'owner' | 'manager' | 'desk' | 'practitioner' | 'mira' | 'finance' | 'stock';
export const as = (role: RoleName) => ({ storageState: resolve(AUTH, `${role}.json`) });
export interface Salon {
  base: string;
  branch: string;
  second: string;
  service: Record<'cut' | 'colour' | 'balayage' | 'manicure' | 'brows', string>;
  staff: Record<'rani' | 'mira' | 'sinta', string>;
  unit: Record<string, string>;
}
export const salon = (): Salon => JSON.parse(readFileSync(resolve(AUTH, 'salon.json'), 'utf8'));
export const logins = (): Record<RoleName, { handle: string; password: string; secret: string; recovery: string[] }> =>
  JSON.parse(readFileSync(resolve(AUTH, 'logins.json'), 'utf8'));
/** The component gallery is served by the development server, never by the app itself. */
export const GALLERY_PORT = Number(PORT) + 1000;
export const GALLERY = `http://localhost:${GALLERY_PORT}/gallery/index.html`;
