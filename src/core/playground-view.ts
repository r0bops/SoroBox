import { importTestnet } from './testnet-import.js';
import { loadExamples } from './example-loader.js';
import { captureHeight, prepareHeight } from './history-worker.js';
import { archiveIndex, captureRecent, loadArchive, recentWindow } from './history-connected.js';
import { boundedTree, inspectFixture, parseFixture } from './fixture.js';
import { replayCapabilityMatrix, checkRequirements } from './capabilities.js';
import { loadBundledCollection } from './collections.js';
import { examplePaths } from './example-catalog.js';
import { readFile } from 'node:fs/promises';
import { existsSync, lstatSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { checkReadiness } from './readiness.js';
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
        const deleteMatch = /^\/api\/playground\/projects\/([a-f0-9-]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12})$/.exec(path);
        if (req.method === 'DELETE' && deleteMatch) {
          if (!originAllowed(req) || headerText(req, 'x-sorobox-session') !== lab.csrf) {
            req.resume();
            throw new PlaygroundError('FORBIDDEN', 403, 'Invalid project removal request.', 'Reload the playground.');
          }
          await projects.removeEmpty(deleteMatch[1]!);
          return sendJson(res, 200, { removed: true });
        }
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
    if (path === PREFIX + '/fixtures') {
      if (!lab || !service) return sendError(res, unavailableError());
      if (req.method === 'GET') {
        if (req.headers.host !== expectedHost(req)) {
          req.resume();
          return sendError(res, new PlaygroundError('FORBIDDEN', 403, 'The local host did not match.', 'Reload the playground.'));
        }
        return sendJson(res, 200, { fixtures: lab.snapshot().fixtures ?? [] });
      }
      if (
        req.method !== 'POST' ||
        !originAllowed(req) ||
        headerText(req, 'x-sorobox-session') !== lab.csrf ||
        req.headers['content-type'] !== 'application/json'
      ) {
        req.resume();
        return sendError(res, new PlaygroundError('FORBIDDEN', 403, 'Invalid fixture request.', 'Reload the playground.'));
      }
      try {
        const raw = await readBoundedBody(req, PROJECT_LIMIT);
        let data: unknown;
        try {
          data = JSON.parse(raw.toString('utf8'));
        } catch {
          throw new PlaygroundError('BAD_REQUEST', 400, 'Invalid JSON.', 'Review the fixture file.');
        }
        if (!data || typeof data !== 'object' || Array.isArray(data))
          throw new PlaygroundError('BAD_REQUEST', 400, 'Expected an action object.', 'Use the fixture controls.');
        const action = String((data as Record<string, unknown>).action ?? '');
        if (['captureHeight','startHeight','recentWindow','captureRecent','archiveIndex','loadArchive'].includes(action)) {
          const request = data as {contract:string;dataset:unknown;ledger:number;environmentId:string;keys?:string[]};
          try {
            if (action === 'recentWindow') return sendJson(res, 200, await recentWindow());
            if (action === 'archiveIndex') return sendJson(res, 200, { heights: (await archiveIndex()).map(pin => pin.sequence) });
            if (action === 'captureRecent') return sendJson(res, 200, {
              dataset: await captureRecent(request.contract, request.keys, request.ledger),
            });
            if (action === 'loadArchive') return sendJson(res, 200, {
              dataset: await loadArchive(request.ledger, request.contract),
            });
            if (action === 'captureHeight') return sendJson(res,200,{dataset:await captureHeight(request.contract,request.keys)});
            const height = prepareHeight(request.dataset,request.ledger,request.contract);
            return sendJson(res,200,await lab.startHeight(height,request.environmentId));
          } catch(error){
            if(error instanceof PlaygroundError) throw error;
            throw new PlaygroundError('INVALID_HISTORY',422,
              action === 'archiveIndex' || action === 'loadArchive' ? 'Could not read the pinned archive. Verify the server configuration and dataset.' :
              action !== 'startHeight' ? 'Could not capture the current testnet height. Check the address, ledger keys and RPC access.' :
                'The archived executable or header is invalid. Check the history dataset and selected height.',
              'Choose a validated SoroBox history file.');
          }
        }
        if (action === 'importFixture' || action === 'validateFixture') {
          const fixture = parseFixture((data as Record<string, unknown>).fixture);
          const inspection = inspectFixture(fixture);
          if (action === 'validateFixture') {
            const signed = !!fixture.setup.environment.signed;
            const requirements = checkRequirements(replayCapabilityMatrix(fixture.setup.environment), [
              ...(fixture.requiredCapabilities ?? []),
              ...(fixture.scenario.requiredCapabilities ?? []),
              'state.captured-offline',
            ]);
            return sendJson(res, 200, {
              inspection,
              compatibility: {
                supported: requirements.supported,
                reasons: requirements.reasons,
                signerRebindRequired: signed,
              },
            });
          }
          for (const artifact of fixture.artifacts) {
            const result = await service.saveArtifact(
              Buffer.from(artifact.wasmBase64, 'base64'),
              artifact.fileName,
            );
            if (result.artifact.sha256 !== artifact.sha256)
              throw new PlaygroundError(
                'INVALID_ARTIFACT',
                422,
                'Fixture artifact bytes did not match its declared digest.',
                'Recapture the fixture from a trusted source.',
              );
          }
          const saved = lab.saveFixture(fixture);
          return sendJson(res, 200, {
            fixture: saved.fixture,
            summary: saved.summary,
            inspection,
          });
        }
        if (action === 'replayFixture') {
          const requestId = (data as Record<string, unknown>).requestId;
          if (typeof requestId !== 'string' || !/^[\da-f-]{36}$/.test(requestId))
            throw new PlaygroundError('BAD_REQUEST', 400, 'Missing request ID.', 'Retry the replay.');
          const fixture = parseFixture((data as Record<string, unknown>).fixture);
          for (const artifact of fixture.artifacts) {
            try {
              const stored = service.store.getArtifact('art_' + artifact.sha256);
              if (!stored.storedBytesVerified)
                throw new Error('unverified');
            } catch {
              await service.saveArtifact(Buffer.from(artifact.wasmBase64, 'base64'), artifact.fileName);
            }
          }
          const result = await lab.command({
            action: 'replayFixture',
            requestId,
            id: fixture.id,
            fixture,
            all: (data as Record<string, unknown>).all !== false,
            rebind: (data as Record<string, unknown>).rebind === true,
          });
          return sendJson(res, 200, result);
        }
        throw new PlaygroundError('BAD_REQUEST', 400, 'Unsupported fixture action.', 'Use importFixture, validateFixture or replayFixture.');
      } catch (error) {
        if (error instanceof PlaygroundError) return sendError(res, error);
        console.error('Fixture action failed', error instanceof Error ? error.name : 'Unknown failure');
        return sendError(
          res,
          new PlaygroundError(
            'FIXTURE_ERROR',
            500,
            'Unable to complete the fixture operation.',
            'Check the local storage and server log, then retry.',
          ),
        );
      }
    }
    if (path === PREFIX + '/readiness') {
      if (req.method !== 'GET') {
        req.resume();
        return sendError(
          res,
          new PlaygroundError('METHOD_NOT_ALLOWED', 405, 'This readiness route only supports GET.', 'Retry with GET.', {}),
          { Allow: 'GET' },
        );
      }
      if (req.headers.host !== expectedHost(req)) {
        req.resume();
        return sendError(res, new PlaygroundError('FORBIDDEN', 403, 'The local host did not match.', 'Open the playground through its loopback address.'));
      }
      try {
        return sendJson(res, 200, checkReadiness({ rootDir: process.cwd() }));
      } catch {
        return sendError(
          res,
          new PlaygroundError('READINESS_FAILED', 503, 'Readiness checks could not run.', 'Retry or use Draft scenario without a worker.'),
        );
      }
    }
    if (path === PREFIX + '/examples') {
      if (req.method !== 'GET') {
        req.resume();
        return sendError(
          res,
          new PlaygroundError('METHOD_NOT_ALLOWED', 405, 'This route only supports GET.', 'Retry with GET.'),
          { Allow: 'GET' },
        );
      }
      if (req.headers.host !== expectedHost(req)) {
        req.resume();
        return sendError(res, new PlaygroundError('FORBIDDEN', 403, 'The local host did not match.', 'Reload the playground.'));
      }
      try {
        return sendJson(res, 200, {
          examples: [...examplePaths.entries()].map(([digest, path]) => {
            const absolute = resolve(path);
            if (!existsSync(absolute))
              return {
                digest,
                path,
                available: false,
                reason:
                  path.startsWith('contracts/')
                    ? 'Restore the pinned contracts/wasm files from this checkout.'
                    : path.startsWith('artifacts/checkpoint1/')
                      ? 'Run npm run setup.'
                      : 'Run npm run fixtures:compatibility.',
              };
            try {
              const stat = lstatSync(absolute);
              if (!stat.isFile() || stat.isSymbolicLink())
                return { digest, path, available: false, reason: 'Pinned example path is not a regular file.' };
              const bytes = readFileSync(absolute);
              if (createHash('sha256').update(bytes).digest('hex') !== digest)
                return { digest, path, available: false, reason: 'Pinned example digest does not match expected bytes.' };
              return { digest, path, available: true };
            } catch {
              return { digest, path, available: false, reason: 'Pinned example could not be read.' };
            }
          }),
        });
      } catch {
        return sendError(
          res,
          new PlaygroundError('EXAMPLES_FAILED', 503, 'Bundled example availability could not be checked.', 'Retry or restore pinned artifacts.'),
        );
      }
    }
    if (path === PREFIX + '/suites') {
      if (!lab || !service) return sendError(res, unavailableError());
      if (req.headers.host !== expectedHost(req)) {
        req.resume();
        return sendError(res, new PlaygroundError('FORBIDDEN', 403, 'The local host did not match.', 'Reload the playground.'));
      }
      if (req.method === 'GET')
        return sendJson(res, 200, { suites: lab.snapshot().suites ?? [], jobs: lab.snapshot().suiteJobs ?? [] });
      if (
        req.method !== 'POST' ||
        !originAllowed(req) ||
        headerText(req, 'x-sorobox-session') !== lab.csrf ||
        req.headers['content-type'] !== 'application/json'
      ) {
        req.resume();
        return sendError(res, new PlaygroundError('FORBIDDEN', 403, 'Invalid suite request.', 'Reload the playground.'));
      }
      try {
        const raw = await readBoundedBody(req, 1024 * 1024);
        let data: unknown;
        try {
          data = JSON.parse(raw.toString('utf8'));
        } catch {
          throw new PlaygroundError('BAD_REQUEST', 400, 'Invalid JSON.', 'Review the suite file.');
        }
        if (!data || typeof data !== 'object' || Array.isArray(data))
          throw new PlaygroundError('BAD_REQUEST', 400, 'Expected an action object.', 'Use the suite controls.');
        const payload = data as Record<string, unknown>;
        if (payload.action === 'validateSuite')
          return sendJson(res, 200, lab.validateSuiteDefinition(payload.suite ?? payload.raw ?? payload.text));
        if (payload.action === 'saveSuite') {
          const saved = lab.saveSuite(payload.suite ?? payload.raw ?? payload.text);
          return sendJson(res, 200, { ...saved, suites: lab.snapshot().suites ?? [] });
        }
        throw new PlaygroundError('BAD_REQUEST', 400, 'Unsupported suite action.', 'Use validateSuite or saveSuite.');
      } catch (error) {
        if (error instanceof PlaygroundError) return sendError(res, error);
        return sendError(
          res,
          new PlaygroundError('SUITE_ERROR', 500, 'Unable to complete the suite operation.', 'Check the suite definition and retry.'),
        );
      }
    }
    if (path === PREFIX + '/bundles') {
      if (!lab || !service) return sendError(res, unavailableError());
      if (req.headers.host !== expectedHost(req)) {
        req.resume();
        return sendError(res, new PlaygroundError('FORBIDDEN', 403, 'The local host did not match.', 'Reload the playground.'));
      }
      if (req.method === 'GET')
        return sendJson(res, 200, await lab.command({ action: 'listBundles', requestId: randomUUID() }));
      if (
        req.method !== 'POST' ||
        !originAllowed(req) ||
        headerText(req, 'x-sorobox-session') !== lab.csrf ||
        req.headers['content-type'] !== 'application/json'
      ) {
        req.resume();
        return sendError(res, new PlaygroundError('FORBIDDEN', 403, 'Invalid bundle request.', 'Reload the playground.'));
      }
      try {
        const raw = await readBoundedBody(req, 32 * 1024 * 1024);
        let data: unknown;
        try {
          data = JSON.parse(raw.toString('utf8'));
        } catch {
          throw new PlaygroundError('BAD_REQUEST', 400, 'Invalid JSON.', 'Review the bundle file.');
        }
        if (!data || typeof data !== 'object' || Array.isArray(data))
          throw new PlaygroundError('BAD_REQUEST', 400, 'Expected an action object.', 'Use the debug bundle controls.');
        const payload = data as Record<string, unknown>;
        const action = String(payload.action ?? '');
        if (action === 'previewBundle' || action === 'previewDebugBundle')
          return sendJson(res, 200, lab.previewDebugBundle(payload.bundle));
        if (action === 'importBundle' || action === 'importDebugBundle')
          return sendJson(res, 200, await lab.importDebugBundle(payload.bundle));
        if (action === 'replayBundle' || action === 'replayDebugBundle') {
          if (typeof payload.bundleId !== 'string')
            throw new PlaygroundError('BAD_REQUEST', 400, 'Choose an imported bundle.', 'Select a bundle from this project.');
          return sendJson(
            res,
            200,
            await lab.replayDebugBundle(payload.bundleId, { rebindSigners: payload.rebindSigners === true }),
          );
        }
        if (action === 'branchBundle') {
          if (typeof payload.bundleId !== 'string')
            throw new PlaygroundError('BAD_REQUEST', 400, 'Choose an imported bundle.', 'Select a bundle from this project.');
          return sendJson(
            res,
            200,
            lab.branchDebugBundle(payload.bundleId, { name: payload.name, stepEdits: payload.stepEdits }),
          );
        }
        if (action === 'exportBundle' || action === 'exportDebugBundle')
          return sendJson(
            res,
            200,
            lab.exportDebugBundle({
              runId: payload.runId ?? payload.id,
              fixtureId: payload.fixtureId,
              mode: payload.mode,
              name: payload.name,
              suiteId: payload.suiteId,
              suiteRevision: payload.suiteRevision,
              suiteKey: payload.suiteKey,
              statePredicates: payload.statePredicates,
              includeDependencies: payload.includeDependencies,
            }),
          );
        throw new PlaygroundError('BAD_REQUEST', 400, 'Unsupported bundle action.', 'Use previewBundle, importBundle, replayBundle, branchBundle or exportBundle.');
      } catch (error) {
        if (error instanceof PlaygroundError) return sendError(res, error);
        return sendError(
          res,
          new PlaygroundError('BUNDLE_ERROR', 500, 'Unable to complete the bundle operation.', 'Check the bundle file and retry.'),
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
        if (path === base + '/regression' && req.method === 'POST' && req.headers['content-type'] === 'application/json') {
          // Only the regression payload receives the larger fixture allowance.
          // Never forward a caller-selected action or alter normal lab limits.
          const raw = await readBoundedBody(req, PROJECT_LIMIT);
          let fixture: unknown;
          try {
            fixture = JSON.parse(raw.toString('utf8'));
          } catch {
            throw new PlaygroundError('BAD_REQUEST', 400, 'Invalid regression JSON.', 'Select an exported regression.');
          }
          boundedTree(fixture, 'Regression');
          const verified = await lab.command({ action: 'verifyRegression', requestId: randomUUID(), fixture });
          return sendJson(res, 200, verified);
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
        if ('action' in data && data.action === 'installBundledCollection') {
          const id = 'collectionId' in data && typeof data.collectionId === 'string' ? data.collectionId : '';
          const collection = loadBundledCollection(id);
          for (const artifact of collection.artifacts) {
            const stored = (() => {
              try {
                return service.store.getArtifact('art_' + artifact.sha256);
              } catch {
                return undefined;
              }
            })();
            if (stored?.storedBytesVerified) continue;
            const path = examplePaths.get(artifact.sha256);
            if (!path) {
              throw new PlaygroundError(
                'MISSING_DEPENDENCY',
                422,
                `Pinned artifact ${artifact.fileName} is not available in the trusted catalog.`,
                'Run npm run setup or fixtures:compatibility to prepare pinned artifacts, then retry.',
              );
            }
            const bytes = await readFile(resolve(path));
            if (createHash('sha256').update(bytes).digest('hex') !== artifact.sha256)
              throw new PlaygroundError(
                'MISSING_DEPENDENCY',
                422,
                `Pinned artifact ${artifact.fileName} digest does not match the collection pin.`,
                'Investigate digest drift before installing the collection.',
              );
            await service.saveArtifact(bytes, artifact.fileName);
          }
          const result = lab.installCollection(collection, {
            replace: 'replace' in data && data.replace === true,
          });
          return sendJson(res, 200, result);
        }
        if ('action' in data && data.action === 'validateFixture') {
          const fixture = parseFixture('fixture' in data ? data.fixture : undefined);
          const signed = !!fixture.setup.environment.signed;
          const requirements = checkRequirements(replayCapabilityMatrix(fixture.setup.environment), [
            ...(fixture.requiredCapabilities ?? []),
            ...(fixture.scenario.requiredCapabilities ?? []),
            'state.captured-offline',
          ]);
          return sendJson(res, 200, {
            inspection: inspectFixture(fixture),
            compatibility: {
              supported: requirements.supported,
              reasons: requirements.reasons,
              signerRebindRequired: signed,
            },
          });
        }
        if ('action' in data && data.action === 'importFixture') {
          const fixture = parseFixture('fixture' in data ? data.fixture : undefined);
          for (const artifact of fixture.artifacts) {
            const bytes = Buffer.from(artifact.wasmBase64, 'base64');
            const result = await service.saveArtifact(bytes, artifact.fileName);
            if (result.artifact.sha256 !== artifact.sha256)
              throw new PlaygroundError(
                'INVALID_ARTIFACT',
                422,
                'Fixture artifact bytes did not match its declared digest.',
                'Recapture the fixture from a trusted source.',
              );
          }
          const saved = lab.saveFixture(fixture);
          return sendJson(res, 200, {
            fixture: saved.fixture,
            summary: saved.summary,
            inspection: inspectFixture(saved.fixture),
          });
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
