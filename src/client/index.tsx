/**
 * Browser half of dsh-redline.
 * Registers the 红线 button (`conversation.input.left`), the recording capsule
 * and annotation overlay (`shell.overlay`) and the settings section (`settings.section`).
 * @module dsh-redline/client
 */
import type { Context } from '@deepseek-ai/cordis'
import type { FinishCaptureResult, MarkInput } from '../shared/types'
import { DICTIONARIES, NS } from './locales'
import { redlineStore, type FinishedCapture } from './state'
import {
  beginCapture, cancelCapture, checkScreenPermission, finishCapture, markCapture, markCaptureInjected, requestScreenPermission, retryCapture, subscribeProgress, undoMark, uploadChunk,
} from './host-api'
import { encodeWav, splitWavChunks, startMicCapture, toBase64, type MicCapture } from './audio'
import { findDocRegion } from './doc-target'
import type { RedlineActions } from './actions'
import { RedlineButton } from './RedlineButton'
import { RedlineOverlay, clock } from './RedlineOverlay'
import { RedlinePreview } from './RedlinePreview'
import { RedlineSettings } from './RedlineSettings'

/** Plugin name reported to the client module loader. */
export const name = 'dsh-redline-client'

/** Client services this plugin waits for before it mounts anything. */
export const inject = ['slots', 'locale']

/** Longest capture allowed in M1; reaching it stops and finalizes automatically. */
export const MAX_CAPTURE_MS = 10 * 60 * 1000

interface SlotsLike {
  inject(key: string, callback: () => () => void): () => void
  register(options: Record<string, unknown>, component: unknown): () => void
}

interface LocaleLike {
  register(namespace: string, dictionaries: Record<string, Record<string, string>>): () => void
  bind(namespace: string): (key: string) => string
}

interface SessionsLike {
  scope(sessionId: string): Context
}

interface SessionInputLike {
  insertQuote(text: string, summary?: unknown): boolean
  state?: { getSnapshot?: () => { draft?: unknown } }
}

interface ConversationLike {
  input: { for(actx: Context): SessionInputLike }
}

let busy = false
let mic: MicCapture | undefined
let startedPerf = 0
let maxTimer: ReturnType<typeof setTimeout> | undefined
let pendingMarkSeq = 0
let messageTimer: ReturnType<typeof setTimeout> | undefined
let pendingSamples: Float32Array | undefined
let pendingCapture: { captureId: string; sessionId: string | undefined } | undefined
/** Recorded samples kept for a failed finalize so a retry can re-upload before audio.wav exists. */
let failedSamples: { captureId: string; samples: Float32Array } | undefined
const MESSAGE_TTL_MS = 4000

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** Whether a browser/helper error looks like a denied permission. */
function isPermissionError(error: unknown): boolean {
  const name = error instanceof Error ? error.name : ''
  const text = messageOf(error)
  return /NotAllowed|PermissionDenied|NotReadable/iu.test(name) || /permission|denied|declined|not authorized|权限|拒绝/iu.test(text)
}

