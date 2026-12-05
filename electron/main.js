const { app, BrowserWindow, ipcMain, dialog, session, screen, desktopCapturer, globalShortcut } = require('electron');
const path = require('path');
const fs = require('fs');
const http = require('http');
const { spawn } = require('child_process');
let autoUpdater = null;
try { autoUpdater = require('electron-updater').autoUpdater; } catch (_) {}
const PORT = 8765;
let py = null, win = null, overlay = null, closing = false, restarts = 0;
let upd = { state: 'idle', msg: '' };

if (!app.requestSingleInstanceLock()) app.quit();
app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
app.setAppUserModelId('com.gamehubx.app');

const CFG = () => path.join(app.getPath('userData'), 'config.json');
const readCfg = () => { try { return JSON.parse(fs.readFileSync(CFG(), 'utf8')); } catch (_) { return { autoUpdate: true }; } };
const writeCfg = c => { try { fs.writeFileSync(CFG(), JSON.stringify(c)); } catch (_) {} };

function startBackend() {
  // The engine's output goes to %APPDATA%\GAMEHUBX\backend.log so a problem can always be diagnosed.
  const dir = path.join(app.getPath('appData'), 'GAMEHUBX');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'backend.log');
  let flag = 'a'; try { if (fs.statSync(file).size > 1e6) flag = 'w'; } catch (_) {}
  const log = fs.openSync(file, flag);
  const exe = app.isPackaged ? path.join(process.resourcesPath, 'backend', 'backend.exe') : path.join(__dirname, '..', 'venv', 'Scripts', 'python.exe');
  const args = app.isPackaged ? [] : [path.join(__dirname, '..', 'backend', 'main.py')];
  fs.writeSync(log, '\n--- start ' + new Date().toISOString() + ' ' + exe + '\n');
  py = spawn(exe, args, { windowsHide: true, stdio: ['ignore', log, log] });
  py.on('error', e => { try { fs.writeSync(log, 'SPAWN ERROR: ' + e + '\n'); } catch (_) {} });
  py.on('exit', code => { try { fs.writeSync(log, 'ENGINE EXITED code=' + code + '\n'); } catch (_) {} if (!closing && restarts < 3) { restarts++; setTimeout(startBackend, 1500); } }); // self-heal
}
function createWindow() {
  win = new BrowserWindow({
    width: 1320, height: 840, minWidth: 1100, minHeight: 700, backgroundColor: '#090B12', autoHideMenuBar: true, title: 'GAMEHUB X',
    icon: path.join(__dirname, '..', 'build', 'icon.ico'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false }
  });
  win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
  win.webContents.on('render-process-gone', () => { if (!closing) win.reload(); });
}
// In-game companion: a separate always-on-top window (works with borderless-windowed games). It never injects into games.
function toggleOverlay() {
  if (!overlay || overlay.isDestroyed()) {
    const { width, height } = screen.getPrimaryDisplay().workAreaSize;
    overlay = new BrowserWindow({
      width: 400, height: 520, x: width - 420, y: height - 540, frame: false, transparent: true, alwaysOnTop: true, skipTaskbar: true,
      resizable: false, show: false, hasShadow: false,
      webPreferences: { preload: path.join(__dirname, 'preload-overlay.js'), contextIsolation: true, nodeIntegration: false }
    });
    overlay.setAlwaysOnTop(true, 'screen-saver');
    overlay.loadFile(path.join(__dirname, '..', 'renderer', 'overlay.html'));
    overlay.once('ready-to-show', () => overlay.showInactive());
    return;
  }
  overlay.isVisible() ? overlay.hide() : overlay.showInactive();
}
const FILTERS = {
  exe: [{ name: 'Program', extensions: ['exe'] }],
  video: [{ name: 'Video', extensions: ['mp4', 'mkv', 'mov', 'webm', 'avi'] }],
  image: [{ name: 'Image', extensions: ['png', 'jpg', 'jpeg', 'webp'] }]
};
ipcMain.handle('pick-file', async (_e, kind) => {
  const r = await dialog.showOpenDialog(win, { properties: ['openFile'], filters: FILTERS[kind] || [] });
  return r.canceled ? null : r.filePaths[0];
});
ipcMain.handle('pick-folder', async () => {
  const r = await dialog.showOpenDialog(win, { properties: ['openDirectory'] });
  return r.canceled ? null : r.filePaths[0];
});
// Screenshot only when the player presses the button, one picture each time.
ipcMain.handle('capture', async () => {
  const wasOpen = overlay && !overlay.isDestroyed() && overlay.isVisible();
  if (wasOpen) { overlay.hide(); await new Promise(r => setTimeout(r, 200)); }
  try {
    const src = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 1280, height: 720 } });
    return src[0] ? src[0].thumbnail.toJPEG(70).toString('base64') : null;
  } finally { if (wasOpen) overlay.showInactive(); }
});
ipcMain.handle('engine-state', () => ({ restarts, alive: !!py && py.exitCode === null && py.signalCode === null }));
ipcMain.handle('engine-log', () => { try { const b = fs.readFileSync(path.join(app.getPath('appData'), 'GAMEHUBX', 'backend.log')); return b.slice(-2500).toString('utf8'); } catch (_) { return 'No engine log yet.'; } });
ipcMain.handle('overlay-toggle', () => toggleOverlay());
ipcMain.handle('overlay-hide', () => { if (overlay && !overlay.isDestroyed()) overlay.hide(); });

