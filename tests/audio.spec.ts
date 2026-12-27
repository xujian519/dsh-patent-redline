// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  CHUNK_SECONDS, encodeWav, samplesDurationMs, splitWavChunks, startMicCapture, toBase64,
} from '../src/client/audio'

interface FakeTrack { stop: ReturnType<typeof vi.fn> }
interface FakeProcessor {
  onaudioprocess: ((event: { inputBuffer: { getChannelData(channel: number): Float32Array } }) => void) | null
  connect: ReturnType<typeof vi.fn>
  disconnect: ReturnType<typeof vi.fn>
}
interface FakeNode {
  connect: ReturnType<typeof vi.fn>
  disconnect: ReturnType<typeof vi.fn>
}
interface FakeGain extends FakeNode {
  gain: { value: number }
}
interface FakeMedia {
  getTracks(): FakeTrack[]
}

let lastContext: FakeAudioContext | undefined
function rememberContext(context: FakeAudioContext): void {
  lastContext = context
}
let lastProcessor: FakeProcessor | undefined
let lastSource: FakeNode | undefined
let lastGain: FakeGain | undefined
const tracks: FakeTrack[] = [{ stop: vi.fn() }, { stop: vi.fn() }]
let media: FakeMedia = { getTracks: () => tracks }

class FakeAudioContext {
  sampleRate: number
  destination = { id: 'destination' }
  resume = vi.fn(async () => undefined)
  close = vi.fn(async () => undefined)
  constructor(options?: AudioContextOptions) {
    this.sampleRate = options?.sampleRate ?? 0
    rememberContext(this)
  }
  createMediaStreamSource(): FakeNode {
    lastSource = { connect: vi.fn(), disconnect: vi.fn() }
    return lastSource
  }
  createScriptProcessor(): FakeProcessor {
    lastProcessor = { onaudioprocess: null, connect: vi.fn(), disconnect: vi.fn() }
    return lastProcessor
  }
  createGain(): FakeGain {
    lastGain = { gain: { value: 1 }, connect: vi.fn(), disconnect: vi.fn() }
    return lastGain
  }
}

const getUserMedia = vi.fn(async () => media)

