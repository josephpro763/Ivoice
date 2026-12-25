/* global IvoiceDSP, IvoiceSchema */
const $ = (id) => document.getElementById(id);
const api = window.ivoice;
const { tabs, items } = IvoiceSchema;
const DSP_KEYS = items.filter((i) => i.dsp).map((i) => i.key);

let S = {}, folderPath = '', version = '', upd = { status: 'idle', text: '' };
let tab = 'ear';
// idle | starting | recording | paused | finishing | rendering
let phase = 'idle';
let mic = null;          // { stream, ctx, node }
let take = null;         // { date, frames, sr, current, name, saved }
let cache = new Map();   // ajustes → resultado del MP3
let liveBars = [];
let level = 0;
let playingFile = null;  // archivo de la lista que suena
let starting = 0;        // cambia para cancelar una cuenta atrás

/* ---------- utilidades ---------- */
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
const clock = (s) => {
  s = Math.max(0, Math.floor(s));
  const p = (n) => String(n).padStart(2, '0');
  return (s >= 3600 ? Math.floor(s / 3600) + ':' : '') + p(Math.floor(s / 60) % 60) + ':' + p(s % 60);
};
let toastTimer;
function toast(text) {
  $('toast').textContent = text; $('toast').hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { $('toast').hidden = true; }, 5000);
}
const cssVar = (n) => { const p = el('i'); p.style.color = `var(${n})`; document.body.append(p); const c = getComputedStyle(p).color; p.remove(); return c; };
const cleanError = (e) => String(e.message || e).replace(/^Error invoking remote method '[^']*': (Error: )?/, '');

/* ---------- worker ---------- */
const worker = new Worker('take-worker.js');
const jobs = new Map();
let jobId = 0;
worker.onmessage = ({ data: m }) => {
  const job = jobs.get(m.id);
  if (m.type === 'progress') { if (job && job.onProgress) job.onProgress(m.pct); return; }
  if (!job) { if (m.type === 'error') toast(m.message); return; }
  jobs.delete(m.id);
  if (m.type === 'error') job.reject(new Error(m.message)); else job.resolve(m);
};
const ask = (msg, onProgress) => new Promise((resolve, reject) => {
  const id = ++jobId;
  jobs.set(id, { resolve, reject, onProgress });
  worker.postMessage({ ...msg, id });
});

/* ---------- micrófono ---------- */
function micError(e) {
  if (e.name === 'NotAllowedError') return 'Windows no deja usar el micrófono. Actívalo en Configuración > Privacidad > Micrófono.';
  if (e.name === 'NotFoundError' || e.name === 'OverconstrainedError') return 'No se encuentra el micrófono. Conéctalo o elige otro en Micrófono.';
  if (e.name === 'NotReadableError') return 'Otro programa está usando el micrófono.';
  return 'No se pudo abrir el micrófono: ' + e.message;
}
async function openMic() {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      deviceId: S.deviceId === 'default' ? undefined : { exact: S.deviceId },
      channelCount: { ideal: S.channels },
      echoCancellation: S.echoCancellation, noiseSuppression: S.noiseSuppression, autoGainControl: S.autoGainControl,
    },
  });
  let ctx;
  try {
    ctx = new AudioContext({ sampleRate: S.sampleRate, latencyHint: 'interactive' });
    await ctx.audioWorklet.addModule('../shared/dsp.js');
    await ctx.audioWorklet.addModule('recorder-worklet.js');
    const node = new AudioWorkletNode(ctx, 'ivoice-recorder', {
      outputChannelCount: [2], processorOptions: { channels: S.channels, settings: { ...S } },
    });
    ctx.createMediaStreamSource(stream).connect(node).connect(ctx.destination);
    await ctx.resume();
    const m = { stream, ctx, node, channels: S.channels };
    node.port.onmessage = ({ data }) => {
      if (data.type === 'audio') onAudio(data.chs);
      if (data.type === 'done') m.onDone();
    };
    stream.getAudioTracks()[0].onended = () => {
      if (phase === 'recording' || phase === 'paused') { toast('Se desconectó el micrófono. La grabación se ha conservado.'); stopRecording(); }
    };
    return m;
  } catch (e) {
    stream.getTracks().forEach((t) => t.stop());
    if (ctx) ctx.close();
    throw e;
  }
}
function closeMic() {
  if (!mic) return;
  mic.stream.getAudioTracks()[0].onended = null;
  mic.stream.getTracks().forEach((t) => t.stop());
  mic.ctx.close();
  mic = null; level = 0;
}

