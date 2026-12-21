import { appearance } from './theme';
import icons from './icons.json';
import { app } from './ui';
import './home.css';

const repo = 'https://github.com/r0bops/SoroBox';
export const releases = repo + '/releases';
export const docs = '/docs';

export function site(content: string, demo = false) {
  app.className = 'home';
  app.innerHTML = `
  <header>
    <div class="wrap home-bar">
      <a class="wordmark" href="/" aria-label="SoroBox home">SoroBox</a>
      <nav id="site-nav" aria-label="Main">
        <a href="/#features">Features</a>
        <a href="/demo#workflow">How it works</a>
        ${demo
          ? '<a href="/demo" aria-current="page">Demos</a>'
          : `<a href="${releases}">Download</a>`}
        <a href="/#faq">FAQ</a>
        <a href="${docs}">Docs</a>
      </nav>
      <div class="home-tools">
        <a class="launch" href="/sandbox">Open sandbox ${icons['arrow-up-right']}</a>
        <button class="menu-toggle" aria-controls="site-nav" aria-expanded="false" aria-label="Menu">
          <svg viewBox="0 0 24 24"><path d="M3 6h18M3 12h18M3 18h18"/></svg>
        </button>
      </div>
    </div>
  </header>
  ${content}
  <footer class="wrap"><strong>SoroBox</strong><a href="${repo}">GitHub</a><a href="${docs}">Documentation</a><a href="/sandbox">Open sandbox ${icons['arrow-up-right']}</a></footer>`;

  const { logo, toggle } = appearance(false);
  app.querySelector('.wordmark')!.prepend(logo);
  app.querySelector('.home-tools')!.prepend(toggle);

  const menu = app.querySelector<HTMLButtonElement>('.menu-toggle')!;
  function setMenu(open: boolean) {
    menu.setAttribute('aria-expanded', String(open));
    app.querySelector('header')!.classList.toggle('expanded', open);
  }
  menu.onclick = () => setMenu(menu.getAttribute('aria-expanded') !== 'true');
  app.addEventListener('click', (event) => {
    if (!menu.contains(event.target as Node)) setMenu(false);
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && menu.getAttribute('aria-expanded') === 'true') {
      setMenu(false);
      menu.focus();
    }
  });
}
