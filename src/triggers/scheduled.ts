import type { JSONObject } from '@devvit/public-api'
import type { ScheduledJobEvent, JobContext } from '@devvit/public-api'
import { cleanStalePresence }                    from '../modules/modsync/presence.js'
import { recordHourlyActivity, predictUpcomingSurge } from '../modules/surge/analyzer.js'
import { shouldAlert, buildAlertMessage }        from '../modules/surge/alerts.js'
import { readJson }                              from '../store/helpers.js'
import { keys }                                  from '../store/keys.js'
import type { AppSettings }                      from '../types.js'

// Runs every hour via Devvit Scheduler.
// Cleans up stale data and checks for upcoming surges.
export async function runHourlyJobs(
  _event: ScheduledJobEvent<JSONObject | undefined>,
  context: JobContext
): Promise<void> {
  const kv            = context.kvStore
  const subredditName = context.subredditName ?? ''

  // 1. Remove presence entries for mods who have gone offline
  await cleanStalePresence(kv)

  // 2. Record how many posts were created in the past hour
  try {
    const listing = await context.reddit.getNewPosts({
      subredditName,
      limit: 100,
    })
    const postsThisHour = listing.children.filter(post => {
      const ageMs = Date.now() - post.createdAt.getTime()
      return ageMs < 3600000
    })
    await recordHourlyActivity(kv, postsThisHour.length)
  } catch {
    // Non-fatal — skip this data point if the API call fails
  }

  // 3. Predict whether a surge is coming and alert the team if needed
  const settings   = await readJson<AppSettings>(kv, keys.settings())
  const tzOffset   = settings?.timezoneOffsetHours ?? 0
  const prediction = await predictUpcomingSurge(kv, tzOffset)
  if (prediction && shouldAlert(prediction)) {

    // Push to any open dashboards via realtime
    await context.realtime.send('modops_updates', {
      type: 'surge',
      data: prediction,
    })

    // Also send a mod team notification
    try {
      await context.reddit.sendPrivateMessage({
        to:      `r/${subredditName}`,
        subject: 'ModOps: Queue surge predicted',
        text:    buildAlertMessage(prediction),
      })
    } catch {
      // Non-fatal
    }
  }
}
