export type WavBitDepth = 16 | 24;

function writeString(view: DataView, offset: number, text: string): void {
  for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
}

/**
 * RIFF/WAVE PCM encoder for 16-bit or 24-bit integer samples.
 *
 * Interleaved little-endian frames, `fmt ` chunk of 16 bytes and one `data`
 * chunk. 24-bit writes three bytes as two's complement, scaled by 2^23 - 1 for
 * positive peaks and 2^23 for the negative rail (the standard asymmetry that
 * keeps -1.0 exactly representable).
 */
export function encodeWavPcm(
  channels: Float32Array[],
  sampleRate = 44100,
  bitDepth: WavBitDepth = 16,
): ArrayBuffer {
  const channelCount = Math.max(1, channels.length);
  const frameCount = channels.reduce((max, channel) => Math.max(max, channel.length), 0);
  const bytesPerSample = bitDepth === 24 ? 3 : 2;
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
  view.setUint16(34, bitDepth, true);
  writeString(view, 36, 'data');
  view.setUint32(40, dataSize, true);

  let offset = 44;
  for (let frame = 0; frame < frameCount; frame++) {
    for (let channel = 0; channel < channelCount; channel++) {
      const source = channels[channel] ?? new Float32Array(frameCount);
      const clamped = Math.max(-1, Math.min(1, source[frame] ?? 0));
      if (bitDepth === 24) {
        const sample = Math.round(clamped < 0 ? clamped * 0x800000 : clamped * 0x7fffff);
        view.setUint8(offset, sample & 0xff);
        view.setUint8(offset + 1, (sample >> 8) & 0xff);
        view.setUint8(offset + 2, (sample >> 16) & 0xff);
        offset += 3;
      } else {
        // Keep the historical truncation (not rounding) for 16-bit output.
        view.setInt16(offset, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
        offset += 2;
      }
    }
  }

  return buffer;
}

/** Backwards-compatible 16-bit entry point. */
export function encodeWav(channels: Float32Array[], sampleRate = 44100): ArrayBuffer {
  return encodeWavPcm(channels, sampleRate, 16);
}

export function encodeWavStereo(left: Float32Array, right: Float32Array, sampleRate = 44100): ArrayBuffer {
  return encodeWav([left, right], sampleRate);
}

export function mergeToStereo(channels: Float32Array[]): [Float32Array, Float32Array] {
  if (channels.length === 0) return [new Float32Array(0), new Float32Array(0)];
  if (channels.length === 1) return [channels[0], channels[0]];
  return [channels[0], channels[1]];
}
