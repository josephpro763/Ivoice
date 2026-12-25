// Captura el micrófono sin procesar y, si se pide, devuelve la escucha en vivo.
class Recorder extends AudioWorkletProcessor {
  constructor({ processorOptions: o }) {
    super();
    this.channels = o.channels;
    this.size = 2048;
    this.recording = false;
    this.alive = true;
    this.reset();
    this.configure(o.settings);
    this.port.onmessage = ({ data }) => {
      if (data.type === 'settings') this.configure(data.settings);
      if (data.type === 'record') this.recording = data.on;
      if (data.type === 'finish') {
        this.recording = false;
        this.flush();
        this.port.postMessage({ type: 'done' });
        this.alive = false;
      }
    };
  }
  reset() {
    this.buf = Array.from({ length: this.channels }, () => new Float32Array(this.size));
    this.n = 0;
  }
  configure(s) {
    this.monitor = s.monitor ? s.monitorVolume / 100 : 0;
    this.chain = new IvoiceDSP.Chain(sampleRate, this.channels, s);
  }
  flush() {
    if (!this.n) return;
    const chs = this.buf.map((b) => b.slice(0, this.n));
    this.port.postMessage({ type: 'audio', recording: true, chs }, chs.map((c) => c.buffer));
    this.reset();
  }
  process([input], [output]) {
    if (!this.alive) return false;
    if (!input.length) return true;
    const len = input[0].length;
    const chs = [];
    for (let c = 0; c < this.channels; c++) {
      if (this.channels === 1 && input.length > 1) {
        const mix = new Float32Array(len);
        for (let i = 0; i < len; i++) mix[i] = (input[0][i] + input[1][i]) / 2;
        chs.push(mix);
      } else chs.push(Float32Array.from(input[c] || input[0]));
    }
    if (this.recording) {
      for (let c = 0; c < this.channels; c++) this.buf[c].set(chs[c], this.n);
      this.n += len;
      if (this.n + 128 > this.size) this.flush();
    }
    if (this.monitor > 0) {
      this.chain.process(chs);
      for (let c = 0; c < output.length; c++) {
        const src = chs[c] || chs[0];
        for (let i = 0; i < len; i++) output[c][i] = Math.max(-1, Math.min(1, src[i] * this.monitor));
      }
    }
    return true;
  }
}
registerProcessor('ivoice-recorder', Recorder);
