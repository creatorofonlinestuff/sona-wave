/**
 * Live Web Audio input hub for the Scope visualiser.
 *
 * One graph serves three sources:
 *   - Demo Groove   : a looping stereo AudioBufferSourceNode
 *   - Audio File     : a user-dropped MP3/WAV/FLAC/OGG decoded with decodeAudioData
 *   - Live Mic      : getUserMedia -> MediaStreamAudioSourceNode (mono duplicated)
 *
 * The input bus feeds a mono AnalyserNode plus a stereo ChannelSplitterNode and
 * two channel AnalyserNodes. A zero-gain sink keeps the analyser branches
 * pulled by the destination. Everything is feature-detected: without Web Audio
 * (jsdom, unsupported browsers) the async methods return null instead of
 * throwing, and callers keep their deterministic demo fallback.
 */

export type AudioInputSource = 'demo' | 'file' | 'mic';

export interface LiveAnalysers {
  mono: AnalyserNode;
  left: AnalyserNode;
  right: AnalyserNode;
}

export interface LiveInputSnapshot {
  source: AudioInputSource;
  label: string;
  durationSeconds: number;
  sampleRate: number;
  playing: boolean;
}

export interface LiveAudioInputOptions {
  fftSize?: number;
  smoothing?: number;
  outputGain?: number;
}

export const SUPPORTED_AUDIO_EXTENSIONS = ['mp3', 'wav', 'flac', 'ogg'] as const;

type AudioContextConstructor = typeof AudioContext;

export function getAudioContextConstructor(): AudioContextConstructor | null {
  if (typeof window === 'undefined') return null;
  const candidate =
    window.AudioContext ??
    (window as Window & { webkitAudioContext?: AudioContextConstructor }).webkitAudioContext;
  return typeof candidate === 'function' ? candidate : null;
}

export function isWebAudioSupported(): boolean {
  return getAudioContextConstructor() !== null;
}

/** Accept the mandated extensions plus any audio/* MIME type. */
export function isSupportedAudioFile(file: { name: string; type?: string }): boolean {
  if ((file.type ?? '').startsWith('audio/')) return true;
  return new RegExp(`\\.(${SUPPORTED_AUDIO_EXTENSIONS.join('|')})$`, 'i').test(file.name);
}

/**
 * Build a stereo pair from a mono groove: the right channel is a scaled,
 * short-delay blend so the goniometer shows a real mid/side figure.
 */
export function buildDemoStereo(
  groove: Float32Array,
  phaseSamples = 37,
): { left: Float32Array; right: Float32Array } {
  const left = groove.slice();
  const right = new Float32Array(groove.length);
  for (let i = 0; i < groove.length; i++) {
    const delayed = groove[Math.max(0, i - phaseSamples)];
    right[i] = Math.max(-1, Math.min(1, (groove[i] * 0.72 + delayed * 0.4) * 0.9));
  }
  return { left, right };
}

function decodeAudio(context: AudioContext, data: ArrayBuffer): Promise<AudioBuffer> {
  return new Promise((resolve, reject) => {
    const maybePromise = context.decodeAudioData(
      data,
      (buffer) => resolve(buffer),
      (error) => reject(error),
    );
    if (maybePromise && typeof (maybePromise as Promise<AudioBuffer>).then === 'function') {
      (maybePromise as Promise<AudioBuffer>).then(resolve, reject);
    }
  });
}

export class LiveAudioInput {
  private context: AudioContext | null = null;
  private inputGain: GainNode | null = null;
  private outputGain: GainNode | null = null;
  private silentSink: GainNode | null = null;
  private monoAnalyser: AnalyserNode | null = null;
  private leftAnalyser: AnalyserNode | null = null;
  private rightAnalyser: AnalyserNode | null = null;
  private splitter: ChannelSplitterNode | null = null;
  private sourceNode: AudioBufferSourceNode | MediaStreamAudioSourceNode | null = null;
  private sourceMerger: ChannelMergerNode | null = null;
  private micStream: MediaStream | null = null;
  private readonly timeBuffers = new Map<string, Float32Array>();
  private frequencyBuffer: Float32Array | null = null;
  private readonly options: Required<LiveAudioInputOptions>;
  private snapshot: LiveInputSnapshot = {
    source: 'demo',
    label: 'Demo groove',
    durationSeconds: 0,
    sampleRate: 0,
    playing: false,
  };

