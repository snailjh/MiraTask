// The colors chosen, before anything has loaded; who has not chosen has the brand's, dark (settings.ts).
const theme = localStorage.getItem('mira.theme') ?? 'dark';
document.documentElement.dataset.theme =
  theme === 'auto' ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : theme;
document.documentElement.dataset.palette = localStorage.getItem('mira.palette') ?? 'brand';
