import type { KVStore, JSONValue } from '@devvit/public-api'
import { keys } from '../../store/keys.js'
import { readJson, writeJson } from '../../store/helpers.js'
import { safeDivide } from '../../utils/math.js'

// Tracks how reliable each report reason is, based on historical mod outcomes.
// Unlike per-reporter scoring, this works without reporter identity —
// we only need the reason string (available in every PostReport event).
//
// Example output: "Rule 1 — Spam: actioned 89% of the time (47 of 53 reports)"

export type ReasonStats = {
  reason:          string
  totalReports:    number
  actionedReports: number
}

export type ReasonSignal = {
  reason:      string
  actionRate:  number   // 0.0 – 1.0
  label:       string   // "High signal", "Mixed signal", "Low signal"
  description: string   // Human-readable sentence shown in the UI
  reportCount: number
}

// Record a report filed with a given reason
export async function recordReasonReport(kv: KVStore, reason: string): Promise<void> {
  const stats = await getReasonStats(kv, reason)
  await writeJson(kv, keys.reasonStats(reason), {
    reason,
    totalReports:    stats.totalReports + 1,
    actionedReports: stats.actionedReports,
  } as unknown as JSONValue)
}

// Record whether a post with a given reason was actioned by a mod
export async function recordReasonOutcome(
  kv:        KVStore,
  reason:    string,
  actioned:  boolean
): Promise<void> {
  const stats = await getReasonStats(kv, reason)
  await writeJson(kv, keys.reasonStats(reason), {
    reason,
    totalReports:    stats.totalReports,
    actionedReports: stats.actionedReports + (actioned ? 1 : 0),
  } as unknown as JSONValue)
}

// Get the trust signal for a report reason — shown in the queue UI
export async function getReasonSignal(kv: KVStore, reason: string): Promise<ReasonSignal> {
  const stats = await getReasonStats(kv, reason)
  const minReports = 5

  if (stats.totalReports < minReports) {
    return {
      reason,
      actionRate:  0.5,
      label:       'New reason',
      description: `Not enough history for "${reason}" yet (${stats.totalReports} report${stats.totalReports === 1 ? '' : 's'})`,
      reportCount: stats.totalReports,
    }
  }

  const rate = safeDivide(stats.actionedReports, stats.totalReports)
  const pct  = Math.round(rate * 100)

  let label: string
  if (rate >= 0.7)       label = 'High signal'
  else if (rate >= 0.4)  label = 'Mixed signal'
  else                   label = 'Low signal'

  return {
    reason,
    actionRate:  rate,
    label,
    description: `"${reason}" → actioned ${pct}% of the time (${stats.actionedReports} of ${stats.totalReports})`,
    reportCount: stats.totalReports,
  }
}

async function getReasonStats(kv: KVStore, reason: string): Promise<ReasonStats> {
  return (await readJson<ReasonStats>(kv, keys.reasonStats(reason))) ?? {
    reason,
    totalReports:    0,
    actionedReports: 0,
  }
}
