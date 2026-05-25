import type { TriggerContext } from '@devvit/public-api'
import { nowMs } from '../utils/time.js'
import { keys } from '../store/keys.js'
import { readJson, writeJson } from '../store/helpers.js'
import { addToQueue } from '../store/queue.js'
import { recordReasonReport } from '../modules/integrity/reasonScorer.js'

// Devvit proto PostReport event shape — reporter identity is not exposed
type PostReportEvent = {
  post?:      { id?: string; title?: string; authorName?: string }
  comment?:   { id?: string; body?: string; author?: string; postId?: string }
  subreddit?: { name?: string }
  reporter?:  { name?: string }
  reason:     string
  [key: string]: unknown
}

type ReportWindowEntry = {
  at:     number
  reason: string
}

// Fires when a user submits a report on a post.
// We track report volume and report reasons to build per-reason reliability scores.
// Individual reporter identity is not available in this Devvit version.
export async function onReportFiled(
  event: PostReportEvent,
  context: TriggerContext
): Promise<void> {
  console.log('[ModOps] PostReport trigger fired — full event:', JSON.stringify(event))

  const kv     = context.kvStore
  const postId = event.post?.id
  const reason = event.reason ?? 'Other'

  if (!postId) return

  console.log(`[ModOps] Report filed — post:${postId} reason:"${reason}" subreddit:${event.subreddit?.name ?? '?'}`)

  // Fetch the post author so usernotes can be displayed in the queue
  let authorName: string | undefined
  try {
    const post = await context.reddit.getPostById(postId)
    authorName = post.authorName ?? undefined
  } catch { /* non-fatal — author lookup fails gracefully */ }

  // Add the post to the pending review queue (or bump its report count)
  await addToQueue(kv, postId, event.post?.title ?? '', reason, authorName)

  // Track this reason's report count for reliability scoring
  await recordReasonReport(kv, reason)

  // Record that a report was filed on this post within the last 10 minutes
  const windowKey = keys.reportWindow(postId)
  const existing  = (await readJson<ReportWindowEntry[]>(kv, windowKey)) ?? []

  existing.push({ at: nowMs(), reason })

  // Drop entries older than 10 minutes before saving
  const cutoff    = nowMs() - 10 * 60 * 1000
  const recentOnly = existing.filter(e => e.at > cutoff)

  await writeJson(kv, windowKey, recentOnly as unknown as import('@devvit/public-api').JSONValue)

  console.log(`[ModOps] Report window for ${postId}: ${recentOnly.length} reports in last 10 min`)

  // If 8+ reports arrive in a 10-minute window, flag it as a possible flood
  if (recentOnly.length >= 8) {
    console.log(`[ModOps] FLOOD DETECTED — post:${postId} count:${recentOnly.length}`)
    await writeJson(kv, keys.attackFlag(postId), { flaggedAt: nowMs(), count: recentOnly.length })

    // Broadcast to any open dashboards
    await context.realtime.send('modops_updates', {
      type: 'attack_detected',
      data: { postId, reportCount: recentOnly.length },
    })
  }
}
