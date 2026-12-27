/**
 * Redline design tokens and shared CSS.
 *
 * Colors read the shell's `--dsw-alias-*` tokens first and fall back to the
 * light-theme values captured in the UI prototype. Red pen accents stay local
 * to Redline so the annotation identity survives shell theme changes.
 */
export const REDLINE_TOKENS = {
  font: '-apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", system-ui, sans-serif',
  mono: 'ui-monospace, SFMono-Regular, Menlo, monospace',
  color: {
    text: 'var(--dsw-alias-label-primary, #0f1115)',
    textSecondary: 'var(--dsw-alias-label-secondary, #61666b)',
    textTertiary: 'var(--dsw-alias-label-tertiary, #81858c)',
    textQuiet: 'var(--dsw-alias-label-quaternary, #979da6)',
    onPrimary: 'var(--dsw-alias-label-primary-foreground, #ffffff)',
    surface: 'var(--dsw-alias-bg-layer-1, #ffffff)',
    surfaceRaised: 'var(--dsw-alias-bg-layer-2, #ffffff)',
    border: 'var(--dsw-alias-border-l2, rgba(0,0,0,.09))',
    borderStrong: 'var(--dsw-alias-border-l3, rgba(0,0,0,.12))',
    hover: 'var(--dsw-alias-interactive-bg-hover, rgba(38,49,72,.06))',
    active: 'var(--dsw-alias-interactive-bg-active, rgba(38,49,72,.1))',
    primary: 'var(--dsw-alias-button-primary-fill, var(--dsw-alias-brand-primary, #0f1115))',
    primaryHover: 'var(--dsw-alias-button-primary-hover, #43454a)',
    link: 'var(--dsw-alias-link, #4176e6)',
    red: 'var(--dsw-alias-state-error-primary, #dc2626)',
    redSoft: 'rgba(220, 38, 38, .08)',
    highlight: 'rgba(250, 204, 21, .45)',
    amber: 'var(--dsw-alias-state-warn-primary, #b45309)',
    amberSoft: 'rgba(245, 158, 11, .15)',
    backdrop: 'rgba(15, 17, 21, .32)',
    white: '#ffffff',
  },
  shadow: {
    card: '0 8px 28px rgba(15,17,21,.18), 0 1px 2px rgba(15,17,21,.06)',
    capsule: '0 10px 30px rgba(15,17,21,.16), 0 2px 6px rgba(15,17,21,.08)',
    toolbar: '0 4px 16px rgba(15,17,21,.12)',
    toast: '0 8px 24px rgba(15,17,21,.22)',
  },
  motion: {
    fast: '140ms ease',
    base: '180ms ease',
  },
} as const

export type ButtonVariant = 'primary' | 'secondary' | 'ghost'
export type ButtonSize = 'md' | 'sm'

/** Class names for the shared button system (`redline-btn--primary`, etc.). */
export function buttonClass(variant: ButtonVariant, size: ButtonSize): string {
  return `redline-btn redline-btn--${variant} redline-btn--${size}`
}

const C = REDLINE_TOKENS.color

