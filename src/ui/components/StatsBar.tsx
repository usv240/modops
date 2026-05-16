import { Devvit } from '@devvit/public-api'
import type { PresenceEntry, HandoffSummary, QueueDisplayItem } from '../../types.js'

type Props = {
  team:         PresenceEntry[]
  handoff:      HandoffSummary | null
  queueItems:   QueueDisplayItem[]
  modmailCount: number
}

// At-a-glance summary bar shown at the top of the dashboard.
export function StatsBar({ team, handoff, queueItems, modmailCount }: Props): JSX.Element {
  const actionsToday = team.reduce((sum, m) => sum + m.actionsTaken, 0)
  const clearedCount = handoff?.actioned.length ?? 0
  const floodCount   = queueItems.filter(q => q.isAttackFlagged).length

  return (
    <hstack
      gap="small"
      alignment="middle start"
      padding="small"
      backgroundColor="secondary-background"
      cornerRadius="small"
    >
      <text size="small" color="green" weight="bold">{team.length} online</text>
      <text size="small" color="neutral-content-weak">|</text>
      <text size="small" color="neutral-content">{actionsToday} actions today</text>
      <text size="small" color="neutral-content-weak">|</text>
      <text size="small" color="neutral-content">{clearedCount} cleared</text>
      {floodCount > 0 && (
        <text size="small" color="red" weight="bold">| FLOOD: {floodCount} {floodCount === 1 ? 'alert' : 'alerts'}</text>
      )}
      {modmailCount > 0 && (
        <text size="small" color={modmailCount > 10 ? 'red' : 'caution'} weight="bold">
          | {modmailCount} modmail
        </text>
      )}
    </hstack>
  )
}
