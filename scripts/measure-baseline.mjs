#!/usr/bin/env node
// Reproducible Redline baseline: CER on the fixed 30 s samples and Host finalizing time on a 10 min WAV.
// Uses the real Host pipeline (src/host) and the real local SenseVoice ONNX transcriber from deepseek-harness.
import { createServer } from 'node:http'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const HARNESS_ROOT = resolve(process.env.DSH_HARNESS_ROOT ?? join(homedir(), 'projects', 'deepseek-harness'))
const SENSEVOICE_ROOT = resolve(process.env.SENSEVOICE_DATA_ROOT ?? join(homedir(), '.dsh', 'speech-to-text', 'sensevoice'))
const FIXTURES = join(ROOT, 'tests', 'fixtures', 'baseline', 'audio')

const { createTranscriber } = await import(pathToFileURL(join(
  HARNESS_ROOT, 'packages', 'experimental', 'speech-to-text-sensevoice', 'src', 'inference.ts',
)).href)
const { transcribeWav } = await import(pathToFileURL(join(ROOT, 'src', 'host', 'transcribe.ts')).href)
const { createHandlers, GUARD_HEADER, ROUTE_PREFIX } = await import(pathToFileURL(join(ROOT, 'src', 'host', 'routes.ts')).href)
const { wavHeader, WAV_SAMPLE_RATE } = await import(pathToFileURL(join(ROOT, 'src', 'host', 'wav.ts')).href)

const THREADS = Number(process.env.REDLINE_STT_THREADS ?? 2)
const stt = createTranscriber({
  model: join(SENSEVOICE_ROOT, 'models', 'sensevoice-onnx', 'model.int8.onnx'),
  tokens: join(SENSEVOICE_ROOT, 'models', 'sensevoice-onnx', 'tokens.txt'),
  vad: join(SENSEVOICE_ROOT, 'models', 'silero', 'silero_vad.onnx'),
  threads: THREADS, segmentSeconds: 30, vadThreshold: 0.5,
  minSpeechSeconds: 0.25, minSilenceSeconds: 0.5, vadOnsetPaddingSeconds: 0.3, maxAudioBytes: 4 * 1024 * 1024,
})
const speech = {
  resolve: (request) => ({ audio: request.audio, language: 'zh' }),
  transcribe: async (spec) => {
    const result = stt(spec.audio, 'zh')
    return { text: result.text, audioSeconds: result.audioSeconds, inferenceSeconds: result.inferenceSeconds }
  },
  listProviders: () => [{ id: 'sensevoice-local', name: 'SenseVoiceSmall (INT8)', location: 'host-local' }],
  snapshot: () => ({ selection: { providerId: 'sensevoice-local' } }),
}

function normalize(text) {
  return Array.from(text.replace(/[\s\p{P}\p{S}]/gu, ''))
}
function editDistance(a, b) {
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i += 1) {
    const current = [i]
    for (let j = 1; j <= b.length; j += 1) {
      current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
    }
    previous = current
  }
  return previous[b.length]
}

async function runSamples() {
  const manifest = JSON.parse(await readFile(join(FIXTURES, 'manifest.json'), 'utf8'))
  const rows = []
  for (const sample of manifest.samples) {
    const wav = await readFile(join(FIXTURES, sample.wav))
    const reference = (await readFile(join(FIXTURES, sample.transcript), 'utf8')).trim()
    const started = performance.now()
    const { windows, text, provider } = await transcribeWav(wav, speech, AbortSignal.timeout(120_000))
    const elapsedMs = Math.round(performance.now() - started)
    const ref = normalize(reference)
    const hyp = normalize(text)
    const distance = editDistance(ref, hyp)
    const cer = distance / ref.length
    rows.push({
      id: sample.id, provider: provider.name, windows: windows.length, refChars: ref.length, hypChars: hyp.length,
      edits: distance, cer: Number(cer.toFixed(4)), elapsedMs, emptyWindows: windows.filter(w => w.text.trim() === '').length,
      hypothesis: text,
    })
  }
  const meanCer = rows.reduce((sum, row) => sum + row.cer, 0) / rows.length
  return { kind: 'cer', provider: 'sensevoice-local / SenseVoiceSmall (INT8)', synthesisedSamples: true, meanCer: Number(meanCer.toFixed(4)), threshold: Number((meanCer + 0.05).toFixed(4)), rows }
}

