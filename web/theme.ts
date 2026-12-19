// Appearance is shared by both layouts and kept separate from workspace data.
export const themeKey = 'sorobox.theme';
type Theme = 'dark' | 'light';
let fallback: Theme = 'dark';

const preference = matchMedia('(prefers-color-scheme: dark)');
export function themePreference() {
  const stored = localStorage.getItem(themeKey);
  if (stored === 'system') return 'System';
  return document.documentElement.dataset.theme === 'dark' ? 'Dark' : 'Light';
}
export function setTheme(choice: string) {
  const value = choice.toLowerCase();
  localStorage.setItem(themeKey, value);
  apply(value);
}
preference.onchange = () => {
  if (localStorage.getItem(themeKey) === 'system') apply('system');
};

const logo = document.createElement('img');
logo.className = 'brand-mark';
logo.alt = '';
const favicon = document.querySelector<HTMLLinkElement>('link[rel="icon"]')!;

const toggle = document.createElement('button');
toggle.type = 'button';
toggle.className = 'theme-switch';
toggle.setAttribute('role', 'switch');
toggle.setAttribute('aria-label', 'Dark mode');
toggle.innerHTML = `
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <circle cx="12" cy="12" r="4"/>
    <path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M19 5l-1.5 1.5m-11 11L5 19"/>
  </svg>
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="M20.8 13A9 9 0 0 1 11 3.2 9 9 0 1 0 20.8 13Z"/>
  </svg>`;

function apply(value: string | null) {
  const theme =
    value === 'system'
      ? preference.matches
        ? 'dark'
        : 'light'
      : value === 'dark' || value === 'light'
        ? value
        : fallback;
  document.documentElement.dataset.theme = theme;
  toggle.setAttribute('aria-checked', String(theme === 'dark'));
  toggle.setAttribute(
    'aria-description',
    theme === 'dark'
      ? 'Dark theme active. Switch to light mode.'
      : 'Light theme active. Switch to dark mode.',
  );
  toggle.title = theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode';
  const url = new URL(import.meta.env.BASE_URL + 'sorobox-' + theme + '.png', document.baseURI).href;
  if (logo.src !== url) logo.src = url;
  if (favicon.href !== url) favicon.href = url;
  window.dispatchEvent(new Event('theme-change'));
}

toggle.onclick = () => {
  const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  setTheme(next);
};
window.addEventListener('storage', (event) => {
  if (event.key === themeKey || event.key === null) apply(localStorage.getItem(themeKey));
});

export function appearance(desktop: boolean) {
  fallback = desktop ? 'light' : 'dark';
  apply(localStorage.getItem(themeKey));
  return { logo, toggle };
}
