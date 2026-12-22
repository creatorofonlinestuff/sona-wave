import { TuningConfig, buildTuningConfig, frequencyForMidi } from '../tuning';
import { safePluck } from '../musicMath/proceduralSynth';
import {
  CrossfadeCurve,
  DECK_PRESETS,
  DEFAULT_DECK_PARAMS,
  DeckId,
  DeckParams,
  deckFaderGains,
  pingPongDelaySeconds,
  tapeCurve,
} from '../djMixer';

export type WaveName = 'sine' | 'triangle' | 'sawtooth' | 'square' | 'custom';
export type FilterKind = 'lowpass' | 'highpass';
export type VoicePreset = 'synth' | 'pad' | 'bass' | 'lead' | 'chord';
export type DrumKind = 'kick' | 'snare' | 'hat' | 'tabla';

export interface SynthParams {
  waveA: WaveName;
  waveB: WaveName;
  detune: number;
  mix: number;
  attack: number;
  decay: number;
  sustain: number;
  release: number;
  cutoff: number;
  resonance: number;
  filterType: FilterKind;
  chorus: number;
  reverb: number;
  harmonics: number[];
}

export interface MasterParams {
  eqLow: number;
  eqMid: number;
  eqHigh: number;
  compThreshold: number;
  compRatio: number;
  width: number;
  drive: number;
  limiterCeiling: number;
  bypass: boolean;
}

export const DEFAULT_HARMONICS = [
  1, 0.52, 0.3, 0.22, 0.15, 0.12, 0.08, 0.07, 0.05, 0.05, 0.03, 0.03, 0.02, 0.02, 0.015, 0.01,
];

export const DEFAULT_SYNTH_PARAMS: SynthParams = {
  waveA: 'sawtooth',
  waveB: 'triangle',
  detune: 8,
  mix: 0.42,
  attack: 0.01,
  decay: 0.22,
  sustain: 0.62,
  release: 0.32,
  cutoff: 2600,
  resonance: 1.4,
  filterType: 'lowpass',
  chorus: 0.24,
  reverb: 0.28,
  harmonics: DEFAULT_HARMONICS,
};

export const DEFAULT_MASTER_PARAMS: MasterParams = {
  eqLow: 1.5,
  eqMid: -0.5,
  eqHigh: 1.2,
  compThreshold: -18,
  compRatio: 2.5,
  width: 0.35,
  drive: 0.18,
  limiterCeiling: -1,
  bypass: false,
};

const PRESET_OVERRIDES: Record<VoicePreset, Partial<SynthParams>> = {
  synth: {},
  pad: { waveA: 'triangle', waveB: 'sine', attack: 0.16, release: 0.9, cutoff: 1500, sustain: 0.78 },
  bass: { waveA: 'square', waveB: 'sine', attack: 0.004, decay: 0.16, sustain: 0.45, release: 0.14, cutoff: 520 },
  lead: { waveA: 'sawtooth', waveB: 'triangle', attack: 0.008, decay: 0.18, sustain: 0.6, release: 0.26, cutoff: 3200 },
  chord: {
    waveA: 'sine',
    waveB: 'triangle',
    mix: 0.55,
    attack: 0.006,
    decay: 0.42,
    sustain: 0.34,
    release: 0.55,
    cutoff: 2600,
  },
};

interface Voice {
  oscA: OscillatorNode;
  oscB: OscillatorNode;
  gain: GainNode;
  filter: BiquadFilterNode;
  release: number;
}

interface DeckChannel {
  input: GainNode;
  eqLow: BiquadFilterNode;
  eqMid: BiquadFilterNode;
  eqHigh: BiquadFilterNode;
  shaper: WaveShaperNode;
  level: GainNode;
  crossfade: GainNode;
  delaySend: GainNode;
  reverbSend: GainNode;
  delayL: DelayNode;
  delayR: DelayNode;
}

type AudioContextCtor = typeof AudioContext;

function getAudioContextCtor(): AudioContextCtor | null {
  if (typeof window === 'undefined') return null;
  const candidate =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: AudioContextCtor }).webkitAudioContext;
  return candidate ?? null;
}

function saturationCurve(drive: number): Float32Array {
  const size = 1024;
  const curve = new Float32Array(size);
  const k = 1 + drive * 5;
  const norm = Math.tanh(k);
  for (let i = 0; i < size; i++) {
    const x = (i / (size - 1)) * 2 - 1;
    curve[i] = Math.tanh(x * k) / norm;
  }
  return curve;
}

