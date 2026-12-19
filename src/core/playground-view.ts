import { importTestnet } from './testnet-import.js';
import { loadExamples } from './example-loader.js';
import { localHeaders, localRequest } from './local-api.js';
import type { Lab } from './lab.js';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { PlaygroundError } from './playground-errors.js';
import type { PlaygroundService } from './playground-service.js';
import type { Projects, ProjectScope } from './projects.js';
import { parseProject, PROJECT_LIMIT } from './project-file.js';
import {
  PLAYGROUND_BACKEND_PROTOCOL,
  PLAYGROUND_MAX_BYTES,
  type PlaygroundListResponse,
} from './playground-types.js';

const PREFIX = '/api/playground';
const MAX_FILE_NAME_HEADER_BYTES = 512;

function sendJson(
  res: ServerResponse,
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): void {
  if (res.headersSent) return;
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...localHeaders,
    ...headers,
  });
  res.end(JSON.stringify(body));
}

function sendError(res: ServerResponse, error: PlaygroundError, headers: Record<string, string> = {}): void {
  sendJson(res, error.status, error.toBody(), headers);
}

function requestPath(req: IncomingMessage): string {
  const raw = req.url ?? '/';
  const query = raw.indexOf('?');
  return query >= 0 ? raw.slice(0, query) : raw;
}

function expectedHost(req: IncomingMessage): string {
  return `127.0.0.1:${req.socket.localPort}`;
}

function originAllowed(req: IncomingMessage): boolean {
  const host = expectedHost(req);
  return req.headers.host === host && req.headers.origin === `http://${host}`;
}

function headerText(req: IncomingMessage, name: string): string | undefined {
  const value = req.headers[name];
  return Array.isArray(value) ? value[0] : value;
}

// Bound traversal before cloning, serializing or resolving nested arguments.
function checkAction(root: object) {
  const stack: [unknown, number][] = [[root, 0]];
  let nodes = 0;
  while (stack.length) {
    const [value, depth] = stack.pop()!;
    if (++nodes > 24_000 || depth > 64 || (typeof value === 'number' && !Number.isFinite(value))) {
      throw new PlaygroundError(
        'BAD_REQUEST',
        400,
        'Action is too complex or contains an invalid number.',
        'Simplify nested arguments and retry.',
      );
    }
    if (value && typeof value === 'object') {
      for (const item of Object.values(value)) stack.push([item, depth + 1]);
    }
  }
}

function readBoundedBody(req: IncomingMessage, maxBytes: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    let total = 0;
    let settled = false;
    const chunks: Buffer[] = [];
    const deadline = setTimeout(() => {
      fail(new PlaygroundError('REQUEST_TIMEOUT', 408, 'The request body timed out.', 'Retry the upload.'));
    }, 15_000);
    deadline.unref();
    const cleanup = () => {
      clearTimeout(deadline);
      req.off('data', onData);
      req.off('end', onEnd);
      req.off('error', onError);
    };
    const fail = (error: PlaygroundError) => {
      if (settled) return;
      settled = true;
      cleanup();
      req.resume();
      reject(error);
    };
    const onData = (chunk: Buffer) => {
      if (settled) return;
      total += chunk.length;
      if (total > maxBytes) {
        fail(
          new PlaygroundError(
            'ARTIFACT_TOO_LARGE',
            413,
            maxBytes === PLAYGROUND_MAX_BYTES
              ? 'The artifact exceeds the 1 MiB (1,048,576-byte) limit.'
              : maxBytes === PROJECT_LIMIT
                ? 'Project files are limited to 32 MiB.'
                : 'This action exceeds the 128 KiB limit.',
            'Reduce the request size and retry.',
            { maxBytes, receivedBytes: total },
          ),
        );
        return;
      }
      chunks.push(chunk);
    };
    const onEnd = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(Buffer.concat(chunks, total));
    };
    const onError = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(
        new PlaygroundError(
          'BAD_REQUEST',
          400,
          'The upload stream could not be read.',
          'Check the connection and try saving the WASM again.',
        ),
      );
    };
    req.on('data', onData);
    req.on('end', onEnd);
    req.on('error', onError);
  });
}

function availabilityBody(): PlaygroundListResponse {
  return {
    enabled: false,
    backendCeiling: PLAYGROUND_BACKEND_PROTOCOL,
    maxBytes: PLAYGROUND_MAX_BYTES,
    artifacts: [],
  };
}

