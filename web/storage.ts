// Scope all local records so another app on this origin cannot seed the workspace.
export const storageKey = (name: string) => 'sorobox.local.v1.' + name;
