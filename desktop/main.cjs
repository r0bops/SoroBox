const { app, BrowserWindow, dialog, session, shell } = require('electron');
const { spawn } = require('node:child_process');
const { randomBytes } = require('node:crypto');
const { resolve } = require('node:path');
const { createInterface } = require('node:readline');
const { backend } = require('./backend.cjs');
const origin = 'http://127.0.0.1:5194';
const token = randomBytes(32).toString('hex');
const smoke = process.argv.includes('--smoke');
let child,
  window,
  stopping = false;
app.setName('SoroBox');
if (smoke) {
  if (
    process.platform !== 'linux' ||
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
  const target = new URL(url);
  if (target.protocol === 'https:' && ['github.com', 'developers.stellar.org'].includes(target.hostname))
    void shell.openExternal(target.href);
}
async function start() {
  const spec = backend(process.platform, process.env, resolve(__dirname, '..'));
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
      else reject(Error('Check the local build, Node version and port 5194.'));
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
  const profile = session.fromPartition('persist:sorobox');
  profile.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
  profile.setPermissionCheckHandler(() => false);
  profile.webRequest.onBeforeSendHeaders({ urls: [origin + '/*'] }, (details, done) => {
    details.requestHeaders['X-SoroBox-Desktop'] = token;
    done({ requestHeaders: details.requestHeaders });
  });
  window = new BrowserWindow({
    width: 1440,
    height: 940,
    minWidth: 760,
    minHeight: 580,
    show: false,
    autoHideMenuBar: true,
    backgroundColor: '#101114',
    webPreferences: {
      session: profile,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      webviewTag: false,
    },
  });
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (new URL(url).origin === origin) void window.loadURL(url);
    else openExternal(url);
    return { action: 'deny' };
  });
  window.webContents.on('will-navigate', (e, url) => {
    if (new URL(url).origin !== origin) {
      e.preventDefault();
      openExternal(url);
    }
  });
  window.webContents.on('will-redirect', (e, url) => {
    if (new URL(url).origin !== origin) e.preventDefault();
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
    return {overview:!!document.querySelector('.overview'),backend:result.ok&&(await result.json()).enabled,node:typeof process,theme,logo:!!logo?.naturalWidth};
  })()`);
  if (
    !status.overview ||
    !status.backend ||
    status.node !== 'undefined' ||
    !status.logo ||
    status.theme !== 'light'
  )
    throw Error('Desktop startup check failed: ' + JSON.stringify(status));
  profile.flushStorageData();
  console.log(restoring ? 'SoroBox desktop restored' : 'SoroBox desktop ready', status);
  app.quit();
}
app.on('window-all-closed', () => app.quit());
app.on('before-quit', (event) => {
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
