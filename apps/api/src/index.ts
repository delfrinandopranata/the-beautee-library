import { buildApp } from './app.ts';
import { runScheduled } from './core/jobs.ts';

const app = buildApp();

export default {
  fetch: app.fetch,
  async scheduled(controller, env, ctx) {
    await runScheduled(env, ctx, Math.floor(controller.scheduledTime / 1000), controller.cron);
  },
} satisfies ExportedHandler<Env>;
