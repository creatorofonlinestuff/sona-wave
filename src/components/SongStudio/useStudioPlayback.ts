/**
 * Non-blocking Song Studio audition.
 *
 * A requestAnimationFrame loop looks one bar ahead and schedules notes on the
 * Web Audio clock, so the UI thread never waits on audio and an A/B toggle is
 * heard on the next bar without stopping playback. The hook degrades to a
 * no-op "not supported" state whenever AudioContext is missing (jsdom).
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { StudioSong } from '../../lib/songStudio';
import { DeviceId } from '../../lib/physics/devicePerception';
import { studioAudioBus } from '../../lib/audio/studioAudioBus';
import { playStudioVoice } from '../../lib/audio/studioVoices';
import type { AcousticBodyPreset } from '../../lib/physics/gamakaResonatorField';

const STEPS_PER_BAR = 4;

function dbToGain(db: number): number {
  return Math.pow(10, Math.max(-24, Math.min(6, db)) / 20);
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
  const contextRef = useRef<AudioContext | null>(null);
  const masterRef = useRef<GainNode | null>(null);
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
        playStudioVoice(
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
    const context = studioAudioBus.ensureContext();
    if (!context) return;
    contextRef.current = context;
    const resumed = context.resume?.();
    if (resumed) resumed.catch(() => undefined);
    if (!masterRef.current) {
      const master = context.createGain();
      master.gain.value = 0.7;
      const destination = studioAudioBus.inputNode;
      if (!destination) return;
      master.connect(destination);
      masterRef.current = master;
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
    if (supported) studioAudioBus.setDevice(deviceId);
  }, [deviceId, supported]);

  useEffect(() => {
    if (supported) studioAudioBus.setBody(bodyPreset);
  }, [bodyPreset, supported]);

  useEffect(
    () => () => {
      playingRef.current = false;
      if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
      try {
        masterRef.current?.disconnect();
      } catch {
        /* already disconnected */
      }
      masterRef.current = null;
      contextRef.current = null;
    },
    [],
  );

  return { playing, supported, toggle, stop };
}
