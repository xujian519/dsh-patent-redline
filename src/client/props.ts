/** Props shared by the slot components this package registers. */
export interface RedlineProps {
  /** Bound translator for the `redline` locale namespace. */
  t?: (key: string) => string
  /** Session id on session-scoped slots. */
  sessionId?: string
}