function identityCurve(): Float32Array {
  const size = 1024;
  const curve = new Float32Array(size);
  for (let i = 0; i < size; i++) curve[i] = (i / (size - 1)) * 2 - 1;
  return curve;
}

export class SonaEngine {
  private ctx: AudioContext | null = null;

  private params: SynthParams = { ...DEFAULT_SYNTH_PARAMS };
  private masterParams: MasterParams = { ...DEFAULT_MASTER_PARAMS };

  private voiceBus: GainNode | null = null;
  private mixBus: GainNode | null = null;
  private drumBus: GainNode | null = null;
  private chorusDelay: DelayNode | null = null;
  private chorusDry: GainNode | null = null;
  private chorusWet: GainNode | null = null;
  private reverbReturn: GainNode | null = null;
  private eqLow: BiquadFilterNode | null = null;
  private eqMid: BiquadFilterNode | null = null;
  private eqHigh: BiquadFilterNode | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private shaper: WaveShaperNode | null = null;
  private haas: DelayNode | null = null;
  private widthWet: GainNode | null = null;
  private widthPan: StereoPannerNode | null = null;
  private limiter: DynamicsCompressorNode | null = null;
  private masterGain: GainNode | null = null;
  private analyser: AnalyserNode | null = null;
  private analyserL: AnalyserNode | null = null;
  private analyserR: AnalyserNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private waveCache = new Map<string, PeriodicWave>();
  private voices = new Map<number, Voice>();
  private scheduledVoices = new Set<Voice>();
  private tuning: TuningConfig = buildTuningConfig(60, '12-TET');
  private drone: { oscillators: OscillatorNode[]; gain: GainNode; multipliers: number[] } | null = null;
  private droneLevelDb = -30;
  private droneDucked = false;
  private droneMode: 'sa-pa' | 'sa-ma' = 'sa-pa';
  private droneTonicMidi = 60;
  private readonly maxVoices = 16;
  private masterInput: GainNode | null = null;
  private decks = new Map<DeckId, DeckChannel>();
  private deckParams: Record<DeckId, DeckParams> = {
    A: { ...DEFAULT_DECK_PARAMS },
    B: { ...DECK_PRESETS.B },
    C: { ...DECK_PRESETS.C },
  };
  private crossfaderPosition = 0.5;
  private crossfadeCurve: CrossfadeCurve = 'equal-power';
  private deckTempo = 96;

  isReady(): boolean {
    return this.ctx !== null;
  }

  setTuning(config: TuningConfig): void {
    this.tuning = config;
  }

  getTuning(): TuningConfig {
    return this.tuning;
  }

  currentTime(): number {
    return this.ctx?.currentTime ?? 0;
  }

  getBaseLatency(): number {
    return this.ctx?.baseLatency ?? 0;
  }

  hasDrone(): boolean {
    return this.drone !== null;
  }

  startDrone(midi: number): void {
    const ctx = this.ctx;
    if (!ctx || !this.mixBus || this.drone) return;
    this.droneTonicMidi = midi;
    const gain = ctx.createGain();
    gain.gain.value = this.droneGainValue();
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 1050;
    filter.Q.value = 0.4;

    const multipliers = this.droneMultipliers();
    const levels = [0.5, 0.2, 0.12, 0.05];
    const oscillators = multipliers.map((multiplier, index) => {
      const osc = ctx.createOscillator();
      osc.type = index === 0 ? 'sine' : 'triangle';
      osc.frequency.value = frequencyForMidi(midi, this.tuning) * multiplier;
      const voiceGain = ctx.createGain();
      voiceGain.gain.value = levels[index];
      osc.connect(voiceGain).connect(filter);
      osc.start();
      return osc;
    });

    filter.connect(gain).connect(this.mixBus);
    this.drone = { oscillators, gain, multipliers };
  }

  setDroneTonic(midi: number): void {
    this.droneTonicMidi = midi;
    if (!this.drone || !this.ctx) return;
    const now = this.ctx.currentTime;
    this.drone.oscillators.forEach((osc, index) => {
      osc.frequency.setTargetAtTime(
        frequencyForMidi(midi, this.tuning) * this.drone!.multipliers[index],
        now,
        0.06,
      );
    });
  }