function setUpd(state, msg) { upd = { state, msg }; for (const w of [win]) if (w && !w.isDestroyed()) w.webContents.send('upd', upd); }
function initUpdater() {
  if (!autoUpdater || !app.isPackaged) { setUpd('dev', 'Updates work in the installed version (not in developer mode).'); return; }
  autoUpdater.autoDownload = false; autoUpdater.autoInstallOnAppQuit = true; autoUpdater.allowPrerelease = true;
  autoUpdater.on('checking-for-update', () => setUpd('checking', 'Checking for updates...'));
  autoUpdater.on('update-available', i => setUpd('available', 'Update available: version ' + i.version));
  autoUpdater.on('download-progress', p => setUpd('downloading', 'Downloading update: ' + Math.round(p.percent) + '%'));
  autoUpdater.on('update-not-available', () => setUpd('latest', 'You have the latest version.'));
  autoUpdater.on('update-downloaded', i => setUpd('ready', 'Version ' + i.version + ' is ready. Restart to update.'));
  autoUpdater.on('error', () => setUpd('error', 'Could not check for updates (offline, or updates are not set up yet).'));
  const check = () => { if (readCfg().autoUpdate !== false) autoUpdater.checkForUpdates().catch(() => {}); };
  setTimeout(check, 10000); setInterval(check, 6 * 3600 * 1000);
}
ipcMain.handle('upd-check', () => { if (autoUpdater && app.isPackaged) autoUpdater.checkForUpdates().catch(() => {}); return upd; });
ipcMain.handle('upd-download', () => { if (autoUpdater && upd.state === 'available') autoUpdater.downloadUpdate().catch(() => {}); });
ipcMain.handle('upd-install', () => { if (autoUpdater && upd.state === 'ready') autoUpdater.quitAndInstall(); });
ipcMain.handle('upd-auto', (_e, on) => writeCfg({ ...readCfg(), autoUpdate: !!on }));

app.whenReady().then(() => {
  // microphone is only used when the player presses a mic button
  session.defaultSession.setPermissionRequestHandler((_wc, perm, cb) => cb(perm === 'media'));
  startBackend();
  createWindow(); initUpdater(); // the window waits for the engine itself, so a slow first start is fine
  globalShortcut.register('Control+Shift+G', toggleOverlay);
});
app.on('will-quit', () => globalShortcut.unregisterAll());
app.on('before-quit', e => {
  if (closing || !py) return;
  e.preventDefault(); closing = true;
  const req = http.request({ host: '127.0.0.1', port: PORT, path: '/api/rec/stop', method: 'POST', timeout: 18000 }, r => { r.resume(); r.on('end', fin); });
  req.on('error', fin); req.on('timeout', fin); req.end();
  function fin() { try { py.kill(); } catch (_) {} app.exit(0); }
});
app.on('window-all-closed', () => app.quit());
