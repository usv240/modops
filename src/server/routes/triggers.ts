import { Hono } from 'hono'
import { reddit, context } from '@devvit/web/server'
import { kvStore }               from '../kv.js'
import { releaseLock }           from '../../modules/modsync/locks.js'
import { recordAction }          from '../../modules/modsync/presence.js'
import { recordHandoffAction }   from '../../modules/modsync/handoff.js'
import { recordReportOutcome }   from '../../modules/integrity/scorer.js'
import { removeFromQueue, addToQueue } from '../../store/queue.js'
import { readJson, writeJson, removeKey } from '../../store/helpers.js'
import { keys }                  from '../../store/keys.js'
import { recordReasonOutcome }   from '../../modules/integrity/reasonScorer.js'
import { bootstrapFromModLog, syncReportQueue } from '../../modules/bootstrap/modlog.js'
import { runHourlyJobs }         from '../jobs/hourly.js'

export const triggers = new Hono()

// ── ModAction ────────────────────────────────────────────────────────────────
triggers.post('/on-mod-action', async (c) => {
  const event    = await c.req.json()
  const kv       = kvStore
  const modName  = event.moderator?.name ?? 'unknown'
  const targetId = event.targetPost?.id ?? event.targetComment?.id ?? ''
  const mapped   = mapAction(event.action ?? '')

  if (targetId) {
    await releaseLock(kv, targetId)
    if (mapped) {
      await removeFromQueue(kv, targetId)
      // Clean up flood detection data — no longer needed after action is taken
      await removeKey(kv, keys.reportWindow(targetId))
      await removeKey(kv, keys.attackFlag(targetId))
    }
  }
  await recordAction(kv, modName)

  if (targetId && mapped) {
    await recordHandoffAction(kv, {
      postId: targetId,
      postTitle: event.targetPost?.title ?? event.targetComment?.body?.slice(0, 60) ?? '',
      action: mapped, byMod: modName,
    })
    const win = await readJson<{ at: number; reason: string }[]>(kv, keys.reportWindow(targetId))
    if (win) {
      const reasons = [...new Set(win.map((e: any) => e.reason).filter(Boolean))]
      for (const r of reasons) await recordReasonOutcome(kv, r as string, mapped === 'removed')
    }
  }

  const reporter = event.reporter?.name
  if (reporter && targetId) await recordReportOutcome(kv, reporter, mapped === 'removed')

  return c.json({ ok: true })
})

// ── PostReport ───────────────────────────────────────────────────────────────
triggers.post('/on-report', async (c) => {
  const event = await c.req.json()
  const kv    = kvStore
  const postId     = event.post?.id ?? ''
  const title      = event.post?.title ?? ''
  const authorName = event.post?.author?.name
  const reason     = event.reportReason ?? ''

  if (!postId) return c.json({ ok: true })

  await addToQueue(kv, postId, title, reason, authorName)

  const existing = await readJson<{ at: number; reason: string }[]>(kv, keys.reportWindow(postId)) ?? []
  existing.push({ at: Date.now(), reason })
  await writeJson(kv, keys.reportWindow(postId), existing as any)

  return c.json({ ok: true })
})

// ── App install ──────────────────────────────────────────────────────────────
triggers.post('/on-install', async (c) => {
  const sub = await reddit.getCurrentSubreddit()
  await bootstrapFromModLog(reddit as any, kvStore, sub.name)
  await syncReportQueue(reddit as any, kvStore, sub.name)

  // Create the dashboard post immediately on install so mods don't need to click first
  try {
    const existing = await kvStore.get('app:dashboard_post') as string | undefined
    if (!existing) {
      const post = await (reddit as any).submitCustomPost({ subredditName: sub.name, title: 'ModOps Dashboard' })
      await kvStore.put('app:dashboard_post', post.id)
      try { await (reddit as any).lockPost(post.id) } catch {}
      try { await (reddit as any).distinguish({ postId: post.id, how: 'moderator' }) } catch {}
      try { await (reddit as any).markSpoiler(post.id) } catch {}
    }
  } catch {}

  return c.json({ ok: true })
})

// ── App upgrade ──────────────────────────────────────────────────────────────
triggers.post('/on-upgrade', async (c) => {
  const sub = await reddit.getCurrentSubreddit()
  await bootstrapFromModLog(reddit as any, kvStore, sub.name)
  // Clear cached dashboard post so the menu action creates a fresh post at the new version
  await kvStore.delete('app:dashboard_post').catch(() => {})
  return c.json({ ok: true })
})

// ── Hourly scheduler ─────────────────────────────────────────────────────────
triggers.post('/hourly', async (c) => {
  await runHourlyJobs(reddit as any, kvStore, context.subredditName ?? '')
  return c.json({ ok: true })
})

// ── 15-minute proactive AI scan ───────────────────────────────────────────────
triggers.post('/quickscan', async (c) => {
  const sub = context.subredditName ?? ''
  if (sub) {
    const { proactiveScan } = await import('../../modules/ai/proactive.js')
    await proactiveScan(reddit as any, kvStore, sub).catch(() => {})
  }
  return c.json({ ok: true })
})

function mapAction(action: string): 'approved' | 'removed' | 'ignored' | null {
  if (['removelink', 'removecomment', 'banuser', 'spamlink', 'spamcomment'].includes(action)) return 'removed'
  if (['approvelink', 'approvecomment'].includes(action)) return 'approved'
  if (['ignorereports', 'ignoreReports', 'muteuser', 'lock', 'sticky'].includes(action)) return 'ignored'
  return null
}
