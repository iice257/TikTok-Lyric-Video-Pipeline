// Real-time Web Audio analysis, beat/BPM physics, and client-side listening FX rack.
// Strictly local in-browser processing — zero audio leaves the device.

export class StudioAudioEngine {
  constructor(audioEl) {
    this.audio = audioEl;
    this.ctx = null;
    this.source = null;
    this.connected = false;

    // Processing nodes
    this.lowEQ = null;
    this.midEQ = null;
    this.highEQ = null;
    this.dryGain = null;
    this.wetGain = null;
    this.convolver = null;
    this.monoGain = null;
    this.stereoGain = null;
    this.monoNode = null;
    this.masterGain = null;
    this.analyserFFT = null;
    this.analyserTime = null;

    // Buffers
    this.fftData = null;
    this.timeData = null;
    this.logBins = new Float32Array(64);
    this.smoothBins = new Float32Array(64);
    this.peakBins = new Float32Array(64);
    this.waveOut = new Float32Array(128);

    // Band physics
    this.sub = 0;
    this.bass = 0;
    this.mid = 0;
    this.high = 0;
    this.energy = 0;
    this.rms = 0;
    this.peak = 0;

    // Beat / transient detection
    this.bassHistory = new Float32Array(43);
    this.bassHistIdx = 0;
    this.highHistory = new Float32Array(30);
    this.highHistIdx = 0;
    this.kickPulse = 0;
    this.snarePulse = 0;
    this.hatShimmer = 0;
    this.lastKickAt = 0;
    this.kickIntervals = [];
    this.bpm = 0;
    this.bpmConfidence = 0;

    // FX state
    this.fx = {
      rate: 1.0,
      preservesPitch: true,
      bassDb: 0,
      midDb: 0,
      highDb: 0,
      reverb: 0,
      mono: false,
      volume: 1.0,
      muted: false,
    };

    this._lastTime = performance.now();
  }

