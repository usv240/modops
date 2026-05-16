import { Devvit } from '@devvit/public-api'
import type { CoverageGap } from '../../types.js'

type Props = {
  gaps: CoverageGap[]
}

// Shows the subreddit's historically understaffed high-volume time slots.
// Helps mod teams proactively schedule coverage before queue pressure builds.
export function CoverageGapCard({ gaps }: Props): JSX.Element {
  if (gaps.length === 0) return <text>{''}</text>

  const top = gaps.slice(0, 1)   // show only the most critical gap

  return (
    <vstack
      gap="small"
      padding="small"
      backgroundColor="secondary-background"
      cornerRadius="small"
    >
      <text size="small" weight="bold">Schedule gaps (based on 8 weeks of data)</text>
      {top.map((gap, i) => (
        <hstack key={String(i)} gap="small" alignment="middle start">
          <text size="xsmall" color="caution">!</text>
          <text size="xsmall" color="neutral-content">{gap.label}</text>
        </hstack>
      ))}
      <text>{''}</text>
    </vstack>
  )
}