/** Build the actions shared by the slot components. */
function createActions(ctx: Context, t: (key: string) => string): RedlineActions {
  const report = (message: string): void => {
    if (messageTimer !== undefined) clearTimeout(messageTimer)
    redlineStore.patch({ message })
    messageTimer = setTimeout(() => {
      messageTimer = undefined
      if (redlineStore.getSnapshot().message === message) redlineStore.patch({ message: undefined })
    }, MESSAGE_TTL_MS)
  }

  const failureMessage = (error: unknown): string => {
    const raw = messageOf(error)
    const label = /timeout|timed out|aborted|超时/iu.test(raw) ? 'finalizeTimeout' : 'finalizeFailed'
    return `${t(label)}: ${raw}`
  }

  const toFinished = (result: FinishCaptureResult): FinishedCapture => ({
    captureId: result.captureId, dir: result.dir, durationMs: result.durationMs,
    marks: result.marks.map(m => ({
      id: m.id, no: m.no, type: m.type, tMs: m.tMs, bbox: m.bbox,
      ...(m.points === undefined ? {} : { points: m.points }),
      ...(m.anchor === undefined ? {} : { anchor: m.anchor }),
      ...(m.frame === undefined ? {} : { frame: m.frame }),
      ...(m.frameError === undefined ? {} : { frameError: m.frameError }),
    })),
    transcript: result.transcript, provider: result.provider, brief: result.brief,
  })

  const injectIntoDraft = (capture: FinishedCapture, sessionId: string | undefined): boolean => {
    try {
      const sessions = ctx.get('sessions') as SessionsLike | undefined
      const conversation = ctx.get('conversation') as ConversationLike | undefined
      if (sessions === undefined || conversation === undefined || sessionId === undefined) {
        report(t('noSession'))
        return false
      }
      const input = conversation.input.for(sessions.scope(sessionId))
      // Idempotency (PLAN Q8): skip when the draft already carries this captureId.
      const draft = input.state?.getSnapshot?.().draft
      if (!(typeof draft === 'string' && draft.includes(capture.captureId))) {
        const ok = input.insertQuote(capture.brief)
        if (!ok) return false
      }
      void markCaptureInjected(capture.captureId).catch(() => undefined)
      return true
    } catch (error) {
      report(`${t('injectFailed')}: ${messageOf(error)}`)
      return false
    }
  }

  const deliver = (result: FinishCaptureResult, sessionId: string | undefined): void => {
    failedSamples = undefined
    const finished = toFinished(result)
    const injected = injectIntoDraft(finished, sessionId)
    redlineStore.set({
      phase: 'idle', marks: [], lastCapture: injected ? undefined : finished,
      previewBrief: result.brief, lastFailed: undefined, interruptReason: undefined,
      statusLine: undefined, progress: undefined, notice: undefined,
      ...(sessionId === undefined ? {} : { sessionId }),
    })
    report(injected
      ? `${t('ready')} · ${String(finished.marks.length)} ${t('marksUnit')} · ${clock(result.durationMs)} · ${result.provider.name}`
      : t('injectFailed'))
  }

  const finalizeWithSamples = (
    captureId: string,
    samples: Float32Array,
    sessionId: string | undefined,
  ): void => {
    void (async () => {
      let uploadComplete = false
      try {
        const chunks = splitWavChunks(encodeWav(samples))
        for (let i = 0; i < chunks.length; i += 1) {
          redlineStore.patch({ statusLine: `${t('uploading')} ${String(i + 1)}/${String(chunks.length)}` })
          await uploadChunk(captureId, i, toBase64(chunks[i]!))
        }
        uploadComplete = true
        redlineStore.patch({ statusLine: t('transcribing'), progress: undefined })
        const result = await finishCapture(captureId, chunks.length)
        deliver(result, sessionId)
        busy = false
      } catch (error) {
        const message = failureMessage(error)
        failedSamples = { captureId, samples }
        redlineStore.patch({
          phase: 'idle', marks: [], statusLine: undefined, progress: undefined,
          lastFailed: {
            captureId, ...(sessionId === undefined ? {} : { sessionId }), message,
            ...(uploadComplete ? {} : { uploadIncomplete: true }),
          },
        })
        report(message)
        busy = false
      }
    })()
  }

  const stopMicSamples = async (): Promise<Float32Array> => {
    const capture = mic
    mic = undefined
    return capture === undefined ? new Float32Array(0) : capture.stop()
  }

  const actions: RedlineActions = {
    start(sessionId) {
      if (busy || redlineStore.getSnapshot().phase !== 'idle') return
      if (sessionId === undefined) {
        report(t('noSession'))
        return
      }
      busy = true
      failedSamples = undefined
      redlineStore.patch({
        phase: 'requesting', sessionId, message: undefined, lastCapture: undefined, lastFailed: undefined,
        previewBrief: undefined, interruptReason: undefined, marks: [], notice: undefined, progress: undefined,
        statusLine: t('requesting'), captureId: undefined, dir: undefined,
      })
      void (async () => {
        try {
          // Fail closed (PLAN §3): without screen-recording permission no capture starts
          // and the session never degrades to a keyframe-less pack.
          const permission = await checkScreenPermission()
          if (!permission.granted) {
            redlineStore.patch({ phase: 'idle', marks: [] })
            const message = permission.reason === undefined
              ? t('screenDenied')
              : `${t('screenDenied')}: ${permission.reason}`
            redlineStore.patch({ notice: { kind: 'screen', message } })
            report(message)
            return
          }
          let capture: MicCapture
          try {
            capture = await startMicCapture()
          } catch (error) {
            redlineStore.patch({ phase: 'idle', marks: [] })
            const message = `${t('micDenied')}: ${messageOf(error)}`
            if (isPermissionError(error)) redlineStore.patch({ notice: { kind: 'mic', message } })
            report(message)
            return
          }
          mic = capture
          const region = findDocRegion()
          // Midpoint of the begin round trip aligns the Client monotonic clock with the Host timeline.
          const sentPerf = performance.now()
          const begin = await beginCapture({
            sessionId,
            ...(region === null ? {} : { documentId: region.documentId, documentRevision: region.documentRevision }),
          })
          startedPerf = (sentPerf + performance.now()) / 2
          redlineStore.patch({
            phase: 'recording', captureId: begin.captureId, dir: begin.dir,
            startedAtMs: begin.startedAtWallMs, startedPerfMs: startedPerf, sessionId, statusLine: undefined, progress: undefined,
            ...(region === null ? {} : { documentId: region.documentId, documentRevision: region.documentRevision }),
          })
          maxTimer = setTimeout(() => {
            report(t('maxDuration'))
            actions.stop()
          }, MAX_CAPTURE_MS)
        } catch (error) {
          mic?.dispose()
          mic = undefined
          redlineStore.patch({ phase: 'idle', marks: [] })
          const message = `${t('startFailed')}: ${messageOf(error)}`
          if (/屏幕录制/u.test(messageOf(error))) redlineStore.patch({ notice: { kind: 'screen', message } })
          report(message)
        } finally {
          busy = false
        }
      })()
    },

    stop() {
      const state = redlineStore.getSnapshot()
      if (busy || state.phase !== 'recording' || state.captureId === undefined) return
      busy = true
      if (maxTimer !== undefined) { clearTimeout(maxTimer); maxTimer = undefined }
      const { captureId, sessionId } = state
      redlineStore.patch({ phase: 'finalizing', statusLine: t('uploading'), progress: undefined })
      void (async () => {
        try {
          const samples = await stopMicSamples()
          finalizeWithSamples(captureId, samples, sessionId)
        } catch (error) {
          busy = false
          redlineStore.patch({ phase: 'idle', marks: [], statusLine: undefined })
          report(`${t('finalizeFailed')}: ${messageOf(error)}`)
        }
      })()
    },

    cancel() {
      const state = redlineStore.getSnapshot()
      if (busy || state.phase !== 'recording' || state.captureId === undefined) return
      if (maxTimer !== undefined) { clearTimeout(maxTimer); maxTimer = undefined }
      pendingSamples = undefined
      pendingCapture = undefined
      busy = true
      const { captureId, sessionId, lastSessionId } = state
      mic?.dispose()
      mic = undefined
      redlineStore.patch({ phase: 'finalizing', statusLine: t('cancelling') })
      cancelCapture(captureId).then(() => {
        redlineStore.set({
          phase: 'idle', marks: [], sessionId, lastSessionId, message: t('cancelled'), progress: undefined, statusLine: undefined,
        })
      }, (error: unknown) => {
        redlineStore.patch({ phase: 'idle', statusLine: undefined })
        report(`${messageOf(error)}`)
      }).finally(() => { busy = false })
    },

    contextInterrupted(reason) {
      const state = redlineStore.getSnapshot()
      if (busy || state.phase !== 'recording' || state.captureId === undefined) return
      busy = true
      if (maxTimer !== undefined) { clearTimeout(maxTimer); maxTimer = undefined }
      const { captureId, sessionId } = state
      pendingCapture = { captureId, sessionId }
      void (async () => {
        try {
          pendingSamples = await stopMicSamples()
        } catch {
          pendingSamples = new Float32Array(0)
        }
        busy = false
        redlineStore.patch({ phase: 'interrupted', interruptReason: reason, statusLine: undefined, progress: undefined })
      })()
    },

    saveInterrupted() {
      const state = redlineStore.getSnapshot()
      if (busy || state.phase !== 'interrupted' || pendingCapture === undefined) return
      busy = true
      const capture = pendingCapture
      // pendingSamples is always set together with pendingCapture.
      const samples = pendingSamples!
      pendingCapture = undefined
      pendingSamples = undefined
      redlineStore.patch({ phase: 'finalizing', statusLine: t('uploading'), interruptReason: undefined, progress: undefined })
      finalizeWithSamples(capture.captureId, samples, capture.sessionId)
    },

    discardInterrupted() {
      const state = redlineStore.getSnapshot()
      if (busy || state.phase !== 'interrupted') return
      const capture = pendingCapture
      pendingCapture = undefined
      pendingSamples = undefined
      if (capture === undefined) {
        redlineStore.patch({ phase: 'idle', marks: [], interruptReason: undefined })
        return
      }
      busy = true
      cancelCapture(capture.captureId).then(() => {
        redlineStore.patch({ phase: 'idle', marks: [], interruptReason: undefined, message: t('cancelled') })
      }, (error: unknown) => {
        redlineStore.patch({ phase: 'idle', marks: [], interruptReason: undefined })
        report(`${messageOf(error)}`)
      }).finally(() => { busy = false })
    },

    retry() {
      const state = redlineStore.getSnapshot()
      const failed = state.lastFailed
      if (busy || failed === undefined) return
      const samples = failedSamples?.captureId === failed.captureId ? failedSamples.samples : undefined
      const reupload = (keptSamples: Float32Array): void => {
        failedSamples = undefined
        redlineStore.patch({
          phase: 'finalizing', statusLine: t('uploading'), lastFailed: undefined, message: undefined, progress: undefined,
        })
        finalizeWithSamples(failed.captureId, keptSamples, failed.sessionId)
      }
      busy = true
      redlineStore.patch({ phase: 'finalizing', statusLine: t('transcribing'), lastFailed: undefined, message: undefined, progress: undefined })
      // Failures during upload (or before audio.wav was written) cannot use /capture/retry: re-upload the kept samples.
      if (failed.uploadIncomplete === true && samples !== undefined) {
        reupload(samples)
        return
      }
      retryCapture(failed.captureId).then((result) => {
        deliver(result, failed.sessionId)
        busy = false
      }, (error: unknown) => {
        const raw = messageOf(error)
        if (samples !== undefined && /ENOENT/u.test(raw) && /audio\.wav/u.test(raw)) {
          reupload(samples)
          return
        }
        const message = failureMessage(error)
        redlineStore.patch({ phase: 'idle', statusLine: undefined, progress: undefined, lastFailed: { ...failed, message } })
        report(message)
        busy = false
      })
    },

    discard() {
      const state = redlineStore.getSnapshot()
      const failed = state.lastFailed
      if (busy || failed === undefined) return
      busy = true
      cancelCapture(failed.captureId).then(() => {
        failedSamples = undefined
        redlineStore.patch({ phase: 'idle', lastFailed: undefined, marks: [], message: t('cancelled') })
      }, (error: unknown) => {
        report(`${messageOf(error)}`)
      }).finally(() => { busy = false })
    },

    addMark(mark: MarkInput) {
      const state = redlineStore.getSnapshot()
      if (state.phase !== 'recording' || state.captureId === undefined) return
      const captureId = state.captureId
      pendingMarkSeq += 1
      const localId = `local-${String(pendingMarkSeq)}`
      const no = state.marks.length + 1
      const optimistic = { ...mark, id: localId, no }
      redlineStore.patch({ marks: [...state.marks, optimistic] })
      markCapture(captureId, mark).then((record) => {
        const current = redlineStore.getSnapshot()
        redlineStore.patch({
          marks: current.marks.map(m => m.id === localId
            ? {
                id: record.id, no: record.no, type: record.type, tMs: record.tMs, bbox: record.bbox,
                ...(record.points === undefined ? {} : { points: record.points }),
                ...(record.anchor === undefined ? {} : { anchor: record.anchor }),
                ...(record.frame === undefined ? {} : { frame: record.frame }),
                ...(record.frameError === undefined ? {} : { frameError: record.frameError }),
              }
            : m),
        })
        if (record.frameError !== undefined) {
          if (isPermissionError(record.frameError) || /屏幕录制|录制/u.test(record.frameError)) {
            redlineStore.patch({ notice: { kind: 'screen', message: record.frameError } })
          } else {
            report(`${t('frameMissing')}: ${record.frameError}`)
          }
        }
      }, (error: unknown) => {
        const current = redlineStore.getSnapshot()
        redlineStore.patch({ marks: current.marks.filter(m => m.id !== localId) })
        report(`${t('markFailed')}: ${messageOf(error)}`)
      })
    },

    undo() {
      const state = redlineStore.getSnapshot()
      if (state.phase !== 'recording' || state.captureId === undefined || state.marks.length === 0) return
      const captureId = state.captureId
      redlineStore.patch({ marks: state.marks.slice(0, -1) })
      undoMark(captureId).catch((error: unknown) => {
        report(`${t('markFailed')}: ${messageOf(error)}`)
      })
    },

    injectQuote(capture, sessionId) {
      const ok = injectIntoDraft(capture, sessionId)
      if (ok) {
        redlineStore.patch({ lastCapture: undefined, message: `${t('injected')} · ${capture.captureId}` })
      } else {
        redlineStore.patch({ message: t('injectFailed') })
      }
      return ok
    },

    closePreview() {
      redlineStore.patch({ previewBrief: undefined })
    },

    dismissNotice() {
      redlineStore.patch({ notice: undefined })
    },

    requestPermission() {
      const state = redlineStore.getSnapshot()
      if (busy || state.phase !== 'idle' || state.notice?.kind !== 'screen') return
      busy = true
      void (async () => {
        let granted = false
        try {
          const result = await requestScreenPermission()
          if (result.granted) {
            redlineStore.patch({ notice: undefined })
            granted = true
          } else {
            const message = result.reason === undefined
              ? t('notice.screen.requested')
              : `${t('notice.screen.requested')}（${result.reason}）`
            redlineStore.patch({ notice: { kind: 'screen', message } })
            report(message)
          }
        } catch (error) {
          const message = `${t('startFailed')}: ${messageOf(error)}`
          redlineStore.patch({ notice: { kind: 'screen', message } })
          report(message)
        } finally {
          busy = false
        }
        if (granted) actions.start(state.lastSessionId)
      })()
    },
  }
  return actions
}