  constructor(options: LiveAudioInputOptions = {}) {
    this.options = {
      fftSize: options.fftSize ?? 2048,
      smoothing: options.smoothing ?? 0.72,
      outputGain: options.outputGain ?? 0.35,
    };
  }

  getSnapshot(): LiveInputSnapshot {
    return { ...this.snapshot };
  }

  getSampleRate(): number {
    return this.context?.sampleRate ?? 0;
  }

  getAnalysers(): LiveAnalysers | null {
    if (!this.monoAnalyser || !this.leftAnalyser || !this.rightAnalyser) return null;
    return { mono: this.monoAnalyser, left: this.leftAnalyser, right: this.rightAnalyser };
  }

  getFrequencyData(): Float32Array | null {
    if (!this.monoAnalyser) return null;
    if (!this.frequencyBuffer || this.frequencyBuffer.length !== this.monoAnalyser.frequencyBinCount) {
      this.frequencyBuffer = new Float32Array(this.monoAnalyser.frequencyBinCount);
    }
    this.monoAnalyser.getFloatFrequencyData(this.frequencyBuffer);
    return this.frequencyBuffer;
  }

  getTimeDomain(channel: 'mono' | 'left' | 'right'): Float32Array | null {
    const node =
      channel === 'mono' ? this.monoAnalyser : channel === 'left' ? this.leftAnalyser : this.rightAnalyser;
    if (!node) return null;
    let buffer = this.timeBuffers.get(channel);
    if (!buffer || buffer.length !== node.fftSize) {
      buffer = new Float32Array(node.fftSize);
      this.timeBuffers.set(channel, buffer);
    }
    node.getFloatTimeDomainData(buffer);
    return buffer;
  }

  private ensureContext(): AudioContext | null {
    const Constructor = getAudioContextConstructor();
    if (!Constructor) return null;
    if (!this.context || this.context.state === 'closed') {
      this.context = new Constructor();
      this.buildGraph();
    }
    return this.context;
  }

  private buildGraph(): void {
    const context = this.context;
    if (!context) return;
    this.inputGain = context.createGain();
    this.inputGain.gain.value = 1;
    this.outputGain = context.createGain();
    this.outputGain.gain.value = this.options.outputGain;
    this.silentSink = context.createGain();
    this.silentSink.gain.value = 0;

    const configure = (analyser: AnalyserNode) => {
      analyser.fftSize = this.options.fftSize;
      analyser.smoothingTimeConstant = this.options.smoothing;
      return analyser;
    };
    this.monoAnalyser = configure(context.createAnalyser());
    this.leftAnalyser = configure(context.createAnalyser());
    this.rightAnalyser = configure(context.createAnalyser());
    this.splitter = context.createChannelSplitter(2);

    this.inputGain.connect(this.monoAnalyser).connect(this.silentSink);
    this.inputGain.connect(this.splitter);
    this.splitter.connect(this.leftAnalyser, 0).connect(this.silentSink);
    this.splitter.connect(this.rightAnalyser, 1).connect(this.silentSink);
    this.inputGain.connect(this.outputGain).connect(context.destination);
    this.silentSink.connect(context.destination);
  }

  private stopSource(): void {
    if (this.sourceNode) {
      const node = this.sourceNode;
      this.sourceNode = null;
      try {
        if ('stop' in node && typeof node.stop === 'function') node.stop();
        node.disconnect();
      } catch {
        /* already stopped */
      }
    }
    if (this.sourceMerger) {
      try {
        this.sourceMerger.disconnect();
      } catch {
        /* already disconnected */
      }
      this.sourceMerger = null;
    }
    if (this.micStream) {
      for (const track of this.micStream.getTracks()) track.stop();
      this.micStream = null;
    }
  }

