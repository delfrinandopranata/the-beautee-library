import { AUTH, BASE } from './env.ts';
import { buildSalon } from './salon.ts';

export default async function setup() {
  await buildSalon(BASE, AUTH);
}
