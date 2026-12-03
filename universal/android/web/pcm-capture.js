class Capture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.samples = new Int16Array(512);
    this.offset = 0;
  }
  process(inputs) {
    const signal = inputs[0]?.[0];
    if (signal)
      for (const v of signal) {
        this.samples[this.offset++] = Math.round(Math.max(-1, Math.min(1, v)) * (v < 0 ? 32768 : 32767));
        if (this.offset === this.samples.length) {
          this.port.postMessage(this.samples.buffer, [this.samples.buffer]);
          this.samples = new Int16Array(512);
          this.offset = 0;
        }
      }
    return true;
  }
}
registerProcessor('peak-pcm-capture', Capture);
