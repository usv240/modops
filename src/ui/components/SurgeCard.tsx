import { Devvit } from '@devvit/public-api'
import type { SurgePrediction } from '../../types.js'
import { formatPercent, confidenceLabel } from '../../utils/format.js'

type Props = {
  prediction: SurgePrediction
}

// Warning banner shown when a queue surge is predicted.
// Only rendered when severity is moderate or higher.
export function SurgeCard({ prediction }: Props): JSX.Element {
  const bgColor = surgeBackground(prediction.severity)
  const icon = surgeIcon(prediction.severity)

  return (
    <vstack
      backgroundColor={bgColor}
      padding="small"
      cornerRadius="small"
      gap="small"
    >
      <hstack gap="small" alignment="middle start">
        <text size="small" weight="bold">{icon} {prediction.message}</text>
      </hstack>
      <text size="small" color="neutral-content-weak">
        {confidenceLabel(prediction.confidence)} | {formatPercent(prediction.currentRatio)}x normal activity
      </text>
    </vstack>
  )
}

function surgeBackground(severity: SurgePrediction['severity']): string {
  switch (severity) {
    case 'critical': return 'danger-background'
    case 'high':     return 'caution-background'
    default:         return 'secondary-background'
  }
}

function surgeIcon(severity: SurgePrediction['severity']): string {
  switch (severity) {
    case 'critical': return '[CRITICAL]'
    case 'high':     return '[HIGH]'
    default:         return '[SURGE]'
  }
}
