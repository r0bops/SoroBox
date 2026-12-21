// The private API accepts only the HTTP loopback origin in src/core/local-api.ts.
// A static deployment has browser storage but no local API to probe.
export const localApiOrigin = location.protocol === 'http:' && location.hostname === '127.0.0.1';
