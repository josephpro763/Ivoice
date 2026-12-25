// Dibuja el logo (cuadrícula de 48×48) y crea los PNG del icono y de la app.
// Uso: node build/logo.js
const fs = require('fs'), path = require('path'), zlib = require('zlib');
const N = 48, RED = [245, 8, 8, 255], BLACK = [0, 0, 0, 255], CLEAR = [0, 0, 0, 0];
const grid = Array.from({ length: N }, () => Array(N).fill(RED));
let down = 0; // baja el dibujo para centrarlo
const box = (x, y, w, h, c = BLACK) => { for (let j = y + down; j < y + down + h; j++) for (let i = x; i < x + w; i++) grid[j][i] = c; };

// Esquinas escalonadas
[5, 3, 2, 1, 1].forEach((w, y) => { for (const j of [y, N - 1 - y]) { box(0, j, w, 1, CLEAR); box(N - w, j, w, 1, CLEAR); } });
down = 4;
// Las íes llevan ondas en lugar de punto
const arc = (x, y, w) => { box(x + 1, y, w - 2, 1); box(x, y + 1, w, 1); box(x, y + 2, 2, 1); box(x + w - 2, y + 2, 2, 1); };
// i
box(4, 24, 3, 11); arc(3, 20, 5); arc(2, 16, 7);
// V grande
for (let y = 13; y < 35; y++) {
  const k = Math.round(((y - 13) * 5) / 21);
  box(9 + k, y, 3, 1); box(19 - k, y, 3, 1);
}
// o
box(23, 14, 6, 8); box(25, 16, 2, 4, RED);
// i
box(30, 14, 2, 8); arc(28, 9, 6); arc(26, 5, 10);
// c
box(33, 14, 5, 8); box(35, 16, 3, 4, RED);
// e
box(39, 14, 6, 8); box(41, 16, 2, 1, RED); box(41, 19, 4, 1, RED);
// Ondas de sonido
const wave = (x, y, h) => { box(x, y, 2, 2); box(x + 1, y + 2, 2, h - 4); box(x, y + h - 2, 2, 2); };
wave(24, 27, 6); wave(30, 26, 8); wave(36, 25, 10);
const crcT = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
const chunk = (type, data) => {
  const b = Buffer.concat([Buffer.from(type), data]);
  let c = 0xffffffff;
  for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8);
  const out = Buffer.alloc(b.length + 8);
  out.writeUInt32BE(data.length, 0); b.copy(out, 4); out.writeUInt32BE((c ^ 0xffffffff) >>> 0, b.length + 4);
  return out;
};
function png(file, cell) {
  const size = N * cell, raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) raw.set(grid[(y / cell) | 0][(x / cell) | 0], y * (size * 4 + 1) + 1 + x * 4);
  const head = Buffer.alloc(13);
  head.writeUInt32BE(size, 0); head.writeUInt32BE(size, 4); head.set([8, 6, 0, 0, 0], 8);
  fs.writeFileSync(path.join(__dirname, file), Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
}
png('icon.png', 11);
png('../src/renderer/logo.png', 4);
