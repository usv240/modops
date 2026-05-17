import type { JSONObject, JSONValue } from '@devvit/public-api'
import type { ScheduledJobEvent, JobContext } from '@devvit/public-api'
import { cleanStalePresence }                    from '../modules/modsync/presence.js'
import { cleanExpiredLocks, getPreventedToday } from '../modules/modsync/locks.js'
import { recordHourlyActivity, predictUpcomingSurge } from '../modules/surge/analyzer.js'
import { shouldAlert, buildAlertMessage }        from '../modules/surge/alerts.js'
import { getQueue }                              from '../store/queue.js'
import { readJson, writeJson }                   from '../store/helpers.js'
import { keys }                                  from '../store/keys.js'
import type { AppSettings, ActivityBucket, CoverageGap } from '../types.js'
import { publishNetworkStats }                   from '../modules/network/stats.js'

// Compute top coverage gaps from activity history and cache them
async function computeCoverageGaps(kv: import('@devvit/public-api').KVStore): Promise<CoverageGap[]> {
  const DAY_NAMES = ['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday']
  const slots: Array<{ dayOfWeek: number; hour: number; avgCount: number }> = []

  for (let day = 0; day < 7; day++) {
    for (let hour = 0; hour < 24; hour++) {
      const b = await readJson<ActivityBucket>(kv, keys.activity(day, hour))
      if (b && b.dataPoints >= 3 && b.avgCount > 0) {
        slots.push({ dayOfWeek: day, hour, avgCount: b.avgCount })
      }
    }
  }
  if (!slots.length) return []

  const avg = slots.reduce((s, b) => s + b.avgCount, 0) / slots.length

  return slots
    .filter(s => s.avgCount > avg * 1.5)  // only slots significantly above average
    .sort((a, b) => b.avgCount - a.avgCount)
    .slice(0, 3)
    .map(s => {
      const h = s.hour
      const ampm = h < 12 ? 'AM' : 'PM'
      const h12  = h % 12 || 12
      return {
        dayOfWeek:    s.dayOfWeek,
        hour:         s.hour,
        avgQueueLoad: Math.round(s.avgCount * 10) / 10,
        label: `${DAY_NAMES[s.dayOfWeek]} ${h12}:00 ${ampm} — ${(s.avgCount / avg).toFixed(1)}x average volume, historically high load`,
      }
    })
}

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

  // 1b. Clean stale locks from the current queue's post IDs
  try {
    const queue   = await getQueue(kv)
    const postIds = queue.map(e => e.postId)
    await cleanExpiredLocks(kv, postIds)
  } catch {
    // Non-fatal
  }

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

  // 3. Compute and cache coverage gaps from activity history
  try {
    const gaps = await computeCoverageGaps(kv)
    if (gaps.length) {
      await writeJson(kv, keys.coverageGaps(), gaps as unknown as import('@devvit/public-api').JSONValue)
    }
  } catch {
    // Non-fatal
  }

  // 4. Predict whether a surge is coming and alert the team if needed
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

  // 5. Publish anonymized stats to the network hub (enables cross-subreddit benchmarking)
  try {
    const prevented  = await getPreventedToday(kv)
    const queue      = await getQueue(kv)
    const collRate   = queue.length > 0 ? prevented / Math.max(queue.length, 1) : 0
    const sub        = await context.reddit.getCurrentSubreddit()
    await publishNetworkStats(
      context.reddit,
      sub.id ?? subredditName,
      collRate,
      queue.length,
      (sub as any).subscribersCount ?? 0
    )
  } catch {
    // Non-fatal
  }
}
