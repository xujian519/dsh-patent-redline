/**
 * Microphone capture at 16 kHz mono PCM16 and WAV chunk encoding.
 *
 * The AudioContext is created at 16 kHz so Chromium resamples the microphone
 * stream for us; samples are collected with a ScriptProcessorNode, which is
 * still the simplest port in Electron's Chromium. Nothing is written to disk
 * here: on stop the PCM is wrapped in one WAV and split into <= 30 s upload
 * chunks (chunk 0 carries the header).
 */

/** Seconds of PCM per upload chunk. */
export const CHUNK_SECONDS = 30
const SAMPLE_RATE = 16000

/** A live microphone capture. */
export interface MicCapture {
  /** Stop the microphone and return all collected samples. */
  stop(): Promise<Float32Array>
  /** Stop and release the microphone without returning audio. */
  dispose(): void
}

/** Start capturing the microphone. Must be called from a user gesture. */
export async function startMicCapture(): Promise<MicCapture> {
  const media = await navigator.mediaDevices.getUserMedia({
    audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
  })
  const context = new AudioContext({ sampleRate: SAMPLE_RATE })
  try {
    await context.resume()
  } catch { /* the context may already be running */ }
  const source = context.createMediaStreamSource(media)
  const processor = context.createScriptProcessor(4096, 1, 1)
  const chunks: Float32Array[] = []
  let stopped = false
  processor.onaudioprocess = (event) => {
    if (stopped) return
    chunks.push(new Float32Array(event.inputBuffer.getChannelData(0)))
  }
  source.connect(processor)
  // A ScriptProcessorNode only runs while connected to the destination; a zero gain keeps it silent.
  const gain = context.createGain()
  gain.gain.value = 0
  processor.connect(gain)
  gain.connect(context.destination)

  const release = (): void => {
    stopped = true
    processor.onaudioprocess = null
    try { source.disconnect() } catch { /* already disconnected */ }
    try { processor.disconnect() } catch { /* already disconnected */ }
    try { gain.disconnect() } catch { /* already disconnected */ }
    for (const track of media.getTracks()) track.stop()
    context.close().catch(() => undefined)
  }

  return {
    async stop() {
      release()
      const total = chunks.reduce((sum, c) => sum + c.length, 0)
      const out = new Float32Array(total)
      let offset = 0
      for (const chunk of chunks) { out.set(chunk, offset); offset += chunk.length }
      return out
    },
    dispose() {
      release()
      chunks.length = 0
    },
  }
}

/** Encode Float32 samples as one 16 kHz mono PCM16 WAV file. */
export function encodeWav(samples: Float32Array): Uint8Array {
  const dataBytes = samples.length * 2
  const bytes = new Uint8Array(44 + dataBytes)
  const view = new DataView(bytes.buffer)
  const writeAscii = (offset: number, text: string): void => {
    for (let i = 0; i < text.length; i += 1) view.setUint8(offset + i, text.charCodeAt(i))
  }
  writeAscii(0, 'RIFF')
  view.setUint32(4, 36 + dataBytes, true)
  writeAscii(8, 'WAVE')
  writeAscii(12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, SAMPLE_RATE, true)
  view.setUint32(28, SAMPLE_RATE * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  writeAscii(36, 'data')
  view.setUint32(40, dataBytes, true)
  for (let i = 0; i < samples.length; i += 1) {
    const clamped = Math.max(-1, Math.min(1, samples[i] ?? 0))
    view.setInt16(44 + i * 2, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true)
  }
  return bytes
}

/** Base64-encode bytes without blowing the call stack on large arrays. */
export function toBase64(bytes: Uint8Array): string {
  let binary = ''
  const step = 0x8000
  for (let i = 0; i < bytes.length; i += step) {
    binary += String.fromCharCode(...bytes.subarray(i, i + step))
  }
  return btoa(binary)
}

/**
 * Split one WAV file into upload chunks: chunk 0 is the 44-byte header plus
 * up to 30 s of PCM, later chunks are raw PCM continuation.
 */
export function splitWavChunks(wav: Uint8Array): Uint8Array[] {
  if (wav.length <= 44) return []
  const maxData = CHUNK_SECONDS * SAMPLE_RATE * 2
  const chunks: Uint8Array[] = []
  let offset = 44
  while (offset < wav.length) {
    const end = Math.min(wav.length, offset + maxData)
    if (chunks.length === 0) {
      const first = new Uint8Array(44 + (end - offset))
      first.set(wav.subarray(0, 44), 0)
      first.set(wav.subarray(offset, end), 44)
      chunks.push(first)
    } else {
      chunks.push(wav.slice(offset, end))
    }
    offset = end
  }
  return chunks
}

/** Duration of a sample buffer in milliseconds. */
export function samplesDurationMs(samples: Float32Array): number {
  return Math.round(samples.length / SAMPLE_RATE * 1000)
}
