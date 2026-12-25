export class WaterAudio {
  constructor() {
    this.ctx = null;
    this.masterGain = null;
    this.ambienceNodes = null;
    this.enabled = false;
    this.lastSwishMs = 0;
  }

  async setEnabled(nextEnabled) {
    this.enabled = Boolean(nextEnabled);
    if (!this.enabled) {
      if (this.ctx && this.masterGain) {
        const now = this.ctx.currentTime;
        this.masterGain.gain.cancelScheduledValues(now);
        this.masterGain.gain.setTargetAtTime(0.0001, now, 0.14);
      }
      return false;
    }

    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) {
      this.enabled = false;
      return false;
    }

    if (!this.ctx) {
      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = 0.0001;
      this.masterGain.connect(this.ctx.destination);
      this.#buildAmbience();
    }

    if (this.ctx.state === 'suspended') {
      await this.ctx.resume();
    }

    const now = this.ctx.currentTime;
    this.masterGain.gain.cancelScheduledValues(now);
    this.masterGain.gain.setTargetAtTime(0.32, now, 0.35);
    return true;
  }

  #buildAmbience() {
    if (this.ambienceNodes || !this.ctx) return;

    const sampleRate = this.ctx.sampleRate;
    const length = sampleRate * 3;
    const buffer = this.ctx.createBuffer(2, length, sampleRate);

    // Pink-ish smoothed underwater current noise
    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      let b0 = 0;
      let b1 = 0;
      let b2 = 0;
      for (let i = 0; i < length; i++) {
        const white = Math.random() * 2 - 1;
        b0 = 0.997 * b0 + white * 0.029;
        b1 = 0.985 * b1 + white * 0.032;
        b2 = 0.950 * b2 + white * 0.048;
        data[i] = (b0 + b1 + b2) * 0.28;
      }
    }

    const noiseSrc = this.ctx.createBufferSource();
    noiseSrc.buffer = buffer;
    noiseSrc.loop = true;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 230;
    filter.Q.value = 1.4;

    const lfo = this.ctx.createOscillator();
    lfo.type = 'sine';
    lfo.frequency.value = 0.14;
    const lfoGain = this.ctx.createGain();
    lfoGain.gain.value = 85;
    lfo.connect(lfoGain);
    lfoGain.connect(filter.frequency);

    const ambGain = this.ctx.createGain();
    ambGain.gain.value = 0.42;

    noiseSrc.connect(filter);
    filter.connect(ambGain);
    ambGain.connect(this.masterGain);

    // Subtle deep harmonic underwater resonance
    const drone = this.ctx.createOscillator();
    drone.type = 'sine';
    drone.frequency.value = 108;
    const droneGain = this.ctx.createGain();
    droneGain.gain.value = 0.045;
    drone.connect(droneGain);
    droneGain.connect(this.masterGain);

    noiseSrc.start();
    lfo.start();
    drone.start();

    this.ambienceNodes = { noiseSrc, lfo, drone };
  }

  playDrop(intensity = 0.7, normX = 0.5) {
    if (!this.enabled || !this.ctx || !this.masterGain || this.ctx.state !== 'running') return;

    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    const pan = this.ctx.createStereoPanner ? this.ctx.createStereoPanner() : null;

    const baseFreq = 420 + Math.random() * 220;
    osc.type = 'sine';
    osc.frequency.setValueAtTime(baseFreq, now);
    osc.frequency.exponentialRampToValueAtTime(baseFreq * 2.45, now + 0.095);

    const amp = Math.min(0.28, 0.08 + intensity * 0.16);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(amp, now + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.13);

    if (pan) {
      pan.pan.value = Math.max(-0.85, Math.min(0.85, (normX - 0.5) * 1.7));
      osc.connect(gain);
      gain.connect(pan);
      pan.connect(this.masterGain);
    } else {
      osc.connect(gain);
      gain.connect(this.masterGain);
    }

    osc.start(now);
    osc.stop(now + 0.14);
  }

  playSwish(speed = 0.5, normX = 0.5) {
    if (!this.enabled || !this.ctx || !this.masterGain || this.ctx.state !== 'running') return;

    const nowMs = performance.now();
    if (nowMs - this.lastSwishMs < 115) return;
    this.lastSwishMs = nowMs;

    const now = this.ctx.currentTime;
    const dur = 0.16;
    const buf = this.ctx.createBuffer(1, Math.floor(this.ctx.sampleRate * dur), this.ctx.sampleRate);
    const ch = buf.getChannelData(0);
    for (let i = 0; i < ch.length; i++) {
      ch[i] = Math.random() * 2 - 1;
    }

    const src = this.ctx.createBufferSource();
    src.buffer = buf;

    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(360 + Math.min(speed, 2) * 320, now);
    bp.Q.value = 2.6;

    const gain = this.ctx.createGain();
    const peak = Math.min(0.18, 0.04 + speed * 0.07);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(peak, now + 0.03);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);

    if (this.ctx.createStereoPanner) {
      const pan = this.ctx.createStereoPanner();
      pan.pan.value = Math.max(-0.85, Math.min(0.85, (normX - 0.5) * 1.7));
      src.connect(bp);
      bp.connect(gain);
      gain.connect(pan);
      pan.connect(this.masterGain);
    } else {
      src.connect(bp);
      bp.connect(gain);
      gain.connect(this.masterGain);
    }

    src.start(now);
    src.stop(now + dur + 0.01);
  }
}