  ensureContext() {
    if (this.connected && this.ctx) {
      if (this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      return this.ctx;
    }

    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return null;

    const ctx = new AudioCtx();
    this.ctx = ctx;

    // Create MediaElementSource once for the <audio> tag
    this.source = ctx.createMediaElementSource(this.audio);

    // 3-Band EQ
    this.lowEQ = ctx.createBiquadFilter();
    this.lowEQ.type = 'lowshelf';
    this.lowEQ.frequency.value = 115;

    this.midEQ = ctx.createBiquadFilter();
    this.midEQ.type = 'peaking';
    this.midEQ.frequency.value = 1150;
    this.midEQ.Q.value = 0.9;

    this.highEQ = ctx.createBiquadFilter();
    this.highEQ.type = 'highshelf';
    this.highEQ.frequency.value = 7200;

    // Dry / Reverb send
    this.dryGain = ctx.createGain();
    this.wetGain = ctx.createGain();
    this.convolver = ctx.createConvolver();
    this.convolver.buffer = this._createImpulseResponse(ctx, 2.6, 2.7);

    // Stereo / Mono check bus
    this.preBus = ctx.createGain();
    this.stereoGain = ctx.createGain();
    this.monoGain = ctx.createGain();
    this.monoSum = ctx.createGain();
    this.monoSum.channelCount = 1;
    this.monoSum.channelCountMode = 'explicit';
    this.monoSum.channelInterpretation = 'speakers';

    this.masterGain = ctx.createGain();

    // Analysers
    this.analyserFFT = ctx.createAnalyser();
    this.analyserFFT.fftSize = 2048;
    this.analyserFFT.smoothingTimeConstant = 0.72;
    this.analyserFFT.minDecibels = -88;
    this.analyserFFT.maxDecibels = -12;

    this.analyserTime = ctx.createAnalyser();
    this.analyserTime.fftSize = 1024;
    this.analyserTime.smoothingTimeConstant = 0.5;

    // Wire graph
    this.source.connect(this.lowEQ);
    this.lowEQ.connect(this.midEQ);
    this.midEQ.connect(this.highEQ);

    // Dry + wet reverb
    this.highEQ.connect(this.dryGain);
    this.highEQ.connect(this.convolver);
    this.convolver.connect(this.wetGain);

    this.dryGain.connect(this.preBus);
    this.wetGain.connect(this.preBus);

    // Stereo vs mono
    this.preBus.connect(this.stereoGain);
    this.preBus.connect(this.monoSum);
    this.monoSum.connect(this.monoGain);

    this.stereoGain.connect(this.masterGain);
    this.monoGain.connect(this.masterGain);

    this.masterGain.connect(this.analyserFFT);
    this.analyserFFT.connect(this.analyserTime);
    this.analyserTime.connect(ctx.destination);

    this.fftData = new Uint8Array(this.analyserFFT.frequencyBinCount);
    this.timeData = new Float32Array(this.analyserTime.fftSize);

    this.connected = true;
    this.applyFx();
    return ctx;
  }

  _createImpulseResponse(ctx, duration, decay) {
    const rate = ctx.sampleRate;
    const length = Math.floor(rate * duration);
    const impulse = ctx.createBuffer(2, length, rate);
    for (let ch = 0; ch < 2; ch++) {
      const data = impulse.getChannelData(ch);
      let lp = 0;
      for (let i = 0; i < length; i++) {
        const t = i / length;
        const env = Math.pow(1 - t, decay);
        const white = Math.random() * 2 - 1;
        // Soft lowpass damping so reverb feels lush & warm, not harsh
        lp = lp * 0.52 + white * 0.48;
        data[i] = lp * env * 0.72;
      }
    }
    return impulse;
  }

  applyFx() {
    const f = this.fx;
    try {
      this.audio.playbackRate = f.rate;
      if ('preservesPitch' in this.audio) this.audio.preservesPitch = f.preservesPitch;
      if ('mozPreservesPitch' in this.audio) this.audio.mozPreservesPitch = f.preservesPitch;
      if ('webkitPreservesPitch' in this.audio) this.audio.webkitPreservesPitch = f.preservesPitch;
    } catch {}

    if (!this.connected || !this.ctx) {
      this.audio.volume = f.muted ? 0 : f.volume;
      return;
    }

    const now = this.ctx.currentTime;
    this.lowEQ.gain.setTargetAtTime(f.bassDb, now, 0.02);
    this.midEQ.gain.setTargetAtTime(f.midDb, now, 0.02);
    this.highEQ.gain.setTargetAtTime(f.highDb, now, 0.02);

    const wet = Math.max(0, Math.min(1, f.reverb));
    this.dryGain.gain.setTargetAtTime(1 - wet * 0.32, now, 0.03);
    this.wetGain.gain.setTargetAtTime(wet * 0.85, now, 0.03);

    this.stereoGain.gain.setTargetAtTime(f.mono ? 0 : 1, now, 0.02);
    this.monoGain.gain.setTargetAtTime(f.mono ? 1 : 0, now, 0.02);

    // Keep element volume at 1 and control level cleanly at masterGain (or fallback)
    this.audio.volume = 1;
    this.masterGain.gain.setTargetAtTime(f.muted ? 0 : f.volume, now, 0.015);
  }

  setFx(partial) {
    Object.assign(this.fx, partial);
    this.applyFx();
  }

  resetFx() {
    this.fx = {
      ...this.fx,
      rate: 1.0,
      preservesPitch: true,
      bassDb: 0,
      midDb: 0,
      highDb: 0,
      reverb: 0,
      mono: false,
    };
    this.applyFx();
  }

  applySlowedReverbPreset() {
    this.setFx({
      rate: 0.85,
      preservesPitch: false,
      bassDb: 2.5,
      midDb: -1.0,
      highDb: -1.5,
      reverb: 0.42,
    });
  }

  resetTrackStats() {
    this.kickIntervals = [];
    this.bpm = 0;
    this.bpmConfidence = 0;
    this.bassHistory.fill(0);
    this.highHistory.fill(0);
  }

  // Returns live telemetry object every animation frame
  sample(isPlaying, hasAudio) {
    const now = performance.now();
    const dt = Math.min(0.05, Math.max(0.001, (now - this._lastTime) / 1000));
    this._lastTime = now;

    if (!this.connected || !this.analyserFFT || !isPlaying || !hasAudio) {
      // Smooth decay to calm idle state
      const decay = Math.exp(-dt * 7.5);
      this.sub *= decay;
      this.bass *= decay;
      this.mid *= decay;
      this.high *= decay;
      this.energy *= decay;
      this.rms *= decay;
      this.peak *= Math.exp(-dt * 4);
      this.kickPulse *= Math.exp(-dt * 9);
      this.snarePulse *= Math.exp(-dt * 11);
      this.hatShimmer *= Math.exp(-dt * 12);
      for (let i = 0; i < 64; i++) {
        this.smoothBins[i] *= decay;
        this.peakBins[i] = Math.max(0, this.peakBins[i] - dt * 0.45);
      }
      for (let i = 0; i < 128; i++) this.waveOut[i] *= decay;
      return this._snapshot(dt, false);
    }

    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }

    this.analyserFFT.getByteFrequencyData(this.fftData);
    this.analyserTime.getFloatTimeDomainData(this.timeData);

    const sr = this.ctx.sampleRate || 48000;
    const binHz = sr / this.analyserFFT.fftSize;
    const maxBin = this.fftData.length - 1;

    const avgBand = (loHz, hiHz) => {
      const a = Math.max(1, Math.floor(loHz / binHz));
      const b = Math.min(maxBin, Math.max(a, Math.ceil(hiHz / binHz)));
      let sum = 0;
      for (let i = a; i <= b; i++) sum += this.fftData[i];
      return sum / ((b - a + 1) * 255);
    };

    const rawSub = avgBand(24, 85);
    const rawBass = avgBand(85, 250);
    const rawMid = avgBand(250, 2400);
    const rawHigh = avgBand(2400, 13000);

    // Asymmetric attack/release smoothing
    const smooth = (cur, target, atk, rel) => {
      const rate = target > cur ? atk : rel;
      return cur + (target - cur) * (1 - Math.exp(-dt * rate));
    };

    this.sub = smooth(this.sub, rawSub, 34, 9);
    this.bass = smooth(this.bass, rawBass, 30, 8.5);
    this.mid = smooth(this.mid, rawMid, 24, 9);
    this.high = smooth(this.high, rawHigh, 32, 12);
    this.energy = this.sub * 0.36 + this.bass * 0.28 + this.mid * 0.22 + this.high * 0.14;

    // 64 logarithmically spaced bins from 28 Hz to 14.5 kHz
    const minF = 28;
    const maxF = 14500;
    const ratio = maxF / minF;
    for (let i = 0; i < 64; i++) {
      const f0 = minF * Math.pow(ratio, i / 64);
      const f1 = minF * Math.pow(ratio, (i + 1) / 64);
      const b0 = Math.max(1, Math.floor(f0 / binHz));
      const b1 = Math.min(maxBin, Math.max(b0, Math.ceil(f1 / binHz)));
      let peakVal = 0;
      let sum = 0;
      for (let b = b0; b <= b1; b++) {
        const v = this.fftData[b] / 255;
        sum += v;
        if (v > peakVal) peakVal = v;
      }
      const val = (peakVal * 0.65 + (sum / (b1 - b0 + 1)) * 0.35);
      // Slight perceptual treble boost so highs dance cleanly alongside 808s
      const shaped = Math.min(1, val * (0.92 + (i / 64) * 0.36));
      this.logBins[i] = shaped;
      this.smoothBins[i] = smooth(this.smoothBins[i], shaped, 30, 10.5);
      if (this.smoothBins[i] >= this.peakBins[i]) {
        this.peakBins[i] = this.smoothBins[i];
      } else {
        this.peakBins[i] = Math.max(this.smoothBins[i], this.peakBins[i] - dt * 0.38);
      }
    }

    // Waveform downsample + RMS
    let sqSum = 0;
    const step = Math.floor(this.timeData.length / 128);
    for (let i = 0; i < 128; i++) {
      const v = this.timeData[i * step] || 0;
      this.waveOut[i] = v;
      sqSum += v * v;
    }
    const instRms = Math.min(1, Math.sqrt(sqSum / 128) * 2.2);
    this.rms = smooth(this.rms, instRms, 28, 10);
    this.peak = Math.max(instRms, this.peak - dt * 0.65);

    // Beat / Kick onset detection
    const kickEnergy = rawSub * 0.65 + rawBass * 0.35;
    let avgBassHist = 0;
    for (let i = 0; i < this.bassHistory.length; i++) avgBassHist += this.bassHistory[i];
    avgBassHist /= this.bassHistory.length;
    this.bassHistory[this.bassHistIdx] = kickEnergy;
    this.bassHistIdx = (this.bassHistIdx + 1) % this.bassHistory.length;

    const minKickGap = 240; // max ~250 BPM
    if (kickEnergy > 0.34 && kickEnergy > avgBassHist * 1.24 && now - this.lastKickAt > minKickGap) {
      const interval = now - this.lastKickAt;
      this.lastKickAt = now;
      this.kickPulse = Math.min(1, Math.max(this.kickPulse, (kickEnergy - avgBassHist) * 2.6 + 0.45));
      if (interval >= 280 && interval <= 1150) {
        this._recordKickInterval(interval);
      }
    } else {
      this.kickPulse *= Math.exp(-dt * 9.5);
    }

    // Snare / Hi-hat onset detection
    const highEnergy = rawMid * 0.42 + rawHigh * 0.58;
    let avgHighHist = 0;
    for (let i = 0; i < this.highHistory.length; i++) avgHighHist += this.highHistory[i];
    avgHighHist /= this.highHistory.length;
    this.highHistory[this.highHistIdx] = highEnergy;
    this.highHistIdx = (this.highHistIdx + 1) % this.highHistory.length;

    if (highEnergy > 0.22 && highEnergy > avgHighHist * 1.28) {
      this.snarePulse = Math.min(1, (highEnergy - avgHighHist) * 3.1 + 0.3);
      this.hatShimmer = Math.min(1, rawHigh * 1.45);
    } else {
      this.snarePulse *= Math.exp(-dt * 12);
      this.hatShimmer *= Math.exp(-dt * 11);
    }

    return this._snapshot(dt, true);
  }