/* ---------- grabar ---------- */
function onAudio(chs) {
  let p = 0;
  for (const v of chs[0]) p = Math.max(p, Math.abs(v));
  p *= IvoiceDSP.dB(S.gain);
  level = Math.max(p, level * 0.6);
  liveBars.push(Math.min(1, p));
  take.frames += chs[0].length;
  worker.postMessage({ type: 'append', chs }, chs.map((c) => c.buffer));
  if (S.maxMinutes && phase === 'recording' && take.frames >= S.maxMinutes * 60 * take.sr) stopRecording();
}

async function startRecording() {
  if (phase !== 'idle') return;
  if (take && !take.saved && !confirm('La grabación anterior no está guardada. ¿Grabar una nueva y perderla?')) return;
  stopPlayback();
  const run = ++starting;
  setPhase('starting');
  try {
    const m = await openMic();
    if (run !== starting) { m.stream.getTracks().forEach((t) => t.stop()); m.ctx.close(); return; }
    mic = m;
    for (let n = S.countdown; n > 0; n--) {
      $('time').textContent = n;
      await new Promise((r) => setTimeout(r, 1000));
      if (run !== starting) return;
    }
  } catch (e) {
    if (run === starting) { setPhase('idle'); toast(micError(e)); }
    return;
  }
  dropCache();
  take = { date: new Date(), frames: 0, sr: mic.ctx.sampleRate, saved: false };
  liveBars = [];
  worker.postMessage({ type: 'begin', sr: take.sr, channels: mic.channels });
  mic.node.port.postMessage({ type: 'record', on: true });
  setPhase('recording');
}
function cancelStart() { starting++; closeMic(); setPhase('idle'); }

function togglePause() {
  if (phase !== 'recording' && phase !== 'paused') return;
  const on = phase === 'paused';
  mic.node.port.postMessage({ type: 'record', on });
  setPhase(on ? 'recording' : 'paused');
}

async function stopRecording() {
  if (phase !== 'recording' && phase !== 'paused') return;
  setPhase('finishing');
  await new Promise((resolve) => {
    mic.onDone = resolve;
    setTimeout(resolve, 1500); // por si el audio ya se había detenido
    mic.node.port.postMessage({ type: 'finish' });
  });
  closeMic();
  if (!take.frames) { take = null; setPhase('idle'); toast('No llegó sonido del micrófono.'); return; }
  setPhase('rendering');
  try {
    await renderTake();
    if (S.autosave) await autosave();
  } catch (e) { toast('No se pudo terminar: ' + cleanError(e)); }
  setPhase('idle');
}
const toggleRecord = () => (phase === 'starting' ? cancelStart() : phase === 'idle' ? startRecording() : stopRecording());

/* ---------- crear MP3 ---------- */
function fileName(ear) {
  const d = take.date, p = (n) => String(n).padStart(2, '0');
  const parts = {
    fecha: `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`,
    hora: `${p(d.getHours())}.${p(d.getMinutes())}.${p(d.getSeconds())}`,
    modo: ear ? 'como me oigo yo' : 'original',
  };
  return S.nameTemplate.replace(/\{(fecha|hora|modo)\}/g, (_, k) => parts[k]).trim() || 'Ivoice ' + parts.fecha;
}
function dropCache() {
  for (const r of cache.values()) URL.revokeObjectURL(r.url);
  cache = new Map();
}
async function build(settings) {
  const key = JSON.stringify(DSP_KEYS.map((k) => settings[k]));
  if (cache.has(key)) return cache.get(key);
  const tags = { TIT2: fileName(settings.earMode), TPE1: S.artist, TYER: String(take.date.getFullYear()), TSSE: 'Ivoice' };
  const r = await ask({ type: 'render', settings, tags }, (pct) => { $('status').textContent = `Creando MP3: ${pct} %`; });
  r.url = URL.createObjectURL(r.blob);
  cache.set(key, r);
  for (const [k, old] of cache) {
    if (cache.size <= 3) break;
    if (k === key || old === take.current) continue;
    URL.revokeObjectURL(old.url); cache.delete(k);
  }
  return r;
}
let renderRun = 0;
async function renderTake() {
  const run = ++renderRun, mine = take;
  const r = await build({ ...S });
  if (run !== renderRun || mine !== take) return;
  take.current = r;
  if (!playingFile) {
    const a = $('audio'), at = a.currentTime, was = !a.paused;
    a.src = r.url;
    a.currentTime = Math.min(at, Math.max(0, r.duration - 0.05));
    if (was) a.play().catch(() => {});
  }
  refresh();
}
let renderTimer;
function scheduleRender() {
  clearTimeout(renderTimer);
  if (!take || phase !== 'idle') return;
  renderTimer = setTimeout(() => { if (phase === 'idle' && take) renderTake().then(refresh, (e) => toast(cleanError(e))); }, 300);
}

