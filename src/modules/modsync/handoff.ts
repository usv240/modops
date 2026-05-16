import type { KVStore } from '@devvit/public-api'
import type { HandoffSummary, HandoffAction } from '../../types.js'
import { keys } from '../../store/keys.js'
import { readJson, writeJson } from '../../store/helpers.js'
import { appConfig as config } from '../../config.js'
import { nowMs } from '../../utils/time.js'

// Record a mod action into the rolling handoff log
export async function recordHandoffAction(
  kv: KVStore,
  action: Omit<HandoffAction, 'at'>
): Promise<void> {
  const current = await getHandoffSummary(kv) ?? freshSummary()

  current.actioned.unshift({ ...action, at: nowMs() })

  // Keep the log from growing forever
  if (current.actioned.length > config.handoff.maxLogEntries) {
    current.actioned.length = config.handoff.maxLogEntries
  }

  await writeJson(kv, keys.handoff(), current)
}

// Flag a post for team attention (for edge cases or policy discussions)
export async function flagForTeam(kv: KVStore, postId: string): Promise<void> {
  const current = await getHandoffSummary(kv) ?? freshSummary()
  if (!current.flaggedItems.includes(postId)) {
    current.flaggedItems.push(postId)
    await writeJson(kv, keys.handoff(), current)
  }
}

// Update the pending count (called after queue refreshes)
export async function updatePendingCount(kv: KVStore, count: number): Promise<void> {
  const current = await getHandoffSummary(kv) ?? freshSummary()
  current.pendingCount = count
  await writeJson(kv, keys.handoff(), current)
}

export async function getHandoffSummary(kv: KVStore): Promise<HandoffSummary | null> {
  return readJson<HandoffSummary>(kv, keys.handoff())
}

function freshSummary(): HandoffSummary {
  return {
    since: nowMs(),
    actioned: [],
    pendingCount: 0,
    flaggedItems: [],
  }
}
