import { Devvit } from '@devvit/public-api'

type Props = {
  feature:     string   // e.g. "Surge Prediction"
  weeksNeeded: number
  weeksIn:     number   // how many weeks of data collected so far (0 on fresh install)
}

// Shown in place of a feature card when there isn't enough historical data yet.
// Replaces the jarring empty state with a clear progress message.
export function DataCollectingCard({ feature, weeksNeeded, weeksIn }: Props): JSX.Element {
  const pct  = Math.min(100, Math.round((weeksIn / weeksNeeded) * 100))
  const done = weeksIn >= weeksNeeded

  if (done) return <text>{''}</text>

  return (
    <hstack
      gap="small"
      padding="small"
      alignment="middle start"
      backgroundColor="secondary-background"
      cornerRadius="small"
    >
      <text size="xsmall" color="neutral-content-weak">
        {feature} — collecting baseline ({pct}% of {weeksNeeded} weeks)
      </text>
    </hstack>
  )
}
