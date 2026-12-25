import { fileURLToPath } from 'node:url';
import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';

const migrations = await readD1Migrations(fileURLToPath(new URL('../../packages/data/migrations', import.meta.url)));

export default defineConfig({
  plugins: [
    cloudflareTest({
      wrangler: { configPath: './wrangler.jsonc' },
      miniflare: {
        bindings: { TEST_MIGRATIONS: migrations, SESSION_PEPPER: 'test-pepper-test-pepper-test-pepper', SETUP_TOKEN: 'test-setup-token-000000' },
      },
    }),
  ],
  // A busy machine can take more than ten seconds to set up a salon, in a hook as well as in a test.
  test: { setupFiles: ['./test/setup.ts'], testTimeout: 60_000, hookTimeout: 60_000, silent: 'passed-only' },
});
