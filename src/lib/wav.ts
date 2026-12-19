function writeString(view: DataView, offset: number, text: string): void {
  for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
}

export function encodeWav(channels: Float32Array[], sampleRate = 44100): ArrayBuffer {
  const channelCount = Math.max(1, channels.length);
  const frameCount = channels.reduce((max, channel) => Math.max(max, channel.length), 0);
  const bytesPerSample = 2;
  const blockAlign = channelCount * bytesPerSample;
  const dataSize = frameCount * blockAlign;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  writeString(view, 0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeString(view, 8, 'WAVE');
  writeString(view, 12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, channelCount, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true);
  writeString(view, 36, 'data');
  view.setUint32(40, dataSize, true);

  let offset = 44;
  for (let frame = 0; frame < frameCount; frame++) {
    for (let channel = 0; channel < channelCount; channel++) {
      const source = channels[channel] ?? new Float32Array(frameCount);
      const clamped = Math.max(-1, Math.min(1, source[frame] ?? 0));
      view.setInt16(offset, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
      offset += 2;
    }
  }

  return buffer;
}

export function encodeWavStereo(left: Float32Array, right: Float32Array, sampleRate = 44100): ArrayBuffer {
  return encodeWav([left, right], sampleRate);
}

export function mergeToStereo(channels: Float32Array[]): [Float32Array, Float32Array] {
  if (channels.length === 0) return [new Float32Array(0), new Float32Array(0)];
  if (channels.length === 1) return [channels[0], channels[0]];
  return [channels[0], channels[1]];
}
