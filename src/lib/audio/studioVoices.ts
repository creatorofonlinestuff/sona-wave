/**
 * Shared Web Audio voice synthesis for the studio audition paths.
 *
 * The same voices feed Song Studio playback and the Music Check loop on the
 * shared bus, so both panels sound identical.
 */

import { midiToHz, type StudioVoice } from '../songStudio';

export function playStudioVoice(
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