async function autosave() {
  const save = async (r, name) => api.save(name, new Uint8Array(await r.blob.arrayBuffer()));
  const name = await save(take.current, fileName(S.earMode));
  if (S.saveOriginal) {
    const plain = { ...S, earMode: false, gate: false, compressor: 0, eqLow: 0, eqMid: 0, eqHigh: 0, lowCut: 0, hum: 0, trim: false, fadeIn: 0, fadeOut: 0 };
    await save(await build(plain), fileName(false) + ' (original)');
  }
  take.saved = true;
  toast('Guardado: ' + name);
  loadLibrary();
}
async function download() {
  if (!take || phase !== 'idle') return;
  setPhase('rendering');
  try {
    await renderTake(); // garantiza que lleva los últimos ajustes
    const file = await api.saveAs(fileName(S.earMode), new Uint8Array(await take.current.blob.arrayBuffer()));
    if (file) { take.saved = true; toast('Descargado: ' + file); loadLibrary(); }
  } catch (e) { toast('No se pudo descargar: ' + cleanError(e)); }
  setPhase('idle');
}

/* ---------- reproducir ---------- */
let fileUrl = null;
function stopPlayback() {
  $('audio').pause();
  if (playingFile) {
    playingFile = null;
    URL.revokeObjectURL(fileUrl);
    if (take && take.current) $('audio').src = take.current.url; else $('audio').removeAttribute('src');
    loadLibrary(); refresh();
  }
}
async function playFile(name) {
  if (playingFile === name) { stopPlayback(); refresh(); return; }
  stopPlayback();
  try {
    const bytes = await api.read(name);
    fileUrl = URL.createObjectURL(new Blob([bytes], { type: 'audio/mpeg' }));
    playingFile = name;
    $('audio').src = fileUrl;
    await $('audio').play();
  } catch (e) { toast('No se pudo reproducir: ' + cleanError(e)); }
  loadLibrary(); refresh();
}
function togglePlay() {
  if (!take || !take.current || phase !== 'idle') return;
  if (playingFile) stopPlayback();
  const a = $('audio');
  if (a.paused) a.play().catch((e) => toast(e.message)); else a.pause();
}
$('audio').onended = () => { if (playingFile) stopPlayback(); refresh(); };
$('audio').onplay = $('audio').onpause = () => refresh();

async function loadLibrary() {
  const list = await api.list();
  const can = phase === 'idle';
  $('library').replaceChildren(...(list.length ? list.map((f) => {
    const act = (text, fn) => el('button', { className: 'link', textContent: text, onclick: fn, disabled: !can });
    return el('li', {},
      act(playingFile === f.name ? 'Parar' : 'Oír', () => playFile(f.name)),
      el('span', { className: 'name', textContent: f.name.replace(/\.mp3$/i, ''), title: f.name }),
      el('span', { className: 'size', textContent: f.size > 1e6 ? (f.size / 1e6).toFixed(1).replace('.', ',') + ' MB' : Math.ceil(f.size / 1e3) + ' KB' }),
      act('Mostrar', () => api.reveal(f.name)),
      act('Borrar', async () => {
        if (!confirm(`¿Enviar «${f.name}» a la papelera?`)) return;
        if (playingFile === f.name) stopPlayback();
        try { await api.trash(f.name); } catch (e) { toast('No se pudo borrar: ' + cleanError(e)); }
        loadLibrary();
      }));
  }) : [el('li', { className: 'empty', textContent: 'Tus grabaciones guardadas aparecerán aquí.' })]));
}