  /** Switch the just-intonation drone between Sa-Pa and Sa-Ma. */
  setDroneMode(mode: 'sa-pa' | 'sa-ma'): void {
    this.droneMode = mode;
    if (!this.drone || !this.ctx) return;
    const multipliers = this.droneMultipliers();
    const now = this.ctx.currentTime;
    const tonic = frequencyForMidi(this.droneTonicMidi, this.tuning);
    this.drone.multipliers = multipliers;
    this.drone.oscillators.forEach((osc, index) => {
      osc.frequency.setTargetAtTime(tonic * multipliers[index], now, 0.08);
    });
  }

  getDroneMode(): 'sa-pa' | 'sa-ma' {
    return this.droneMode;
  }

  private droneMultipliers(): number[] {
    return this.droneMode === 'sa-ma' ? [1, 4 / 3, 2, 8 / 3] : [1, 1.5, 2, 2.5];
  }

  setDroneLevel(db: number): void {
    this.droneLevelDb = db;
    this.applyDroneGain();
  }

  setDroneDucked(ducked: boolean): void {
    this.droneDucked = ducked;
    this.applyDroneGain();
  }

  stopDrone(): void {
    if (!this.drone) return;
    this.drone.oscillators.forEach((osc) => {
      try {
        osc.stop();
      } catch {
        /* already stopped */
      }
      osc.disconnect();
    });
    this.drone.gain.disconnect();
    this.drone = null;
  }

  private droneGainValue(): number {
    const db = this.droneLevelDb + (this.droneDucked ? -12 : 0);
    return Math.pow(10, db / 20);
  }

  private applyDroneGain(): void {
    if (!this.drone || !this.ctx) return;
    this.drone.gain.gain.setTargetAtTime(this.droneGainValue(), this.ctx.currentTime, 0.08);
  }

  pluckString(midi: number, velocity = 0.8, when?: number, cents = 0): void {
    this.pluckInto(this.voiceBus, midi, velocity, when, cents);
  }

