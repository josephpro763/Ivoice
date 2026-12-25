const assert = require('assert');
const { Chain, earCurve } = require('../src/shared/dsp.js');
const { defaults, clean, parseRepo } = require('../src/shared/schema.js');

const freqs = [100, 200, 400, 700, 1000, 1500, 2500, 4000, 8000];
const curve = earCurve(defaults, freqs);
console.log('Modo oído:', freqs.map((f, i) => `${f}Hz ${curve[i].toFixed(1)}dB`).join('  '));
assert(curve[1] > curve[7] + 8, 'los graves deben quedar claramente por encima de los agudos');
// (de 100 a 200 Hz sube a propósito por el filtro del hueso)
for (let i = 2; i < curve.length; i++) assert(curve[i] <= curve[i - 1] + 1.5, 'curva sin picos raros');
const flat = earCurve({ ...defaults, earAmount: 0 }, freqs);
assert(flat.every((v) => Math.abs(v) < 0.1), 'intensidad 0 = sin cambios');

const off = { ...defaults, earMode: false, lowCut: 0 };
const sine = (n) => Float32Array.from({ length: n }, (_, i) => 0.3 * Math.sin((2 * Math.PI * 300 * i) / 48000));
const src = sine(9600);
assert.deepStrictEqual(new Chain(48000, 1, off).process([src.slice()])[0], src, 'sin efectos la señal no cambia');

const all = { ...defaults, gate: true, compressor: 60, eqLow: 3, eqMid: -2, eqHigh: 4, hum: 50 };
const whole = new Chain(48000, 1, all).process([sine(9600)])[0];
const c = new Chain(48000, 1, all);
const parts = [];
for (let i = 0; i < 9600; i += 128) parts.push(...c.process([sine(9600).slice(i, i + 128)])[0]);
assert.deepStrictEqual(Float32Array.from(parts), whole, 'por bloques = de una vez');
assert(whole.every(Number.isFinite));

const quiet = Float32Array.from({ length: 48000 }, (_, i) => 0.001 * Math.sin(i / 5));
const gated = new Chain(48000, 1, { ...off, gate: true }).process([quiet])[0];
assert(Math.max(...gated.slice(-4800)) < 0.0001, 'la puerta silencia el ruido');

assert.deepStrictEqual(parseRepo('https://github.com/ana/mi-app.git'), { owner: 'ana', repo: 'mi-app' });
assert.deepStrictEqual(parseRepo('ana/mi.app'), { owner: 'ana', repo: 'mi.app' });
assert.deepStrictEqual(parseRepo('https://github.com/ana/app/releases'), { owner: 'ana', repo: 'app' });
assert.strictEqual(parseRepo('hola'), null);
assert.strictEqual(parseRepo('https://otro.com/ana/app'), null);
assert.strictEqual(clean('bitrate', 999), 192);
assert.strictEqual(clean('gain', 500), 30);
console.log('Todo correcto');
