import { currentSandbox, isDemoWorkspace } from './routes';
import { DEMO_SCOPE, projectIdPattern } from '../src/core/project-file';

// Keep the original workspace's storage keys and URLs. Each tab binds its
// browser records and all private requests to the same immutable project ID.
export const demoMode = isDemoWorkspace();
export const projectId = demoMode ? DEMO_SCOPE : currentSandbox().project;
const prefix = 'sorobox.local.v1.';
export const storageKey = (name: string, id = projectId) =>
  prefix + (id && !['layout', 'sidebar'].includes(name) ? 'project.' + id + '.' : '') + name;

export function currentProjectChange(key: string | null) {
  return (
    !key ||
    ['entries', 'metadata', 'scenarios', 'previews', 'name', 'layout'].some(
      (name) => key === storageKey(name),
    )
  );
}

export function projectFetch(url: string, options: RequestInit = {}) {
  const headers = new Headers(options.headers);
  if (projectId) {
    if (!demoMode && !projectIdPattern.test(projectId))
      throw Error('Invalid project link. Open a saved project.');
    headers.set('X-SoroBox-Project', projectId);
  }
  return fetch(url, { ...options, headers, cache: 'no-store' });
}
