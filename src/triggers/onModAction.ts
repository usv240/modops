import type { TriggerContext } from '@devvit/public-api'
import { releaseLock }         from '../modules/modsync/locks.js'
import { recordAction }        from '../modules/modsync/presence.js'
import { recordHandoffAction } from '../modules/modsync/handoff.js'
import { recordReportOutcome } from '../modules/integrity/scorer.js'
import { removeFromQueue }     from '../store/queue.js'
import { readJson }            from '../store/helpers.js'
import { keys }                from '../store/keys.js'
import { recordReasonOutcome } from '../modules/integrity/reasonScorer.js'

// Devvit proto ModAction event shape (from @devvit/protos)
type ModActionEvent = {
  action?:         string
  actionedAt?:     string
  moderator?:      { name?: string; id?: string }
  targetPost?:     { id?: string; title?: string; author?: { name?: string } }
  targetComment?:  { id?: string; body?: string }
  targetUser?:     { name?: string }
}

type ReportWindowEntry = { at: number; reason: string }

// Fires whenever a moderator takes an action (approve, remove, ban, ignore, etc.)
export async function onModAction(
  event: ModActionEvent,
  context: TriggerContext
): Promise<void> {
  const kv           = context.kvStore
  const modUsername  = event.moderator?.name ?? 'unknown'
  const targetId     = event.targetPost?.id ?? event.targetComment?.id ?? ''
  const targetTitle  = event.targetPost?.title ?? event.targetComment?.body?.slice(0, 60) ?? ''
  const actionType   = event.action ?? ''

  const action = mapActionType(actionType)

  console.log(`[ModOps] Mod action — mod:${modUsername} action:${actionType} → mapped:${action ?? 'null'} target:${targetId}`)

  if (targetId) {
    await releaseLock(kv, targetId)
    if (action) await removeFromQueue(kv, targetId)
  }

  await recordAction(kv, modUsername)

  if (targetId && action) {
    await recordHandoffAction(kv, {
      postId:    targetId,
      postTitle: targetTitle,
      action,
      byMod:     modUsername,
    })

    // Update per-reason reliability scores using the reasons stored at report time.
    // This works without reporter identity — we just need the reason strings.
    const wasActioned = action === 'removed'
    const window = await readJson<ReportWindowEntry[]>(kv, keys.reportWindow(targetId))
    if (window) {
      const uniqueReasons = [...new Set(window.map(e => e.reason).filter(Boolean))]
      for (const reason of uniqueReasons) {
        await recordReasonOutcome(kv, reason, wasActioned)
      }
    }
  }

  // Per-reporter scoring: still wired for future Devvit API versions that expose identity
  const reporterUsername = (event as any).reporter?.name
  if (reporterUsername && targetId) {
    await recordReportOutcome(kv, reporterUsername, action === 'removed')
  }
}

function mapActionType(action: string): 'approved' | 'removed' | 'ignored' | null {
  // Removal actions
  if (['removelink', 'removecomment', 'banuser', 'spamlink', 'spamcomment'].includes(action)) {
    return 'removed'
  }
  // Approval actions
  if (['approvelink', 'approvecomment'].includes(action)) {
    return 'approved'
  }
  // Ignore / dismiss
  if (['ignorereports', 'ignoreReports'].includes(action)) {
    return 'ignored'
  }
  // Other mod actions that close out the item (mute, lock, etc.)
  if (['muteuser', 'lock', 'sticky', 'marknsfw', 'spoiler', 'distinguish'].includes(action)) {
    return 'ignored'
  }
  return null
}
