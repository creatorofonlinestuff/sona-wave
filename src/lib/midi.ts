export interface MidiNote {
  midi: number;
  startTick: number;
  durationTicks: number;
  velocity: number;
  cents?: number;
}

export interface MidiTrack {
  name: string;
  channel: number;
  notes: MidiNote[];
}

class ByteWriter {
  private bytes: number[] = [];

  push(...values: number[]): void {
    for (const value of values) this.bytes.push(value & 0xff);
  }

  u16(value: number): void {
    this.push((value >> 8) & 0xff, value & 0xff);
  }

  u32(value: number): void {
    this.push((value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff);
  }

  ascii(text: string): void {
    for (let i = 0; i < text.length; i++) this.push(text.charCodeAt(i));
  }

  vlv(value: number): void {
    let buffer = value & 0x7f;
    let remaining = value >>> 7;
    while (remaining > 0) {
      buffer <<= 8;
      buffer |= (remaining & 0x7f) | 0x80;
      remaining >>>= 7;
    }
    for (;;) {
      this.push(buffer & 0xff);
      if (buffer & 0x80) buffer >>>= 8;
      else break;
    }
  }

  toUint8Array(): Uint8Array {
    return new Uint8Array(this.bytes);
  }

  get length(): number {
    return this.bytes.length;
  }
}

interface TimedEvent {
  tick: number;
  order: number;
  bytes: number[];
}

function writeMeta(writer: ByteWriter, type: number, payload: number[]): void {
  writer.push(0xff, type);
  writer.vlv(payload.length);
  writer.push(...payload);
}

function buildTrack(name: string, channel: number, notes: MidiNote[]): Uint8Array {
  const events: TimedEvent[] = [];
  for (const note of notes) {
    const midi = Math.max(0, Math.min(127, Math.round(note.midi)));
    const velocity = Math.max(1, Math.min(127, Math.round(note.velocity)));
    const start = Math.max(0, Math.round(note.startTick));
    const end = start + Math.max(1, Math.round(note.durationTicks));
    const cents = note.cents ?? 0;
    if (Math.abs(cents) >= 0.5) {
      const bend = Math.max(0, Math.min(16383, Math.round(8192 + (cents / 200) * 8192)));
      events.push({ tick: start, order: 2, bytes: [0xe0 | (channel & 0x0f), bend & 0x7f, (bend >> 7) & 0x7f] });
      events.push({ tick: end, order: 1, bytes: [0xe0 | (channel & 0x0f), 0, 64] });
    }
    events.push({ tick: start, order: 3, bytes: [0x90 | (channel & 0x0f), midi, velocity] });
    events.push({ tick: end, order: 0, bytes: [0x80 | (channel & 0x0f), midi, 0] });
  }
  events.sort((a, b) => a.tick - b.tick || a.order - b.order || a.bytes[1] - b.bytes[1]);

  const writer = new ByteWriter();
  writer.ascii('MTrk');
  const lengthOffset = writer.length;
  writer.u32(0);
  const start = writer.length;

  writer.vlv(0);
  writeMeta(writer, 0x03, Array.from(name).map((char) => char.charCodeAt(0)));
  writer.vlv(0);
  writer.push(0xc0 | (channel & 0x0f), 0);

  let lastTick = 0;
  for (const event of events) {
    writer.vlv(event.tick - lastTick);
    writer.push(...event.bytes);
    lastTick = event.tick;
  }

  writer.vlv(0);
  writer.push(0xff, 0x2f, 0x00);
  const trackLength = writer.length - start;
  const result = writer.toUint8Array();
  result[lengthOffset] = (trackLength >>> 24) & 0xff;
  result[lengthOffset + 1] = (trackLength >>> 16) & 0xff;
  result[lengthOffset + 2] = (trackLength >>> 8) & 0xff;
  result[lengthOffset + 3] = trackLength & 0xff;
  return result;
}

export interface MidiLyric {
  tick: number;
  text: string;
}

function buildConductorTrack(
  bpm: number,
  tempoEvents?: Array<{ tick: number; bpm: number }>,
  lyrics?: MidiLyric[],
): Uint8Array {
  const writer = new ByteWriter();
  writer.ascii('MTrk');
  const lengthOffset = writer.length;
  writer.u32(0);
  const start = writer.length;

  const events: Array<{ tick: number; order: number; type: number; payload: number[] }> = [
    { tick: 0, order: 0, type: 0x03, payload: Array.from('SonaWave').map((char) => char.charCodeAt(0)) },
    { tick: 0, order: 1, type: 0x58, payload: [4, 2, 24, 8] },
  ];
  const tempos = new Map<number, number>();
  for (const event of tempoEvents ?? []) {
    tempos.set(Math.max(0, Math.round(event.tick)), event.bpm);
  }
  if (!tempos.has(0)) tempos.set(0, bpm);
  for (const [tick, tempo] of tempos) {
    const microsPerQuarter = Math.round(60_000_000 / Math.max(20, tempo));
    events.push({
      tick,
      order: 2,
      type: 0x51,
      payload: [
        (microsPerQuarter >>> 16) & 0xff,
        (microsPerQuarter >>> 8) & 0xff,
        microsPerQuarter & 0xff,
      ],
    });
  }
  // Lyric meta events (0xFF 0x05) carry UTF-8 text for karaoke-style display.
  for (const lyric of lyrics ?? []) {
    const text = String(lyric.text ?? '').slice(0, 120);
    if (!text) continue;
    events.push({
      tick: Math.max(0, Math.round(lyric.tick)),
      order: 3,
      type: 0x05,
      payload: Array.from(new TextEncoder().encode(text)),
    });
  }
  events.sort((a, b) => a.tick - b.tick || a.order - b.order);

  let lastTick = 0;
  for (const event of events) {
    writer.vlv(Math.max(0, event.tick - lastTick));
    writeMeta(writer, event.type, event.payload);
    lastTick = Math.max(lastTick, event.tick);
  }

  writer.vlv(0);
  writer.push(0xff, 0x2f, 0x00);

  const trackLength = writer.length - start;
  const result = writer.toUint8Array();
  result[lengthOffset] = (trackLength >>> 24) & 0xff;
  result[lengthOffset + 1] = (trackLength >>> 16) & 0xff;
  result[lengthOffset + 2] = (trackLength >>> 8) & 0xff;
  result[lengthOffset + 3] = trackLength & 0xff;
  return result;
}

export function encodeMidi(
  tracks: MidiTrack[],
  bpm = 120,
  ppq = 480,
  tempoEvents?: Array<{ tick: number; bpm: number }>,
  lyrics?: MidiLyric[],
): Uint8Array {
  const chunks: Uint8Array[] = [buildConductorTrack(bpm, tempoEvents, lyrics)];
  for (const track of tracks) chunks.push(buildTrack(track.name, track.channel, track.notes));

  const writer = new ByteWriter();
  writer.ascii('MThd');
  writer.u32(6);
  writer.u16(1);
  writer.u16(chunks.length);
  writer.u16(ppq);
  for (const chunk of chunks) writer.push(...Array.from(chunk));
  return writer.toUint8Array();
}
