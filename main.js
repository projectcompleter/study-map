'use strict';
const { app, BrowserWindow, ipcMain, dialog, shell, protocol, net, Menu, nativeTheme } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { pathToFileURL } = require('url');
const { Store, DATA_NAME, INDEX } = require('./sync');

if (process.env.STUDYMAP_USER_DATA) app.setPath('userData', process.env.STUDYMAP_USER_DATA);

protocol.registerSchemesAsPrivileged([
  { scheme: 'smfile', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, bypassCSP: true } }
]);

let store, win = null, watcher = null, watchDebounce = null;

/* ---------- finding Google Drive ---------- */
function detectDrive() {
  const found = [], home = os.homedir();
  try {
    if (process.platform === 'darwin') {
      const base = path.join(home, 'Library', 'CloudStorage');
      if (fs.existsSync(base)) for (const n of fs.readdirSync(base)) {
        if (n.startsWith('GoogleDrive')) { const p = path.join(base, n, 'My Drive'); if (fs.existsSync(p)) found.push(p); }
      }
    } else if (process.platform === 'win32') {
      for (const L of 'GHIJKLMNOPQRSTUVWXYZDEF') { const p = L + ':\\My Drive'; try { if (fs.existsSync(p)) found.push(p); } catch (e) { /* ignore */ } }
    }
    for (const n of ['Google Drive', 'GoogleDrive']) {
      const p = path.join(home, n);
      if (fs.existsSync(p)) { const mine = path.join(p, 'My Drive'); found.push(fs.existsSync(mine) ? mine : p); }
    }
  } catch (e) { /* ignore */ }
  return [...new Set(found)];
}

