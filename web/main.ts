import '@fontsource-variable/geist';
import '@fontsource-variable/geist-mono';
import './common.css';

// Preserve workspace bookmarks and WASM reattachment links from before the home page.
const legacy = () => location.hash.startsWith('#/') || new URLSearchParams(location.search).has('reattach');
const workspaceUrl = () => '/sandbox' + location.search + location.hash;
if (location.pathname === '/' && !legacy()) {
  void import('./home');
  window.addEventListener('hashchange', () => {
    if (legacy()) location.replace(workspaceUrl());
  });
} else {
  if (location.pathname !== '/sandbox') history.replaceState(null, '', workspaceUrl());
  void import('./workspace');
}
