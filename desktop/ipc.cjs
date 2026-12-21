const projectIdPattern = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;

function isAllowedSender(event, origin, webContentsId) {
  const frame = event?.senderFrame;
  if (!frame || !event.sender || event.sender.id !== webContentsId) return false;
  if (frame !== event.sender.mainFrame) return false;
  try {
    return new URL(frame.url).origin === origin;
  } catch {
    return false;
  }
}

function validateProjectId(value) {
  if (value === undefined || value === null || value === '' || value === 'demo') return '';
  if (typeof value !== 'string' || !projectIdPattern.test(value))
    throw Error('Invalid project identifier.');
  return value;
}

function validatedApiPath(path) {
  if (typeof path !== 'string' || !path.startsWith('/api/playground/') || path.includes('..'))
    throw Error('Invalid backend API path.');
  return path;
}

function backendHeaders(origin, token, extra = {}) {
  if (!/^https?:\/\/127\.0\.0\.1:\d+$/.test(origin)) throw Error('Invalid loopback origin.');
  if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) throw Error('Missing launch token.');
  return {
    'X-SoroBox-Desktop': token,
    Origin: origin,
    ...Object.fromEntries(
      Object.entries(extra).filter(([key, value]) => {
        if (!/^X-SoroBox-[A-Za-z-]+$|^Content-Type$/.test(key)) return false;
        return typeof value === 'string' && value.length <= 256 && !/[\r\n]/.test(value);
      }),
    ),
  };
}

function safeExportName(name) {
  const base = String(name || 'workspace')
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  return `${base || 'workspace'}.sorobox.json`;
}

const grantIdPattern = /^grant-[a-f0-9]{16}$/;

function validateGrantId(value) {
  if (typeof value !== 'string' || !grantIdPattern.test(value)) throw Error('Invalid folder grant identifier.');
  return value;
}

function validatedRelativeSourcePath(value) {
  if (typeof value !== 'string' || !value || value.length > 512 || value.includes('\0') || value.includes('\\'))
    throw Error('Invalid relative source path.');
  if (value.startsWith('/') || /^[a-zA-Z]:/.test(value) || /^[a-z][a-z0-9+.-]*:/i.test(value))
    throw Error('Source paths must be relative to the granted folder.');
  const segments = value.split('/');
  if (segments.some((part) => !part || part === '.' || part === '..'))
    throw Error('Source path contains a traversal or empty segment.');
  if (/^(\.sorobox|target|\.git|node_modules)(\/|$)/.test(value))
    throw Error('Generated or ignored directories cannot be read as project sources.');
  return value;
}

function validateBuildPayload(payload) {
  const grantId = validateGrantId(payload && payload.grantId);
  const contract = payload && payload.contract;
  if (typeof contract !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(contract))
    throw Error('Choose a discovered Cargo crate name.');
  const reviewedConfigDigest = payload && payload.reviewedConfigDigest;
  if (typeof reviewedConfigDigest !== 'string' || !/^[a-f0-9]{64}$/.test(reviewedConfigDigest))
    throw Error('Reviewed configuration digest is required.');
  return { grantId, contract, reviewedConfigDigest };
}

module.exports = {
  isAllowedSender,
  validateProjectId,
  validatedApiPath,
  backendHeaders,
  safeExportName,
  validateGrantId,
  validatedRelativeSourcePath,
  validateBuildPayload,
};