/* ---------- pantalla ---------- */
function setPhase(p) {
  const before = phase;
  phase = p;
  const live = ['starting', 'recording', 'paused', 'finishing', 'rendering'].includes(p);
  api.busy(live ? 'recording' : take && !take.saved ? 'unsaved' : null);
  refresh();
  if ((before === 'idle') !== (p === 'idle')) { loadLibrary(); renderPanel(); }
  if (p === 'idle') scheduleRender(); // por si se cambió un ajuste mientras tanto
}
function refresh() {
  const rec = phase === 'recording' || phase === 'paused';
  const has = !!(take && take.current);
  document.body.classList.toggle('recording', phase === 'recording');
  document.body.classList.toggle('has-take', has && phase === 'idle');
  $('rec').setAttribute('aria-label', rec ? 'Terminar grabación' : phase === 'starting' ? 'Cancelar' : 'Grabar');
  $('rec').disabled = phase === 'finishing' || phase === 'rendering';
  $('pause').disabled = !rec;
  $('pause').textContent = phase === 'paused' ? 'Seguir' : 'Pausar';
  $('play').disabled = phase !== 'idle' || !has;
  $('play').textContent = !$('audio').paused && !playingFile ? 'Parar' : 'Escuchar';
  $('download').disabled = phase !== 'idle' || !has;
  const text = {
    idle: playingFile ? 'Sonando: ' + playingFile : has ? (take.saved ? 'Grabación guardada' : 'Grabación sin guardar') : 'Listo para grabar',
    starting: 'Preparando…', recording: 'Grabando', paused: 'En pausa', finishing: 'Terminando…', rendering: 'Creando MP3…',
  };
  $('status').textContent = text[phase];
  for (const b of document.querySelectorAll('[data-ear]')) b.setAttribute('aria-checked', String((b.dataset.ear === '1') === S.earMode));
}

const cv = $('wave');
let colors = {};
const readColors = () => { colors = { ear: cssVar('--ear'), rec: cssVar('--rec'), line: cssVar('--line'), soft: cssVar('--soft') }; };
function fit(c) {
  const r = devicePixelRatio, w = Math.round(c.clientWidth * r), h = Math.round(c.clientHeight * r);
  if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
  const g = c.getContext('2d');
  g.setTransform(r, 0, 0, r, 0, 0);
  g.clearRect(0, 0, c.clientWidth, c.clientHeight);
  return [g, c.clientWidth, c.clientHeight];
}
function frame() {
  const [g, w, h] = fit(cv);
  const bar = (x, bw, v, color) => { const bh = Math.max(2, Math.sqrt(v) * (h - 6)); g.fillStyle = color; g.fillRect(x, (h - bh) / 2, bw, bh); };
  const a = $('audio');
  if (phase === 'recording' || phase === 'paused' || phase === 'finishing') {
    const n = Math.floor(w / 4), from = Math.max(0, liveBars.length - n);
    for (let i = from; i < liveBars.length; i++) bar((i - from) * 4, 2.5, liveBars[i], phase === 'recording' ? colors.rec : colors.soft);
    $('time').textContent = clock(take.frames / take.sr);
  } else if (take && take.current && phase !== 'starting') {
    const { bars, duration } = take.current;
    const pos = playingFile ? 0 : a.currentTime / duration, n = Math.min(bars.length, Math.floor(w / 3.5)), step = w / n;
    for (let i = 0; i < n; i++) {
      let v = 0;
      for (let k = Math.floor((i * bars.length) / n); k < Math.max(1, Math.floor(((i + 1) * bars.length) / n)); k++) v = Math.max(v, bars[k]);
      bar(i * step, Math.max(1.5, step - 1.3), v, i / n < pos ? colors.ear : colors.soft);
    }
    $('time').textContent = clock(playingFile || !a.paused || a.currentTime > 0 ? a.currentTime : duration);
  } else {
    g.fillStyle = colors.line; g.fillRect(0, h / 2 - 1, w, 2);
    if (phase === 'idle') $('time').textContent = clock(playingFile ? a.currentTime : 0);
  }
  level *= 0.93;
  $('meter').firstElementChild.style.transform = `scaleX(${Math.min(1, Math.sqrt(level))})`;
  $('meter').classList.toggle('hot', level > 0.95);
  requestAnimationFrame(frame);
}
cv.onclick = (e) => {
  if (phase !== 'idle' || !take || !take.current) return;
  if (playingFile) stopPlayback();
  $('audio').currentTime = (e.offsetX / cv.clientWidth) * take.current.duration;
};