function missingService(service: string): string {
  return `dsh-redline: required client service "${service}" is missing`
}

/**
 * Mount the browser half.
 * @param ctx - the plugin's client context.
 */
export function apply(ctx: Context): void {
  const locale = ctx.get('locale') as LocaleLike | undefined
  const slots = ctx.get('slots') as SlotsLike | undefined
  if (locale === undefined) throw new Error(missingService('locale'))
  if (slots === undefined) throw new Error(missingService('slots'))
  ctx.effect(() => locale.register(NS, DICTIONARIES), 'dsh-redline: dictionaries')
  const t = locale.bind(NS)
  const actions = createActions(ctx, t)
  ctx.effect(() => slots.inject('conversation.input.left', () => slots.register({
    name: 'conversation.input.left',
    id: 'redline',
    locale: NS,
    inject: () => ({ actions }),
  }, RedlineButton)), 'dsh-redline: composer button')
  ctx.effect(() => slots.inject('shell.overlay', () => slots.register({
    name: 'shell.overlay',
    id: 'redline.overlay',
    locale: NS,
    inject: () => ({ actions }),
  }, RedlineOverlay)), 'dsh-redline: recording capsule and annotation overlay')
  ctx.effect(() => slots.inject('settings.section', () => slots.register({
    name: 'settings.section',
    id: 'redline',
    order: 900,
    label: t('settings.nav'),
  }, RedlineSettings)), 'dsh-redline: settings section')
  ctx.effect(() => slots.inject('conversation.input.dock', () => slots.register({
    name: 'conversation.input.dock',
    id: 'redline.preview',
    order: 30,
    locale: NS,
    inject: (sessionId?: string) => ({ actions, sessionId }),
  }, RedlinePreview)), 'dsh-redline: briefing preview dock')
  ctx.effect(() => subscribeProgress((event) => {
    const cur = redlineStore.getSnapshot()
    if (cur.phase === 'finalizing' && cur.captureId === event.captureId) {
      const sameStep = cur.progress?.step === event.step
      redlineStore.patch({
        progress: {
          step: event.step, done: event.done, total: event.total,
          startedAtMs: sameStep ? (cur.progress?.startedAtMs ?? Date.now()) : Date.now(),
        },
      })
    }
  }), 'dsh-redline: progress stream')
}
