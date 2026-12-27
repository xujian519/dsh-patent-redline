/** Settings section (`settings.section`) for Redline. */
import { useEffect, useState } from 'react'
import type { SettingsResult } from '../shared/types'
import { fetchSettings } from './host-api'
import type { RedlineProps } from './props'
import { REDLINE_CSS } from './theme'

/** Render the Redline settings section. */
export function RedlineSettings({ t }: RedlineProps) {
  const [provider, setProvider] = useState<SettingsResult['provider'] | undefined>(undefined)
  useEffect(() => {
    let alive = true
    fetchSettings().then((result) => {
      if (alive) setProvider(result.provider)
    }, () => {
      if (alive) setProvider(null)
    })
    return () => { alive = false }
  }, [])
  const providerText = provider === undefined
    ? (t?.('settings.provider.loading') ?? '读取中…')
    : provider === null
      ? (t?.('settings.provider.value') ?? '跟随 DSH 全局语音设置（不单独选择）')
      : `${provider.name}（${provider.id} · ${
          provider.location === 'host-local'
            ? (t?.('settings.provider.local') ?? '本地')
            : (t?.('settings.provider.remote') ?? '非本地（可能上传云端，注意保密）')
        }）`
  const rows: readonly (readonly [string, string])[] = [
    [t?.('settings.provider') ?? '转写供应商', providerText],
    [t?.('settings.storage') ?? '原始捕获包', t?.('settings.storage.value') ?? ''],
    [t?.('settings.tools') ?? 'Agent 工具', t?.('settings.tools.value') ?? ''],
  ]
  return (
    <section className="redline-settings">
      <style>{REDLINE_CSS}</style>
      <div className="redline-settings__head">
        <span className="redline-settings__mark" aria-hidden="true" />
        <h2>{t?.('settings.title') ?? '红线标注（Redline）'}</h2>
      </div>
      <div className="redline-settings__list">
        {rows.map(([label, value]) => (
          <div key={label} className="redline-settings__row">
            <div className="redline-settings__label">{label}</div>
            <div>{value}</div>
          </div>
        ))}
      </div>
    </section>
  )
}
