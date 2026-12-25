// Guarda la toma original (16 bits, sin efectos) y crea MP3 a partir de ella.
// Trabaja por bloques para que las grabaciones largas no llenen la memoria.
importScripts('../shared/dsp.js', '../../node_modules/wasm-media-encoders/dist/umd/WasmMediaEncoder.min.js');

const FRAME = 1152;
const CHUNK = FRAME * 256;
let wasm = null; // LAME compilado a WebAssembly; lo envía la ventana al arrancar
let take = { sr: 48000, channels: 1, length: 0, chunks: [] };

function append(chs) {
  const n = chs[0].length;
  for (let i = 0; i < n; i++) {
    const at = take.length % CHUNK;
    if (at === 0) take.chunks.push(chs.map(() => new Int16Array(CHUNK)));
    const cur = take.chunks[take.chunks.length - 1];
    for (let c = 0; c < take.channels; c++) {
      const x = Math.max(-1, Math.min(1, chs[c][i]));
      cur[c][at] = Math.round(x * 32767);
    }
    take.length++;
  }
}

function readFrame(k) {
  const start = k * FRAME;
  const chunk = take.chunks[Math.floor(start / CHUNK)];
  const at = start % CHUNK;
  return chunk.map((ch) => {
    const out = new Float32Array(FRAME);
    for (let i = 0; i < FRAME; i++) out[i] = ch[at + i] / 32768;
    return out;
  });
}

function framePeak(chs) {
  let p = 0;
  for (const ch of chs) for (let i = 0; i < ch.length; i++) { const a = Math.abs(ch[i]); if (a > p) p = a; }
  return p;
}

// Etiquetas ID3v2.3 en UTF-16 (admite acentos y emojis).
function id3(tags) {
  const frames = [];
  for (const [id, text] of Object.entries(tags)) {
    if (!text) continue;
    const body = [1, 0xff, 0xfe];
    for (let i = 0; i < text.length; i++) { const c = text.charCodeAt(i); body.push(c & 255, c >> 8); }
    const n = body.length;
    frames.push(...[...id].map((c) => c.charCodeAt(0)), (n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255, 0, 0, ...body);
  }
  const n = frames.length;
  return new Uint8Array([0x49, 0x44, 0x33, 3, 0, 0, (n >> 21) & 127, (n >> 14) & 127, (n >> 7) & 127, n & 127, ...frames]);
}

async function render(id, s, tags) {
  const { sr, channels } = take;
  const total = Math.ceil(take.length / FRAME);
  if (!total) throw new Error('La grabación está vacía.');
  let lastPct = -1;
  const progress = (v) => {
    const pct = Math.floor(v * 100);
    if (pct !== lastPct) { lastPct = pct; postMessage({ type: 'progress', id, pct }); }
  };

  // Pasada 1: medir picos ya con efectos.
  let chain = new IvoiceDSP.Chain(sr, channels, s);
  const peaks = new Float32Array(total);
  let peak = 0;
  for (let k = 0; k < total; k++) {
    peaks[k] = framePeak(chain.process(readFrame(k)));
    if (peaks[k] > peak) peak = peaks[k];
    progress((k / total) * 0.25);
  }
  let gain = 1;
  if (peak > 1e-4) gain = s.normalize ? IvoiceDSP.dB(s.normalizeTo) / peak : Math.min(1, 0.98 / peak);

  let from = 0, to = total;
  if (s.trim && peak > 1e-4) {
    const thr = peak * 0.02;
    const pad = Math.ceil((0.25 * sr) / FRAME);
    const first = peaks.findIndex((p) => p > thr);
    let last = total - 1;
    while (last > first && peaks[last] <= thr) last--;
    from = Math.max(0, first - pad);
    to = Math.min(total, last + 1 + pad);
  }

  // Pasada 2: volumen final, fundidos y codificación.
  chain = new IvoiceDSP.Chain(sr, channels, s);
  const enc = await WasmMediaEncoder.createEncoder('audio/mpeg', wasm);
  enc.configure({ sampleRate: sr, channels, bitrate: s.bitrate });
  const parts = [id3(tags)];
  const outLen = Math.min(take.length, to * FRAME) - from * FRAME;
  const fi = Math.min(s.fadeIn * sr, outLen), fo = Math.min(s.fadeOut * sr, outLen);
  for (let k = 0; k < to; k++) {
    const chs = chain.process(readFrame(k));
    if (k < from) continue;
    const base = (k - from) * FRAME;
    const pcm = chs.map((ch) => {
      const out = new Float32Array(FRAME);
      for (let i = 0; i < FRAME; i++) {
        const t = base + i;
        let g = gain;
        if (fi && t < fi) g *= t / fi;
        if (fo && t > outLen - fo) g *= Math.max(0, (outLen - t) / fo);
        out[i] = Math.max(-1, Math.min(1, ch[i] * g));
      }
      return out;
    });
    const mp3 = enc.encode(pcm);
    if (mp3.length) parts.push(mp3.slice()); // la memoria del codificador se reutiliza
    progress(0.25 + ((k - from) / (to - from)) * 0.75);
  }
  parts.push(enc.finalize().slice());

  const BARS = 400, bars = new Float32Array(BARS), span = to - from;
  for (let b = 0; b < BARS; b++) {
    const a = from + Math.floor((b * span) / BARS), z = Math.max(a + 1, from + Math.floor(((b + 1) * span) / BARS));
    for (let k = a; k < z; k++) bars[b] = Math.max(bars[b], Math.min(1, peaks[k] * gain));
  }
  const blob = new Blob(parts, { type: 'audio/mpeg' });
  postMessage({ type: 'rendered', id, blob, bars, duration: outLen / sr, peak: peak * gain });
}

// Fragmento de hasta 6 s con más voz, para la calibración.
function excerpt(id) {
  const frames = Math.ceil(take.length / FRAME);
  const want = Math.min(frames, Math.floor((6 * take.sr) / FRAME));
  const e = new Float64Array(frames + 1);
  for (let k = 0; k < frames; k++) {
    const ch = readFrame(k)[0];
    let sum = 0;
    for (let i = 0; i < FRAME; i++) sum += ch[i] * ch[i];
    e[k + 1] = e[k] + sum;
  }
  let best = 0, bv = -1;
  for (let k = 0; k + want <= frames; k++) if (e[k + want] - e[k] > bv) { bv = e[k + want] - e[k]; best = k; }
  const out = new Float32Array(want * FRAME);
  for (let k = 0; k < want; k++) out.set(readFrame(best + k)[0], k * FRAME);
  postMessage({ type: 'excerpt', id, pcm: out, sr: take.sr }, [out.buffer]);
}

async function run(m) {
  try {
    if (m.type === 'wasm') wasm = m.bytes;
    if (m.type === 'begin') take = { sr: m.sr, channels: m.channels, length: 0, chunks: [] };
    if (m.type === 'append') append(m.chs);
    if (m.type === 'render') await render(m.id, m.settings, m.tags);
    if (m.type === 'excerpt') excerpt(m.id);
  } catch (err) {
    postMessage({ type: 'error', id: m.id, message: err.message });
  }
}
// Los mensajes se atienden de uno en uno y en orden.
let queue = Promise.resolve();
onmessage = ({ data }) => { queue = queue.then(() => run(data)); };
