import type { KVStore } from '@devvit/public-api'
import type { CoordinatedAttackSignal } from '../../types.js'
import { keys } from '../../store/keys.js'
import { readJson, writeJson } from '../../store/helpers.js'
import { appConfig as config } from '../../config.js'
import { getTrustSignal } from './scorer.js'
import { nowMs } from '../../utils/time.js'
import { safeDivide } from '../../utils/math.js'

type ReportEvent = {
  username: string
  at: number
}

// Log that a user filed a report on a post — used to detect coordinated floods
export async function trackIncomingReport(
  kv: KVStore,
  postId: string,
  reporterUsername: string
): Promise<void> {
  const windowKey = keys.reportWindow(postId)
  const reporters = (await readJson<ReportEvent[]>(kv, windowKey)) ?? []

  reporters.push({ username: reporterUsername, at: nowMs() })

  // Drop entries outside the detection window before saving
  const cutoff = nowMs() - config.detection.coordinatedWindowMs
  const recentOnly = reporters.filter(r => r.at > cutoff)

  await writeJson(kv, windowKey, recentOnly)
}

// Check if a post's incoming reports look like a coordinated false-report attack
export async function checkForCoordinatedAttack(
  kv: KVStore,
  postId: string
): Promise<CoordinatedAttackSignal | null> {
  const reporters = await readJson<ReportEvent[]>(kv, keys.reportWindow(postId))

  if (!reporters || reporters.length < config.detection.coordinatedMinReporters) {
    return null
  }

  // Get average trust score across all reporters in the window
  let totalScore = 0
  for (const r of reporters) {
    const signal = await getTrustSignal(kv, r.username)
    totalScore += signal.score
  }
  const avgScore = safeDivide(totalScore, reporters.length)

  // Only flag it if the reporters are mostly low-trust accounts
  if (avgScore > config.detection.coordinatedMaxTrustScore) return null

  await writeJson(kv, keys.attackFlag(postId), { flaggedAt: nowMs() })

  return {
    postId,
    reporterCount: reporters.length,
    avgTrustScore: avgScore,
    detectedAt: nowMs(),
    reporterUsernames: reporters.map(r => r.username),
  }
}

// Check if a post has already been flagged as a coordinated attack
export async function isAttackFlagged(kv: KVStore, postId: string): Promise<boolean> {
  const flag = await readJson<{ flaggedAt: number }>(kv, keys.attackFlag(postId))
  return flag !== null
}