  _recordKickInterval(ms) {
    this.kickIntervals.push(ms);
    if (this.kickIntervals.length > 20) this.kickIntervals.shift();
    if (this.kickIntervals.length < 4) return;

    // Fold BPM into 70..175 typical hip-hop / trap / electronic range
    const candidates = this.kickIntervals.map((iv) => {
      let b = 60000 / iv;
      while (b < 72) b *= 2;
      while (b > 175) b /= 2;
      return b;
    });

    // Cluster around median
    const sorted = [...candidates].sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)];
    const near = sorted.filter((b) => Math.abs(b - median) <= 6);
    if (near.length >= 3) {
      const avg = near.reduce((a, b) => a + b, 0) / near.length;
      const rounded = Math.round(avg);
      this.bpm = this.bpm ? Math.round(this.bpm * 0.7 + rounded * 0.3) : rounded;
      this.bpmConfidence = Math.min(1, near.length / sorted.length);
    }
  }

  _snapshot(dt, active) {
    return {
      dt,
      active,
      sub: this.sub,
      bass: this.bass,
      mid: this.mid,
      high: this.high,
      energy: this.energy,
      rms: this.rms,
      peak: this.peak,
      kick: this.kickPulse,
      snare: this.snarePulse,
      hat: this.hatShimmer,
      bpm: this.bpm,
      bpmConfidence: this.bpmConfidence,
      bins: this.smoothBins,
      peaks: this.peakBins,
      wave: this.waveOut,
    };
  }
}