/* ---------- window ---------- */
function bg() { return nativeTheme.shouldUseDarkColors ? '#0C121D' : '#F1F3F7'; }
function createWindow() {
  win = new BrowserWindow({
    width: 1280, height: 860, minWidth: 380, minHeight: 560,
    title: 'Study Map', backgroundColor: bg(), autoHideMenuBar: true, show: false,
    icon: path.join(__dirname, 'build', 'icon.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false }
  });
  win.once('ready-to-show', () => win.show());
  win.webContents.setWindowOpenHandler(({ url }) => { openLink(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('file://')) { e.preventDefault(); openLink(url); } });
  win.on('focus', () => peek());
  win.on('closed', () => { win = null; });
  loadScreen();
}
function loadScreen() {
  if (!store.hasDir()) win.loadFile(path.join(__dirname, 'app', 'setup.html'));
  else win.loadFile(path.join(__dirname, 'app', 'index.html'));
}
function openLink(url) {
  if (url.startsWith('smfile:')) {
    try { const p = store.findFile(new URL(url).pathname.replace(/^\//, '')); if (p) shell.openPath(p); } catch (e) { /* ignore */ }
  } else if (/^https:\/\//i.test(url)) shell.openExternal(url);
}
function send(ch, ...a) { if (win && !win.isDestroyed()) win.webContents.send(ch, ...a); }

/* ---------- watching the folder ---------- */
function watchFolder() {
  try { if (watcher) watcher.close(); } catch (e) { /* ignore */ }
  watcher = null;
  if (!store.hasDir() || !store.reachable()) return;
  try {
    store.ensureDir();
    watcher = fs.watch(store.dir, { persistent: false }, (_ev, name) => {
      if (name && !/^(subjects|subject-[a-z0-9-]+)\.json$/.test(name)) return;
      clearTimeout(watchDebounce); watchDebounce = setTimeout(peek, 900);
    });
    watcher.on('error', () => { /* focus checks still work */ });
  } catch (e) { /* focus checks still work */ }
}
function peek() {
  if (!win || !store.hasDir()) return;
  for (const r of store.peekAll()) {
    if (r.external) send('external', r.name, r.external, r.notice || 'Updated from your other laptop');
    else if (r.notice) send('notice', r.notice);
  }
}

/* ---------- IPC ---------- */
const openDoc = (name) => (name === INDEX ? store.openIndex() : store.open(name));
ipcMain.on('data:readSync', (e, name) => {
  try { const r = openDoc(name); e.returnValue = r.json; if (r.notice) setTimeout(() => send('notice', r.notice), 1200); }
  catch (err) { e.returnValue = null; }
});
ipcMain.on('data:writeSync', (e, name, json, updatedAt) => { try { e.returnValue = store.write(name, json, updatedAt); } catch (err) { e.returnValue = { ok: false }; } });
ipcMain.handle('data:write', (_e, name, json, updatedAt) => {
  const r = store.write(name, json, updatedAt);
  if (r.external) setTimeout(() => send('external', name, r.external, r.note), 50);
  return { ok: r.ok, synced: r.synced };
});
ipcMain.handle('data:ack', (_e, name, u) => { store.ack(name, u); });
ipcMain.handle('data:peek', () => { peek(); });
ipcMain.handle('lib:stats', (_e, names) => {
  const out = {};
  for (const n of names || []) { try { out[n] = store.stats(n); } catch (e) { out[n] = null; } }
  return out;
});
ipcMain.handle('lib:archive', (_e, name) => { store.archive(name); });
ipcMain.handle('file:save', (_e, buf, name) => store.saveFile(buf, name));
ipcMain.handle('file:delete', (_e, id) => { store.deleteFile(id); });
ipcMain.handle('app:info', () => ({
  dir: store.dir, reachable: store.reachable(), lastSyncAt: store.cfg.lastSyncAt || 0,
  platform: process.platform, version: app.getVersion(), drive: detectDrive()
}));
ipcMain.handle('app:reveal', () => { if (store.ensureDir()) shell.openPath(store.dir); });

async function pickAndSwitch(defaultPath, firstTime) {
  const r = await dialog.showOpenDialog(win, {
    title: 'Choose where to keep your study map',
    message: 'Pick a folder inside Google Drive (for example My Drive). A folder named "' + DATA_NAME + '" is created inside it.',
    defaultPath: defaultPath || undefined, properties: ['openDirectory', 'createDirectory']
  });
  if (r.canceled || !r.filePaths[0]) return { changed: false };
  return applyFolder(r.filePaths[0], firstTime);
}
async function applyFolder(picked, firstTime) {
  let mode = 'copy';
  if (store.folderHasData(picked)) {
    if (firstTime) mode = 'use';
    else {
      const c = await dialog.showMessageBox(win, {
        type: 'question', title: 'That folder already has a study map',
        message: 'That folder already contains a study map.',
        detail: 'You can open the one in the folder, or replace it with the map on this laptop. Whichever you pick, a backup of this laptop\'s current map is kept.',
        buttons: ['Open the one in the folder', 'Replace it with this laptop\'s map', 'Cancel'], defaultId: 0, cancelId: 2
      });
      if (c.response === 2) return { changed: false };
      mode = c.response === 0 ? 'use' : 'copy';
    }
  }
  try { store.switchTo(picked, mode); } catch (e) {
    dialog.showErrorBox('Could not use that folder', String(e.message || e)); return { changed: false };
  }
  watchFolder();
  return { changed: true, dir: store.dir };
}
ipcMain.handle('app:chooseFolder', async () => {
  const r = await pickAndSwitch(store.hasDir() ? path.dirname(store.dir) : (detectDrive()[0] || app.getPath('documents')), false);
  return r;
});
ipcMain.handle('setup:info', () => ({ drive: detectDrive(), documents: app.getPath('documents'), platform: process.platform }));
ipcMain.handle('setup:choose', async (_e, mode) => {
  let r = { changed: false };
  if (mode === 'drive') { const d = detectDrive()[0]; if (d) r = await applyFolder(d, true); }
  else if (mode === 'pick') r = await pickAndSwitch(detectDrive()[0] || app.getPath('documents'), true);
  else if (mode === 'local') r = await applyFolder(app.getPath('documents'), true);
  if (r.changed) { watchFolder(); win.loadFile(path.join(__dirname, 'app', 'index.html')); }
  return r;
});

/* ---------- start ---------- */
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
  app.whenReady().then(() => {
    store = new Store(app.getPath('userData'));
    protocol.handle('smfile', (req) => {
      try {
        const p = store.findFile(new URL(req.url).pathname.replace(/^\//, ''));
        if (p) return net.fetch(pathToFileURL(p).toString());
      } catch (e) { /* fall through */ }
      return new Response('Not found', { status: 404 });
    });
    const isMac = process.platform === 'darwin';
    Menu.setApplicationMenu(Menu.buildFromTemplate([
      ...(isMac ? [{ role: 'appMenu' }] : []),
      { role: 'editMenu' },
      { label: 'View', submenu: [{ role: 'reload' }, { role: 'togglefullscreen' }, { type: 'separator' }, { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }] },
      { role: 'windowMenu' }
    ]));
    createWindow();
    watchFolder();
    app.on('activate', () => { if (!BrowserWindow.getAllWindows().length) createWindow(); });
  });
  app.on('window-all-closed', () => app.quit());
}
