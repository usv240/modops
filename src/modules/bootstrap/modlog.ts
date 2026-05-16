import type { KVStore, RedditAPIClient } from '@devvit/public-api'
import type { ActivityBucket, HandoffSummary, HandoffAction } from '../../types.js'
import { keys } from '../../store/keys.js'
import { readJson, writeJson } from '../../store/helpers.js'
import { rollingAverage } from '../../utils/math.js'
import type { ModActionType } from '@devvit/public-api'

const BOOTSTRAP_KEY = 'bootstrap:done'

// Actions that count as meaningful moderation work for seeding
const REMOVAL_TYPES = new Set<ModActionType>([
  'removelink', 'spamlink', 'banuser', 'removecomment', 'spamcomment',
])
const APPROVAL_TYPES = new Set<ModActionType>([
  'approvelink', 'approvecomment',
])

function mapAction(type: ModActionType): 'removed' | 'approved' | null {
  if (REMOVAL_TYPES.has(type)) return 'removed'
  if (APPROVAL_TYPES.has(type)) return 'approved'
  return null
}

// Runs once on AppInstall. Reads up to 500 recent mod actions and seeds:
//   1. Activity buckets for surge prediction (hourly action counts by day-of-week)
//   2. Handoff summary (last 50 meaningful actions)
// If the mod log is inaccessible, fails silently and allows retry on next install.
export async function bootstrapFromModLog(
  reddit: RedditAPIClient,
  kv: KVStore,
  subredditName: string
): Promise<void> {
  const already = await readJson<boolean>(kv, BOOTSTRAP_KEY)
  if (already) return

  try {
    const listing = reddit.getModerationLog({ subredditName, limit: 500 })
    const actions = []
    for await (const action of listing) {
      actions.push(action)
      if (actions.length >= 500) break
    }

    if (!actions.length) {
      await writeJson(kv, BOOTSTRAP_KEY, true)
      return
    }

    // ── Seed activity buckets ──────────────────────────────────────────────────
    // Group actions by (dayOfWeek, hour) to approximate historical volume
    const bucketCounts: Record<string, number> = {}
    let oldest = Date.now()
    let newest = 0

    for (const action of actions) {
      if (!mapAction(action.type)) continue
      const ts = action.createdAt.getTime()
      if (ts < oldest) oldest = ts
      if (ts > newest) newest = ts
      const d = action.createdAt.getDay()
      const h = action.createdAt.getHours()
      const k = `${d}:${h}`
      bucketCounts[k] = (bucketCounts[k] || 0) + 1
    }

    const daysCovered = Math.max(1, (newest - oldest) / 86_400_000)
    const weeksCovered = Math.max(1, daysCovered / 7)

    for (const [k, count] of Object.entries(bucketCounts)) {
      const [dayStr, hourStr] = k.split(':')
      const day  = Number(dayStr)
      const hour = Number(hourStr)
      const avgCount   = count / weeksCovered
      const dataPoints = Math.max(2, Math.round(weeksCovered))

      const existing = await readJson<ActivityBucket>(kv, keys.activity(day, hour))
      if (!existing || existing.dataPoints === 0) {
        await writeJson<ActivityBucket>(kv, keys.activity(day, hour), {
          dayOfWeek: day, hour, avgCount, dataPoints,
        })
      } else {
        // Merge: roll in the bootstrapped estimate
        await writeJson<ActivityBucket>(kv, keys.activity(day, hour), {
          dayOfWeek:  day,
          hour,
          avgCount:   rollingAverage(existing.avgCount, existing.dataPoints, avgCount),
          dataPoints: existing.dataPoints + dataPoints,
        })
      }
    }

    // ── Seed handoff summary ───────────────────────────────────────────────────
    const handoffActions: HandoffAction[] = actions
      .filter(a => mapAction(a.type) !== null && a.target?.title)
      .slice(0, 50)
      .map(a => ({
        postId:    a.target?.id ?? a.id,
        postTitle: a.target?.title ?? 'Unknown post',
        action:    mapAction(a.type)!,
        byMod:     a.moderatorName,
        at:        a.createdAt.getTime(),
      }))

    if (handoffActions.length > 0) {
      const existing = await readJson<HandoffSummary>(kv, keys.handoff())
      if (!existing || existing.actioned.length === 0) {
        const handoff: HandoffSummary = {
          since:       oldest,
          actioned:    handoffActions,
          pendingCount: 0,
          flaggedItems: [],
        }
        await writeJson(kv, keys.handoff(), handoff)
      }
    }

    await writeJson(kv, BOOTSTRAP_KEY, true)
    console.log(`[ModOps][Bootstrap] Done: ${actions.length} actions, ${Object.keys(bucketCounts).length} time slots seeded, ${weeksCovered.toFixed(1)} weeks of data estimated`)
  } catch (e) {
    console.log(`[ModOps][Bootstrap] Skipped: ${(e as Error).message}`)
    // Don't mark done — allow retry on next upgrade
  }
}
