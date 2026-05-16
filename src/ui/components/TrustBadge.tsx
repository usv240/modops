import { Devvit } from '@devvit/public-api'
import type { TrustSignal } from '../../types.js'

type Props = {
  signal: TrustSignal
}

// Signal quality badge shown next to each report in the queue.
// Based on historical reliability of this report reason — not reporter identity.
// Green = high-signal reason, Yellow = mixed, Red = low-signal (often noise).
export function TrustBadge({ signal }: Props): JSX.Element {
  const color = signalColor(signal.level)
  const label = signalLabel(signal.level)

  return (
    <hstack gap="small" alignment="middle start">
      <text size="small" color={color} weight="bold">{label}</text>
      <text size="small" color="neutral-content-weak">{signal.reason}</text>
    </hstack>
  )
}

function signalColor(level: TrustSignal['level']): string {
  switch (level) {
    case 'trusted':   return 'green'
    case 'untrusted': return 'red'
    default:          return 'caution'
  }
}

function signalLabel(level: TrustSignal['level']): string {
  switch (level) {
    case 'trusted':   return 'High signal'
    case 'untrusted': return 'Low signal'
    default:          return 'Mixed signal'
  }
}
