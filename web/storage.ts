// Keep pre-existing prototype records on their original keys. Never read
// those records on the clean route, including after a branch switch.
export const emptyWorkspace = location.hash.startsWith('#/new/');
export const storageKey = (name: string) => (emptyWorkspace ? 'sorobox.local.v1.' : 'sorobox.') + name;
