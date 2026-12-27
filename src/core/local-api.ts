import type { IncomingMessage } from 'node:http';

// Only accept the loopback origin that actually owns this listener. Ordinary
// same-origin GETs may omit Origin. Mutation routes require it explicitly.
export function localRequest(req: IncomingMessage): boolean {
  const address = req.socket.remoteAddress;
  const host = '127.0.0.1:' + req.socket.localPort;
  const site = req.headers['sec-fetch-site'];
  return (
    (address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1' ||
      (!!process.env.SOROBOX_COMPOSE_GATEWAY && address === process.env.SOROBOX_COMPOSE_GATEWAY)) &&
    req.headers.host === host &&
    (site === undefined || site === 'same-origin' || site === 'none') &&
    (req.headers.origin === undefined || req.headers.origin === 'http://' + host)
  );
}

export const localHeaders = {
  'X-Frame-Options': 'DENY',
  'Content-Security-Policy': "frame-ancestors 'none'; base-uri 'self'; object-src 'none'",
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
};
