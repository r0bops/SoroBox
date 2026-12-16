// Keep the two stylesheets, record stores and routing listeners isolated.
import { emptyWorkspace } from './storage';

window.addEventListener('hashchange', () => {
  if (emptyWorkspace !== location.hash.startsWith('#/new/')) location.reload();
});

if (emptyWorkspace) await import('./workspace');
else await import('./prototype');
