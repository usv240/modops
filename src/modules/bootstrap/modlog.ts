import type { RedditAPIClient, KVStore, JSONValue } from '@devvit/public-api'
import { keys } from '../../store/keys.js'
import { readJson, writeJson } from '../../store/helpers.js'
import { rollingAverage } from '../../utils/math.js'
import type { ActivityBucket, HandoffSummary } from '../../types.js'
import { nowMs } from '../../utils/time.js'

// Reads up to 500 recent mod actions to seed activity buckets and handoff summary.
// Marks a flag in KV so it only runs once (unless forced by upgrade).
export async function bootstrapFromModLog(
  reddit: RedditAPIClient,
  kv: KVStore,
  subredditName: string
): Promise<void> {
  try {
    const alreadyDone = await readJson<boolean>(kv, 'bootstrap:done')
    if (alreadyDone) return

    const actions: Array<{ type: string; createdAt: Date; moderatorName: string; target?: { title?: string; id?: string } }> = []

    const listing = reddit.getModerationLog({ subredditName, limit: 500 })
    for await (const action of listing) {
      actions.push(action as typeof actions[0])
      if (actions.length >= 500) break
    }

    // Seed activity buckets: group removelink + approvelink by (dayOfWeek, hour)
    const bucketMap = new Map<string, { day: number; hour: number; count: number }>()
    for (const action of actions) {
      if (action.type !== 'removelink' && action.type !== 'approvelink') continue
      const d    = action.createdAt.getDay()
      const h    = action.createdAt.getHours()
      const bkey = `${d}:${h}`
      const cur  = bucketMap.get(bkey) ?? { day: d, hour: h, count: 0 }
      cur.count++
      bucketMap.set(bkey, cur)
    }
    for (const { day, hour, count } of bucketMap.values()) {
      const bucketKey = keys.activity(day, hour)
      const existing  = await readJson<ActivityBucket>(kv, bucketKey)
      const updated: ActivityBucket = {
        dayOfWeek:  day,
        hour,
        avgCount:   rollingAverage(existing?.avgCount ?? 0, existing?.dataPoints ?? 0, count),
        dataPoints: (existing?.dataPoints ?? 0) + 1,
      }
      await writeJson(kv, bucketKey, updated as unknown as JSONValue)
    }

    // Seed handoff summary from the last 50 removelink/approvelink actions
    const relevant = actions
      .filter(a => a.type === 'removelink' || a.type === 'approvelink')
      .slice(0, 50)

    const handoff: HandoffSummary = {
      since:        nowMs() - 6 * 3600_000,
      pendingCount: 0,
      flaggedItems: [],
      actioned:     relevant.map(a => ({
        postId:    a.target?.id    ?? '',
        postTitle: a.target?.title ?? '(unknown)',
        action:    a.type === 'removelink' ? 'removed' : 'approved',
        byMod:     a.moderatorName,
        at:        a.createdAt.getTime(),
      })),
    }
    await writeJson(kv, keys.handoff(), handoff as unknown as JSONValue)

    await writeJson(kv, 'bootstrap:done', true)
    console.log(`[ModOps] Bootstrap complete — ${actions.length} actions processed, ${bucketMap.size} buckets seeded`)
  } catch (e) {
    console.error('[ModOps] Bootstrap failed (non-fatal):', e)
  }
}
