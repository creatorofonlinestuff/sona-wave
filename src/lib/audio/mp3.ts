import type { RenderedPcm } from './offline';

function toInt16(samples: Float32Array): Int16Array {
  const output = new Int16Array(samples.length);
  for (let i = 0; i < samples.length; i++) {
    const value = Math.max(-1, Math.min(1, samples[i]));
    output[i] = value < 0 ? value * 0x8000 : value * 0x7fff;
  }
  return output;
}

export async function encodeMp3(pcm: RenderedPcm, kbps = 192): Promise<Blob> {
  const { Mp3Encoder } = await import('@breezystack/lamejs');
  const encoder = new Mp3Encoder(2, pcm.sampleRate, kbps);
  const left = toInt16(pcm.left);
  const right = toInt16(pcm.right);
  const chunks: Uint8Array[] = [];
  const blockSize = 1152;

  for (let offset = 0; offset < left.length; offset += blockSize) {
    const chunk = encoder.encodeBuffer(
      left.subarray(offset, offset + blockSize),
      right.subarray(offset, offset + blockSize),
    );
    if (chunk.length > 0) chunks.push(new Uint8Array(chunk));
  }

  const tail = encoder.flush();
  if (tail.length > 0) chunks.push(new Uint8Array(tail));

  return new Blob(chunks, { type: 'audio/mpeg' });
}
