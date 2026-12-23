/**
 * Non-blocking Song Studio audition.
 *
 * A requestAnimationFrame loop looks one bar ahead and schedules notes on the
 * Web Audio clock, so the UI thread never waits on audio and an A/B toggle is
 * heard on the next bar without stopping playback. The hook degrades to a
 * no-op "not supported" state whenever AudioContext is missing (jsdom).
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { StudioSong, StudioVoice, midiToHz } from '../../lib/songStudio';
import { DeviceId } from '../../lib/physics/devicePerception';
import { createDeviceChain, type DeviceChain } from '../../lib/audio/deviceChain';
import type { AcousticBodyPreset } from '../../lib/physics/gamakaResonatorField';

const STEPS_PER_BAR = 4;

function dbToGain(db: number): number {
  return Math.pow(10, Math.max(-24, Math.min(6, db)) / 20);
}

function playVoice(
  context: AudioContext,
  destination: AudioNode,
  voice: StudioVoice,
  midi: number,
  when: number,
  duration: number,
  velocity: number,
): void {
  const start = Math.max(when, context.currentTime + 0.001);
  const frequency = midiToHz(midi);
  const peak = Math.max(0.0002, Math.min(0.35, velocity * 0.2));

  if (voice === 'percussion') {
    const length = Math.max(1, Math.floor(context.sampleRate * 0.12));
    const buffer = context.createBuffer(1, length, context.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (length * 0.25));
    }
    const source = context.createBufferSource();
    source.buffer = buffer;
    const filter = context.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = midi < 40 ? 140 : 1900;
    filter.Q.value = 0.8;
    const gain = context.createGain();
    gain.gain.setValueAtTime(peak, start);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.14);
    source.connect(filter).connect(gain).connect(destination);
    source.start(start);
    source.stop(start + 0.16);
    return;
  }

  const oscillator = context.createOscillator();
  const overtone = context.createOscillator();
  oscillator.type =
    voice === 'sitar' ? 'sawtooth' : voice === 'bass' ? 'sine' : voice === 'piano' ? 'triangle' : 'sine';
  overtone.type = voice === 'bass' ? 'sine' : 'triangle';
  oscillator.frequency.value = frequency;
  overtone.frequency.value = frequency * (voice === 'sitar' ? 2.01 : 2);

  const gain = context.createGain();
  const overtoneGain = context.createGain();
  overtoneGain.gain.value = voice === 'sitar' ? 0.25 : 0.1;
  const filter = context.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.value = voice === 'bass' ? 700 : voice === 'sitar' ? 3200 : 4200;
  filter.Q.value = 0.7;

  const attack = voice === 'bansuri' || voice === 'tanpura' ? 0.04 : 0.006;
  const release = Math.max(0.12, duration);
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(peak, start + attack);
  gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak * 0.5), start + attack + release * 0.6);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + attack + release);

  oscillator.connect(gain);
  overtone.connect(overtoneGain).connect(gain);
  gain.connect(filter).connect(destination);
  const stopAt = start + attack + release + 0.05;
  oscillator.start(start);
  overtone.start(start);
  oscillator.stop(stopAt);
  overtone.stop(stopAt);
}

export interface StudioPlayback {
  playing: boolean;
  supported: boolean;
  toggle: () => void;
  stop: () => void;
}

export function useStudioPlayback(
  song: StudioSong | null,
  options: { deviceId?: DeviceId; bodyPreset?: AcousticBodyPreset } = {},
): StudioPlayback {
  const songRef = useRef<StudioSong | null>(song);
  songRef.current = song;
  const deviceId = options.deviceId ?? 'studio';
  const bodyPreset = options.bodyPreset ?? 'grand_piano';
  const deviceRef = useRef<DeviceId>(deviceId);
  deviceRef.current = deviceId;
  const bodyRef = useRef<AcousticBodyPreset>(bodyPreset);
  bodyRef.current = bodyPreset;
  const contextRef = useRef<AudioContext | null>(null);
  const masterRef = useRef<GainNode | null>(null);
  const chainRef = useRef<DeviceChain | null>(null);
  const frameRef = useRef<number | null>(null);
  const playingRef = useRef(false);
  const startTimeRef = useRef(0);
  const scheduledBarRef = useRef(0);
  const bpmRef = useRef(song?.bpm ?? 96);
  const [playing, setPlaying] = useState(false);

  const supported =
    typeof window !== 'undefined' &&
    Boolean(
      window.AudioContext ??
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext,
    );

  const scheduleBar = useCallback((barIndex: number) => {
    const context = contextRef.current;
    const master = masterRef.current;
    const current = songRef.current;
    if (!context || !master || !current) return;
    const beat = 60 / bpmRef.current;
    const barDuration = beat * STEPS_PER_BAR;
    const barStart = startTimeRef.current + barIndex * barDuration;
    const totalBars = Math.max(
      1,
      Math.ceil(current.sections.reduce((sum, section) => sum + section.bars, 0)),
    );
    const barInSong = barIndex % totalBars;
    for (const track of current.tracks) {
      const trackGain = dbToGain(track.gainDb);
      for (const note of track.notes) {
        if (note.step < barInSong * STEPS_PER_BAR || note.step >= (barInSong + 1) * STEPS_PER_BAR) {
          continue;
        }
        const when = barStart + (note.step - barInSong * STEPS_PER_BAR) * beat;
        playVoice(
          context,
          master,
          track.voice,
          note.midi,
          when,
          Math.max(0.1, note.length * beat * 0.9),
          note.velocity * trackGain,
        );
      }
    }
  }, []);

  const tick = useCallback(() => {
    if (!playingRef.current) return;
    const context = contextRef.current;
    if (!context) return;
    const barDuration = (60 / bpmRef.current) * STEPS_PER_BAR;
    const elapsed = context.currentTime - startTimeRef.current;
    const horizon = Math.floor((elapsed + 0.4) / barDuration);
    while (scheduledBarRef.current <= horizon) {
      scheduleBar(scheduledBarRef.current);
      scheduledBarRef.current++;
      if (scheduledBarRef.current > 4096) break;
    }
    frameRef.current = requestAnimationFrame(tick);
  }, [scheduleBar]);

  const stop = useCallback(() => {
    playingRef.current = false;
    setPlaying(false);
    if (frameRef.current !== null) {
      cancelAnimationFrame(frameRef.current);
      frameRef.current = null;
    }
    const context = contextRef.current;
    const master = masterRef.current;
    if (context && master) {
      master.gain.setTargetAtTime(0, context.currentTime, 0.02);
    }
  }, []);

  const toggle = useCallback(() => {
    if (playingRef.current) {
      stop();
      return;
    }
    if (!supported) return;
    const Ctor =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    let context: AudioContext;
    try {
      context = contextRef.current ?? new Ctor();
    } catch {
      return;
    }
    contextRef.current = context;
    const resumed = context.resume?.();
    if (resumed) resumed.catch(() => undefined);
    if (!masterRef.current) {
      const master = context.createGain();
      master.gain.value = 0.7;
      const chain = createDeviceChain(context, deviceRef.current, bodyRef.current);
      master.connect(chain.input);
      chain.output.connect(context.destination);
      masterRef.current = master;
      chainRef.current = chain;
    }
    const master = masterRef.current;
    master.gain.setValueAtTime(0.7, context.currentTime);
    bpmRef.current = songRef.current?.bpm ?? 96;
    startTimeRef.current = context.currentTime + 0.08;
    scheduledBarRef.current = 0;
    playingRef.current = true;
    setPlaying(true);
    frameRef.current = requestAnimationFrame(tick);
  }, [stop, supported, tick]);

  useEffect(() => {
    chainRef.current?.setDevice(deviceId);
  }, [deviceId]);

  useEffect(() => {
    chainRef.current?.setBody(bodyPreset);
  }, [bodyPreset]);

  useEffect(
    () => () => {
      playingRef.current = false;
      if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
      chainRef.current?.dispose();
      chainRef.current = null;
      const closing = contextRef.current?.close?.();
      if (closing) closing.catch(() => undefined);
      contextRef.current = null;
      masterRef.current = null;
    },
    [],
  );

  return { playing, supported, toggle, stop };
}