/* ---------- configuraciones ---------- */
async function change(key, value) {
  const it = items.find((i) => i.key === key);
  const r = await api.set(key, value);
  S = r.settings; if (r.folder) folderPath = r.folder;
  if (r.warning) toast(r.warning);
  if (mic && (it.dsp || it.live)) mic.node.port.postMessage({ type: 'settings', settings: { ...S } });
  if (it.dsp) scheduleRender();
  if (key.startsWith('ear')) drawCurve();
  if (key === 'theme') setTimeout(() => { readColors(); drawCurve(); }, 100);
  refresh();
}
async function changeMany(obj) { for (const [k, v] of Object.entries(obj)) await change(k, v); renderPanel(); }

const fmt = (it, v) => String(v).replace('.', ',').replace('-', '−') + ' ' + it.unit;
function control(it) {
  const id = 'c-' + it.key, v = S[it.key];
  const label = el('label', { htmlFor: id, textContent: it.label });
  const top = el('div', { className: 'top' }, label);
  const row = el('div', { className: 'row' }, top);
  const help = it.help && el('small', { textContent: it.help });
  const lock = it.mic && phase !== 'idle'; // el micrófono no se cambia a mitad de grabación
  if (it.type === 'toggle') {
    top.append(el('input', { type: 'checkbox', id, checked: v, disabled: lock, onchange: (e) => change(it.key, e.target.checked) }));
    if (help) row.append(help);
  } else if (it.type === 'range') {
    const out = el('span', { className: 'val', textContent: fmt(it, v) });
    top.append(out);
    const inp = el('input', { type: 'range', id, min: it.min, max: it.max, step: it.step });
    inp.value = v;
    inp.oninput = () => { out.textContent = fmt(it, +inp.value); change(it.key, +inp.value); };
    inp.ondblclick = () => { inp.value = it.def; inp.oninput(); };
    if (help) row.append(help);
    row.append(inp);
  } else if (it.type === 'select' || it.type === 'device') {
    const sel = el('select', { id, disabled: lock });
    if (it.type === 'select') {
      it.options.forEach((o, i) => sel.append(el('option', { value: i, textContent: o.t, selected: o.v === v })));
      sel.onchange = () => change(it.key, it.options[sel.value].v);
    } else {
      fillDevices(sel);
      sel.onchange = () => change(it.key, sel.value);
    }
    if (help) row.append(help);
    row.append(sel);
  } else if (it.type === 'text') {
    if (help) row.append(help);
    row.append(el('input', { type: 'text', id, value: v, spellcheck: false, onchange: (e) => change(it.key, e.target.value.trim()) }));
  } else if (it.type === 'folder') {
    row.append(el('small', { className: 'path', textContent: folderPath }),
      el('div', { className: 'actions' }, el('button', {
        id, className: 'btn', textContent: 'Cambiar carpeta',
        onclick: async () => { const r = await api.chooseFolder(); S = r.settings; folderPath = r.folder; renderPanel(); loadLibrary(); },
      })));
  }
  return row;
}
async function fillDevices(sel) {
  const list = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'audioinput' && d.deviceId !== 'communications');
  if (!list.some((d) => d.deviceId === 'default')) list.unshift({ deviceId: 'default', label: 'El de Windows' });
  if (!list.some((d) => d.deviceId === S.deviceId)) list.push({ deviceId: S.deviceId, label: 'Micrófono desconectado' });
  sel.replaceChildren(...list.map((d, i) => el('option', { value: d.deviceId, textContent: d.label || 'Micrófono ' + (i + 1), selected: d.deviceId === S.deviceId })));
}

