import { define } from '../define.ts';
import { careClient } from './care/client.ts';
import { careDesk } from './care/desk.ts';
import { careWork } from './care/work.ts';

export const care = define({
  id: { ...careClient.id, ...careWork.id, ...careDesk.id },
  en: { ...careClient.en, ...careWork.en, ...careDesk.en },
});
