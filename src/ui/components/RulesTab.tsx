import { Devvit } from '@devvit/public-api'
import type { AutoModTemplate } from '../../modules/automod/templates.js'

const PAGE_SIZE = 3

type Props = {
  templates:   AutoModTemplate[]
  ruleCount:   number          // -1 = API unavailable, 0+ = actual count
  onAdd:       (template: AutoModTemplate) => void
  addingId:    string | null   // id of template currently being added
  page:        number
  totalPages:  number
  onPrevPage:  () => void
  onNextPage:  () => void
}

// Shows the AutoMod template library, paginated 3 at a time.
// Mods click Add next to any template to append it to their subreddit's AutoMod config.
export function RulesTab({ templates, ruleCount, onAdd, addingId, page, totalPages, onPrevPage, onNextPage }: Props): JSX.Element {
  const visible = templates.slice(page * PAGE_SIZE, page * PAGE_SIZE + PAGE_SIZE)

  return (
    <vstack gap="small" grow>

      {/* Header */}
      <hstack gap="small" alignment="middle start">
        <vstack gap="none" grow>
          <text size="medium" weight="bold">AutoMod Templates</text>
          <text size="xsmall" color="neutral-content-weak">
            {ruleCount === -1
              ? 'AutoMod wiki not accessible — check mod permissions'
              : `${ruleCount} rule${ruleCount === 1 ? '' : 's'} currently in AutoMod | Add templates below`
            }
          </text>
        </vstack>
      </hstack>

      {ruleCount === -1
        ? (
          <vstack gap="small" padding="small" backgroundColor="secondary-background" cornerRadius="small">
            <text size="small" color="caution" weight="bold">Wiki access required</text>
            <text size="xsmall" color="neutral-content-weak">
              AutoMod is stored in the subreddit wiki. Make sure this app has wiki
              edit permissions, then reload the dashboard.
            </text>
          </vstack>
        )
        : (
          <vstack gap="small" grow>
            {visible.map(t => (
              <hstack
                key={t.id}
                gap="small"
                alignment="middle start"
                padding="small"
                backgroundColor="secondary-background"
                cornerRadius="small"
              >
                <vstack gap="none" grow>
                  <text size="small" weight="bold">{t.name}</text>
                  <text size="xsmall" color="neutral-content-weak">{t.description}</text>
                </vstack>
                <button
                  size="small"
                  appearance={addingId === t.id ? 'primary' : 'secondary'}
                  onPress={() => onAdd(t)}
                >
                  {addingId === t.id ? 'Adding...' : 'Add'}
                </button>
              </hstack>
            ))}

            {/* Pagination controls */}
            <hstack gap="small" alignment="middle start">
              <button
                size="small"
                appearance="plain"
                onPress={onPrevPage}
              >
                {page > 0 ? 'Prev' : ''}
              </button>
              <text size="xsmall" color="neutral-content-weak" grow>
                {page + 1} of {totalPages}
              </text>
              <button
                size="small"
                appearance="plain"
                onPress={onNextPage}
              >
                {page < totalPages - 1 ? 'Next' : ''}
              </button>
            </hstack>

            <text size="xsmall" color="neutral-content-weak">
              Rules are appended to config/automoderator — existing rules are not changed.
            </text>
          </vstack>
        )
      }
    </vstack>
  )
}
