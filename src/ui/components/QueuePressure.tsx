import { Devvit } from '@devvit/public-api'
import { plural } from '../../utils/format.js'

type Props = {
  pendingCount: number
}

// Shows a simple queue depth indicator so mods know at a glance how busy things are.
export function QueuePressure({ pendingCount }: Props): JSX.Element {
  const { label, color } = pressureLevel(pendingCount)

  return (
    <hstack gap="small" alignment="middle start">
      <text size="small" color={color} weight="bold">{label}</text>
      <text size="small" color="neutral-content">
        {plural(pendingCount, 'item')} pending
      </text>
    </hstack>
  )
}

function pressureLevel(count: number): { label: string; color: string } {
  if (count === 0)   return { label: 'Clear',    color: 'green'   }
  if (count <= 10)   return { label: 'Low',      color: 'green'   }
  if (count <= 30)   return { label: 'Medium',   color: 'caution' }
  if (count <= 60)   return { label: 'High',     color: 'orange'  }
  return               { label: 'Critical',  color: 'red'     }
}