beforeEach(() => {
  lastContext = undefined
  lastProcessor = undefined
  lastSource = undefined
  lastGain = undefined
  getUserMedia.mockReset()
  getUserMedia.mockResolvedValue(media)
  for (const track of tracks) track.stop.mockClear()
  vi.stubGlobal('AudioContext', FakeAudioContext)
  Object.defineProperty(navigator, 'mediaDevices', {
    value: { getUserMedia },
    configurable: true,
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
})

function emitAudio(processor: FakeProcessor, samples: number[]): void {
  processor.onaudioprocess?.({ inputBuffer: { getChannelData: () => new Float32Array(samples) } })
}

describe('microphone capture', () => {
  it('collects samples from the processor and releases every resource on stop', async () => {
    const capture = await startMicCapture()
    expect(getUserMedia).toHaveBeenCalledWith({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
    })
    expect(lastContext?.sampleRate).toBe(16000)
    expect(lastContext?.resume).toHaveBeenCalledOnce()
    expect(lastGain?.gain.value).toBe(0)
    expect(lastSource?.connect).toHaveBeenCalledWith(lastProcessor)
    expect(lastProcessor?.connect).toHaveBeenCalledWith(lastGain)
    expect(lastGain?.connect).toHaveBeenCalledWith(lastContext?.destination)
    expect(lastProcessor?.onaudioprocess).toBeTypeOf('function')

    const handler = lastProcessor!.onaudioprocess!
    emitAudio(lastProcessor!, [0.25, -0.25])
    emitAudio(lastProcessor!, [0.5])
    lastProcessor!.onaudioprocess = handler
    // `stop()` detaches the handler, so a late callback after stop is ignored.
    const samplesPromise = capture.stop()
    handler({ inputBuffer: { getChannelData: () => new Float32Array([9]) } })
    const samples = await samplesPromise
    expect(Array.from(samples)).toEqual([0.25, -0.25, 0.5])
    expect(tracks.every(track => track.stop.mock.calls.length === 1)).toBe(true)
    expect(lastSource?.disconnect).toHaveBeenCalledOnce()
    expect(lastProcessor?.disconnect).toHaveBeenCalledOnce()
    expect(lastGain?.disconnect).toHaveBeenCalledOnce()
    expect(lastContext?.close).toHaveBeenCalledOnce()
    expect(lastProcessor?.onaudioprocess).toBeNull()
  })

  it('tolerates resume failures, already-disconnected nodes and a failing close', async () => {
    class FailingContext extends FakeAudioContext {
      override resume = vi.fn(async () => { throw new Error('already running') })
      override close = vi.fn(() => Promise.reject(new Error('close failed')))
      override createMediaStreamSource(): FakeNode {
        lastSource = {
          connect: vi.fn(),
          disconnect: vi.fn(() => { throw new Error('source disconnected') }),
        }
        return lastSource
      }
    }
    vi.stubGlobal('AudioContext', FailingContext)
    const emptyMedia: FakeMedia = { getTracks: () => [] }
    getUserMedia.mockResolvedValueOnce(emptyMedia)
    const capture = await startMicCapture()
    expect(lastContext?.resume).toHaveBeenCalledOnce()
    if (lastProcessor !== undefined) {
      lastProcessor.disconnect.mockImplementation(() => { throw new Error('processor disconnected') })
    }
    if (lastGain !== undefined) lastGain.disconnect.mockImplementation(() => { throw new Error('gain disconnected') })
    const samples = await capture.stop()
    await Promise.resolve()
    expect(samples.length).toBe(0)
  })

  it('clears buffered samples on dispose', async () => {
    const capture = await startMicCapture()
    emitAudio(lastProcessor!, [0.1, 0.2])
    capture.dispose()
    expect(lastProcessor?.onaudioprocess).toBeNull()
    expect(Array.from(await capture.stop())).toEqual([])
  })
})

describe('WAV encoding and upload chunks', () => {
  it('writes a mono 16-bit 16 kHz RIFF/WAVE header and clamps samples', () => {
    const bytes = encodeWav(new Float32Array([-2, -0.5, 0, 0.5, 2]))
    const view = new DataView(bytes.buffer)
    const ascii = (offset: number, length: number): string =>
      String.fromCharCode(...bytes.subarray(offset, offset + length))
    expect(ascii(0, 4)).toBe('RIFF')
    expect(ascii(8, 4)).toBe('WAVE')
    expect(ascii(12, 4)).toBe('fmt ')
    expect(ascii(36, 4)).toBe('data')
    expect(bytes.length).toBe(44 + 5 * 2)
    expect(view.getUint32(4, true)).toBe(36 + 10)
    expect(view.getUint32(24, true)).toBe(16000)
    expect(view.getUint32(28, true)).toBe(32000)
    expect(view.getUint16(22, true)).toBe(1)
    expect(view.getUint16(34, true)).toBe(16)
    expect(view.getInt16(44, true)).toBe(-32768)
    expect(view.getInt16(46, true)).toBe(Math.trunc(-0.5 * 0x8000))
    expect(view.getInt16(48, true)).toBe(0)
    expect(view.getInt16(50, true)).toBe(Math.trunc(0.5 * 0x7fff))
    expect(view.getInt16(52, true)).toBe(32767)
  })

  it('base64-encodes large byte arrays without overflowing the stack', () => {
    const bytes = new Uint8Array(70000)
    for (let i = 0; i < bytes.length; i += 1) bytes[i] = i % 251
    const encoded = toBase64(bytes)
    expect(encoded).toBe(Buffer.from(bytes).toString('base64'))
  })

  it('splits a WAV file into 30 s chunks with the header only on the first', () => {
    expect(CHUNK_SECONDS).toBe(30)
    expect(splitWavChunks(new Uint8Array(44))).toEqual([])
    expect(splitWavChunks(new Uint8Array(10))).toEqual([])

    const small = new Uint8Array(44 + 100)
    small.fill(7)
    const one = splitWavChunks(small)
    expect(one).toHaveLength(1)
    expect(one[0]).toEqual(small)

    const maxData = CHUNK_SECONDS * 16000 * 2
    const large = new Uint8Array(44 + maxData * 2 + 10)
    large.fill(7)
    large[44] = 1
    large[44 + maxData - 1] = 2
    large[44 + maxData] = 3
    large[large.length - 1] = 4
    const chunks = splitWavChunks(large)
    expect(chunks.map(chunk => chunk.length)).toEqual([44 + maxData, maxData, 10])
    expect(Buffer.from(chunks[0]!).subarray(0, 44).equals(Buffer.from(large.subarray(0, 44)))).toBe(true)
    const rebuilt = new Uint8Array(44 + maxData * 2 + 10)
    rebuilt.set(chunks[0]!.subarray(0, 44), 0)
    let at = 44
    for (const chunk of chunks) {
      const data = chunk === chunks[0] ? chunk.subarray(44) : chunk
      rebuilt.set(data, at)
      at += data.length
    }
    expect(Buffer.from(rebuilt).equals(Buffer.from(large))).toBe(true)
    expect(samplesDurationMs(new Float32Array(16000))).toBe(1000)
    expect(samplesDurationMs(new Float32Array(8000))).toBe(500)
    expect(samplesDurationMs(new Float32Array(0))).toBe(0)
  })
})
