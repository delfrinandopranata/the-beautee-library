// Runs before first paint so a chosen appearance does not flash.
(() => {
  let choice = null;
  try {
    choice = localStorage.getItem('tbl.theme');
  } catch {}
  const dark = choice === 'dark' || (choice !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  let locale = navigator.language.toLowerCase().startsWith('en') ? 'en' : 'id';
  try {
    const saved = localStorage.getItem('tbl.locale');
    if (saved === 'en' || saved === 'id') locale = saved;
  } catch {}
  document.documentElement.lang = locale;
  // The team's screens have their own frame, so the guest's header must not flash there.
  if (!/^\/(team|setup)\b/.test(location.pathname)) document.documentElement.dataset.first = location.pathname === '/' ? 'home' : 'site';
  const early = (rel, set) => document.head.append(Object.assign(document.createElement('link'), { rel, ...set }));
  const texts = document.currentScript.dataset[locale];
  if (texts) early('modulepreload', { href: texts });
  // The large picture of the first page, in the sizes that page asks for.
  if (location.pathname === '/')
    early(
      'preload',
      matchMedia('(min-width: 1024px)').matches
        ? { as: 'image', href: '/media/salon-portrait.webp', fetchPriority: 'high' }
        : { as: 'image', imageSrcset: '/media/salon-640.webp 640w, /media/salon-1024.webp 1024w', imageSizes: '100vw', fetchPriority: 'high' },
    );
})();