// Pure math-synthesized 12-second trap/boom-bap test beat (in-memory WAV Blob).
// Used for instant 1-click demo & visual testing without touching any user files.
export function generateSyntheticDemoBeatBlob() {
  const sampleRate = 44100;
  const bpm = 128;
  const beatSec = 60 / bpm;
  const bars = 6;
  const duration = bars * 4 * beatSec;
  const length = Math.floor(sampleRate * duration);
  const left = new Float32Array(length);
  const right = new Float32Array(length);

  // Chord progression (F minor 9 -> Db maj7 -> Eb6 -> C7sus)
  const chords = [
    [174.61, 207.65, 261.63, 311.13, 392.0],
    [138.59, 174.61, 207.65, 261.63, 329.63],
    [155.56, 196.0, 233.08, 311.13, 392.0],
    [130.81, 174.61, 196.0, 233.08, 311.13],
  ];
  const bassNotes = [43.65, 34.65, 38.89, 32.70];

  const totalSteps = bars * 16; // 16th notes
  const stepSamples = Math.floor((beatSec / 4) * sampleRate);

  let seed = 1337;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return (seed / 4294967296) * 2 - 1;
  };

  for (let step = 0; step < totalSteps; step++) {
    const start = step * stepSamples;
    const stepInBar = step % 16;
    const barIdx = Math.floor(step / 16);
    const chord = chords[barIdx % chords.length];
    const bassFreq = bassNotes[barIdx % bassNotes.length];

    // 808 Kick on 0, 7, 10 (+ bar variation)
    if (stepInBar === 0 || stepInBar === 7 || stepInBar === 10 || (barIdx % 2 === 1 && stepInBar === 14)) {
      const kickLen = Math.min(length - start, Math.floor(sampleRate * 0.42));
      let phase = 0;
      for (let i = 0; i < kickLen; i++) {
        const t = i / sampleRate;
        const pitchEnv = bassFreq + 115 * Math.exp(-t * 28);
        phase += (2 * Math.PI * pitchEnv) / sampleRate;
        const amp = Math.exp(-t * 5.2) * (1 - Math.exp(-t * 600));
        const sat = Math.tanh(Math.sin(phase) * 2.1) * amp * 0.62;
        left[start + i] += sat;
        right[start + i] += sat;
      }
    }

    // Crisp Snare / Clap on 4 and 12
    if (stepInBar === 4 || stepInBar === 12) {
      const snLen = Math.min(length - start, Math.floor(sampleRate * 0.19));
      for (let i = 0; i < snLen; i++) {
        const t = i / sampleRate;
        const env = Math.exp(-t * 22);
        const body = Math.sin(2 * Math.PI * (195 - 50 * t) * t) * Math.exp(-t * 32) * 0.35;
        const noise = rand() * env * 0.38;
        left[start + i] += body + noise * 0.95;
        right[start + i] += body + noise * 1.05;
      }
    }

    // Syncopated Hi-hats (with triplet-feel rolls on step 14-15)
    if (step % 2 === 0 || stepInBar === 11 || stepInBar === 15) {
      const hhLen = Math.min(length - start, Math.floor(sampleRate * 0.055));
      let prev = 0;
      const pan = (step % 4 === 0) ? 0.6 : 0.4;
      for (let i = 0; i < hhLen; i++) {
        const t = i / sampleRate;
        const raw = rand();
        const hp = raw - prev * 0.88;
        prev = raw;
        const sig = hp * Math.exp(-t * 65) * 0.22;
        left[start + i] += sig * (1 - pan * 0.4);
        right[start + i] += sig * (0.6 + pan * 0.4);
      }
    }

    // Atmospheric Lush Synth Chords every bar
    if (stepInBar === 0) {
      const padLen = Math.min(length - start, Math.floor(sampleRate * beatSec * 3.9));
      for (let i = 0; i < padLen; i++) {
        const t = i / sampleRate;
        const env = Math.min(1, t / 0.18) * Math.exp(-t * 0.72);
        let l = 0;
        let r = 0;
        for (let c = 0; c < chord.length; c++) {
          const f = chord[c];
          const s1 = Math.sin(2 * Math.PI * f * t);
          const s2 = Math.sin(2 * Math.PI * (f * 1.003) * t);
          const s3 = Math.sin(2 * Math.PI * (f * 2) * t) * 0.2;
          l += (s1 + s3) * (c % 2 === 0 ? 0.11 : 0.07);
          r += (s2 + s3) * (c % 2 === 0 ? 0.07 : 0.11);
        }
        left[start + i] += l * env;
        right[start + i] += r * env;
      }
    }

    // Pluck arpeggio melody
    if (stepInBar % 3 === 0 && barIdx >= 1) {
      const note = chord[(step + barIdx) % chord.length] * 2;
      const pLen = Math.min(length - start, Math.floor(sampleRate * 0.28));
      for (let i = 0; i < pLen; i++) {
        const t = i / sampleRate;
        const env = Math.exp(-t * 9.5) * (1 - Math.exp(-t * 320));
        const s = (Math.sin(2 * Math.PI * note * t) + 0.35 * Math.sin(4 * Math.PI * note * t)) * env * 0.16;
        const pan = 0.5 + 0.35 * Math.sin(step * 0.9);
        left[start + i] += s * (1 - pan * 0.5);
        right[start + i] += s * (0.5 + pan * 0.5);
      }
    }
  }

  // Soft-clip master & encode 16-bit PCM WAV
  const numChannels = 2;
  const bytesPerSample = 2;
  const dataSize = length * numChannels * bytesPerSample;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);
  const writeStr = (off, str) => { for (let i = 0; i < str.length; i++) view.setUint8(off + i, str.charCodeAt(i)); };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * numChannels * bytesPerSample, true);
  view.setUint16(32, numChannels * bytesPerSample, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  let offset = 44;
  for (let i = 0; i < length; i++) {
    const l = Math.max(-1, Math.min(1, Math.tanh(left[i] * 0.95)));
    const r = Math.max(-1, Math.min(1, Math.tanh(right[i] * 0.95)));
    view.setInt16(offset, l < 0 ? l * 0x8000 : l * 0x7fff, true);
    view.setInt16(offset + 2, r < 0 ? r * 0x8000 : r * 0x7fff, true);
    offset += 4;
  }

  return new Blob([buffer], { type: 'audio/wav' });
}