function pcmOfWav(wav) {
  let offset = 12
  while (offset + 8 <= wav.length) {
    const id = wav.toString('ascii', offset, offset + 4)
    const size = wav.readUInt32LE(offset + 4)
    if (id === 'data') return wav.subarray(offset + 8, offset + 8 + size)
    offset += 8 + size + (size % 2)
  }
  throw new Error('no data chunk')
}

async function runTiming() {
  const manifest = JSON.parse(await readFile(join(FIXTURES, 'manifest.json'), 'utf8'))
  const pcms = []
  for (const sample of manifest.samples) pcms.push(pcmOfWav(await readFile(join(FIXTURES, sample.wav))))
  const segments = []
  for (let i = 0; i < 20; i += 1) segments.push(pcms[i % pcms.length])
  const pcm = Buffer.concat(segments)
  const wav = Buffer.concat([wavHeader(pcm.length, WAV_SAMPLE_RATE), pcm])
  const durationSeconds = pcm.length / 2 / WAV_SAMPLE_RATE

  const home = await mkdtemp(join(tmpdir(), 'redline-baseline-timing-'))
  const previousHome = process.env.DSH_HOME
  process.env.DSH_HOME = home
  const handler = createHandlers({ speech: () => speech, screenPermission: async () => ({ ok: true, granted: true }) })
  const server = createServer((req, res) => { void handler(req, res) })
  await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen))
  const base = `http://127.0.0.1:${server.address().port}${ROUTE_PREFIX}`
  const post = async (path, body) => {
    const response = await fetch(base + path, { method: 'POST', headers: { [GUARD_HEADER]: '1', 'content-type': 'application/json' }, body: JSON.stringify(body) })
    const answer = await response.json()
    if (answer.ok !== true) throw new Error(`${path}: ${answer.error ?? response.status}`)
    return answer
  }
  try {
    const begin = await post('/capture/begin', { sessionId: 'baseline-timing' })
    const chunkBytes = 30 * WAV_SAMPLE_RATE * 2
    const chunks = []
    for (let offset = 44; offset < wav.length; offset += chunkBytes) {
      const end = Math.min(wav.length, offset + chunkBytes)
      if (chunks.length === 0) chunks.push(wav.subarray(0, 44 + (end - offset)))
      else chunks.push(wav.subarray(offset, end))
    }
    // The first chunk carries the header plus the first 30 s of PCM; remaining chunks are raw PCM.
    if (chunks.length === 0) chunks.push(wav)
    const uploadStart = performance.now()
    for (let index = 0; index < chunks.length; index += 1) {
      await post('/capture/chunk', { captureId: begin.captureId, index, audioBase64: Buffer.from(chunks[index]).toString('base64') })
    }
    const uploadMs = Math.round(performance.now() - uploadStart)
    const finishStart = performance.now()
    const result = await post('/capture/finish', { captureId: begin.captureId, chunkCount: chunks.length })
    const finishMs = Math.round(performance.now() - finishStart)
    return {
      kind: 'timing', provider: 'sensevoice-local / SenseVoiceSmall (INT8)', threads: THREADS,
      durationSeconds, chunks: chunks.length, windows: result.transcript.length, uploadMs, finishMs,
      totalFinalizingMs: uploadMs + finishMs, status: 'ready', marks: result.marks.length,
      transcriptChars: result.transcript.reduce((sum, w) => sum + w.text.length, 0),
    }
  } finally {
    await new Promise(resolveClose => server.close(resolveClose))
    if (previousHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previousHome
    await rm(home, { recursive: true, force: true })
  }
}

const mode = process.argv[2] ?? 'all'
let out = {}
if (mode === 'samples' || mode === 'all') out.cer = await runSamples()
if (mode === 'timing' || mode === 'all') out.timing = await runTiming()
const outIndex = process.argv.indexOf('--out')
if (outIndex > 0 && process.argv[outIndex + 1] !== undefined) await writeFile(process.argv[outIndex + 1], `${JSON.stringify(out, null, 2)}\n`)
console.log(JSON.stringify(out, null, 2))
