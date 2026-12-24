import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

const path = (p: string) => fileURLToPath(new URL(p, import.meta.url));

/** One file of texts per language, so nobody downloads the other one. */
function languages(): Plugin {
  const prefix = 'virtual:messages/';
  return {
    name: 'languages',
    resolveId: (id) => (id.startsWith(prefix) ? `\0${id}` : null),
    async load(id) {
      if (!id.startsWith(`\0${prefix}`)) return null;
      const { messages } = await import('@tbl/i18n');
      return `export default JSON.parse(${JSON.stringify(JSON.stringify(messages[id.endsWith('en') ? 'en' : 'id']))})`;
    },
  };
}

/** Write /sw.js with the exact files of this build that the public pages need offline. */
function serviceWorker(): Plugin {
  return {
    name: 'service-worker',
    apply: 'build',
    generateBundle(_, bundle) {
      const files = new Set<string>();
      const add = (name: string) => {
        const chunk = bundle[name];
        if (!chunk || files.has(name)) return;
        files.add(name);
        if (chunk.type === 'chunk') for (const i of chunk.imports) add(i);
      };
      for (const [name, item] of Object.entries(bundle)) {
        if (name.endsWith('.css')) add(name);
        if (item.type === 'chunk' && (item.isEntry || /\/src\/site\/public\/|virtual:messages/.test(item.facadeModuleId ?? ''))) add(name);
      }
      const list = [
        '/',
        ...[...files].map((f) => `/${f}`),
        '/theme.js',
        '/brand/wordmark.svg',
        '/brand/wordmark-light.svg',
        '/fonts/dmsans-400.woff2',
        '/fonts/dmsans-700.woff2',
        '/fonts/cormorant-700.woff2',
        '/media/salon-640.webp',
      ];
      const template = readFileSync(path('./sw.js'), 'utf8');
      const version = createHash('sha256')
        .update(template + list.join())
        .digest('hex')
        .slice(0, 12);
      this.emitFile({ type: 'asset', fileName: 'sw.js', source: template.replace('__VERSION__', version).replace('__FILES__', JSON.stringify(list)) });
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), languages(), serviceWorker()],
  resolve: { alias: { '@': path('./src') } },
  server: { port: 5173, proxy: { '/v1': 'http://127.0.0.1:8787', '/s/': 'http://127.0.0.1:8787' } },
  build: { target: 'es2022', sourcemap: false },
});
