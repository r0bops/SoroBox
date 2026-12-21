const { app, BrowserWindow, clipboard, dialog, ipcMain, session, shell } = require('electron');
const { spawn } = require('node:child_process');
const { randomBytes } = require('node:crypto');
const { readFile, stat, writeFile, realpath } = require('node:fs/promises');
const { basename, join, resolve } = require('node:path');
const { pathToFileURL } = require('node:url');
const { createInterface } = require('node:readline');
const { backend } = require('./backend.cjs');
const {
  isAllowedSender,
  validateProjectId,
  backendHeaders,
  safeExportName,
  validateGrantId,
  validatedRelativeSourcePath,
  validateBuildPayload,
} = require('./ipc.cjs');
const rustIpc = () => import(pathToFileURL(resolve(__dirname, '..', 'dist', 'core', 'rust-project.js')).href);
const activeBuilds = new Map();
const activeWatchers = new Map();
function rustStore(module) {
  return new module.FolderGrantStore(join(app.getPath('userData'), 'rust-grants.json'));
}
function publicGrant(module, store, grantId) {
  const state = store.trustState(grantId);
  if (!state.grant) return null;
  return {
    id: state.grant.id,
    label: state.grant.label,
    trusted: state.trusted,
    reasons: state.reasons,
    grantedAt: state.grant.grantedAt,
    trustedAt: state.grant.trustedAt || null,
    revokedAt: state.grant.revokedAt || null,
    reviewedConfigDigest: state.grant.reviewedConfigDigest || null,
    review: state.discovery ? module.reviewGrantConfiguration(state.discovery) : null,
  };
}
function stopAllDesktopWatchers() {
  for (const watcher of activeWatchers.values()) watcher.stop();
  activeWatchers.clear();
  for (const controller of activeBuilds.values()) controller.cancel();
  activeBuilds.clear();
}
const origin = 'http://127.0.0.1:5194';
const PROJECT_LIMIT = 32 * 1024 * 1024;
const token = randomBytes(32).toString('hex');
const smoke = process.argv.includes('--smoke');
let child,
  window,
  stopping = false,
  registered = false;
app.setName('SoroBox');
const appRoot = resolve(__dirname, '..');
const bundled = require('node:fs').existsSync(join(appRoot, 'runtime', process.platform === 'win32' ? 'node.exe' : 'node'));
const useWsl = process.platform === 'win32' && (process.argv.includes('--wsl') ||
  process.env.SOROBOX_USE_WSL === '1' || !!process.env.SOROBOX_WSL_ROOT);
