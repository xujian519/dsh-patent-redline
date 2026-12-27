/**
 * Host half of Redline.
 *
 * Owns the plugin routes (capture pack storage under `$DSH_HOME/redline/`),
 * Agent tools and the embedded skill. The entry point is the composer 红线
 * button (decision B: the desktop application menu is not a promised entry).
 * Services are reached through `ctx.get(...)` with structural types, so this
 * package carries no runtime dependency on harness packages.
 * @module dsh-redline
 */
import type { Context } from '@deepseek-ai/cordis'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { createHandlers, ROUTE_PREFIX } from './host/routes.ts'
import { cleanupExpired, recoverIncomplete } from './host/store.ts'
import { registerTools } from './host/tools.ts'
import { REDLINE_SKILL } from './host/skill.ts'
import type { SpeechServiceLike } from './host/transcribe.ts'


/** Plugin name, as the Loader entry and diagnostics spell it. */
export const name = 'dsh-redline'

/** Services the host half cannot work without: routes need the Web server. */
export const inject = ['webServer']

/** One named route as `webServer` accepts it. */
interface WebServerLike {
  register(route: {
    kind: 'exact' | 'prefix'
    path: string
    handler: (req: IncomingMessage, res: ServerResponse) => void | Promise<void>
  }): () => void
}

/** Mount the host half. */
export function apply(ctx: Context): void {
  const webServer = ctx.get('webServer') as WebServerLike | undefined
  if (webServer === undefined) {
    throw new Error('dsh-redline: the composition provides no "webServer"; this plugin cannot mount without it')
  }
  const handlers = createHandlers({
    speech: () => ctx.get('speechToText') as SpeechServiceLike | undefined,
  })
  ctx.effect(
    () => webServer.register({ kind: 'prefix', path: ROUTE_PREFIX, handler: handlers }),
    'dsh-redline: routes',
  )

  // Startup recovery marks packs interrupted by an app exit as failed; expired
  // packs are deleted once at boot, then hourly (PLAN Q7).
  ctx.effect(() => {
    const sweep = (): void => { cleanupExpired().catch(() => undefined) }
    recoverIncomplete().catch(() => undefined)
    sweep()
    const timer = setInterval(sweep, 60 * 60 * 1000)
    return () => { clearInterval(timer) }
  }, 'dsh-redline: capture cleanup')

  // Agent tools: redline_inspect / redline_zoom (registered whenever ctx.tools exists).
  ;(ctx as unknown as { inject(names: string[], callback: (scope: Context) => void): unknown }).inject(['tools'], (scope) => {
    scope.effect(() => registerTools(scope), 'dsh-redline: agent tools')
  })

  // Embedded skill: instructs the Agent how to read a capture (ctx.skills.register).
  ;(ctx as unknown as { inject(names: string[], callback: (scope: Context) => void): unknown }).inject(['skills'], (scope) => {
    const skills = scope.get('skills') as {
      register(skill: {
        name: string; description: string; whenToUse?: string; source: string; content: string
      }): () => void
    } | undefined
    if (skills === undefined) return
    scope.effect(() => skills.register({
      name: 'redline',
      description: '处理红线捕获引用（captureId：cap_...）：先用 redline_inspect 看标记与 15 s 窗口转写，再用 redline_zoom 查看对应关键帧并按指令改稿。',
      whenToUse: '当会话消息或草稿中出现红线捕获引用块（captureId：cap_...）时使用',
      source: 'runtime',
      content: REDLINE_SKILL,
    }), 'dsh-redline: agent skill')
  })
}