/** One stylesheet shared by the client surfaces: controls, cards, motion and focus rings. */
export const REDLINE_CSS = `
.dsh-redline-button {
  display: inline-flex; align-items: center; gap: 4px; height: 28px; padding: 0 8px;
  border: none; border-radius: 8px; background: transparent; cursor: pointer;
  color: inherit; font-family: ${REDLINE_TOKENS.font}; font-size: 12px; font-weight: 500;
  transition: color ${REDLINE_TOKENS.motion.fast}, background ${REDLINE_TOKENS.motion.fast};
}
.dsh-redline-button:hover { background: ${C.hover}; }
.dsh-redline-button[data-recording="true"] { color: ${C.red}; }
.redline-btn {
  display: inline-flex; align-items: center; justify-content: center; gap: 4px;
  height: 26px; padding: 0 10px; border-radius: 6px; border: 1px solid transparent;
  font-family: ${REDLINE_TOKENS.font}; font-size: 12px; font-weight: 500;
  cursor: pointer; transition: background ${REDLINE_TOKENS.motion.fast}, border-color ${REDLINE_TOKENS.motion.fast};
}
.redline-btn--md { height: 26px; padding: 0 10px; font-size: 12px; }
.redline-btn--sm { height: 22px; padding: 0 8px; font-size: 11px; border-radius: 5px; }
.redline-btn--primary { background: ${C.primary}; border-color: ${C.primary}; color: ${C.onPrimary}; }
.redline-btn--primary:hover { background: ${C.primaryHover}; border-color: ${C.primaryHover}; }
.redline-btn--secondary { background: ${C.surface}; border-color: ${C.borderStrong}; color: ${C.text}; }
.redline-btn--secondary:hover { background: ${C.hover}; }
.redline-btn--ghost { background: transparent; border-color: transparent; color: ${C.textSecondary}; }
.redline-btn--ghost:hover { background: ${C.hover}; color: ${C.text}; }
.redline-btn:disabled { opacity: .45; cursor: default; }
.redline-tool {
  display: inline-flex; align-items: center; gap: 4px; height: 28px; padding: 0 8px;
  border-radius: 6px; border: 1px solid transparent; background: transparent;
  color: ${C.text}; font-family: ${REDLINE_TOKENS.font}; font-size: 12px; font-weight: 400;
  cursor: pointer; transition: background ${REDLINE_TOKENS.motion.fast}, color ${REDLINE_TOKENS.motion.fast};
}
.redline-tool:hover { background: ${C.hover}; }
.redline-tool[aria-pressed="true"] {
  color: ${C.red}; background: ${C.redSoft}; border-color: ${C.red}; font-weight: 600;
}
.dsh-redline-button:focus-visible, .redline-btn:focus-visible, .redline-tool:focus-visible {
  outline: 2px solid ${C.red}; outline-offset: 2px;
}
.redline-icon { display: block; flex: none; }
.redline-card {
  background: ${C.surface}; border: 1px solid ${C.borderStrong}; border-radius: 12px;
  box-shadow: ${REDLINE_TOKENS.shadow.card}; color: ${C.text};
  font-family: ${REDLINE_TOKENS.font}; font-size: 13px;
}
.redline-floating-card {
  position: fixed; left: 50%; transform: translateX(-50%); z-index: 64;
  max-width: 560px; padding: 10px 14px;
  animation: redline-card-in ${REDLINE_TOKENS.motion.base};
}
.redline-dialog-backdrop {
  position: fixed; inset: 0; z-index: 70; background: ${C.backdrop};
  display: flex; align-items: center; justify-content: center;
}
.redline-dialog { padding: 16px 18px; }
.redline-capsule {
  position: fixed; left: 50%; bottom: 104px; transform: translateX(-50%); z-index: 60;
  display: flex; flex-direction: column; gap: 6px; padding: 9px 12px;
  border-radius: 15px; border: 1px solid ${C.borderStrong};
  background: color-mix(in srgb, ${C.surface} 94%, transparent);
  backdrop-filter: blur(18px) saturate(1.4);
  box-shadow: ${REDLINE_TOKENS.shadow.capsule};
  color: ${C.text}; font-family: ${REDLINE_TOKENS.font}; font-size: 12px;
  animation: redline-capsule-in ${REDLINE_TOKENS.motion.base};
}
.redline-capsule-row { display: flex; align-items: center; gap: 10px; white-space: nowrap; }
.redline-rec-dot {
  width: 9px; height: 9px; border-radius: 50%; background: ${C.red};
  box-shadow: 0 0 0 4px rgba(239, 68, 68, .18); flex: none;
  animation: redline-pulse 1.4s infinite;
}
.redline-rec-dot--progress { background: ${C.link}; box-shadow: 0 0 0 4px rgba(65, 118, 230, .16); }
.redline-steps { display: flex; align-items: center; gap: 10px; font-size: 11px; color: ${C.textTertiary}; }
.redline-step { display: inline-flex; align-items: center; gap: 4px; }
.redline-step--active { color: ${C.red}; font-weight: 600; }
.redline-step--done { color: ${C.textSecondary}; }
.redline-step__dot { width: 6px; height: 6px; border-radius: 50%; background: currentColor; }
.redline-toolbar {
  position: fixed; display: flex; align-items: center; gap: 4px; padding: 5px 6px;
  border-radius: 12px; border: 1px solid ${C.borderStrong};
  background: color-mix(in srgb, ${C.surface} 96%, transparent);
  backdrop-filter: blur(12px); box-shadow: ${REDLINE_TOKENS.shadow.toolbar};
  color: ${C.text}; font-family: ${REDLINE_TOKENS.font}; font-size: 12px;
}
.redline-tray {
  position: fixed; display: flex; flex-direction: column; gap: 4px; padding: 6px 8px;
  border-radius: 12px; border: 1px solid ${C.borderStrong};
  background: color-mix(in srgb, ${C.surface} 96%, transparent);
  backdrop-filter: blur(12px); box-shadow: ${REDLINE_TOKENS.shadow.toolbar};
  color: ${C.text}; font-family: ${REDLINE_TOKENS.font}; font-size: 11px;
}
.redline-tray-row {
  display: flex; align-items: center; gap: 6px; white-space: nowrap;
  padding: 1px 2px; border-radius: 4px; transition: background ${REDLINE_TOKENS.motion.fast};
}
.redline-tray-row:hover { background: ${C.hover}; }
.redline-badge {
  width: 16px; height: 16px; border-radius: 50%; background: ${C.red}; color: ${C.white};
  font-size: 10px; font-weight: 600; display: inline-flex; align-items: center; justify-content: center;
}
.redline-toast {
  position: fixed; left: 50%; bottom: 110px; transform: translateX(-50%); z-index: 62;
  display: flex; align-items: center; gap: 10px; max-width: 70vw;
  padding: 6px 12px; border-radius: 8px; background: ${C.primary}; color: ${C.onPrimary};
  font-family: ${REDLINE_TOKENS.font}; font-size: 12px;
  box-shadow: ${REDLINE_TOKENS.shadow.toast}; animation: redline-card-in ${REDLINE_TOKENS.motion.base};
}
.redline-muted { color: ${C.textSecondary}; }
.redline-quiet { color: ${C.textQuiet}; }
.redline-amber { color: ${C.amber}; }
.redline-glyph { transform-box: fill-box; transform-origin: center; }
.redline-glyph[data-draft="false"] { animation: redline-mark-in 160ms ease-out; }
.redline-preview {
  width: 100%; box-sizing: border-box; max-height: 280px; margin-bottom: 8px;
  display: flex; flex-direction: column; overflow: hidden;
  background: ${C.surface}; border: 1px solid ${C.borderStrong}; border-radius: 12px;
  color: ${C.text}; font-family: ${REDLINE_TOKENS.font}; font-size: 13px;
  box-shadow: 0 1px 2px rgba(15, 17, 21, .06);
}
.redline-preview__head {
  display: flex; align-items: center; gap: 8px; padding: 8px 12px; border-bottom: 1px solid ${C.border};
}
.redline-preview pre {
  margin: 0; padding: 8px 12px; font-size: 11px; line-height: 1.55; white-space: pre-wrap;
  overflow: auto; font-family: ${REDLINE_TOKENS.mono}; color: ${C.textSecondary};
}
.redline-settings {
  padding: 16px 20px; font-size: 13px; color: ${C.text}; max-width: 720px;
  font-family: ${REDLINE_TOKENS.font};
}
.redline-settings__head { display: flex; align-items: center; gap: 8px; margin: 0 0 12px; }
.redline-settings__mark { width: 4px; height: 16px; border-radius: 2px; background: ${C.red}; }
.redline-settings h2 { font-size: 15px; font-weight: 600; margin: 0; }
.redline-settings__list {
  border: 1px solid ${C.border}; border-radius: 12px; background: ${C.surface}; overflow: hidden;
}
.redline-settings__row {
  display: grid; grid-template-columns: 128px 1fr; gap: 12px; padding: 12px 14px;
  border-top: 1px solid ${C.border};
}
.redline-settings__row:first-child { border-top: 0; }
.redline-settings__label { color: ${C.textSecondary}; }
@keyframes redline-pulse {
  0% { box-shadow: 0 0 0 0 rgba(220, 38, 38, .34); }
  70% { box-shadow: 0 0 0 6px rgba(220, 38, 38, 0); }
  100% { box-shadow: 0 0 0 0 rgba(220, 38, 38, 0); }
}
@keyframes redline-mark-in {
  from { opacity: 0; transform: scale(.72); }
  to { opacity: 1; transform: scale(1); }
}
@keyframes redline-capsule-in {
  from { opacity: 0; transform: translate(-50%, 8px); }
  to { opacity: 1; transform: translate(-50%, 0); }
}
@keyframes redline-card-in {
  from { opacity: 0; transform: translate(-50%, 6px); }
  to { opacity: 1; transform: translate(-50%, 0); }
}
@media (prefers-reduced-motion: reduce) {
  .redline-capsule, .redline-glyph[data-draft="false"], .redline-rec-dot,
  .redline-toast, .redline-floating-card, .redline-card { animation: none !important; transition: none !important; }
}
`
