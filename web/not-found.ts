import { appearance } from './theme';
import { app } from './ui';

export function notFound() {
  document.title = '404 · Page not found · SoroBox';
  app.className = 'not-found';
  app.innerHTML = `
    <section>
      <strong>SoroBox / 404</strong>
      <h1>Page not found</h1>
      <p>Check the link or return to your workspace.</p>
      <a href="/sandbox">Open overview</a>
      <a href="/">Go home</a>
    </section>`;
  app.querySelector('strong')!.prepend(appearance(false).logo);
}