const PRESETS = {
  Suave: { earAmount: 60, earBone: 80, earBoneFreq: 1000, earBody: 2, earTreble: 6, earTrebleFreq: 2800, earDelay: 0.4 },
  Natural: Object.fromEntries(items.filter((i) => i.tab === 'ear').map((i) => [i.key, i.def])),
  Profundo: { earAmount: 120, earBone: 120, earBoneFreq: 900, earBody: 5, earTreble: 9, earTrebleFreq: 2200, earDelay: 0.4 },
};
function renderPanel() {
  $('tabs').replaceChildren(...tabs.map((t) => {
    const b = el('button', { textContent: t.name, onclick: () => { tab = t.id; renderPanel(); $('panel').scrollTop = 0; } });
    b.setAttribute('role', 'tab'); b.setAttribute('aria-selected', String(t.id === tab));
    return b;
  }));
  const rows = [];
  if (tab === 'ear') {
    rows.push(el('div', { className: 'row' },
      el('div', { textContent: 'Calcula cómo te oyes al hablar: el hueso del cráneo suma graves y la cabeza tapa agudos. Es una aproximación, ajústala a tu oído.' }),
      el('canvas', { id: 'curve' }),
      el('div', { className: 'actions' },
        el('button', { className: 'btn main', id: 'calStart', textContent: 'Ajustar a mi oído', onclick: startCalibration }),
        ...Object.entries(PRESETS).map(([n, p]) => el('button', { className: 'btn', textContent: n, onclick: () => changeMany(p) })))));
  }
  rows.push(...items.filter((i) => i.tab === tab).map(control));
  if (tab === 'update') {
    rows.push(el('div', { className: 'row' },
      el('div', { id: 'updText', textContent: upd.text || 'Todavía no se ha buscado.' }),
      el('div', { className: 'actions' }, el('button', { className: 'btn', textContent: 'Buscar ahora', onclick: () => api.updateCheck() }))));
  }
  $('panel').replaceChildren(...rows);
  drawCurve();
}
function drawCurve() {
  const c = $('curve');
  if (!c) return;
  const [g, w, h] = fit(c);
  const freqs = Array.from({ length: 70 }, (_, i) => 60 * Math.pow(12000 / 60, i / 69));
  const x = (f) => (Math.log(f / 60) / Math.log(200)) * w, y = (d) => 8 + ((12 - Math.max(-24, Math.min(12, d))) / 36) * (h - 28);
  g.font = '11px "Segoe UI"'; g.fillStyle = colors.soft; g.strokeStyle = colors.line;
  g.beginPath(); g.moveTo(0, y(0)); g.lineTo(w, y(0)); g.stroke();
  for (const [f, t] of [[100, 'Graves'], [1000, '1 kHz'], [6500, 'Agudos']]) g.fillText(t, x(f) - 14, h - 3);
  g.strokeStyle = colors.ear; g.lineWidth = 2.5; g.lineJoin = 'round'; g.beginPath();
  IvoiceDSP.earCurve(S, freqs).forEach((d, i) => g[i ? 'lineTo' : 'moveTo'](x(freqs[i]), y(d)));
  g.stroke();
}

