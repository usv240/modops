import { Devvit } from '@devvit/public-api'
import type { HandoffSummary, HandoffAction } from '../../types.js'
import { timeAgoLabel } from '../../utils/time.js'
import { plural, truncateTitle } from '../../utils/format.js'

type Props = {
  summary: HandoffSummary
}

// Compact flat handoff list — no time-group headers, max 2 items shown.
export function HandoffSummaryView({ summary }: Props): JSX.Element {
  const items    = summary.actioned.slice(0, 2)
  const overflow = summary.actioned.length - items.length

  return (
    <vstack gap="small" padding="small" backgroundColor="secondary-background" cornerRadius="small">
      <text size="small" weight="bold">
        Since {timeAgoLabel(summary.since)} — {plural(summary.actioned.length, 'action')} taken
      </text>

      {items.map(action => (
        <hstack key={action.postId} gap="small" alignment="middle start">
          <text size="xsmall" color={actionColor(action.action)} weight="bold">
            {actionIcon(action.action)}
          </text>
          <text size="xsmall" color="neutral-content" grow>
            {truncateTitle(action.postTitle, 38)}
          </text>
          <text size="xsmall" color="neutral-content-weak">
            u/{action.byMod}
          </text>
        </hstack>
      ))}

      {overflow > 0 && (
        <text size="xsmall" color="neutral-content-weak">+{overflow} more actions</text>
      )}
    </vstack>
  )
}

function actionIcon(action: HandoffAction['action']): string {
  switch (action) {
    case 'removed':  return 'X'
    case 'approved': return 'OK'
    default:         return '-'
  }
}

function actionColor(action: HandoffAction['action']): string {
  switch (action) {
    case 'removed':  return 'red'
    case 'approved': return 'green'
    default:         return 'neutral-content-weak'
  }
}
