import '@fontsource-variable/geist';
import '@fontsource-variable/geist-mono';
import './common.css';
import { normalizeLocation, workspaceRoute } from './routes';

const url = normalizeLocation();
if (url.pathname === '/') {
  void import('./home');
  window.addEventListener('hashchange', () => {
    if (location.hash.startsWith('#/') || ['#demo', '#workflow'].includes(location.hash)) location.reload();
  });
} else if (url.pathname === '/demo') void import('./demo');
else if (url.pathname === '/docs' || url.pathname.startsWith('/docs/')) void import('./docs');
else if (workspaceRoute(url)) void import('./workspace');
else {
  void import('./not-found').then(({ notFound }) => notFound());
  // Dropping an invalid legacy fragment can be a same-document navigation.
  window.addEventListener('hashchange', () => location.reload());
}