/* ---------- calibración A/B ---------- */
// Prueba dos valores de un ajuste cada vez y se acerca al que más se te parece.
const STEPS = [['earTreble', 5], ['earBone', 60], ['earBody', 3], ['earTreble', 2.5], ['earBone', 30], ['earBody', 1.5]];
let cal = null;
async function startCalibration() {
  if (phase !== 'idle') return;
  if (!take || take.frames < take.sr * 2) { toast('Primero graba unos segundos hablando normal y luego pulsa «Ajustar a mi oído».'); return; }
  stopPlayback();
  const ex = await ask({ type: 'excerpt' });
  cal = { ...ex, i: 0, cur: { earTreble: S.earTreble, earBone: S.earBone, earBody: S.earBody }, ctx: new AudioContext(), src: null };
  $('calib').showModal();
  nextRound();
}
function nextRound() {
  const [key, step] = STEPS[cal.i];
  const it = items.find((x) => x.key === key);
  const at = (d) => ({ ...cal.cur, [key]: Math.min(it.max, Math.max(it.min, cal.cur[key] + d)) });
  const pair = [at(-step), at(step)];
  if (Math.random() < 0.5) pair.reverse(); // para no elegir siempre la misma letra
  cal.pair = pair;
  cal.bufs = pair.map(calBuffer);
  $('calText').textContent = `Con auriculares, repite en voz alta lo que grabaste y luego compara. Paso ${cal.i + 1} de ${STEPS.length}.`;
  calPlay(0);
}
function calBuffer(p) {
  const s = { ...S, ...p, earMode: true, earAmount: 100, gate: false };
  const x = cal.pcm.slice();
  new IvoiceDSP.Chain(cal.sr, 1, s).process([x]);
  // Mismo volumen medio en A y B: solo debe cambiar el tono.
  let e = 0, pk = 0;
  for (const v of x) { e += v * v; pk = Math.max(pk, Math.abs(v)); }
  const g = Math.min(0.1 / (Math.sqrt(e / x.length) + 1e-6), 0.95 / (pk + 1e-6));
  for (let i = 0; i < x.length; i++) x[i] *= g;
  const b = cal.ctx.createBuffer(1, x.length, cal.sr);
  b.copyToChannel(x, 0);
  return b;
}
function calPlay(k) {
  if (cal.src) cal.src.stop();
  cal.src = cal.ctx.createBufferSource();
  cal.src.buffer = cal.bufs[k];
  cal.src.connect(cal.ctx.destination);
  cal.src.start();
  $('calA').classList.toggle('on', k === 0); $('calB').classList.toggle('on', k === 1);
}
async function calPick(k) {
  if (k !== null) cal.cur = cal.pair[k];
  if (++cal.i < STEPS.length) { nextRound(); return; }
  const result = { ...cal.cur, earAmount: 100, earMode: true };
  $('calib').close();
  await changeMany(result);
  toast('Listo: el modo oído ya está ajustado a ti.');
}
$('calib').onclose = () => { if (cal) { if (cal.src) cal.src.stop(); cal.ctx.close(); cal = null; } };
$('calA').onclick = () => calPlay(0);
$('calB').onclick = () => calPlay(1);
$('pickA').onclick = () => calPick(0);
$('pickB').onclick = () => calPick(1);
$('pickSame').onclick = () => calPick(null);
$('calCancel').onclick = () => $('calib').close();

/* ---------- actualizaciones ---------- */
function showUpdate(u) {
  upd = u;
  if ($('updText')) $('updText').textContent = u.text || 'Todavía no se ha buscado.';
  $('banner').hidden = u.status !== 'ready';
  $('bannerText').textContent = u.text;
  $('bannerLater').hidden = !u.counting;
  $('foot').textContent = `Ivoice ${version}` + (u.status === 'downloading' ? ' · ' + u.text : '');
}

/* ---------- arranque ---------- */
$('rec').onclick = toggleRecord;
$('pause').onclick = togglePause;
$('play').onclick = togglePlay;
$('download').onclick = download;
$('openFolder').onclick = () => api.openFolder();
$('bannerNow').onclick = () => api.updateInstall();
$('bannerLater').onclick = () => api.updateLater();
for (const b of document.querySelectorAll('[data-ear]')) b.onclick = () => change('earMode', b.dataset.ear === '1');
document.addEventListener('keydown', (e) => {
  if (e.target.closest('input, select, button, dialog') || e.ctrlKey || e.altKey || e.repeat) return;
  if (e.key.toLowerCase() === 'r') toggleRecord();
  if (e.key === ' ') { e.preventDefault(); if (phase === 'idle') togglePlay(); else togglePause(); }
});
navigator.mediaDevices.ondevicechange = () => { const sel = $('c-deviceId'); if (sel) fillDevices(sel); };
matchMedia('(prefers-color-scheme: dark)').onchange = () => { readColors(); drawCurve(); };
window.onresize = drawCurve;
api.onToggleRecord(toggleRecord);
api.onUpdate(showUpdate);

(async () => {
  const i = await api.init();
  S = i.settings; folderPath = i.folder; version = i.version;
  worker.postMessage({ type: 'wasm', bytes: i.wasm });
  readColors();
  renderPanel(); refresh(); showUpdate(i.update);
  await loadLibrary();
  requestAnimationFrame(frame);
})();