  private startBuffer(buffer: AudioBuffer, loop: boolean): void {
    const context = this.context;
    if (!context || !this.inputGain) return;
    this.stopSource();
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.loop = loop;
    source.connect(this.inputGain);
    source.start();
    this.sourceNode = source;
  }

  /** Play a mono buffer through the analyser graph (used by the crossfade trigger). */
  async playBuffer(samples: Float32Array, sampleRate: number, loop = false): Promise<boolean> {
    const context = this.ensureContext();
    if (!context || !this.inputGain || samples.length === 0) return false;
    await context.resume();
    const stereo = buildDemoStereo(samples);
    const buffer = context.createBuffer(2, samples.length, sampleRate || context.sampleRate);
    buffer.copyToChannel(stereo.left, 0);
    buffer.copyToChannel(stereo.right, 1);
    this.startBuffer(buffer, loop);
    this.snapshot = { ...this.snapshot, playing: true, sampleRate: context.sampleRate };
    return true;
  }

  async selectDemo(groove: Float32Array, sampleRate: number, label = 'Demo groove'): Promise<LiveInputSnapshot | null> {
    const context = this.ensureContext();
    if (!context || groove.length === 0) return null;
    await context.resume();
    const stereo = buildDemoStereo(groove);
    const buffer = context.createBuffer(2, groove.length, sampleRate || context.sampleRate);
    buffer.copyToChannel(stereo.left, 0);
    buffer.copyToChannel(stereo.right, 1);
    this.startBuffer(buffer, true);
    this.snapshot = {
      source: 'demo',
      label,
      durationSeconds: groove.length / (sampleRate || context.sampleRate),
      sampleRate: context.sampleRate,
      playing: true,
    };
    return this.getSnapshot();
  }

  async loadFile(file: File): Promise<LiveInputSnapshot | null> {
    if (!isSupportedAudioFile(file)) {
      throw new Error(`Unsupported audio file "${file.name}". Use MP3, WAV, FLAC or OGG.`);
    }
    const context = this.ensureContext();
    if (!context) return null;
    await context.resume();
    let buffer: AudioBuffer;
    try {
      const data = await file.arrayBuffer();
      buffer = await decodeAudio(context, data);
    } catch {
      throw new Error(`Could not decode "${file.name}" in this browser.`);
    }
    this.startBuffer(buffer, true);
    this.snapshot = {
      source: 'file',
      label: file.name,
      durationSeconds: buffer.duration,
      sampleRate: context.sampleRate,
      playing: true,
    };
    return this.getSnapshot();
  }

  async enableMic(): Promise<LiveInputSnapshot | null> {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) return null;
    const context = this.ensureContext();
    if (!context || !this.inputGain) return null;
    await context.resume();
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    this.stopSource();
    const source = context.createMediaStreamSource(stream);
    // Duplicate the (usually mono) mic into both splitter channels.
    const merger = context.createChannelMerger(2);
    source.connect(merger, 0, 0);
    source.connect(merger, 0, 1);
    merger.connect(this.inputGain);
    this.sourceNode = source;
    this.sourceMerger = merger;
    this.micStream = stream;
    this.snapshot = {
      source: 'mic',
      label: 'Live microphone',
      durationSeconds: 0,
      sampleRate: context.sampleRate,
      playing: true,
    };
    return this.getSnapshot();
  }

  dispose(): void {
    this.stopSource();
    for (const node of [
      this.monoAnalyser,
      this.leftAnalyser,
      this.rightAnalyser,
      this.splitter,
      this.inputGain,
      this.outputGain,
      this.silentSink,
    ]) {
      try {
        node?.disconnect();
      } catch {
        /* already disconnected */
      }
    }
    this.monoAnalyser = null;
    this.leftAnalyser = null;
    this.rightAnalyser = null;
    this.splitter = null;
    this.inputGain = null;
    this.outputGain = null;
    this.silentSink = null;
    this.frequencyBuffer = null;
    this.timeBuffers.clear();
    if (this.context) {
      void this.context.close().catch(() => undefined);
      this.context = null;
    }
    this.snapshot = { ...this.snapshot, playing: false };
  }
}
