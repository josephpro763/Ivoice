// Prueba completa: abre la app real con un micrófono simulado a partir de un WAV.
const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');
const assert = require('assert');

// Uso: electron test/e2e.js <basica|extra> <voz.wav> <carpeta>
const part = process.argv[process.argv.length - 3];
const [wav, out] = process.argv.slice(-2).map((p) => path.resolve(p));
const rec = path.join(out, 'grabaciones');
fs.rmSync(path.join(out, 'perfil'), { recursive: true, force: true });
fs.rmSync(rec, { recursive: true, force: true });
fs.mkdirSync(path.join(out, 'perfil'), { recursive: true });
fs.writeFileSync(path.join(out, 'perfil', 'ajustes.json'), JSON.stringify({ folder: rec, theme: 'light', bitrate: 12345 }));
app.setPath('userData', path.join(out, 'perfil'));
app.commandLine.appendSwitch('use-fake-device-for-media-stream');
app.commandLine.appendSwitch('use-file-for-fake-audio-capture', wav);
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
app.commandLine.appendSwitch('mute-audio');
setTimeout(() => { console.error('Tiempo agotado'); app.exit(2); }, 90000);

const errors = [];
app.on('web-contents-created', (_e, wc) => wc.on('console-message', (e) => { if (e.level === 'error' || e.level === 'warning') errors.push(e.message); }));
require('../src/main.js');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
app.whenReady().then(async () => {
  await wait(1500);
  const w = BrowserWindow.getAllWindows()[0];
  const js = (code) => w.webContents.executeJavaScript(code, true);
  const until = async (cond) => { for (let i = 0; i < 300; i++) { if (await js(cond)) return; await wait(100); } throw new Error('No se cumplió: ' + cond + ' / ' + await js('phase + " " + $("toast").textContent')); };
  const shot = async (n) => { await wait(250); fs.writeFileSync(path.join(out, n + '.png'), (await w.webContents.capturePage()).toPNG()); };
  // Energía media del MP3 decodificado por debajo y por encima de 2 kHz.
  const spectrum = `(async () => {
    const c = new OfflineAudioContext(1, 48000, 48000);
    const b = await c.decodeAudioData(await take.current.blob.arrayBuffer());
    const x = b.getChannelData(0), lp = new IvoiceDSP.Biquad('lowpass', 2000, 48000), hp = new IvoiceDSP.Biquad('highpass', 2000, 48000);
    let lo = 0, hi = 0, pk = 0;
    for (const v of x) { lo += lp.tick(v) ** 2; hi += hp.tick(v) ** 2; pk = Math.max(pk, Math.abs(v)); }
    return { dur: b.duration, ch: b.numberOfChannels, ratio: 10 * Math.log10(lo / hi), peak: 20 * Math.log10(pk) };
  })()`;
  // La ventana es visible: que el ratón o el teclado de quien esté delante no cambien la prueba.
  w.setIgnoreMouseEvents(true); w.setFocusable(false);
  await js(`window.trace = []; for (const n of ['pointerdown', 'keydown']) addEventListener(n, (e) => { if (e.isTrusted) trace.push('evento real: ' + n); }, true);
    { const f = stopRecording; stopRecording = (...a) => { trace.push('stop ' + phase + ' ' + new Error().stack.split('\\n').slice(2, 4).join(' <')); return f(...a); }; } 0`);
  try {
    if (part === 'basica') {
    assert.strictEqual(await js('S.bitrate'), 192, 'un ajuste no válido vuelve al valor por defecto');
    await shot('1-inicio');
    await js('$("rec").click()'); await until('phase === "recording"');
    await wait(5000); await shot('2-grabando');
    await js('$("pause").click()'); await wait(300);
    const f1 = await js('take.frames'); await wait(700);
    assert.strictEqual(await js('take.frames'), f1, 'en pausa no se graba');
    await js('$("pause").click()'); await wait(1500);
    await js('$("rec").click()'); await until('phase === "idle"');
    const files = fs.readdirSync(rec);
    assert.strictEqual(files.length, 1, 'se guarda solo');
    const bytes = fs.readFileSync(path.join(rec, files[0]));
    assert.strictEqual(bytes.toString('latin1', 0, 3), 'ID3');
    const secs = await js('take.frames / take.sr');
    const ear = await js(spectrum);
    console.log('Archivo:', files[0], bytes.length, 'bytes; grabado', secs.toFixed(2), 's; modo oído', ear);
    assert(Math.abs(ear.dur - secs) < 0.15, 'duración correcta');
    assert(Math.abs(ear.peak + 1) < 1.5, 'normalizado a -1 dB');
    await shot('3-grabado');

    await js('document.querySelector("[data-ear=\'0\']").click()'); await wait(400); await until('take.current && cache.size === 2');
    await wait(300);
    const plain = await js(spectrum);
    console.log('Original:', plain);
    assert(ear.ratio > plain.ratio + 4, 'el modo oído suena más grave que el original');

    const t0 = Date.now();
    await js('$("play").click()'); await until('$("audio").currentTime > 0.2'); // falla si no llega a sonar
    console.log('Empieza a sonar en', Date.now() - t0, 'ms');
    await js('$("play").click()');
    await js(`playFile(${JSON.stringify(files[0])})`); await until('$("audio").currentTime > 0.1 && playingFile !== null');
    await js('stopPlayback()');

    await js('$("calStart").click()'); await until('$("calib").open'); await shot('4-calibracion');
    for (let i = 0; i < 6; i++) { await js('$("pickA").click()'); await wait(150); }
    await until('!$("calib").open && S.earMode'); await wait(500);
    console.log('Calibrado:', await js('({ t: S.earTreble, b: S.earBone, c: S.earBody })'));

    const names = ['Micrófono', 'Sonido', 'MP3', 'Aplicación', 'Actualizar'];
    for (const n of names) { await js(`[...document.querySelectorAll('#tabs button')].find((b) => b.textContent === ${JSON.stringify(n)}).click()`); if (n !== 'Aplicación') await shot('5-' + n.normalize('NFD').replace(/[^\w]/g, '')); }

    } else {
    // Toma con casi todo activado, estéreo, 44,1 kHz y 320 kbps.
    await js('changeMany({ channels: 2, sampleRate: 44100, bitrate: 320, monitor: true, gate: true, compressor: 50, hum: 60, eqLow: 2, eqHigh: 3, trim: true, fadeIn: 0.2, fadeOut: 0.2, saveOriginal: true, countdown: 3, theme: "dark", artist: "Ñandú" })');
    await js('$("rec").click()'); await wait(1200);
    assert.strictEqual(await js('phase'), 'starting', 'cuenta atrás');
    await until('phase === "recording"'); await wait(3000);
    await js('$("rec").click()'); await until('phase === "idle"');
    assert.strictEqual(fs.readdirSync(rec).length, 2, 'guarda también la original');
    const full = await js(spectrum);
    console.log('Todo activado:', full);
    assert(full.ch === 2 && full.dur > 1 && full.peak < 1);
    await js('tab = "ear"; renderPanel()'); await shot('6-oscuro');
    await js('api.updateCheck()'); await wait(200);
    console.log('Actualizador:', await js('upd.text'));

    // Velocidad: 10 minutos de audio.
    const ms = await js(`(async () => { worker.postMessage({ type: 'begin', sr: 48000, channels: 1 });
      for (let i = 0; i < 600; i++) worker.postMessage({ type: 'append', chs: [Float32Array.from({ length: 48000 }, (_, k) => 0.3 * Math.sin(k * 0.05))] });
      await ask({ type: 'excerpt' }); const t = performance.now();
      await ask({ type: 'render', settings: IvoiceSchema.defaults, tags: {} }); return performance.now() - t; })()`);
    console.log('10 minutos de audio a MP3 en', (ms / 1000).toFixed(1), 's');
    }
    assert.deepStrictEqual(errors, [], 'sin errores en la consola');
    console.log('E2E CORRECTO (' + part + ')', await js('trace'));
    app.exit(0);
  } catch (e) { console.error(e, errors, await js('trace')); await shot('error').catch(() => {}); app.exit(1); }
});
