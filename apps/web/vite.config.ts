import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';
import { siteKeys } from './site-texts.ts';

const path = (p: string) => fileURLToPath(new URL(p, import.meta.url));

/** Texts per language, split into those guests need and those only the team needs. Nobody downloads the other language. */
function languages(): Plugin {
  const prefix = 'virtual:messages/';
  return {
    name: 'languages',
    resolveId: (id) => (id.startsWith(prefix) ? `\0${id}` : null),
    async load(id) {
      if (!id.startsWith(`\0${prefix}`)) return null;
      const { messages } = await import('@tbl/i18n');
      const [locale, part] = id.slice(prefix.length + 1).split('/');
      const all = Object.entries(messages[locale === 'en' ? 'en' : 'id']);
      const site = siteKeys(
        path('./src'),
        all.map(([k]) => k),
      );
      const own = Object.fromEntries(all.filter(([k]) => site.has(k) === (part === 'site')));
      return `export default JSON.parse(${JSON.stringify(JSON.stringify(own))})`;
    },
    // The language is only known in the browser. theme.js runs first and fetches the right texts next to the app instead of after it.
    transformIndexHtml: {
      order: 'post',
      handler(html, { bundle }) {
        const file = (locale: string) => Object.values(bundle ?? {}).find((c) => c.type === 'chunk' && c.facadeModuleId === `\0${prefix}${locale}/site`)?.fileName;
        const [id, en] = [file('id'), file('en')];
        return id && en ? html.replace('src="/theme.js"', `src="/theme.js" data-id="/${id}" data-en="/${en}"`) : html;
      },
    },
  };
}

/** Addresses of guest pages, and the file that draws each. A name after the slash is any visit, service or person. The first page is part of the app itself. */
const GUEST_PAGES = {
  'services/': 'public/service',
  'people/': 'public/person',
  book: 'book/book',
  privacy: 'privacy/privacy-page',
  'queue/': 'account/board',
  visit: 'account/visit-link',
  visits: 'account/visits',
  'visits/': 'account/visit-own',
  offer: 'account/offer',
  group: 'account/group',
  waitlist: 'account/waitlist',
  account: 'account/account',
};

/** Tell theme.js which files each guest page needs, so they download next to the app instead of after it. */
function guestPages(): Plugin {
  return {
    name: 'guest-pages',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler(html, { bundle = {} }) {
        const pages = Object.entries(GUEST_PAGES).map(([name, file]) => {
          const page = Object.values(bundle).find((c) => c.type === 'chunk' && c.facadeModuleId === path(`./src/site/${file}.tsx`));
          if (!page) throw new Error(`No file was built for the guest page ${file}`);
          const files = new Set<string>();
          const add = (f: string) => {
            const chunk = bundle[f];
            // The app's own files are in the page already.
            if (files.has(f) || html.includes(`/${f}"`) || chunk?.type !== 'chunk') return;
            files.add(f);
            chunk.imports.forEach(add);
          };
          add(page.fileName);
          return [name, [...files].map((f) => f.replace(/^assets\//, '')).join(' ')];
        });
        return html.replace('src="/theme.js"', `src="/theme.js" data-pages='${JSON.stringify(Object.fromEntries(pages))}'`);
      },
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
        if (item.type === 'chunk' && (item.isEntry || /\/src\/site\/public\/|virtual:messages\/\w+\/site/.test(item.facadeModuleId ?? ''))) add(name);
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
  plugins: [react(), tailwindcss(), languages(), guestPages(), serviceWorker()],
  resolve: { alias: { '@': path('./src') } },
  server: { port: 5173, proxy: { '/v1': 'http://127.0.0.1:8787', '/s/': 'http://127.0.0.1:8787' } },
  build: { target: 'es2022', sourcemap: false },
  worker: { format: 'es' },
});
