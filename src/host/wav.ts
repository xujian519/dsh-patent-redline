/** Minimal PCM16 mono 16 kHz WAV helpers used by the Host finalizer. */

export const WAV_SAMPLE_RATE = 16000
export const WAV_HEADER_BYTES = 44

/** Build a 44-byte WAV header for mono 16-bit PCM. */
export function wavHeader(dataBytes: number, sampleRate = WAV_SAMPLE_RATE): Buffer {
  const header = Buffer.alloc(WAV_HEADER_BYTES)
  header.write('RIFF', 0, 'ascii')
  header.writeUInt32LE(36 + dataBytes, 4)
  header.write('WAVE', 8, 'ascii')
  header.write('fmt ', 12, 'ascii')
  header.writeUInt32LE(16, 16)
  header.writeUInt16LE(1, 20)
  header.writeUInt16LE(1, 22)
  header.writeUInt32LE(sampleRate, 24)
  header.writeUInt32LE(sampleRate * 2, 28)
  header.writeUInt16LE(2, 32)
  header.writeUInt16LE(16, 34)
  header.write('data', 36, 'ascii')
  header.writeUInt32LE(dataBytes, 40)
  return header
}

export interface ParsedWav {
  readonly sampleRate: number
  readonly pcm: Buffer
}

/** Parse a canonical RIFF/WAVE PCM16 mono file and return its raw PCM payload. */
export function parseWav(bytes: Buffer): ParsedWav {
  if (bytes.length < WAV_HEADER_BYTES) throw new Error('audio.wav is too short')
  if (bytes.toString('ascii', 0, 4) !== 'RIFF' || bytes.toString('ascii', 8, 12) !== 'WAVE') {
    throw new Error('audio.wav is not a RIFF/WAVE file')
  }
  let offset = 12
  let sampleRate = 0
  let channels = 0
  let bits = 0
  let pcm: Buffer | undefined
  while (offset + 8 <= bytes.length) {
    const id = bytes.toString('ascii', offset, offset + 4)
    const size = bytes.readUInt32LE(offset + 4)
    const body = offset + 8
    if (id === 'fmt ' && size >= 16) {
      channels = bytes.readUInt16LE(body + 2)
      sampleRate = bytes.readUInt32LE(body + 4)
      bits = bytes.readUInt16LE(body + 14)
    } else if (id === 'data') {
      pcm = bytes.subarray(body, Math.min(bytes.length, body + size))
      break
    }
    offset = body + size + (size % 2)
  }
  if (pcm === undefined) throw new Error('audio.wav has no data chunk')
  if (channels !== 1 || bits !== 16) throw new Error(`audio.wav must be mono PCM16 (got ${channels} ch, ${bits} bit)`)
  return { sampleRate, pcm }
}

/** Slice a PCM16 payload by sample range and wrap it in a WAV header. */
export function wavSlice(pcm: Buffer, sampleRate: number, startSample: number, endSample: number): Buffer {
  const from = Math.max(0, startSample) * 2
  const to = Math.min(pcm.length / 2, endSample) * 2
  const data = pcm.subarray(from, Math.max(from, to))
  return Buffer.concat([wavHeader(data.length, sampleRate), data])
}
