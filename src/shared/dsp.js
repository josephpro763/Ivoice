// Procesado de audio de Ivoice. JavaScript puro: lo usan el worklet (en vivo),
// el worker (al crear el MP3), la ventana (calibración) y las pruebas en Node.
(function (root) {
  const dB = (x) => Math.pow(10, x / 20);

  // Filtros bicuadráticos (fórmulas RBJ Audio EQ Cookbook).
  class Biquad {
    constructor(type, freq, sr, { q = Math.SQRT1_2, gain = 0 } = {}) {
      const w = (2 * Math.PI * Math.min(freq, sr * 0.45)) / sr;
      const c = Math.cos(w);
      const al = Math.sin(w) / (2 * q);
      const A = Math.pow(10, gain / 40);
      const s = 2 * Math.sqrt(A) * al;
      let b0, b1, b2, a0, a1, a2;
      switch (type) {
        case 'lowpass':
          b0 = b2 = (1 - c) / 2; b1 = 1 - c;
          a0 = 1 + al; a1 = -2 * c; a2 = 1 - al; break;
        case 'highpass':
          b0 = b2 = (1 + c) / 2; b1 = -(1 + c);
          a0 = 1 + al; a1 = -2 * c; a2 = 1 - al; break;
        case 'notch':
          b0 = b2 = 1; b1 = -2 * c;
          a0 = 1 + al; a1 = -2 * c; a2 = 1 - al; break;
        case 'peaking':
          b0 = 1 + al * A; b1 = -2 * c; b2 = 1 - al * A;
          a0 = 1 + al / A; a1 = -2 * c; a2 = 1 - al / A; break;
        case 'lowshelf':
          b0 = A * (A + 1 - (A - 1) * c + s); b1 = 2 * A * (A - 1 - (A + 1) * c); b2 = A * (A + 1 - (A - 1) * c - s);
          a0 = A + 1 + (A - 1) * c + s; a1 = -2 * (A - 1 + (A + 1) * c); a2 = A + 1 + (A - 1) * c - s; break;
        case 'highshelf':
          b0 = A * (A + 1 + (A - 1) * c + s); b1 = -2 * A * (A - 1 + (A + 1) * c); b2 = A * (A + 1 + (A - 1) * c - s);
          a0 = A + 1 - (A - 1) * c + s; a1 = 2 * (A - 1 - (A + 1) * c); a2 = A + 1 - (A - 1) * c - s; break;
        default: throw new Error('Filtro desconocido: ' + type);
      }
      this.b0 = b0 / a0; this.b1 = b1 / a0; this.b2 = b2 / a0;
      this.a1 = a1 / a0; this.a2 = a2 / a0;
      this.z1 = 0; this.z2 = 0;
    }
    tick(x) {
      const y = this.b0 * x + this.z1;
      this.z1 = this.b1 * x - this.a1 * y + this.z2 + 1e-20;
      this.z2 = this.b2 * x - this.a2 * y;
      return y;
    }
  }

  // MODO OÍDO: cómo nos oímos a nosotros mismos mientras hablamos.
  // Sumamos los dos caminos por los que nuestra voz llega al oído interno:
  //   aire:  la boca apunta hacia delante, así que al rodear la cabeza hasta
  //          las orejas se pierden agudos, y tarda ~0,4 ms más (unos 15 cm).
  //   hueso: el cráneo transmite sobre todo por debajo de ~1 kHz.
  // Más un refuerzo de graves por la vibración de pecho y mandíbula.
  // Es una aproximación: cada cabeza es distinta, por eso existe la calibración.
  class EarModel {
    constructor(sr, s) {
      const k = s.earAmount / 100;
      this.shelf = new Biquad('highshelf', s.earTrebleFreq, sr, { gain: -s.earTreble * k });
      this.hp = new Biquad('highpass', 90, sr);
      this.lp = new Biquad('lowpass', s.earBoneFreq, sr);
      this.body = new Biquad('lowshelf', 220, sr, { gain: s.earBody * k });
      this.bone = (s.earBone / 100) * k;
      this.delay = Math.round((s.earDelay / 1000) * sr);
      this.buf = new Float32Array(Math.max(1, this.delay));
      this.pos = 0;
      // Compensa el volumen extra para que comparar con el original sea justo.
      this.trim = 1 / (1 + 0.45 * this.bone);
    }
    tick(x) {
      let air = this.shelf.tick(x);
      if (this.delay) {
        const d = this.buf[this.pos];
        this.buf[this.pos] = air;
        this.pos = (this.pos + 1) % this.delay;
        air = d;
      }
      const bone = this.lp.tick(this.hp.tick(x)) * this.bone;
      return this.body.tick(air + bone) * this.trim;
    }
  }

  // Cadena completa. Mantiene estado, así que se puede alimentar por bloques.
  class Chain {
    constructor(sr, channels, s) {
      this.sr = sr;
      this.s = s;
      this.gain = dB(s.gain);
      this.lines = Array.from({ length: channels }, () => {
        const f = [];
        if (s.lowCut > 0) f.push(new Biquad('highpass', s.lowCut, sr));
        if (s.hum > 0) for (const m of [1, 2, 3]) f.push(new Biquad('notch', s.hum * m, sr, { q: 12 }));
        return f;
      });
      this.post = Array.from({ length: channels }, () => {
        const f = [];
        if (s.earMode) f.push(new EarModel(sr, s));
        if (s.eqLow) f.push(new Biquad('lowshelf', 180, sr, { gain: s.eqLow }));
        if (s.eqMid) f.push(new Biquad('peaking', 1500, sr, { q: 0.8, gain: s.eqMid }));
        if (s.eqHigh) f.push(new Biquad('highshelf', 5000, sr, { gain: s.eqHigh }));
        return f;
      });
      const coef = (ms) => 1 - Math.exp(-1 / ((ms / 1000) * sr));
      this.gateOn = !!s.gate;
      this.gateThr = dB(s.gateThreshold);
      this.gateFloor = dB(-36);
      this.gateGain = 1; this.gateEnv = 0; this.hold = 0;
      this.holdLen = Math.round(0.18 * sr);
      this.cGateEnv = coef(15); this.cOpen = coef(3); this.cClose = coef(100);
      const c = s.compressor / 100;
      this.compOn = c > 0;
      this.compThr = -12 - 16 * c;
      this.compSlope = 1 - 1 / (1 + 3 * c);
      this.compMake = dB(-this.compThr * this.compSlope * 0.4);
      this.compEnv = 0; this.cAtt = coef(6); this.cRel = coef(140);
    }
    // Modifica los bloques recibidos (un Float32Array por canal).
    process(chs) {
      const n = chs[0].length, cc = chs.length;
      for (let i = 0; i < n; i++) {
        let peak = 0;
        for (let c = 0; c < cc; c++) {
          let x = chs[c][i] * this.gain;
          for (const f of this.lines[c]) x = f.tick(x);
          chs[c][i] = x;
          const a = Math.abs(x);
          if (a > peak) peak = a;
        }
        let g = 1;
        if (this.gateOn) {
          this.gateEnv = peak > this.gateEnv ? peak : this.gateEnv + (peak - this.gateEnv) * this.cGateEnv;
          if (this.gateEnv > this.gateThr) this.hold = this.holdLen;
          else if (this.hold > 0) this.hold--;
          const target = this.hold > 0 ? 1 : this.gateFloor;
          this.gateGain += (target - this.gateGain) * (target > this.gateGain ? this.cOpen : this.cClose);
          g = this.gateGain;
        }
        let peak2 = 0;
        for (let c = 0; c < cc; c++) {
          let x = chs[c][i] * g;
          for (const f of this.post[c]) x = f.tick(x);
          chs[c][i] = x;
          const a = Math.abs(x);
          if (a > peak2) peak2 = a;
        }
        if (this.compOn) {
          this.compEnv += (peak2 - this.compEnv) * (peak2 > this.compEnv ? this.cAtt : this.cRel);
          const over = 20 * Math.log10(this.compEnv + 1e-9) - this.compThr;
          const cg = (over > 0 ? dB(-over * this.compSlope) : 1) * this.compMake;
          for (let c = 0; c < cc; c++) chs[c][i] *= cg;
        }
      }
      return chs;
    }
  }

  // Respuesta en frecuencia (dB) del modo oído, medida con su impulso.
  function earCurve(s, freqs, sr = 48000) {
    const m = new EarModel(sr, s);
    const h = new Float64Array(4096);
    for (let i = 0; i < h.length; i++) h[i] = m.tick(i === 0 ? 1 : 0);
    return freqs.map((f) => {
      const w = (2 * Math.PI * f) / sr;
      let re = 0, im = 0;
      for (let i = 0; i < h.length; i++) { re += h[i] * Math.cos(w * i); im -= h[i] * Math.sin(w * i); }
      return 20 * Math.log10(Math.hypot(re, im) + 1e-9);
    });
  }

  root.IvoiceDSP = { Biquad, EarModel, Chain, earCurve, dB };
  if (typeof module === 'object' && module.exports) module.exports = root.IvoiceDSP;
})(globalThis);
