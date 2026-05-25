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

// ── PostReport / CommentReport ────────────────────────────────────────────────
triggers.post('/on-report', async (c) => {
  const event = await c.req.json()
  const kv    = kvStore
  const reason = event.reportReason ?? ''

  const commentId   = event.comment?.id as string | undefined
  const commentBody = commentId ? String(event.comment?.body ?? '').slice(0, 120) : undefined
  const postId      = event.post?.id ?? ''
  const title       = event.post?.title ?? ''
  const authorName  = commentId ? (event.comment?.author?.name ?? event.post?.author?.name) : event.post?.author?.name

  if (!postId) return c.json({ ok: true })

  // Never add the ModOps dashboard post itself to the queue
  const dashboardPostId = await kv.get('app:dashboard_post') as string | undefined
  if (dashboardPostId && (postId === dashboardPostId || postId === `t3_${dashboardPostId}` || `t3_${postId}` === dashboardPostId)) {
    return c.json({ ok: true })
  }

  const source = commentId ? 'comment' : 'report'
  const displayTitle = commentId ? `💬 ${title}` : title
  await addToQueue(kv, postId, displayTitle, reason, authorName, source, undefined, undefined, commentId, commentBody)

  const existing = await readJson<{ at: number; reason: string }[]>(kv, keys.reportWindow(postId)) ?? []
  existing.push({ at: Date.now(), reason })
  await writeJson(kv, keys.reportWindow(postId), existing as any)

  return c.json({ ok: true })
})

// ── CommentReport ─────────────────────────────────────────────────────────────
triggers.post('/on-comment-report', async (c) => {
  const event = await c.req.json()
  const kv    = kvStore

  const commentId = event.comment?.id as string | undefined
  if (!commentId) return c.json({ ok: true })

  // CommentReport puts the parent post ID in event.comment.postId (no event.post field)
  const rawPostId = event.comment?.postId as string | undefined
  if (!rawPostId) return c.json({ ok: true })

  const fullCommentId = commentId.startsWith('t1_') ? commentId : `t1_${commentId}`
  const fullPostId    = rawPostId.startsWith('t3_') ? rawPostId : `t3_${rawPostId}`

  // Never add the dashboard post to the queue
  const dashboardPostId = await kv.get('app:dashboard_post') as string | undefined
  if (dashboardPostId && (
    fullPostId === dashboardPostId ||
    fullPostId === `t3_${dashboardPostId}` ||
    `t3_${fullPostId}` === dashboardPostId
  )) {
    return c.json({ ok: true })
  }

  const reason      = event.reportReason ?? event.reason ?? ''
  const commentBody = String(event.comment?.body ?? '').slice(0, 120)
  const authorName  = typeof event.comment?.author === 'string'
    ? event.comment.author
    : (event.comment?.author?.name ?? undefined)

  let title = ''
  try {
    const post = await (reddit as any).getPostById(fullPostId)
    title = post.title ?? ''
  } catch {}

  await addToQueue(kv, fullPostId, `💬 ${title}`, reason, authorName, 'comment', undefined, undefined, fullCommentId, commentBody)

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
