/**
 * Segmented transcription over a capture's `audio.wav`.
 *
 * Windows are a fixed 15 s long and overlap 1 s (PLAN Q5): no silence detection,
 * no word timestamps. A provider call sees one window at a time; adjacent texts
 * are merged by removing the repeated overlap.
 */
import type { TranscriptWindow } from '../shared/types.ts'
import { parseWav, WAV_SAMPLE_RATE, wavSlice } from './wav.ts'

/** Window length in seconds. */
export const WINDOW_SECONDS = 15
/** Overlap between adjacent windows in seconds. */
export const OVERLAP_SECONDS = 1

/** Structural slice of the DSH `speechToText` service this module needs. */
export interface SpeechServiceLike {
  resolve(request: { audio: Uint8Array }): unknown
  transcribe(spec: unknown, signal: AbortSignal): Promise<{ text: string; audioSeconds: number; inferenceSeconds: number }>
  listProviders(): readonly { id: string; name: string; location: string }[]
  snapshot(): { selection: { providerId: string } }
}

/** One window's sample range. */
function windowsFor(totalSamples: number, sampleRate: number): { start: number; end: number }[] {
  if (totalSamples <= 0) return []
  const len = WINDOW_SECONDS * sampleRate
  const step = (WINDOW_SECONDS - OVERLAP_SECONDS) * sampleRate
  const out: { start: number; end: number }[] = []
  for (let start = 0; start < totalSamples; start += step) {
    const end = Math.min(totalSamples, start + len)
    out.push({ start, end })
    if (end === totalSamples) break
  }
  return out
}

/** Strip whitespace and punctuation for overlap comparison. */
function compact(text: string): string[] {
  return Array.from(text.replace(/[\s\p{P}\p{S}]/gu, ''))
}

/**
 * Remove the repeated overlap between the previous merged text and the new window.
 * Tries the longest suffix/prefix match up to 24 compact characters and keeps
 * the previous text untouched when no match of at least 2 characters exists.
 */
export function mergeOverlap(previous: string, next: string): string {
  const a = compact(previous)
  const b = compact(next)
  const max = Math.min(24, a.length, b.length)
  for (let n = max; n >= 2; n -= 1) {
    let same = true
    for (let i = 0; i < n; i += 1) {
      if (a[a.length - n + i] !== b[i]) { same = false; break }
    }
    if (!same) continue
    // Drop the first n compact characters from `next` (preserving the rest verbatim).
    let seen = 0
    let cut = 0
    for (const ch of next) {
      cut += ch.length
      if (!/[\s\p{P}\p{S}]/u.test(ch)) seen += 1
      if (seen === n) break
    }
    return previous + next.slice(cut)
  }
  const cjk = /[\u4e00-\u9fff]/u.test(next)
  return previous + (cjk ? '' : (previous.length > 0 && next.length > 0 ? ' ' : '')) + next
}

/** Merge window texts in order. */
export function mergeWindows(windows: readonly string[]): string {
  return windows.reduce((acc, text) => acc.length === 0 ? text : mergeOverlap(acc, text), '')
}

/** Transcribe a WAV file in fixed windows. */
export async function transcribeWav(
  wav: Buffer,
  speech: SpeechServiceLike,
  signal: AbortSignal,
  onProgress?: (done: number, total: number) => void,
): Promise<{ windows: TranscriptWindow[]; text: string; provider: { id: string; name: string } }> {
  const { pcm, sampleRate } = parseWav(wav)
  const selection = speech.snapshot().selection
  const providerInfo = speech.listProviders().find(p => p.id === selection.providerId)
  const provider = { id: String(selection.providerId), name: providerInfo?.name ?? String(selection.providerId) }
  if (pcm.length === 0) return { windows: [], text: '', provider }
  if (sampleRate !== WAV_SAMPLE_RATE) throw new Error(`unexpected sample rate: ${sampleRate}`)
  const ranges = windowsFor(Math.floor(pcm.length / 2), sampleRate)
  const windows: TranscriptWindow[] = []
  const texts: string[] = []
  for (let i = 0; i < ranges.length; i += 1) {
    const range = ranges[i]!
    const audio = wavSlice(pcm, sampleRate, range.start, range.end)
    const spec = speech.resolve({ audio })
    const result = await speech.transcribe(spec, signal)
    const text = result.text.trim()
    texts.push(text)
    windows.push({ index: i, startMs: Math.round(range.start / sampleRate * 1000), endMs: Math.round(range.end / sampleRate * 1000), text })
    onProgress?.(i + 1, ranges.length)
  }
  return { windows, text: mergeWindows(texts).trim(), provider }
}
