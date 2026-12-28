// Runs before first paint so a chosen appearance does not flash.
(() => {
  // Someone who works here opens the installed app in the workspace, not on the page for guests.
  try {
    if (location.pathname === '/' && location.search === '?source=app' && localStorage.getItem('tbl.opens') === 'team') history.replaceState(null, '', '/team');
  } catch {}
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
  const guest = !/^\/(team|setup)\b/.test(location.pathname);
  if (guest) document.documentElement.dataset.first = location.pathname === '/' ? 'home' : 'site';
  const early = (rel, set) => document.head.append(Object.assign(document.createElement('link'), { rel, ...set }));
  // The mark is the first thing a guest sees, so it does not wait behind the app.
  if (guest) early('preload', { as: 'image', href: `/brand/wordmark${dark ? '-light' : ''}.svg`, fetchPriority: 'high' });
  const { [locale]: texts, pages } = document.currentScript.dataset;
  if (texts) early('modulepreload', { href: texts });
  // The files of the page being opened, which the app would only ask for once it runs.
  const files = pages && JSON.parse(pages)[location.pathname.slice(1).replace(/^([^/]+\/)[^/]+$/, '$1')];
  if (typeof files === 'string') for (const f of files.split(' ')) early('modulepreload', { href: `/assets/${f}`, fetchPriority: 'low' });
  // The large picture of the first page, in the sizes that page asks for.
  if (location.pathname === '/')
    early(
      'preload',
      matchMedia('(min-width: 1024px)').matches
        ? { as: 'image', href: '/media/salon-portrait.webp', fetchPriority: 'high' }
        : { as: 'image', imageSrcset: '/media/salon-640.webp 640w, /media/salon-1024.webp 1024w', imageSizes: '100vw', fetchPriority: 'high' },
    );
})();