if (process.platform === 'win32') app.setAppUserModelId('SoroBox.Desktop');
if (smoke) {
  if (
    useWsl ||
    !process.env.SOROBOX_DESKTOP_DATA ||
    !process.env.SOROBOX_SMOKE_PROFILE
  ) {
    console.error('Use npm run desktop:smoke to launch a disposable profile.');
    app.exit(1);
  } else app.setPath('userData', process.env.SOROBOX_SMOKE_PROFILE);
}
function fail(message) {
  if (smoke) console.error(message);
  else dialog.showErrorBox('SoroBox could not start', message);
  process.exitCode = 1;
  app.quit();
}
function openExternal(url) {
  try {
    const target = new URL(url);
    if (target.protocol === 'https:' && ['github.com', 'developers.stellar.org'].includes(target.hostname))
      void shell.openExternal(target.href);
  } catch {}
}
function assertSender(event) {
  if (!isAllowedSender(event, origin, window?.webContents.id))
    throw Error('Rejected desktop IPC call from an unexpected frame.');
}
function safeApi(path) {
  if (!path.startsWith('/api/playground/')) throw Error('Invalid desktop API path.');
  return path;
}
async function desktopRequest(path, options = {}) {
  const response = await fetch(origin + safeApi(path), {
    ...options,
    headers: backendHeaders(origin, token, options.headers || {}),
  });
  const text = await response.text();
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    body = null;
  }
  if (!response.ok) {
    const message = body?.error?.message || body?.error?.code || `Backend HTTP ${response.status}`;
    const error = Error(message);
    error.code = body?.error?.code;
    throw error;
  }
  return body;
}
function registerIpc() {
  if (registered) return;
  registered = true;
  let updating = false;
  ipcMain.handle('sorobox:install-update', async (event) => {
    assertSender(event);
    if (updating) throw Error('An update is already being reviewed.');
    const pkg = require('../package.json');
    const settings = pkg.updates;
    if (!settings || !Object.keys(settings.publisher).length)
      return 'This build has no trusted publisher key. Download updates manually from GitHub Releases.';
    updating = true;
    try {
      const picked = await dialog.showOpenDialog(window, {
        title: 'Open signed update metadata beside its package',
        filters: [{name: 'Signed update', extensions: ['json']}], properties: ['openFile'],
      });
      if (picked.canceled || !picked.filePaths[0]) return 'Cancelled.';
      const { reviewUpdate } = await import('./update.mjs');
      const review = await reviewUpdate(picked.filePaths[0], {
        currentPlatform: process.platform, currentArch: process.arch, currentVersion: pkg.version,
        channel: settings.channel, trustedKeys: settings.publisher, supportedProtocol: 30,
      }, process.env.APPIMAGE);
      const choice = await dialog.showMessageBox(window, {
        type: 'question', buttons: ['Cancel', 'Install update'], defaultId: 0, cancelId: 0,
        message: 'Install SoroBox ' + review.version + '?',
        detail: review.file + ' verified with ' + review.keyId + '. Stop workers and back up your projects first.',
      });
      if (choice.response !== 1) return 'Cancelled.';
      return await review.install(join(app.getPath('userData'), 'updates'), file => shell.openPath(file));
    } finally { updating = false; }
  });
  ipcMain.handle('sorobox:diagnostics', async (event) => {
    assertSender(event);
    const response = await fetch(origin + '/api/desktop/diagnostics', {
      headers: { 'X-SoroBox-Desktop': token },
    });
    if (!response.ok) throw Error('Diagnostics endpoint unavailable.');
    return response.json();
  });
  ipcMain.handle('sorobox:import-project', async (event) => {
    assertSender(event);
    const picked = await dialog.showOpenDialog(window, {
      title: 'Import SoroBox project',
      filters: [{ name: 'SoroBox project', extensions: ['json'] }],
      properties: ['openFile'],
    });
    if (picked.canceled || !picked.filePaths?.[0]) return { cancelled: true };
    const file = picked.filePaths[0];
    const info = await stat(file);
    if (!info.isFile() || info.size > PROJECT_LIMIT)
      throw Error('Choose a SoroBox project JSON file up to 32 MiB.');
    const text = await readFile(file, 'utf8');
    const lab = await desktopRequest('/api/playground/lab');
    if (!lab?.csrf) throw Error('Backend session is unavailable.');
    const created = await desktopRequest('/api/playground/projects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-SoroBox-Session': lab.csrf },
      body: text,
    });
    return { cancelled: false, project: created };
  });
  ipcMain.handle('sorobox:export-project', async (event, payload) => {
    assertSender(event);
    const projectId = validateProjectId(payload?.projectId);
    const includeReports = payload?.includeReports === true;
    const chosen = await dialog.showSaveDialog(window, {
      title: 'Export SoroBox project',
      defaultPath: safeExportName(projectId || 'workspace').replace(/\.sorobox\.json$/, ''),
      filters: [{ name: 'SoroBox project', extensions: ['json'] }],
    });
    if (chosen.canceled || !chosen.filePath) return { cancelled: true };
    const project = await desktopRequest(
      `/api/playground/projects/${includeReports ? 'export-with-reports' : 'export'}`,
      { headers: projectId ? { 'X-SoroBox-Project': projectId } : {} },
    );
    const body = JSON.stringify(project);
    if (Buffer.byteLength(body) > PROJECT_LIMIT) throw Error('Exported project exceeds 32 MiB.');
    await writeFile(chosen.filePath, body, { encoding: 'utf8', mode: 0o600 });
    return { cancelled: false, saved: true, bytes: Buffer.byteLength(body) };
  });
  ipcMain.handle('sorobox:copy-text', async (event, text) => {
    assertSender(event);
    if (typeof text !== 'string' || text.length > 256 * 1024) throw Error('Text is too large to copy.');
    clipboard.writeText(text);
    return true;
  });
  ipcMain.handle('sorobox:grant-folder', async (event) => {
    assertSender(event);
    const picked = await dialog.showOpenDialog(window, {
      title: 'Grant a Cargo workspace folder to SoroBox',
      properties: ['openDirectory'],
    });
    if (picked.canceled || !picked.filePaths?.[0]) return { cancelled: true };
    const module = await rustIpc();
    const canonical = await realpath(picked.filePaths[0]);
    const store = rustStore(module);
    const grant = store.grantFolder(canonical, basename(canonical));
    return { cancelled: false, grant: publicGrant(module, store, grant.id) };
  });
  ipcMain.handle('sorobox:list-grants', async (event) => {
    assertSender(event);
    const module = await rustIpc();
    const store = rustStore(module);
    return { grants: store.list().map((grant) => publicGrant(module, store, grant.id)).filter(Boolean) };
  });
  ipcMain.handle('sorobox:approve-grant', async (event, payload) => {
    assertSender(event);
    const grantId = validateGrantId(payload?.grantId);
    const module = await rustIpc();
    const store = rustStore(module);
    store.approve(grantId, String(payload?.reviewedConfigDigest || ''));
    return { grant: publicGrant(module, store, grantId) };
  });
  ipcMain.handle('sorobox:revoke-grant', async (event, payload) => {
    assertSender(event);
    const grantId = validateGrantId(payload?.grantId);
    const module = await rustIpc();
    const store = rustStore(module);
    const watcher = activeWatchers.get(event.sender.id);
    if (watcher?.grantId === grantId) {
      watcher.stop();
      activeWatchers.delete(event.sender.id);
    }
    store.revoke(grantId);
    return { grant: publicGrant(module, store, grantId) };
  });
  ipcMain.handle('sorobox:forget-grant', async (event, payload) => {
    assertSender(event);
    const grantId = validateGrantId(payload?.grantId);
    const module = await rustIpc();
    const store = rustStore(module);
    const watcher = activeWatchers.get(event.sender.id);
    if (watcher?.grantId === grantId) {
      watcher.stop();
      activeWatchers.delete(event.sender.id);
    }
    return store.forget(grantId);
  });
  ipcMain.handle('sorobox:read-grant-source', async (event, payload) => {
    assertSender(event);
    const grantId = validateGrantId(payload?.grantId);
    const relativePath = validatedRelativeSourcePath(payload?.relativePath);
    const module = await rustIpc();
    const store = rustStore(module);
    const grant = store.get(grantId);
    if (!grant) throw Error('Folder grant not found.');
    if (store.trustState(grantId).trusted !== true)
      throw Error('Approve this exact workspace configuration before opening project sources.');
    const source = module.readGrantedSource(grant, relativePath);
    return { relativePath: source.relativePath, text: source.text };
  });
  ipcMain.handle('sorobox:build-rust', async (event, payload) => {
    assertSender(event);
    const input = validateBuildPayload(payload);
    const module = await rustIpc();
    const store = rustStore(module);
    const state = store.trustState(input.grantId);
    if (!state.grant) throw Error('Folder grant not found.');
    if (!state.discovery) return { state: 'untrusted', grant: publicGrant(module, store, input.grantId) };
    if (!state.trusted)
      return {
        state: 'untrusted',
        code: 'UNTRUSTED_PROJECT',
        message: `Workspace is not trusted for builds: ${state.reasons.join(' ')}`,
        grant: publicGrant(module, store, input.grantId),
      };
    if (state.grant.reviewedConfigDigest !== input.reviewedConfigDigest)
      return {
        state: 'configuration-changed',
        code: 'CONFIGURATION_CHANGED',
        message: 'Workspace configuration changed after review. Review the new digest and approve trust again.',
        grant: publicGrant(module, store, input.grantId),
      };
    const targetDir = join(app.getPath('userData'), 'rust-builds', input.grantId, input.contract);
    if (activeBuilds.has(event.sender.id)) return { state: 'busy', code: 'BUILD_IN_PROGRESS', message: 'A build is already running for this window.' };
    const controller = module.startRustBuild({
      grant: state.grant,
      discovery: state.discovery,
      contract: input.contract,
      targetDir,
      env: process.env,
    });
    activeBuilds.set(event.sender.id, controller);
    let result;
    try {
      result = await controller.result;
    } finally {
      activeBuilds.delete(event.sender.id);
    }
    if (!result.ok) {
      return {
        state: result.cancelled ? 'cancelled' : 'failed',
        code: result.errorCode || 'BUILD_FAILED',
        error: result.error,
        diagnostics: result.diagnostics,
        durationMs: result.durationMs,
        argv: result.argv,
        crate: result.crate,
      };
    }
    return {
      state: 'ok',
      ok: true,
      crate: result.crate,
      durationMs: result.durationMs,
      diagnostics: result.diagnostics,
      argv: result.argv,
      wasm: {
        fileName: result.wasm.fileName,
        sha256: result.wasm.sha256,
        bytes: result.wasm.bytes.length,
        base64: result.wasm.bytes.toString('base64'),
      },
      configurationDigest: state.discovery.configurationDigest,
    };
  });
  ipcMain.handle('sorobox:cancel-build', async (event) => {
    assertSender(event);
    const controller = activeBuilds.get(event.sender.id);
    if (controller) controller.cancel();
    return { cancelled: Boolean(controller) };
  });
  ipcMain.handle('sorobox:watch-start', async (event, payload) => {
    assertSender(event);
    const grantId = validateGrantId(payload?.grantId);
    const module = await rustIpc();
    const store = rustStore(module);
    const state = store.trustState(grantId);
    if (!state.grant || !state.discovery) throw Error('Folder grant not found.');
    if (!state.trusted) throw Error('Approve this exact workspace configuration before watching it.');
    const previous = activeWatchers.get(event.sender.id);
    if (previous) previous.stop();
    const intervalMs = Math.min(5000, Math.max(300, Number(payload?.intervalMs) || 800));
    const sender = event.sender;
    const watcher = module.watchWorkspace(state.grant.canonicalRoot, {
      intervalMs,
      onChange: (paths, discovery) => {
        if (!sender.isDestroyed())
          sender.send('sorobox:workspace-changed', {
            grantId,
            paths: paths.slice(0, 20),
            configurationDigest: discovery.configurationDigest,
          });
      },
      onError: (error) => {
        if (!sender.isDestroyed()) sender.send('sorobox:workspace-watch-error', { grantId, message: error.message });
      },
    });
    activeWatchers.set(event.sender.id, { ...watcher, grantId });
    return { watching: true, intervalMs };
  });
  ipcMain.handle('sorobox:watch-stop', async (event) => {
    assertSender(event);
    const watcher = activeWatchers.get(event.sender.id);
    if (watcher) watcher.stop();
    activeWatchers.delete(event.sender.id);
    return { watching: false };
  });
}
async function start() {
  const spec = backend(process.platform, useWsl ? { ...process.env, SOROBOX_USE_WSL: '1' } : process.env, appRoot, bundled);
  child = spawn(spec.command, spec.args, {
    cwd: spec.cwd,
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  const ready = new Promise((accept, reject) => {
    const timeout = setTimeout(() => reject(Error('Backend did not start within 30 seconds.')), 30000);
    const lines = createInterface({ input: child.stdout });
    child.on('error', reject);
    child.stdin.on('error', reject);
    child.once('close', () => {
      clearTimeout(timeout);
      child = null;
      if (stopping) app.exit(process.exitCode || 0);
      else if (window) fail('The local backend stopped unexpectedly.');
      else reject(Error(useWsl
        ? 'Check WSL2, the selected distribution and port 5194. Open the regular SoroBox shortcut for offline use.'
        : 'Check port 5194 and workspace permissions. Reinstall if runtime files are missing.'));
    });
    lines.on('line', (line) => {
      if (line === 'SOROBOX_READY') {
        clearTimeout(timeout);
        accept();
      }
    });
    child.stdin.write(token + '\n');
  });
  await ready;
  const profile = session.fromPartition(useWsl && bundled ? 'persist:sorobox-wsl' : 'persist:sorobox');
  profile.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
  profile.setPermissionCheckHandler(() => false);
  profile.webRequest.onBeforeSendHeaders({ urls: [origin + '/*'] }, (details, done) => {
    details.requestHeaders['X-SoroBox-Desktop'] = token;
    done({ requestHeaders: details.requestHeaders });
  });
  window = new BrowserWindow({
    icon: join(appRoot, 'dist', 'web', 'sorobox-dark.png'),
    width: 1440,
    height: 940,
    minWidth: 760,
    minHeight: 580,
    show: false,
    autoHideMenuBar: true,
    backgroundColor: '#101114',
    title: 'SoroBox',
    webPreferences: {
      session: profile,
      preload: resolve(__dirname, 'preload.cjs'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      webviewTag: false,
    },
  });
  registerIpc();
  window.webContents.setWindowOpenHandler(({ url }) => {
    try {
      if (new URL(url).origin === origin) void window.loadURL(url);
      else openExternal(url);
    } catch {}
    return { action: 'deny' };
  });
  window.webContents.on('will-navigate', (e, url) => {
    try {
      if (new URL(url).origin !== origin) {
        e.preventDefault();
        openExternal(url);
      }
    } catch {
      e.preventDefault();
    }
  });
  window.webContents.on('will-redirect', (e, url) => {
    try {
      if (new URL(url).origin !== origin) e.preventDefault();
    } catch {
      e.preventDefault();
    }
  });
  window.on('closed', () => {
    stopAllDesktopWatchers();
  });
  await window.loadURL(origin + '/sandbox');
  if (!smoke) {
    window.show();
    return;
  }
  const restoring = process.argv.includes('--restore');
  const status = await window.webContents.executeJavaScript(`(async()=>{
    for(let i=0;i<100&&!document.querySelector('.overview');i++)await new Promise(r=>setTimeout(r,100));
    const result=await fetch('/api/playground/artifacts');
    const lab=await (await fetch('/api/playground/lab')).json();
    const diagnostics=await window.soroboxDesktop.getDiagnostics();
    const restoring=${restoring};
    if(!restoring){
      if(lab.environments.length)throw Error('Expected an empty desktop profile.');
      const response=await fetch('/api/playground/lab',{
        method:'POST',
        headers:{'Content-Type':'application/json','X-SoroBox-Session':lab.csrf},
        body:JSON.stringify({action:'environment',requestId:crypto.randomUUID(),
          environment:{name:'Desktop test',signed:true,actors:[{name:'Alice',xlm:'10'}]}})
      });
      if(!response.ok)throw Error('Failed to save a desktop environment.');
      document.querySelector('[role=switch]').click();
    }else if(lab.environments.length!==1 || !lab.environments[0].signed || lab.environments[0].name!=='Desktop test'){
      throw Error('Desktop environment was lost on restart.');
    }
    const theme=getComputedStyle(document.documentElement).colorScheme;
    const logo=document.querySelector('.brand-mark');
    await logo?.decode();
    return {sandboxed:window.soroboxDesktop.sandboxed,overview:!!document.querySelector('.overview'),backend:result.ok&&(await result.json()).enabled,node:typeof process,theme,logo:!!logo?.naturalWidth,diagnosticsReady:diagnostics.ready,preload:typeof window.soroboxDesktop==='object'};
  })()`);
  if (
    !status.sandboxed ||
    !status.overview ||
    !status.backend ||
    status.node !== 'undefined' ||
    !status.logo ||
    status.theme !== 'light' ||
    !status.diagnosticsReady ||
    !status.preload
  )
    throw Error('Desktop startup check failed: ' + JSON.stringify(status));
  profile.flushStorageData();
  if (process.platform === 'win32')
    await writeFile(join(app.getPath('userData'), restoring ? 'restore.json' : 'create.json'), JSON.stringify(status));
  console.log(restoring ? 'SoroBox desktop restored' : 'SoroBox desktop ready', status);
  app.quit();
}
app.on('window-all-closed', () => app.quit());
app.on('before-quit', (event) => {
  stopAllDesktopWatchers();
  if (!child) return;
  event.preventDefault();
  if (stopping) return;
  stopping = true;
  child.stdin.end('stop\n');
});
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => {
    window?.show();
    window?.focus();
  });
  app
    .whenReady()
    .then(start)
    .catch((e) => fail(e.message));
}
