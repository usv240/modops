import { Devvit } from '@devvit/public-api'
import type { PresenceEntry } from '../../types.js'
import { timeAgoLabel } from '../../utils/time.js'
import { plural } from '../../utils/format.js'

type Props = {
  team: PresenceEntry[]
}

// Shows which mods are currently active and what each one is doing.
export function ModPresence({ team }: Props): JSX.Element {
  if (team.length === 0) {
    return (
      <text size="small" color="neutral-content-weak">No mods currently active</text>
    )
  }

  return (
    <vstack gap="small">
      <text size="small" weight="bold" color="neutral-content">
        {plural(team.length, 'mod')} active
      </text>
      {team.map(mod => (
        <hstack key={mod.username} gap="small" alignment="middle start">
          <text size="small" weight="bold">u/{mod.username}</text>
          <text size="small" color="neutral-content-weak">
            {mod.currentItem ? 'reviewing' : 'idle'} | {mod.actionsTaken} actions | {timeAgoLabel(mod.lastSeen)}
          </text>
        </hstack>
      ))}
    </vstack>
  )
}
