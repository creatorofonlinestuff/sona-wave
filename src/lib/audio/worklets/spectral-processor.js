/**
 * SonaWave spectral / pitch / swara AudioWorkletProcessor.
 *
 * Runs a 4096-sample ring buffer, Blackman-Harris windowed FFT, harmonic-sum
 * pitch estimate, spectral centroid/flux/HNR and 12-TET + 22-Shruti pitch-class
 * accumulation on the audio render thread. The main thread only receives a
 * compact fixed-size Float32Array frame (layout v1, 106 floats):
 *
 *   0 protocol version          7  HNR (dB)
 *   1 frame index               8..19   12-TET pitch-class energy
 *   2 RMS                      20..41   22-Shruti energy
 *   3 pitch (Hz)               42..105  64 log-spaced spectrum bands
 *   4 pitch clarity
 *   5 spectral centroid (Hz)
 *   6 spectral flux
 *
 * Frames are transferred, and the main thread posts the buffer back for reuse,
 * so steady-state analysis allocates nothing on the audio thread.
 */

const PROTOCOL_VERSION = 1;
const FFT_SIZE = 4096;
const HOP_SIZE = 1024;
const HALF = FFT_SIZE / 2;
const SPECTRUM_BANDS = 64;
const PC_BINS = 12;
const SHRUTI_BINS = 22;
const FRAME_LENGTH = 8 + PC_BINS + SHRUTI_BINS + SPECTRUM_BANDS; // 106
const MIN_PITCH_HZ = 55;
const MAX_PITCH_HZ = 1500;
const SILENCE_RMS = 0.002;

class SonaSpectralProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const opts = (options && options.processorOptions) || {};
    this.saHz = Number(opts.saHz) > 0 ? Number(opts.saHz) : 261.625565;
    this.shrutiCents =
      Array.isArray(opts.shrutiCents) && opts.shrutiCents.length === SHRUTI_BINS
        ? Float32Array.from(opts.shrutiCents)
        : new Float32Array(SHRUTI_BINS);
    this.hopSize = HOP_SIZE;

    this.ring = new Float32Array(FFT_SIZE);
    this.ringWrite = 0;
    this.hopCounter = 0;
    this.frameIndex = 0;
    this.silentFrames = 0;
    // RMS hysteresis: open above 0.012, stay open until 0.005.
    this.gateOpen = false;

    this.window = new Float32Array(FFT_SIZE);
    for (let i = 0; i < FFT_SIZE; i++) {
      const t = (2 * Math.PI * i) / (FFT_SIZE - 1);
      this.window[i] =
        0.35875 - 0.48829 * Math.cos(t) + 0.14128 * Math.cos(2 * t) - 0.01168 * Math.cos(3 * t);
    }

    this.bitReverse = new Uint16Array(FFT_SIZE);
    const bits = Math.log2(FFT_SIZE);
    for (let i = 0; i < FFT_SIZE; i++) {
      let value = i;
      let reversed = 0;
      for (let bit = 0; bit < bits; bit++) {
        reversed = (reversed << 1) | (value & 1);
        value >>= 1;
      }
      this.bitReverse[i] = reversed;
    }
    this.cosTable = new Float32Array(HALF);
    this.sinTable = new Float32Array(HALF);
    for (let i = 0; i < HALF; i++) {
      const angle = (2 * Math.PI * i) / FFT_SIZE;
      this.cosTable[i] = Math.cos(angle);
      this.sinTable[i] = Math.sin(angle);
    }

    this.re = new Float32Array(FFT_SIZE);
    this.im = new Float32Array(FFT_SIZE);
    this.timeFrame = new Float32Array(FFT_SIZE);
    this.magnitudes = new Float32Array(HALF);
    this.previous = new Float32Array(HALF);
    this.pcEnergy = new Float32Array(PC_BINS);
    this.shrutiEnergy = new Float32Array(SHRUTI_BINS);
    this.spectrum = new Float32Array(SPECTRUM_BANDS);
    this.pool = [];

    this.port.onmessage = (event) => {
      const data = event.data || {};
      if (data.type === 'recycle' && data.buffer instanceof ArrayBuffer) {
        if (data.buffer.byteLength === FRAME_LENGTH * 4 && this.pool.length < 4) {
          this.pool.push(new Float32Array(data.buffer));
        }
      } else if (data.type === 'config' && Number(data.saHz) > 0) {
        this.saHz = Number(data.saHz);
        if (Array.isArray(data.shrutiCents) && data.shrutiCents.length === SHRUTI_BINS) {
          this.shrutiCents = Float32Array.from(data.shrutiCents);
        }
      }
    };
  }

  fft() {
    const re = this.re;
    const im = this.im;
    const reverse = this.bitReverse;
    for (let i = 0; i < FFT_SIZE; i++) {
      const j = reverse[i];
      if (j > i) {
        let tmp = re[i];
        re[i] = re[j];
        re[j] = tmp;
        tmp = im[i];
        im[i] = im[j];
        im[j] = tmp;
      }
    }
    for (let size = 2; size <= FFT_SIZE; size <<= 1) {
      const half = size >> 1;
      const step = FFT_SIZE / size;
      for (let start = 0; start < FFT_SIZE; start += size) {
        for (let k = 0; k < half; k++) {
          const j = k * step;
          const cos = this.cosTable[j];
          const sin = this.sinTable[j];
          const a = start + k;
          const b = a + half;
          const tRe = cos * re[b] + sin * im[b];
          const tIm = cos * im[b] - sin * re[b];
          re[b] = re[a] - tRe;
          im[b] = im[a] - tIm;
          re[a] += tRe;
          im[a] += tIm;
        }
      }
    }
  }

  /** Harmonic-summation pitch estimate with parabolic peak refinement. */
  estimatePitch(binHz) {
    const magnitudes = this.magnitudes;
    const minBin = Math.max(1, Math.floor(MIN_PITCH_HZ / binHz));
    const maxBin = Math.min(HALF - 2, Math.ceil(MAX_PITCH_HZ / binHz));
    let bestBin = 0;
    let bestScore = 0;
    for (let bin = minBin; bin <= maxBin; bin++) {
      let score = magnitudes[bin];
      let weight = 1;
      for (let harmonic = 2; harmonic <= 5; harmonic++) {
        const target = Math.round(bin * harmonic);
        if (target >= HALF - 1) break;
        const weightHarmonic = 1 / harmonic;
        const local = Math.max(
          magnitudes[target - 1],
          magnitudes[target],
          magnitudes[target + 1],
        );
        score += local * weightHarmonic;
        weight += weightHarmonic;
      }
      score /= weight;
      if (score > bestScore) {
        bestScore = score;
        bestBin = bin;
      }
    }
    if (bestBin <= 0 || bestScore <= 1e-9) return { frequency: 0, clarity: 0, hnrDb: 0 };

    let left = Math.log(magnitudes[Math.max(1, bestBin - 1)] + 1e-18);
    let center = Math.log(magnitudes[bestBin] + 1e-18);
    let right = Math.log(magnitudes[Math.min(HALF - 2, bestBin + 1)] + 1e-18);
    let denominator = left - 2 * center + right;
    let shift = Math.abs(denominator) > 1e-12 ? (0.5 * (left - right)) / denominator : 0;
    shift = Math.max(-0.5, Math.min(0.5, shift));
    const frequency = (bestBin + shift) * binHz;

    let harmonicPower = 0;
    for (let harmonic = 1; harmonic <= 8; harmonic++) {
      const centerBin = Math.round((harmonic * frequency) / binHz);
      if (centerBin >= HALF - 1) break;
      for (let bin = Math.max(1, centerBin - 2); bin <= Math.min(HALF - 1, centerBin + 2); bin++) {
        harmonicPower += magnitudes[bin] * magnitudes[bin];
      }
    }
    let totalPower = 0;
    for (let bin = 1; bin < HALF; bin++) totalPower += magnitudes[bin] * magnitudes[bin];
    const noisePower = Math.max(totalPower - Math.min(harmonicPower, totalPower), 1e-18);
    const hnrDb = Math.max(
      -60,
      Math.min(120, 10 * Math.log10(Math.max(harmonicPower, 1e-18) / noisePower)),
    );
    const clarity = totalPower > 0 ? Math.max(0, Math.min(1, harmonicPower / totalPower)) : 0;
    return { frequency, clarity, hnrDb };
  }

  analyze(sampleRate) {
    const ring = this.ring;
    const time = this.timeFrame;
    const oldest = this.ringWrite;
    for (let i = 0; i < FFT_SIZE; i++) time[i] = ring[(oldest + i) % FFT_SIZE];

    let energy = 0;
    for (let i = 0; i < FFT_SIZE; i++) energy += time[i] * time[i];
    const rms = Math.sqrt(energy / FFT_SIZE);

    if (rms < SILENCE_RMS) {
      this.silentFrames += 1;
      this.gateOpen = false;
      this.postFrame({
        rms,
        pitchHz: 0,
        clarity: 0,
        centroidHz: 0,
        flux: 0,
        hnrDb: 0,
        active: false,
      });
      return;
    }

    for (let i = 0; i < FFT_SIZE; i++) {
      this.re[i] = time[i] * this.window[i];
      this.im[i] = 0;
    }
    this.fft();

    const binHz = sampleRate / FFT_SIZE;
    const magnitudes = this.magnitudes;
    for (let bin = 0; bin < HALF; bin++) {
      magnitudes[bin] = Math.hypot(this.re[bin], this.im[bin]);
    }

    let centroidWeight = 0;
    let centroidTotal = 0;
    let totalPower = 0;
    for (let bin = 1; bin < HALF; bin++) {
      const magnitude = magnitudes[bin];
      centroidWeight += bin * binHz * magnitude;
      centroidTotal += magnitude;
      totalPower += magnitude * magnitude;
    }
    const centroidHz = centroidTotal > 0 ? centroidWeight / centroidTotal : 0;

    let fluxSum = 0;
    for (let bin = 1; bin < HALF; bin++) {
      const delta = magnitudes[bin] - this.previous[bin];
      if (delta > 0) fluxSum += delta * delta;
      this.previous[bin] = magnitudes[bin];
    }
    const flux = Math.sqrt(fluxSum / HALF);

    const pitch = this.estimatePitch(binHz);
    const gateThreshold = this.gateOpen ? 0.005 : 0.012;
    this.gateOpen = rms >= gateThreshold && pitch.clarity >= 0.2;
    const gatedPitchHz = this.gateOpen ? pitch.frequency : 0;

    this.pcEnergy.fill(0);
    this.shrutiEnergy.fill(0);
    const saHz = this.saHz;
    const shrutiCents = this.shrutiCents;
    for (let bin = 1; bin < HALF; bin++) {
      const frequency = bin * binHz;
      if (frequency < MIN_PITCH_HZ || frequency > 5000) continue;
      const power = magnitudes[bin] * magnitudes[bin];
      if (power <= 1e-14) continue;
      const midi = 69 + 12 * Math.log2(frequency / 440);
      const pc = ((Math.round(midi) % 12) + 12) % 12;
      this.pcEnergy[pc] += power;
      const cents = ((1200 * Math.log2(frequency / saHz)) % 1200 + 1200) % 1200;
      let best = 0;
      let bestDistance = Infinity;
      for (let index = 0; index < SHRUTI_BINS; index++) {
        let distance = Math.abs(cents - shrutiCents[index]);
        if (distance > 600) distance = 1200 - distance;
        if (distance < bestDistance) {
          bestDistance = distance;
          best = index;
        }
      }
      this.shrutiEnergy[best] += power;
    }
    normalizeInPlace(this.pcEnergy);
    normalizeInPlace(this.shrutiEnergy);

    for (let band = 0; band < SPECTRUM_BANDS; band++) {
      const low = 40 * Math.pow(12000 / 40, band / SPECTRUM_BANDS);
      const high = 40 * Math.pow(12000 / 40, (band + 1) / SPECTRUM_BANDS);
      const start = Math.max(1, Math.floor(low / binHz));
      const end = Math.min(HALF - 1, Math.max(start, Math.ceil(high / binHz)));
      let peak = 0;
      for (let bin = start; bin <= end; bin++) peak = Math.max(peak, magnitudes[bin]);
      this.spectrum[band] = Math.sqrt(Math.min(1, peak));
    }

    this.postFrame({
      rms,
      pitchHz: gatedPitchHz,
      clarity: this.gateOpen ? pitch.clarity : 0,
      centroidHz,
      flux,
      hnrDb: pitch.hnrDb,
      active: true,
    });
  }

  postFrame({ rms, pitchHz, clarity, centroidHz, flux, hnrDb, active }) {
    const frame = this.pool.pop() || new Float32Array(FRAME_LENGTH);
    frame[0] = PROTOCOL_VERSION;
    frame[1] = this.frameIndex++;
    frame[2] = rms;
    frame[3] = pitchHz;
    frame[4] = clarity;
    frame[5] = centroidHz;
    frame[6] = flux;
    frame[7] = hnrDb;
    if (active) {
      frame.set(this.pcEnergy, 8);
      frame.set(this.shrutiEnergy, 20);
      frame.set(this.spectrum, 42);
    } else {
      frame.fill(0, 8);
    }
    this.port.postMessage({ type: 'frame', frame }, [frame.buffer]);
  }

  process(inputs, outputs) {
    const input = inputs[0] && inputs[0][0];
    if (!input) return true;
    const ring = this.ring;
    for (let i = 0; i < input.length; i++) {
      ring[this.ringWrite] = input[i];
      this.ringWrite = (this.ringWrite + 1) % FFT_SIZE;
    }
    this.hopCounter += input.length;
    if (this.hopCounter >= this.hopSize) {
      this.hopCounter -= this.hopSize;
      this.analyze(sampleRate);
    }
    // Intentionally silent output: this node is a tap, never a monitor path.
    for (let channel = 0; channel < outputs.length; channel++) outputs[channel].fill(0);
    return true;
  }
}

function normalizeInPlace(values) {
  let max = 0;
  for (let i = 0; i < values.length; i++) max = Math.max(max, values[i]);
  if (max <= 1e-18) return;
  for (let i = 0; i < values.length; i++) values[i] /= max;
}

registerProcessor('sona-spectral', SonaSpectralProcessor);
