/** Small inline SVG icon system shared by Redline controls. */
import type { ReactNode } from 'react'

export interface IconProps {
  readonly size: number
  readonly color: string
}

function Svg({ size, children }: { size: number; children: ReactNode }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true" focusable="false" className="redline-icon">
      {children}
    </svg>
  )
}

/** Red pen nib; filled while recording. */
export function PenIcon({ size, color, filled }: IconProps & { filled: boolean }) {
  return (
    <Svg size={size}>
      <path
        d="M11.8 1.9l2.3 2.3-7.6 7.6-3.2.9.9-3.2z"
        fill={filled ? color : 'none'} stroke={color} strokeWidth="1.3" strokeLinejoin="round"
      />
      {filled && <path d="M9.4 4.3l2.3 2.3" stroke="rgba(255,255,255,.75)" strokeWidth="1" strokeLinecap="round" />}
    </Svg>
  )
}

export function ArrowIcon({ size, color }: IconProps) {
  return (
    <Svg size={size}>
      <path d="M2.5 13.5L12.5 3.5" stroke={color} strokeWidth="1.4" strokeLinecap="round" />
      <polygon points="13,3 7.6,4.1 11.9,8.4" fill={color} />
    </Svg>
  )
}

export function RegionIcon({ size, color }: IconProps) {
  return (
    <Svg size={size}>
      <rect x="2.5" y="3.5" width="11" height="9" rx="2" fill="none" stroke={color} strokeWidth="1.3" />
      <circle cx="2.5" cy="3.5" r="1" fill={color} />
      <circle cx="13.5" cy="12.5" r="1" fill={color} />
    </Svg>
  )
}

export function HighlightIcon({ size, color }: IconProps) {
  return (
    <Svg size={size}>
      <rect x="2.5" y="4.5" width="11" height="7" rx="1.4" fill={color} fillOpacity="0.28" stroke={color} strokeWidth="1.2" />
      <path d="M5 8h6" stroke={color} strokeWidth="1.2" strokeLinecap="round" />
    </Svg>
  )
}

export function UndoIcon({ size, color }: IconProps) {
  return (
    <Svg size={size}>
      <path d="M3 7.5h6.2a3.3 3.3 0 0 1 0 6.6H6" fill="none" stroke={color} strokeWidth="1.4" strokeLinecap="round" />
      <path d="M5.2 4.6L2.6 7.5l2.6 2.9" fill="none" stroke={color} strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  )
}

export function CopyIcon({ size, color }: IconProps) {
  return (
    <Svg size={size}>
      <rect x="5.5" y="5.5" width="8" height="8" rx="1.6" fill="none" stroke={color} strokeWidth="1.2" />
      <path d="M3.5 10.5V3.7c0-.7.5-1.2 1.2-1.2h6.1" fill="none" stroke={color} strokeWidth="1.2" strokeLinecap="round" />
    </Svg>
  )
}

export function CheckIcon({ size, color }: IconProps) {
  return (
    <Svg size={size}>
      <path d="M3.2 8.2l3.1 3.2 6.5-7" fill="none" stroke={color} strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  )
}

export function CloseIcon({ size, color }: IconProps) {
  return (
    <Svg size={size}>
      <path d="M4 4l8 8M12 4l-8 8" stroke={color} strokeWidth="1.4" strokeLinecap="round" />
    </Svg>
  )
}
