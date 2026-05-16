import type { KVStore } from '@devvit/public-api'
import type { ReporterStats, TrustSignal, TrustLevel } from '../../types.js'
import { keys } from '../../store/keys.js'
import { readJson, writeJson } from '../../store/helpers.js'
import { appConfig as config } from '../../config.js'
import { safeDivide } from '../../utils/math.js'
import { nowMs } from '../../utils/time.js'

// Record the outcome of a report — called after a mod takes action
export async function recordReportOutcome(
  kv: KVStore,
  reporterUsername: string,
  wasActioned: boolean
): Promise<void> {
  const stats = await getReporterStats(kv, reporterUsername)

  await writeJson<ReporterStats>(kv, keys.reporter(reporterUsername), {
    ...stats,
    totalReports: stats.totalReports + 1,
    actionedReports: stats.actionedReports + (wasActioned ? 1 : 0),
    lastReportAt: nowMs(),
  })
}

// Get the trust signal for a reporter — this is what the UI shows
export async function getTrustSignal(
  kv: KVStore,
  reporterUsername: string
): Promise<TrustSignal> {
  const stats = await getReporterStats(kv, reporterUsername)

  // Manually trusted reporters always show green, no matter their history
  if (stats.isTrustedByMod) {
    return {
      level: 'trusted',
      score: 1.0,
      reason: 'Marked as trusted by a moderator',
      reportCount: stats.totalReports,
    }
  }

  // Not enough data yet — stay neutral and don't mislead mods
  if (stats.totalReports < config.trust.minReportsToScore) {
    return {
      level: 'neutral',
      score: 0.5,
      reason: `Only ${stats.totalReports} report${stats.totalReports === 1 ? '' : 's'} on record — not enough to score`,
      reportCount: stats.totalReports,
    }
  }

  const score = safeDivide(stats.actionedReports, stats.totalReports)
  const level = scoreTrustLevel(score)

  return {
    level,
    score,
    reason: buildTrustReason(stats, score),
    reportCount: stats.totalReports,
  }
}

// Let mods manually mark a reporter as trusted or untrusted
export async function setManualTrust(
  kv: KVStore,
  reporterUsername: string,
  trusted: boolean
): Promise<void> {
  const stats = await getReporterStats(kv, reporterUsername)
  await writeJson<ReporterStats>(kv, keys.reporter(reporterUsername), {
    ...stats,
    isTrustedByMod: trusted,
  })
}

// Fetch stats — returns a blank record if the reporter is new
export async function getReporterStats(
  kv: KVStore,
  reporterUsername: string
): Promise<ReporterStats> {
  return (await readJson<ReporterStats>(kv, keys.reporter(reporterUsername))) ?? {
    username: reporterUsername,
    totalReports: 0,
    actionedReports: 0,
    lastReportAt: nowMs(),
    isTrustedByMod: false,
  }
}

function scoreTrustLevel(score: number): TrustLevel {
  if (score >= config.trust.greenThreshold) return 'trusted'
  if (score < config.trust.redThreshold) return 'untrusted'
  return 'neutral'
}

function buildTrustReason(stats: ReporterStats, score: number): string {
  const pct = Math.round(score * 100)
  if (score >= config.trust.greenThreshold) {
    return `${stats.actionedReports} of ${stats.totalReports} reports led to action (${pct}%)`
  }
  if (score < config.trust.redThreshold) {
    return `Only ${stats.actionedReports} of ${stats.totalReports} reports ever actioned (${pct}%)`
  }
  return `${stats.actionedReports} of ${stats.totalReports} reports actioned — mixed history (${pct}%)`
}
