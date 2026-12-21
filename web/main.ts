import '@fontsource-variable/geist';
import '@fontsource-variable/geist-mono';
import './common.css';
import { normalizeLocation, workspaceRoute } from './routes';

const url = normalizeLocation();

async function loadPage() {
  if (url.pathname === '/') {
    await import('./home');
    window.addEventListener('hashchange', () => {
      if (location.hash.startsWith('#/') || ['#demo', '#workflow'].includes(location.hash)) location.reload();
    });
  } else if (url.pathname === '/demo') await import('./demo');
  else if (url.pathname === '/docs' || url.pathname.startsWith('/docs/')) await import('./docs');
  else if (workspaceRoute(url)) await import('./workspace');
  else {
    (await import('./not-found')).notFound();
    // Dropping an invalid legacy fragment can be a same-document navigation.
    window.addEventListener('hashchange', () => location.reload());
  }
}

// A server restart or changed build can invalidate a route chunk. Only retry
// during initial page loading, never after the workspace has mounted.
const retryKey = 'sorobox.page-load-retry';
void loadPage().then(
  () => {
    try {
      sessionStorage.removeItem(retryKey);
    } catch {
      /* Storage is optional. */
    }
  },
  (error: unknown) => {
    const app = document.querySelector<HTMLElement>('#app')!;
    if (
      !app.childElementCount &&
      error instanceof Error &&
      /dynamically imported module|module script|loading (?:css )?chunk|preload css/i.test(error.message)
    ) {
      try {
        if (sessionStorage.getItem(retryKey) !== location.pathname) {
          sessionStorage.setItem(retryKey, location.pathname);
          location.reload();
          return;
        }
      } catch {
        /* Storage is unavailable. Offer a manual retry. */
      }
    }
    console.error(error);
    document.title = 'Page unavailable · SoroBox';
    app.className = 'not-found';
    app.innerHTML = `<section role="alert">
      <strong>SoroBox</strong>
      <h1>Couldn’t load this page</h1>
      <p>Check that the local server is running and try again.</p>
      <a href="">Try again</a>
      <a href="/">Go home</a>
    </section>`;
    app.querySelector('a')!.onclick = (event) => {
      event.preventDefault();
      location.reload();
    };
  },
);
