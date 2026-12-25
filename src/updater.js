// Actualizaciones desde las "Releases" del repositorio de GitHub elegido.
const { app } = require('electron');
const { autoUpdater } = require('electron-updater');
const { parseRepo } = require('./shared/schema.js');

const WAIT = 15; // segundos para poder posponer antes de reiniciar
let cfg = null, notify = () => {}, timer = null, countdown = null;
let busy = false, ready = false, postponed = false, checking = false;
let st = { status: 'idle', text: '' };

const state = () => st;
function set(status, text, extra = {}) { st = { status, text, ...extra }; notify(st); }

function explain(err) {
  const m = String((err && err.message) || err);
  if (/404|No published versions|Unable to find latest version|latest\.yml/i.test(m)) return 'Ese repositorio no existe, es privado o todavía no tiene versiones publicadas.';
  if (/ENOTFOUND|ETIMEDOUT|ECONN|ERR_INTERNET|ERR_NAME|ERR_NETWORK|ERR_CONNECTION/i.test(m)) return 'No hay conexión con GitHub.';
  if (/403|429|rate limit/i.test(m)) return 'GitHub pide esperar un poco. Prueba más tarde.';
  return 'No se pudo actualizar: ' + m.split('\n')[0].slice(0, 160);
}

async function check(manual) {
  if (checking || ready) return st;
  const repo = parseRepo(cfg.repo);
  if (!repo) { set('error', 'Escribe el repositorio como usuario/repositorio.'); return st; }
  if (!app.isPackaged) { if (manual) set('idle', 'Las actualizaciones funcionan en la versión instalada.'); return st; }
  checking = true;
  try {
    autoUpdater.setFeedURL({ provider: 'github', ...repo });
    const r = await autoUpdater.checkForUpdates();
    if (r && r.downloadPromise) await r.downloadPromise;
  } catch (e) { set('error', explain(e)); }
  finally { checking = false; }
  return st;
}

function stopCountdown() { clearInterval(countdown); countdown = null; }

// Instala sola únicamente si no hay nada grabándose ni sin guardar.
function maybeInstall() {
  stopCountdown();
  if (!ready) return;
  const v = st.version;
  if (busy || postponed || !cfg.autoInstall) {
    set('ready', `Versión ${v} lista. Se instalará al cerrar Ivoice.`, { version: v });
    return;
  }
  let left = WAIT;
  const tick = () => {
    if (left <= 0) { install(); return; }
    set('ready', `Versión ${v} lista. Ivoice se reinicia en ${left} s.`, { version: v, counting: true });
    left--;
  };
  tick();
  countdown = setInterval(tick, 1000);
}

function install() { if (!ready || busy) return; stopCountdown(); autoUpdater.quitAndInstall(true, true); }
function later() { postponed = true; maybeInstall(); }
function setBusy(b) { if (b === busy) return; busy = b; maybeInstall(); }

function configure(s, now) {
  cfg = s;
  clearInterval(timer);
  if (cfg.autoCheck) timer = setInterval(() => check(false), cfg.checkMinutes * 60000);
  if (now) check(true);
  if (ready) maybeInstall();
}

function start(s, cb) {
  notify = cb;
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.logger = null;
  autoUpdater.on('checking-for-update', () => set('checking', 'Buscando una versión nueva…'));
  autoUpdater.on('update-not-available', () => set('current', `Tienes la última versión (${app.getVersion()}).`));
  autoUpdater.on('update-available', (i) => set('downloading', `Descargando la versión ${i.version}…`, { version: i.version, pct: 0 }));
  autoUpdater.on('download-progress', (p) => set('downloading', `Descargando la versión ${st.version}: ${Math.round(p.percent)} %`, { version: st.version, pct: p.percent }));
  autoUpdater.on('update-downloaded', (i) => { ready = true; st = { ...st, version: i.version }; maybeInstall(); });
  autoUpdater.on('error', (e) => { if (!ready) set('error', explain(e)); });
  configure(s, false);
  if (cfg.autoCheck) setTimeout(() => check(false), 4000);
}

module.exports = { start, configure, check, install, later, setBusy, state };
