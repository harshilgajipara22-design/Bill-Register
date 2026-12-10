// Colour theme, kept per browser. CSS variables for each theme live in index.css.
const KEY = 'brp_theme';
export const THEMES = [
  { id: 'emerald', name: 'Emerald', sub: 'Clean white, deep green', meta: '#0E6B4F', swatch: { side: '#FFFFFF', bg: '#F5F7F6', card: '#FFFFFF', a: '#0E6B4F', b: '#D5DDD9' } },
  { id: 'sage', name: 'Sage', sub: 'Warm cream, olive green', meta: '#4E6B37', swatch: { side: '#FBF8F0', bg: '#F6F2E9', card: '#FFFDF8', a: '#4E6B37', b: '#DBD3C0' } },
  { id: 'dark', name: 'Dark', sub: 'Soft dark, easy at night', meta: '#0F1614', swatch: { side: '#131B18', bg: '#0F1614', card: '#17201D', a: '#43C59A', b: '#33423C' } },
];
export const getTheme = () => {
  const t = localStorage.getItem(KEY);
  return THEMES.some((x) => x.id === t) ? t : 'emerald';
};
export const applyTheme = (id) => {
  const t = THEMES.find((x) => x.id === id) || THEMES[0];
  if (t.id === 'emerald') delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = t.id;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', t.meta);
};
export const setTheme = (id) => { localStorage.setItem(KEY, id); applyTheme(id); };
