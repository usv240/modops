import { Devvit } from '@devvit/public-api'
import type { ModmailConvo } from '../../modules/modmail/reader.js'
import { truncateTitle } from '../../utils/format.js'

type Props = {
  convos:      ModmailConvo[]
  unreadCount: number
  onOpen:      () => void
}

// Shows recent modmail conversations in the Intel tab.
// Gives mods at-a-glance awareness of modmail without leaving the dashboard.
export function ModmailCard({ convos, unreadCount, onOpen }: Props): JSX.Element {
  if (unreadCount === 0 && convos.length === 0) {
    return (
      <hstack gap="small" padding="small" alignment="middle start"
        backgroundColor="secondary-background" cornerRadius="small">
        <text size="xsmall" color="neutral-content-weak">Modmail — inbox clear</text>
      </hstack>
    )
  }

  return (
    <vstack gap="small" padding="small" backgroundColor="secondary-background" cornerRadius="small">
      <hstack gap="small" alignment="middle start">
        <text size="small" weight="bold" grow>Modmail</text>
        <text size="small" weight="bold" color={unreadCount > 10 ? 'red' : 'caution'}>
          {unreadCount} unread
        </text>
        <button size="small" appearance="plain" onPress={onOpen}>Open</button>
      </hstack>

      {convos.map(convo => (
        <hstack key={convo.id} gap="small" alignment="middle start">
          <text size="xsmall" color={convo.isNew ? 'caution' : 'neutral-content-weak'}>
            {convo.isNew ? 'NEW ' : ''}
          </text>
          <text size="xsmall" color="neutral-content" grow>
            {truncateTitle(convo.subject, 38)}
          </text>
          <text size="xsmall" color="neutral-content-weak">u/{convo.author}</text>
        </hstack>
      ))}
    </vstack>
  )
}