  private pluckInto(
    destination: AudioNode | null,
    midi: number,
    velocity = 0.8,
    when?: number,
    cents = 0,
  ): void {
    const ctx = this.ctx;
    if (!ctx || !destination) return;
    const start = Math.max(ctx.currentTime, when ?? ctx.currentTime);
    const frequency = frequencyForMidi(midi, this.tuning) * Math.pow(2, cents / 1200);
    const samples = safePluck({
      frequency,
      sampleRate: ctx.sampleRate,
      duration: 2.4,
      damping: 0.996,
      brightness: 0.48,
      pickPosition: 0.18,
      seed: Math.round(frequency * 10) || 1,
    });
    const buffer = ctx.createBuffer(1, samples.length, ctx.sampleRate);
    buffer.copyToChannel(samples, 0);
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 5200;
    const gain = ctx.createGain();
    const level = Math.max(0.05, Math.min(1, velocity)) * 0.8;
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.linearRampToValueAtTime(level, start + 0.004);
    gain.gain.setValueAtTime(level, start + 2.35);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + 2.4);
    source.connect(filter).connect(gain).connect(destination);
    source.onended = () => {
      source.disconnect();
      filter.disconnect();
      gain.disconnect();
    };
    source.start(start);
    source.stop(start + 2.4);
  }

  playChime(midi: number, velocity = 0.5): void {
    const ctx = this.ctx;
    if (!ctx || !this.voiceBus) return;
    const now = ctx.currentTime;
    const frequency = frequencyForMidi(midi, this.tuning);
    [1, 2.01, 3.98].forEach((multiplier, index) => {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = frequency * multiplier;
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(velocity * [0.12, 0.05, 0.02][index], now + 0.006);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.65 + index * 0.18);
      osc.connect(gain).connect(this.voiceBus!);
      osc.start(now);
      osc.stop(now + 1.2);
    });
  }

  getState(): 'idle' | 'running' | 'suspended' | 'closed' {
    if (!this.ctx) return 'idle';
    return this.ctx.state;
  }

  getSampleRate(): number {
    return this.ctx?.sampleRate ?? 48000;
  }

  async ensure(): Promise<AudioContext | null> {
    const Ctor = getAudioContextCtor();
    if (!Ctor) return null;
    if (!this.ctx) {
      this.ctx = new Ctor();
      this.buildGraph();
    }
    if (this.ctx.state === 'suspended') {
      try {
        await this.ctx.resume();
      } catch {
        return this.ctx;
      }
    }
    return this.ctx;
  }

  private buildGraph(): void {
    const ctx = this.ctx;
    if (!ctx) return;

    this.voiceBus = ctx.createGain();
    this.mixBus = ctx.createGain();
    this.drumBus = ctx.createGain();
    this.drumBus.gain.value = 0.9;

    this.chorusDelay = ctx.createDelay(0.06);
    this.chorusDelay.delayTime.value = 0.026;
    this.chorusDry = ctx.createGain();
    this.chorusWet = ctx.createGain();

    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.6;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 0.0032;
    lfo.connect(lfoGain).connect(this.chorusDelay.delayTime);
    lfo.start();

    this.voiceBus.connect(this.chorusDry).connect(this.mixBus);
    this.voiceBus.connect(this.chorusDelay).connect(this.chorusWet).connect(this.mixBus);
    this.drumBus.connect(this.mixBus);

    const convolver = ctx.createConvolver();
    convolver.buffer = this.createImpulse(ctx, 2.4, 2.8);
    const reverbSend = ctx.createGain();
    reverbSend.gain.value = 0.9;
    this.reverbReturn = ctx.createGain();
    this.mixBus.connect(reverbSend).connect(convolver).connect(this.reverbReturn);

    const masterInput = ctx.createGain();
    this.masterInput = masterInput;
    this.mixBus.connect(masterInput);
    this.reverbReturn.connect(masterInput);

    this.eqLow = ctx.createBiquadFilter();
    this.eqLow.type = 'lowshelf';
    this.eqLow.frequency.value = 140;
    this.eqMid = ctx.createBiquadFilter();
    this.eqMid.type = 'peaking';
    this.eqMid.frequency.value = 1100;
    this.eqMid.Q.value = 0.9;
    this.eqHigh = ctx.createBiquadFilter();
    this.eqHigh.type = 'highshelf';
    this.eqHigh.frequency.value = 6400;

    this.compressor = ctx.createDynamicsCompressor();
    this.compressor.knee.value = 12;
    this.compressor.attack.value = 0.008;
    this.compressor.release.value = 0.18;

    this.shaper = ctx.createWaveShaper();
    this.shaper.oversample = '2x';

    this.limiter = ctx.createDynamicsCompressor();
    this.limiter.knee.value = 0;
    this.limiter.attack.value = 0.002;
    this.limiter.release.value = 0.08;

    this.haas = ctx.createDelay(0.05);
    this.widthWet = ctx.createGain();
    this.widthPan = ctx.createStereoPanner();

    this.masterGain = ctx.createGain();
    this.masterGain.gain.value = 0.72;

    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 2048;
    this.analyser.smoothingTimeConstant = 0.78;

    const meterSplit = ctx.createChannelSplitter(2);
    this.analyserL = ctx.createAnalyser();
    this.analyserR = ctx.createAnalyser();
    this.analyserL.fftSize = 1024;
    this.analyserR.fftSize = 1024;

    masterInput
      .connect(this.eqLow)
      .connect(this.eqMid)
      .connect(this.eqHigh)
      .connect(this.compressor)
      .connect(this.shaper);
    this.shaper.connect(this.limiter);
    this.shaper.connect(this.haas).connect(this.widthWet).connect(this.widthPan).connect(this.limiter);
    this.limiter.connect(this.masterGain);
    this.masterGain.connect(this.analyser).connect(ctx.destination);
    this.masterGain.connect(meterSplit);
    meterSplit.connect(this.analyserL, 0);
    meterSplit.connect(this.analyserR, 1);

    this.noiseBuffer = this.createNoise(ctx);
    this.applySynthGains(0);
    this.applyMasterParams();
  }

  private createNoise(ctx: AudioContext): AudioBuffer {
    const buffer = ctx.createBuffer(1, Math.floor(ctx.sampleRate), ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    return buffer;
  }

  private createImpulse(ctx: AudioContext, seconds: number, decay: number): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * seconds);
    const buffer = ctx.createBuffer(2, length, ctx.sampleRate);
    for (let channel = 0; channel < 2; channel++) {
      const data = buffer.getChannelData(channel);
      for (let i = 0; i < length; i++) {
        const t = i / length;
        const early = i < ctx.sampleRate * 0.08 ? (Math.random() > 0.985 ? 1 : 0) : 0;
        data[i] = (Math.random() * 2 - 1) * Math.pow(1 - t, decay) * 0.6 + early * 0.4;
      }
    }
    return buffer;
  }

  setSynthParams(next: SynthParams): void {
    this.params = { ...next };
    this.applySynthGains(0.02);
  }

  getSynthParams(): SynthParams {
    return { ...this.params, harmonics: [...this.params.harmonics] };
  }

  private applySynthGains(ramp: number): void {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.chorusWet?.gain.setTargetAtTime(this.params.chorus * 0.8, t, Math.max(0.01, ramp));
    this.chorusDry?.gain.setTargetAtTime(1 - this.params.chorus * 0.45, t, Math.max(0.01, ramp));
    this.reverbReturn?.gain.setTargetAtTime(this.params.reverb * 0.55, t, Math.max(0.01, ramp));
  }

  setMasterParams(next: MasterParams): void {
    this.masterParams = { ...next };
    this.applyMasterParams();
  }

  getMasterParams(): MasterParams {
    return { ...this.masterParams };
  }

  private applyMasterParams(): void {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const p = this.masterParams;
    const bypass = p.bypass;
    this.eqLow?.gain.setTargetAtTime(bypass ? 0 : p.eqLow, t, 0.02);
    this.eqMid?.gain.setTargetAtTime(bypass ? 0 : p.eqMid, t, 0.02);
    this.eqHigh?.gain.setTargetAtTime(bypass ? 0 : p.eqHigh, t, 0.02);
    this.compressor?.threshold.setTargetAtTime(bypass ? 0 : p.compThreshold, t, 0.02);
    this.compressor?.ratio.setTargetAtTime(bypass ? 1 : p.compRatio, t, 0.02);
    this.haas?.delayTime.setTargetAtTime(bypass ? 0 : p.width * 0.018, t, 0.02);
    this.widthWet?.gain.setTargetAtTime(bypass ? 0 : 0.38, t, 0.02);
    this.widthPan?.pan.setTargetAtTime(bypass ? 0 : p.width * 0.8, t, 0.02);
    if (this.shaper) this.shaper.curve = bypass ? identityCurve() : saturationCurve(p.drive);
    this.limiter?.threshold.setTargetAtTime(bypass ? 0 : p.limiterCeiling, t, 0.02);
    this.limiter?.ratio.setTargetAtTime(bypass ? 1 : 20, t, 0.02);
  }

  getCompressorReduction(): number {
    return this.compressor?.reduction ?? 0;
  }

  getAnalyser(): AnalyserNode | null {
    return this.analyser;
  }

  getStereoAnalysers(): [AnalyserNode | null, AnalyserNode | null] {
    return [this.analyserL, this.analyserR];
  }

  private periodicWaveFor(ctx: AudioContext, harmonics: number[]): PeriodicWave {
    const key = harmonics.map((value) => value.toFixed(3)).join(',');
    const cached = this.waveCache.get(key);
    if (cached) return cached;
    const real = new Float32Array(harmonics.length + 1);
    const imag = new Float32Array(harmonics.length + 1);
    const energy = harmonics.reduce((sum, value) => sum + Math.abs(value), 0);
    harmonics.forEach((value, index) => {
      imag[index + 1] = energy < 0.01 ? (index === 0 ? 1 : 0) : value;
    });
    const wave = ctx.createPeriodicWave(real, imag, { disableNormalization: false });
    this.waveCache.set(key, wave);
    return wave;
  }

  private createVoice(
    midi: number,
    velocity: number,
    preset: VoicePreset,
    start: number,
    destination?: AudioNode,
  ): Voice | null {
    const ctx = this.ctx;
    const bus = destination ?? this.voiceBus;
    if (!ctx || !bus) return null;

    const base = { ...this.params, ...PRESET_OVERRIDES[preset] };
    const freq = frequencyForMidi(midi, this.tuning);

    const oscA = ctx.createOscillator();
    const oscB = ctx.createOscillator();
    if (base.waveA === 'custom') oscA.setPeriodicWave(this.periodicWaveFor(ctx, base.harmonics));
    else oscA.type = base.waveA;
    if (base.waveB === 'custom') oscB.setPeriodicWave(this.periodicWaveFor(ctx, base.harmonics));
    else oscB.type = base.waveB;

    oscA.frequency.value = freq;
    oscB.frequency.value = freq;
    oscB.detune.value = base.detune;

    const gainA = ctx.createGain();
    const gainB = ctx.createGain();
    gainA.gain.value = 1 - base.mix * 0.5;
    gainB.gain.value = base.mix * 0.5;

    const filter = ctx.createBiquadFilter();
    filter.type = base.filterType;
    filter.frequency.value = Math.min(base.cutoff, ctx.sampleRate / 2 - 100);
    filter.Q.value = base.resonance;

    const gain = ctx.createGain();
    const peak = Math.max(0.001, velocity * 0.5);
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.linearRampToValueAtTime(peak, start + base.attack);
    gain.gain.linearRampToValueAtTime(
      Math.max(0.0002, peak * base.sustain),
      start + base.attack + base.decay,
    );

    oscA.connect(gainA).connect(filter);
    oscB.connect(gainB).connect(filter);
    filter.connect(gain).connect(bus);
    oscA.start(start);
    oscB.start(start);

    return { oscA, oscB, gain, filter, release: base.release };
  }

  private releaseVoice(voice: Voice, release: number, at: number, onEnded?: () => void): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const start = Math.max(ctx.currentTime, at);
    voice.gain.gain.cancelScheduledValues(start);
    voice.gain.gain.setTargetAtTime(0.0001, start, Math.max(0.01, release / 3.5));
    const stopAt = start + release + 0.15;
    try {
      voice.oscA.stop(stopAt);
      voice.oscB.stop(stopAt);
    } catch {
      /* already stopped */
    }
    voice.oscA.onended = () => {
      voice.oscA.disconnect();
      voice.oscB.disconnect();
      voice.gain.disconnect();
      voice.filter.disconnect();
      onEnded?.();
    };
  }

  noteOn(midi: number, velocity = 0.8, preset: VoicePreset = 'synth', when?: number): void {
    const ctx = this.ctx;
    if (!ctx) return;
    if (this.voices.has(midi)) {
      this.noteOff(midi, 0.02);
    } else if (this.voices.size >= this.maxVoices) {
      const oldest = this.voices.keys().next().value;
      if (typeof oldest === 'number') this.noteOff(oldest, 0.02);
    }
    const start = Math.max(ctx.currentTime, when ?? ctx.currentTime);
    const voice = this.createVoice(midi, velocity, preset, start);
    if (voice) this.voices.set(midi, voice);
  }

  noteOff(midi: number, releaseOverride?: number, when?: number): void {
    const voice = this.voices.get(midi);
    if (!voice) return;
    this.releaseVoice(voice, releaseOverride ?? voice.release, when ?? this.currentTime());
    this.voices.delete(midi);
  }

  playNote(
    midi: number,
    duration: number,
    velocity = 0.8,
    preset: VoicePreset = 'synth',
    when?: number,
  ): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const start = Math.max(ctx.currentTime, when ?? ctx.currentTime);
    const voice = this.createVoice(midi, velocity, preset, start);
    if (!voice) return;
    this.scheduledVoices.add(voice);
    this.releaseVoice(voice, voice.release, start + Math.max(0.03, duration), () => {
      this.scheduledVoices.delete(voice);
    });
  }

  setDeckTempo(bpm: number): void {
    this.deckTempo = Math.max(30, bpm);
    const delay = pingPongDelaySeconds(this.deckTempo, '1/8d');
    const now = this.currentTime();
    for (const channel of this.decks.values()) {
      channel.delayL.delayTime.setTargetAtTime(delay, now, 0.05);
      channel.delayR.delayTime.setTargetAtTime(delay, now, 0.05);
    }
  }

  setCrossfader(position: number, curve: CrossfadeCurve = 'equal-power'): void {
    this.crossfaderPosition = position;
    this.crossfadeCurve = curve;
    const ctx = this.ctx;
    if (!ctx) return;
    const gains = deckFaderGains(position, curve);
    this.decks.get('A')?.crossfade.gain.setTargetAtTime(gains.A, ctx.currentTime, 0.03);
    this.decks.get('B')?.crossfade.gain.setTargetAtTime(gains.B, ctx.currentTime, 0.03);
    this.decks.get('C')?.crossfade.gain.setTargetAtTime(gains.C, ctx.currentTime, 0.03);
  }

  setDeckParams(deck: DeckId, patch: Partial<DeckParams>): void {
    this.deckParams[deck] = { ...this.deckParams[deck], ...patch };
    const channel = this.ensureDeck(deck);
    if (channel) this.applyDeckParams(deck, channel);
  }

  getDeckParams(deck: DeckId): DeckParams {
    return { ...this.deckParams[deck] };
  }

  playNoteOnDeck(
    deck: DeckId,
    midi: number,
    duration: number,
    velocity = 0.8,
    preset: VoicePreset = 'synth',
    when?: number,
  ): void {
    const ctx = this.ctx;
    const channel = this.ensureDeck(deck);
    if (!ctx || !channel) return;
    const start = Math.max(ctx.currentTime, when ?? ctx.currentTime);
    const voice = this.createVoice(midi, velocity, preset, start, channel.input);
    if (!voice) return;
    this.scheduledVoices.add(voice);
    this.releaseVoice(voice, voice.release, start + Math.max(0.03, duration), () => {
      this.scheduledVoices.delete(voice);
    });
  }

  playDrumOnDeck(deck: DeckId, kind: DrumKind, velocity = 0.8, when?: number): void {
    const channel = this.ensureDeck(deck);
    if (channel) this.triggerDrum(channel.input, kind, velocity, when);
  }

  pluckStringOnDeck(deck: DeckId, midi: number, velocity = 0.8, when?: number, cents = 0): void {
    const channel = this.ensureDeck(deck);
    if (channel) this.pluckInto(channel.input, midi, velocity, when, cents);
  }

  getLimiterReduction(): number {
    return this.limiter?.reduction ?? 0;
  }

  private applyDeckParams(deck: DeckId, channel: DeckChannel): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const params = this.deckParams[deck];
    const now = ctx.currentTime;
    channel.eqLow.gain.setTargetAtTime(params.eqLow, now, 0.02);
    channel.eqMid.gain.setTargetAtTime(params.eqMid, now, 0.02);
    channel.eqHigh.gain.setTargetAtTime(params.eqHigh, now, 0.02);
    channel.shaper.curve = tapeCurve(params.drive);
    channel.level.gain.setTargetAtTime(Math.max(0.0001, params.level), now, 0.02);
    channel.delaySend.gain.setTargetAtTime(params.delay * 0.7, now, 0.02);
    channel.reverbSend.gain.setTargetAtTime(params.reverb * 0.6, now, 0.02);
    const gains = deckFaderGains(this.crossfaderPosition, this.crossfadeCurve);
    channel.crossfade.gain.setTargetAtTime(gains[deck], now, 0.03);
  }

  private ensureDeck(deck: DeckId): DeckChannel | null {
    const ctx = this.ctx;
    if (!ctx || !this.masterInput) return null;
    const existing = this.decks.get(deck);
    if (existing) return existing;

    const input = ctx.createGain();
    const eqLow = ctx.createBiquadFilter();
    eqLow.type = 'lowshelf';
    eqLow.frequency.value = 140;
    const eqMid = ctx.createBiquadFilter();
    eqMid.type = 'peaking';
    eqMid.frequency.value = 900;
    eqMid.Q.value = 1.6;
    const eqHigh = ctx.createBiquadFilter();
    eqHigh.type = 'highshelf';
    eqHigh.frequency.value = 5600;
    const shaper = ctx.createWaveShaper();
    shaper.oversample = '2x';
    const level = ctx.createGain();
    const crossfade = ctx.createGain();

    input.connect(eqLow).connect(eqMid).connect(eqHigh).connect(shaper).connect(level);
    level.connect(crossfade).connect(this.masterInput);

    const delaySend = ctx.createGain();
    const delayL = ctx.createDelay(1.5);
    const delayR = ctx.createDelay(1.5);
    const delayTime = pingPongDelaySeconds(this.deckTempo, '1/8d');
    delayL.delayTime.value = delayTime;
    delayR.delayTime.value = delayTime;
    const feedback = ctx.createGain();
    feedback.gain.value = 0.34;
    const damp = ctx.createBiquadFilter();
    damp.type = 'lowpass';
    damp.frequency.value = 3400;
    const delayMerge = ctx.createChannelMerger(2);
    level.connect(delaySend).connect(delayL);
    delayL.connect(delayMerge, 0, 0);
    delayL.connect(delayR);
    delayR.connect(delayMerge, 0, 1);
    delayR.connect(damp).connect(feedback).connect(delayL);
    delayMerge.connect(crossfade);

    const reverbSend = ctx.createGain();
    const reverbHp = ctx.createBiquadFilter();
    reverbHp.type = 'highpass';
    reverbHp.frequency.value = 360;
    const convolver = ctx.createConvolver();
    convolver.buffer = this.createShimmerImpulse(ctx, 3.6);
    const reverbReturn = ctx.createGain();
    reverbReturn.gain.value = 0.8;
    level.connect(reverbSend).connect(reverbHp).connect(convolver).connect(reverbReturn).connect(crossfade);

    const channel: DeckChannel = {
      input,
      eqLow,
      eqMid,
      eqHigh,
      shaper,
      level,
      crossfade,
      delaySend,
      reverbSend,
      delayL,
      delayR,
    };
    this.decks.set(deck, channel);
    this.applyDeckParams(deck, channel);
    return channel;
  }

  private createShimmerImpulse(ctx: AudioContext, seconds: number): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * seconds);
    const buffer = ctx.createBuffer(2, length, ctx.sampleRate);
    for (let channel = 0; channel < 2; channel++) {
      const data = buffer.getChannelData(channel);
      for (let index = 0; index < length; index++) {
        const t = index / length;
        const airy = Math.pow(1 - t, 2.2);
        data[index] = (Math.random() * 2 - 1) * airy * 0.5 + Math.sin(index * 0.012) * airy * 0.05;
      }
    }
    return buffer;
  }

  stopAll(): void {
    for (const midi of [...this.voices.keys()]) this.noteOff(midi, 0.05);
    for (const voice of [...this.scheduledVoices]) {
      this.releaseVoice(voice, 0.05, this.currentTime());
    }
    this.scheduledVoices.clear();
  }

  playDrum(kind: DrumKind, velocity = 0.8, when?: number): void {
    if (this.drumBus) this.triggerDrum(this.drumBus, kind, velocity, when);
  }

  private triggerDrum(bus: GainNode, kind: DrumKind, velocity = 0.8, when?: number): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const now = Math.max(ctx.currentTime, when ?? ctx.currentTime);

    if (kind === 'kick') {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(155, now);
      osc.frequency.exponentialRampToValueAtTime(44, now + 0.12);
      gain.gain.setValueAtTime(Math.max(0.001, velocity), now);
      gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.3);
      osc.connect(gain).connect(bus);
      osc.start(now);
      osc.stop(now + 0.32);
      return;
    }

    if (!this.noiseBuffer) return;
    const source = ctx.createBufferSource();
    source.buffer = this.noiseBuffer;
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();

    if (kind === 'snare') {
      filter.type = 'bandpass';
      filter.frequency.value = 1900;
      filter.Q.value = 0.7;
      gain.gain.setValueAtTime(Math.max(0.001, velocity * 0.6), now);
      gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.18);
      source.connect(filter).connect(gain).connect(bus);
      source.start(now);
      source.stop(now + 0.2);
      const body = ctx.createOscillator();
      const bodyGain = ctx.createGain();
      body.type = 'triangle';
      body.frequency.setValueAtTime(190, now);
      bodyGain.gain.setValueAtTime(velocity * 0.35, now);
      bodyGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.1);
      body.connect(bodyGain).connect(bus);
      body.start(now);
      body.stop(now + 0.12);
      return;
    }

    if (kind === 'hat') {
      filter.type = 'highpass';
      filter.frequency.value = 7200;
      gain.gain.setValueAtTime(Math.max(0.001, velocity * 0.32), now);
      gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.05);
      source.connect(filter).connect(gain).connect(bus);
      source.start(now);
      source.stop(now + 0.06);
      return;
    }

    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(520, now);
    filter.frequency.exponentialRampToValueAtTime(240, now + 0.09);
    filter.Q.value = 1.4;
    gain.gain.setValueAtTime(Math.max(0.001, velocity * 0.5), now);
    gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.14);
    source.connect(filter).connect(gain).connect(bus);
    source.start(now);
    source.stop(now + 0.16);
    const ring = ctx.createOscillator();
    const ringGain = ctx.createGain();
    ring.type = 'sine';
    ring.frequency.setValueAtTime(310, now);
    ring.frequency.exponentialRampToValueAtTime(180, now + 0.1);
    ringGain.gain.setValueAtTime(velocity * 0.28, now);
    ringGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.15);
    ring.connect(ringGain).connect(bus);
    ring.start(now);
    ring.stop(now + 0.17);
  }
}
