import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import { apply, inject, name } from '../src/index'
import { GUARD_HEADER, ROUTE_PREFIX } from '../src/shared/http'

interface EffectRecord {
  readonly label: string | undefined
  readonly dispose: () => void
}

interface InjectCall {
  readonly names: string[]
  readonly callback: (scope: Context) => void
}

interface FakeScopeOptions {
  readonly services: Record<string, unknown>
  readonly effects?: EffectRecord[]
  readonly injectCalls?: InjectCall[]
}

function makeCtx(options: FakeScopeOptions): { ctx: Context; effects: EffectRecord[]; injectCalls: InjectCall[] } {
  const effects = options.effects ?? []
  const injectCalls = options.injectCalls ?? []
  const ctx = {
    get(key: string): unknown {
      return options.services[key]
    },
    effect(execute: () => (() => void) | void, label?: string): () => void {
      const dispose = execute() ?? (() => undefined)
      effects.push({ label, dispose })
      return dispose
    },
    inject(names: string[], callback: (scope: Context) => void): void {
      injectCalls.push({ names, callback })
    },
  }
  return { ctx: ctx as Partial<Context> as Context, effects, injectCalls }
}

let home: string
const previous = process.env.DSH_HOME

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'dsh-redline-index-'))
  process.env.DSH_HOME = home
})

afterEach(async () => {
  if (previous === undefined) delete process.env.DSH_HOME
  else process.env.DSH_HOME = previous
  await rm(home, { recursive: true, force: true })
})

describe('plugin entry', () => {
  it('exports named entry points and requires webServer', () => {
    expect(name).toBe('dsh-redline')
    expect(inject).toEqual(['webServer'])
    const { ctx } = makeCtx({ services: {} })
    expect(() => { apply(ctx) }).toThrow('webServer')
  })

  it('registers routes, cleanup sweep, agent tools and the embedded skill', async () => {
    // A regular file named `redline` makes both startup sweeps reject so their
    // failure callbacks are exercised as well.
    await writeFile(join(home, 'redline'), 'not a directory')
    const routeDispose = vi.fn()
    const registeredRoutes: { kind: string; path: string; handler: unknown }[] = []
    const webServer = {
      register(route: { kind: string; path: string; handler: unknown }): () => void {
        registeredRoutes.push(route)
        return routeDispose
      },
    }
    const speech = { snapshot: () => ({ selection: { providerId: 'p' } }), listProviders: () => [] }
    const { ctx, effects, injectCalls } = makeCtx({
      services: { webServer, speechToText: speech },
    })
    const clearSpy = vi.spyOn(globalThis, 'clearInterval')

    apply(ctx)

    expect(registeredRoutes).toHaveLength(1)
    expect(registeredRoutes[0]!.kind).toBe('prefix')
    expect(registeredRoutes[0]!.path).toBe(ROUTE_PREFIX)
    expect(effects.map(effect => effect.label)).toEqual(['dsh-redline: routes', 'dsh-redline: capture cleanup'])
    expect(injectCalls.map(call => call.names)).toEqual([['tools'], ['skills']])

    // Let the startup sweeps settle, then dispose both effects.
    await new Promise(resolve => setTimeout(resolve, 20))

    // The mounted handler reads speechToText through the ctx.get callback at call time.
    const handler = registeredRoutes[0]!.handler as (req: IncomingMessage, res: ServerResponse) => Promise<void>
    let status = 0
    let payload = ''
    const fakeReq = {
      method: 'GET',
      url: `${ROUTE_PREFIX}/settings`,
      headers: { [GUARD_HEADER]: '1' },
    } as Partial<IncomingMessage> as IncomingMessage
    const fakeRes = {
      writeHead(code: number): void { status = code },
      end(body: string): void { payload = body },
    } as Partial<ServerResponse> as ServerResponse
    await handler(fakeReq, fakeRes)
    expect(status).toBe(200)
    expect(JSON.parse(payload)).toMatchObject({ ok: true, provider: { id: 'p', name: 'p', location: 'unknown' } })
    effects[0]!.dispose()
    effects[1]!.dispose()
    expect(routeDispose).toHaveBeenCalledTimes(1)
    expect(clearSpy).toHaveBeenCalled()

    // Tools scope: registers both Agent tools and disposes them through ctx.effect.
    const registeredTools: string[] = []
    const toolDisposers: ReturnType<typeof vi.fn>[] = []
    const tools = {
      register(tool: { name: string }): () => void {
        registeredTools.push(tool.name)
        const dispose = vi.fn()
        toolDisposers.push(dispose)
        return dispose
      },
    }
    const toolEffects: EffectRecord[] = []
    const toolScope = makeCtx({ services: { tools }, effects: toolEffects })
    injectCalls[0]!.callback(toolScope.ctx)
    expect(toolEffects).toHaveLength(1)
    expect(toolEffects[0]!.label).toBe('dsh-redline: agent tools')
    expect(registeredTools).toEqual(['redline_inspect', 'redline_zoom'])
    toolEffects[0]!.dispose()
    expect(toolDisposers.every(dispose => dispose.mock.calls.length === 1)).toBe(true)

    // Skills scope with a skills service registers the embedded redline skill.
    const registeredSkills: { name: string; description: string; whenToUse?: string; source: string; content: string }[] = []
    const skillDispose = vi.fn()
    const skills = {
      register(skill: { name: string; description: string; whenToUse?: string; source: string; content: string }): () => void {
        registeredSkills.push(skill)
        return skillDispose
      },
    }
    const skillEffects: EffectRecord[] = []
    const skillScope = makeCtx({ services: { skills }, effects: skillEffects })
    injectCalls[1]!.callback(skillScope.ctx)
    expect(skillEffects).toHaveLength(1)
    expect(skillEffects[0]!.label).toBe('dsh-redline: agent skill')
    expect(registeredSkills).toHaveLength(1)
    expect(registeredSkills[0]!.name).toBe('redline')
    expect(registeredSkills[0]!.source).toBe('runtime')
    expect(registeredSkills[0]!.content).toContain('# Redline Agent Skill')
    expect(registeredSkills[0]!.whenToUse).toContain('红线捕获引用')
    skillEffects[0]!.dispose()
    expect(skillDispose).toHaveBeenCalledTimes(1)

    // Skills scope without a skills service returns without registering anything.
    const emptyEffects: EffectRecord[] = []
    const noSkillScope = makeCtx({ services: {}, effects: emptyEffects })
    injectCalls[1]!.callback(noSkillScope.ctx)
    expect(emptyEffects).toHaveLength(0)

    // Tools scope without a tools service still registers a no-op disposer.
    const noToolEffects: EffectRecord[] = []
    const noToolScope = makeCtx({ services: {}, effects: noToolEffects })
    injectCalls[0]!.callback(noToolScope.ctx)
    expect(noToolEffects).toHaveLength(1)
    noToolEffects[0]!.dispose()
  })
})
