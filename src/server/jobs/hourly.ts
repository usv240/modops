import { readJson, writeJson }          from '../../store/helpers.js'
import { keys }                          from '../../store/keys.js'
import { cleanStalePresence }            from '../../modules/modsync/presence.js'
import { cleanExpiredLocks, getPreventedToday } from '../../modules/modsync/locks.js'
import { recordHourlyActivity, predictUpcomingSurge } from '../../modules/surge/analyzer.js'
import { shouldAlert, buildAlertMessage }  from '../../modules/surge/alerts.js'
import { getQueue }                        from '../../store/queue.js'
import { publishNetworkStats }             from '../../modules/network/stats.js'
import { syncReportQueue }                 from '../../modules/bootstrap/modlog.js'
import type { AppSettings, ActivityBucket, CoverageGap } from '../../types.js'

export async function runHourlyJobs(reddit: any, kv: any, subredditName: string) {
  await cleanStalePresence(kv)

  // Keep the queue fresh by pulling any reports that missed the trigger
  await syncReportQueue(reddit, kv, subredditName)

  try {
    const queue   = await getQueue(kv)
    const postIds = (queue as any[]).map((e: any) => e.postId)
    await cleanExpiredLocks(kv, postIds)
  } catch {}

  try {
    const listing       = await reddit.getNewPosts({ subredditName, limit: 100 })
    const postsThisHour = listing.children.filter((p: any) => Date.now() - p.createdAt.getTime() < 3_600_000)
    await recordHourlyActivity(kv, postsThisHour.length)
  } catch {}

  try {
    const gaps = await computeCoverageGaps(kv)
    if (gaps.length) await writeJson(kv, keys.coverageGaps(), gaps as any)
  } catch {}

  const settings   = await readJson<AppSettings>(kv, keys.settings())
  const tzOffset   = settings?.timezoneOffsetHours ?? 0
  const prediction = await predictUpcomingSurge(kv, tzOffset)
  if (prediction && shouldAlert(prediction)) {
    try {
      await reddit.sendPrivateMessage({
        to: `r/${subredditName}`,
        subject: 'ModOps: Queue surge predicted',
        text: buildAlertMessage(prediction),
      })
    } catch {}
  }

  try {
    const prevented  = await getPreventedToday(kv)
    const queue      = await getQueue(kv)
    const collRate   = (queue as any[]).length > 0 ? prevented / Math.max((queue as any[]).length, 1) : 0
    const sub        = await reddit.getCurrentSubreddit()
    await publishNetworkStats(reddit, sub.id ?? subredditName, collRate, (queue as any[]).length, (sub as any).subscribersCount ?? 0)
  } catch {}
}

async function computeCoverageGaps(kv: any): Promise<CoverageGap[]> {
  const DAY_NAMES = ['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday']
  const slots: Array<{ dayOfWeek: number; hour: number; avgCount: number }> = []
  for (let day = 0; day < 7; day++) {
    for (let hour = 0; hour < 24; hour++) {
      const b = await readJson<ActivityBucket>(kv, keys.activity(day, hour))
      if (b && b.dataPoints >= 3 && b.avgCount > 0) slots.push({ dayOfWeek: day, hour, avgCount: b.avgCount })
    }
  }
  if (!slots.length) return []
  const avg = slots.reduce((s, b) => s + b.avgCount, 0) / slots.length
  return slots
    .filter(s => s.avgCount > avg * 1.5)
    .sort((a, b) => b.avgCount - a.avgCount)
    .slice(0, 3)
    .map(s => {
      const h = s.hour; const ampm = h < 12 ? 'AM' : 'PM'; const h12 = h % 12 || 12
      return { dayOfWeek: s.dayOfWeek, hour: s.hour, avgQueueLoad: Math.round(s.avgCount * 10) / 10,
        label: `${DAY_NAMES[s.dayOfWeek]} ${h12}:00 ${ampm} — ${(s.avgCount / avg).toFixed(1)}x average volume, historically high load` }
    })
}
