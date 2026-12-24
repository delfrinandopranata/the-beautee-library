// Runs before first paint so a chosen appearance does not flash.
(() => {
  let choice = null;
  try {
    choice = localStorage.getItem('tbl.theme');
  } catch {}
  const dark = choice === 'dark' || (choice !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  try {
    const locale = localStorage.getItem('tbl.locale');
    if (locale === 'en' || locale === 'id') document.documentElement.lang = locale;
  } catch {}
})();