function unavailableError(): PlaygroundError {
  return new PlaygroundError(
    'PLAYGROUND_UNAVAILABLE',
    403,
    'This server is read-only. The local playground service is not enabled.',
    'Start the playground with "npm run dev:playground" and open http://127.0.0.1:5191/sandbox/contracts.',
  );
}

function decodeFileName(raw: string | undefined): string {
  if (!raw) return 'contract.wasm';
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

export function playgroundMiddleware(
  defaultService?: PlaygroundService,
  defaultLab?: Lab,
  projects?: Projects,
) {
  return async (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    const path = requestPath(req);
    if (path !== PREFIX && !path.startsWith(`${PREFIX}/`)) {
      next();
      return;
    }

    if (!localRequest(req)) {
      req.resume();
      sendError(
        res,
        new PlaygroundError(
          'FORBIDDEN',
          403,
          'The playground API failed the local origin check.',
          'Open the playground through a loopback address such as http://127.0.0.1:5191/sandbox/contracts.',
        ),
      );
      return;
    }

    let scope: ProjectScope | undefined;
    const projectId = headerText(req, 'x-sorobox-project');
    const projectPath = PREFIX + '/projects';
    try {
      if (projects && req.method === 'GET' && path === projectPath)
        return sendJson(res, 200, { projects: projects.list() });
      scope = projects?.scope(projectId);
    } catch {
      req.resume();
      return sendError(
        res,
        new PlaygroundError('PROJECT_NOT_FOUND', 404, 'Project unavailable.', 'Open another workspace.'),
      );
    }
    const service = scope?.service ?? defaultService;
    const lab = scope?.lab ?? defaultLab;
    if (service && req.method === 'GET') {
      try {
        await service.ready;
      } catch {
        return sendError(
          res,
          new PlaygroundError(
            'PLAYGROUND_UNAVAILABLE',
            503,
            'Catalog initialization failed.',
            'Check local storage and restart the playground.',
          ),
        );
      }
    }
    if (path === projectPath || path.startsWith(projectPath + '/')) {
      if (!projects || !scope || !lab) return sendError(res, unavailableError());
      try {
        if (
          req.method === 'GET' &&
          (path === projectPath + '/export' || path === projectPath + '/export-with-reports')
        )
          return sendJson(res, 200, projects.export(scope, path.endsWith('-with-reports')));
        const archive = /^\/api\/playground\/projects\/reports\/(\d+)$/.exec(path);
        if (req.method === 'GET' && archive) {
          const report = scope.archives[Number(archive[1])];
          if (!report)
            throw new PlaygroundError(
              'NOT_FOUND',
              404,
              'Archived report unavailable.',
              'Refresh the project.',
            );
          return sendJson(res, 200, { report, steps: lab.archiveDraft(report) });
        }
        if (
          req.method !== 'POST' ||
          path !== projectPath ||
          !originAllowed(req) ||
          headerText(req, 'x-sorobox-session') !== lab.csrf ||
          req.headers['content-type'] !== 'application/json'
        ) {
          req.resume();
          throw new PlaygroundError('FORBIDDEN', 403, 'Invalid project request.', 'Reload the playground.');
        }
        const raw = await readBoundedBody(req, PROJECT_LIMIT);
        const file = parseProject(raw.toString('utf8'));
        return sendJson(res, 201, await projects.create(file));
      } catch (error) {
        if (error instanceof PlaygroundError) return sendError(res, error);
        return sendError(
          res,
          new PlaygroundError(
            'INVALID_PROJECT',
            422,
            'Could not restore this project. Check the file and local storage.',
            'Open a valid SoroBox project file.',
          ),
        );
      }
    }
    if (path === PREFIX + '/lab' || path.startsWith(PREFIX + '/lab/')) {
      if (!lab || !service) return sendError(res, unavailableError());
      const base = PREFIX + '/lab';
      const get = req.method === 'GET';
      if (
        req.headers.host !== expectedHost(req) ||
        (!get && (!originAllowed(req) || headerText(req, 'x-sorobox-session') !== lab.csrf))
      ) {
        req.resume();
        return sendError(
          res,
          new PlaygroundError(
            'FORBIDDEN',
            403,
            'The local session changed.',
            'Reload this page and review the latest state.',
          ),
        );
      }
      try {
        if (get) {
          if (path === base)
            return sendJson(res, 200, {
              ...lab.snapshot(),
              csrf: lab.csrf,
              archives: scope?.archives.map(({ name, state, started }, index) => ({
                name,
                state,
                started,
                index,
              })),
            });
          return sendJson(res, 200, { run: lab.report(path.slice(base.length + 1)) });
        }
        if (req.method !== 'POST' || path !== base || req.headers['content-type'] !== 'application/json') {
          req.resume();
          throw new PlaygroundError(
            'BAD_REQUEST',
            400,
            'Expected a JSON action.',
            'Use the private playground controls.',
          );
        }
        const raw = await readBoundedBody(req, 128 * 1024);
        let data: unknown;
        try {
          data = JSON.parse(raw.toString('utf8'));
        } catch {
          throw new PlaygroundError('BAD_REQUEST', 400, 'Invalid JSON.', 'Review your request.');
        }
        if (!data || typeof data !== 'object' || Array.isArray(data))
          throw new PlaygroundError(
            'BAD_REQUEST',
            400,
            'Expected an action object.',
            'Use the private playground controls.',
          );
        checkAction(data);
        if (/S[A-Z2-7]{55}/.test(JSON.stringify(data)))
          throw new PlaygroundError(
            'BAD_REQUEST',
            400,
            'Secret keys are forbidden.',
            'Choose a sandbox actor.',
          );
        if ('action' in data && data.action === 'remove' && scope && projects) {
          const target = data as Record<string, unknown>;
          if (target.resource === 'archive') {
            projects.deleteArchive(scope, target.index as number, target.started as string);
            return sendJson(res, 200, {});
          }
          if (
            (target.resource === 'environment' || target.resource === 'artifact') &&
            typeof target.id === 'string' &&
            scope.archives.some((r) => JSON.stringify(r).includes(String(target.id)))
          )
            throw new PlaygroundError(
              'CONFLICT',
              409,
              'An imported report still needs this resource.',
              'Delete the imported report first.',
            );
        }
        if ('action' in data && data.action === 'importTestnet') {
          const imported = await importTestnet(service, 'contract' in data ? data.contract : undefined);
          return sendJson(res, 200, { imported });
        }
        if ('action' in data && data.action === 'loadExamples') {
          await loadExamples(service, 'digests' in data ? data.digests : undefined);
          return sendJson(res, 200, {});
        }
        const result = await lab.command(data);
        return sendJson(res, 200, result);
      } catch (error) {
        if (error instanceof PlaygroundError) return sendError(res, error);
        console.error(
          'Private sandbox action failed',
          error instanceof Error ? error.name : 'Unknown failure',
        );
        return sendError(
          res,
          new PlaygroundError(
            'LAB_ERROR',
            500,
            'Unable to complete sandbox operation.',
            'Refresh and inspect the latest report before retrying.',
          ),
        );
      }
    }

    if (path === PREFIX + '/artifacts') {
      if (req.method === 'GET') {
        if (!service) {
          sendJson(res, 200, availabilityBody());
          return;
        }
        if (req.headers.host !== expectedHost(req)) {
          sendError(
            res,
            new PlaygroundError(
              'FORBIDDEN',
              403,
              'The playground API host did not match the local server.',
              'Open the playground through http://127.0.0.1:5191/sandbox/contracts.',
            ),
          );
          return;
        }
        try {
          sendJson(res, 200, service.list());
        } catch {
          sendError(
            res,
            new PlaygroundError(
              'PLAYGROUND_INTERNAL_ERROR',
              500,
              'Unable to read the artifact catalog.',
              'Check local storage and retry.',
            ),
          );
        }
        return;
      }

      if (req.method === 'POST') {
        if (!service) {
          req.resume();
          sendError(res, unavailableError());
          return;
        }
        if (!originAllowed(req) || headerText(req, 'x-sorobox-playground') !== 'save') {
          req.resume();
          sendError(
            res,
            new PlaygroundError(
              'FORBIDDEN',
              403,
              'The playground save request failed the local origin check.',
              'Open the playground through http://127.0.0.1:5191/sandbox/contracts and use the Upload WASM control.',
            ),
          );
          return;
        }
        const contentType = (headerText(req, 'content-type') ?? '').split(';')[0]!.trim().toLowerCase();
        if (contentType !== 'application/wasm' && contentType !== 'application/octet-stream') {
          req.resume();
          sendError(
            res,
            new PlaygroundError(
              'UNSUPPORTED_CONTENT_TYPE',
              415,
              'The upload must be sent as a compiled WASM binary.',
              'Choose a .wasm file through the Upload WASM control and retry.',
            ),
          );
          return;
        }
        const fileNameHeader = headerText(req, 'x-sorobox-playground-file');
        if (fileNameHeader && Buffer.byteLength(fileNameHeader) > MAX_FILE_NAME_HEADER_BYTES) {
          req.resume();
          sendError(
            res,
            new PlaygroundError(
              'BAD_REQUEST',
              400,
              'The uploaded file name is too long.',
              'Rename the file to 120 characters or fewer and retry.',
            ),
          );
          return;
        }
        const contentLength = headerText(req, 'content-length');
        if (contentLength !== undefined) {
          if (!/^\d+$/.test(contentLength)) {
            req.resume();
            sendError(
              res,
              new PlaygroundError(
                'BAD_REQUEST',
                400,
                'The upload length header is invalid.',
                'Choose the WASM file again through the Upload WASM control.',
              ),
            );
            return;
          }
          if (Number(contentLength) > PLAYGROUND_MAX_BYTES) {
            req.resume();
            sendError(
              res,
              new PlaygroundError(
                'ARTIFACT_TOO_LARGE',
                413,
                'The artifact exceeds the 1 MiB (1,048,576-byte) limit.',
                'Compile a smaller contract or reduce the uploaded WASM to 1 MiB or less.',
                { maxBytes: PLAYGROUND_MAX_BYTES, receivedBytes: Number(contentLength) },
              ),
            );
            return;
          }
        }
        try {
          const bytes = await readBoundedBody(req, PLAYGROUND_MAX_BYTES);
          if (bytes.length === 0) {
            sendError(
              res,
              new PlaygroundError(
                'INVALID_ARTIFACT',
                422,
                'The uploaded WASM file is empty.',
                'Choose a compiled WASM contract and retry.',
              ),
            );
            return;
          }
          const result = await service.saveArtifact(bytes, decodeFileName(fileNameHeader));
          sendJson(res, result.created ? 201 : 200, result);
        } catch (error) {
          if (error instanceof PlaygroundError) {
            sendError(res, error);
          } else {
            console.error('Playground save failed:', error instanceof Error ? error.name : 'unknown error');
            sendJson(res, 500, {
              error: {
                code: 'PLAYGROUND_INTERNAL_ERROR',
                message: 'The local playground could not save or inspect this artifact.',
                recovery: 'Check the playground server terminal, then retry the upload.',
              },
            });
          }
        }
        return;
      }

      sendError(
        res,
        new PlaygroundError(
          'METHOD_NOT_ALLOWED',
          405,
          'This playground route does not support that method.',
          'Use GET to list saved artifacts or POST to save one.',
        ),
        { Allow: 'GET, POST' },
      );
      return;
    }

    const detailPrefix = `${PREFIX}/artifacts/`;
    if (path.startsWith(detailPrefix) && !path.slice(detailPrefix.length).includes('/')) {
      const id = path.slice(detailPrefix.length);
      if (req.method !== 'GET') {
        sendError(
          res,
          new PlaygroundError(
            'METHOD_NOT_ALLOWED',
            405,
            'This playground route only supports GET.',
            'Open the saved artifact from the Contracts page.',
          ),
          { Allow: 'GET' },
        );
        return;
      }
      if (!service) {
        sendError(res, unavailableError());
        return;
      }
      if (req.headers.host !== expectedHost(req)) {
        sendError(
          res,
          new PlaygroundError(
            'FORBIDDEN',
            403,
            'The playground API host did not match the local server.',
            'Open the playground through http://127.0.0.1:5191/sandbox/contracts.',
          ),
        );
        return;
      }
      try {
        sendJson(res, 200, { artifact: service.get(id) });
      } catch (error) {
        if (error instanceof PlaygroundError) {
          sendError(res, error);
        } else {
          console.error('Playground read failed:', error instanceof Error ? error.name : 'unknown error');
          sendJson(res, 500, {
            error: {
              code: 'PLAYGROUND_INTERNAL_ERROR',
              message: 'The local playground could not read this saved artifact.',
              recovery: 'Check the playground server terminal, then refresh the page.',
            },
          });
        }
      }
      return;
    }

    sendError(
      res,
      new PlaygroundError(
        'NOT_FOUND',
        404,
        'The playground API route was not found.',
        'Use /api/playground/artifacts or return to the Contracts page.',
      ),
    );
  };
}
