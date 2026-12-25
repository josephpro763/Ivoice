const { app, BrowserWindow, ipcMain, dialog, shell, session, globalShortcut, powerSaveBlocker, nativeTheme } = require('electron');
const path = require('path');
const fs = require('fs');
const { defaults, clean } = require('./shared/schema.js');
const updater = require('./updater.js');

const INDEX = path.join(__dirname, 'renderer', 'index.html');
let win = null;
let settings = { ...defaults };
let busy = null; // 'recording' | 'unsaved' | null
let blocker = null;

const settingsFile = () => path.join(app.getPath('userData'), 'ajustes.json');
const folder = () => settings.folder || path.join(app.getPath('music'), 'Ivoice');

function loadSettings() {
  try {
    const raw = JSON.parse(fs.readFileSync(settingsFile(), 'utf8'));
    for (const k of Object.keys(defaults)) if (k in raw) settings[k] = clean(k, raw[k]);
  } catch { /* primera vez o archivo dañado: valores por defecto */ }
}
function saveSettings() {
  const tmp = settingsFile() + '.tmp';
  fs.mkdirSync(path.dirname(tmp), { recursive: true });
  fs.writeFileSync(tmp, JSON.stringify(settings, null, 2));
  fs.renameSync(tmp, settingsFile());
}

const send = (ch, data) => { if (win && !win.isDestroyed()) win.webContents.send(ch, data); };

function applyShortcut() {
  globalShortcut.unregisterAll();
  if (!settings.shortcut) return true;
  try { return globalShortcut.register(settings.shortcut, () => send('toggle-record')); } catch { return false; }
}

function createWindow() {
  win = new BrowserWindow({
    width: 1120, height: 740, minWidth: 820, minHeight: 600,
    title: 'Ivoice',
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#141a1a' : '#eef1ee',
    autoHideMenuBar: true,
    alwaysOnTop: settings.alwaysOnTop,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), backgroundThrottling: false },
  });
  win.setMenu(null);
  win.loadFile(INDEX);
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.on('close', (e) => {
    if (!busy) return;
    const r = dialog.showMessageBoxSync(win, {
      type: 'warning', buttons: ['Volver', 'Salir y perderla'], defaultId: 0, cancelId: 0, title: 'Ivoice',
      message: busy === 'recording' ? 'Hay una grabación en curso.' : 'La última grabación no está guardada.',
      detail: 'Si sales ahora, se pierde.',
    });
    if (r === 0) e.preventDefault();
    else busy = null;
  });
  win.on('closed', () => { win = null; });
}

// Solo se aceptan archivos .mp3 que estén directamente en la carpeta de grabaciones.
function inFolder(name) {
  if (typeof name !== 'string' || path.basename(name) !== name || !/\.mp3$/i.test(name)) throw new Error('Archivo no válido');
  return path.join(folder(), name);
}
function safeName(name) {
  const n = String(name).replace(/[<>:"/\\|?*\x00-\x1f]/g, '-').replace(/[. ]+$/, '').trim().slice(0, 120);
  return !n || /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(n) ? 'Ivoice ' + n : n;
}
async function writeNew(dir, base, bytes) {
  await fs.promises.mkdir(dir, { recursive: true });
  for (let i = 1; ; i++) {
    const file = path.join(dir, `${base}${i > 1 ? ` (${i})` : ''}.mp3`);
    try { await fs.promises.writeFile(file, bytes, { flag: 'wx' }); return path.basename(file); }
    catch (e) { if (e.code !== 'EEXIST') throw e; }
  }
}

function setupIpc() {
  const handle = (ch, fn) => ipcMain.handle(ch, (_e, ...a) => fn(...a));
  handle('init', () => ({
    settings, folder: folder(), version: app.getVersion(), update: updater.state(),
    wasm: fs.readFileSync(require.resolve('wasm-media-encoders/wasm/mp3')),
  }));
  handle('set', (key, value) => {
    const v = clean(key, value);
    if (v === undefined) return { settings };
    settings[key] = v;
    saveSettings();
    let warning = null;
    if (key === 'shortcut' && !applyShortcut()) warning = 'Otro programa ya usa ese atajo. Elige otro.';
    if (key === 'alwaysOnTop') win.setAlwaysOnTop(v);
    if (key === 'theme') nativeTheme.themeSource = v;
    if (['repo', 'autoCheck', 'checkMinutes', 'autoInstall'].includes(key)) updater.configure(settings, key === 'repo');
    return { settings, folder: folder(), warning };
  });
  handle('choose-folder', async () => {
    const r = await dialog.showOpenDialog(win, { properties: ['openDirectory', 'createDirectory'], defaultPath: folder() });
    if (!r.canceled) { settings.folder = r.filePaths[0]; saveSettings(); }
    return { settings, folder: folder() };
  });
  handle('open-folder', async () => { await fs.promises.mkdir(folder(), { recursive: true }); return shell.openPath(folder()); });
  handle('save', (name, bytes) => writeNew(folder(), safeName(name), Buffer.from(bytes)));
  handle('save-as', async (name, bytes) => {
    const r = await dialog.showSaveDialog(win, {
      title: 'Descargar MP3', defaultPath: path.join(app.getPath('downloads'), safeName(name) + '.mp3'),
      filters: [{ name: 'Audio MP3', extensions: ['mp3'] }],
    });
    if (r.canceled) return null;
    await fs.promises.writeFile(r.filePath, Buffer.from(bytes));
    return r.filePath;
  });
  handle('list', async () => {
    let names = [];
    try { names = await fs.promises.readdir(folder()); } catch { return []; }
    const rows = await Promise.all(names.filter((n) => /\.mp3$/i.test(n)).map(async (name) => {
      try { const st = await fs.promises.stat(path.join(folder(), name)); return { name, size: st.size, time: st.mtimeMs }; }
      catch { return null; }
    }));
    return rows.filter(Boolean).sort((a, b) => b.time - a.time);
  });
  handle('read', (name) => fs.promises.readFile(inFolder(name)));
  handle('reveal', (name) => shell.showItemInFolder(inFolder(name)));
  handle('trash', (name) => shell.trashItem(inFolder(name)));
  handle('busy', (b) => {
    busy = b === 'recording' || b === 'unsaved' ? b : null;
    if (busy === 'recording' && blocker === null) blocker = powerSaveBlocker.start('prevent-app-suspension');
    if (busy !== 'recording' && blocker !== null) { powerSaveBlocker.stop(blocker); blocker = null; }
    updater.setBusy(!!busy);
  });
  handle('update-check', () => updater.check(true));
  handle('update-install', () => updater.install());
  handle('update-later', () => updater.later());
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
  app.whenReady().then(() => {
    app.setAppUserModelId('com.josephpro763.ivoice');
    loadSettings();
    nativeTheme.themeSource = settings.theme;
    // La página es local y solo necesita el micrófono.
    session.defaultSession.setPermissionRequestHandler((_wc, perm, cb, d) => cb(perm === 'media' && !(d.mediaTypes || []).includes('video')));
    setupIpc();
    createWindow();
    applyShortcut();
    updater.start(settings, (s) => send('update', s));
  });
  app.on('will-quit', () => globalShortcut.unregisterAll());
  app.on('window-all-closed', () => app.quit());
}
