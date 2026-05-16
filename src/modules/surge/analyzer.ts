import type { KVStore } from '@devvit/public-api'
import type { ActivityBucket, SurgePrediction, SurgeSeverity } from '../../types.js'
import { keys } from '../../store/keys.js'
import { readJson, writeJson } from '../../store/helpers.js'
import { appConfig as config } from '../../config.js'
import { rollingAverage, safeDivide } from '../../utils/math.js'
import { nowMs, hourLabel, DAY_NAMES } from '../../utils/time.js'

// Called hourly by the scheduler — records how active the subreddit was this past hour
export async function recordHourlyActivity(kv: KVStore, postCount: number): Promise<void> {
  const now = new Date()
  const day = now.getDay()
  const hour = now.getHours()
  const bucketKey = keys.activity(day, hour)

  const existing = await readJson<ActivityBucket>(kv, bucketKey) ?? {
    dayOfWeek: day,
    hour,
    avgCount: 0,
    dataPoints: 0,
  }

  await writeJson<ActivityBucket>(kv, bucketKey, {
    dayOfWeek: day,
    hour,
    avgCount: rollingAverage(existing.avgCount, existing.dataPoints, postCount),
    dataPoints: existing.dataPoints + 1,
  })
}

// Predict whether a surge is coming in the next 6 hours.
// tzOffsetHours shifts the displayed time into the mod team's local timezone.
export async function predictUpcomingSurge(
  kv: KVStore,
  tzOffsetHours = 0
): Promise<SurgePrediction | null> {
  const now = new Date()

  // Get current hour's activity level as baseline
  const currentBucket = await readJson<ActivityBucket>(
    kv, keys.activity(now.getDay(), now.getHours())
  )
  const currentRate = currentBucket?.avgCount ?? 1

  // Look ahead through the next 6 hours
  for (let hoursAhead = 1; hoursAhead <= 6; hoursAhead++) {
    const future = new Date(now.getTime() + hoursAhead * 3600000)
    const day = future.getDay()
    const hour = future.getHours()

    const bucket = await readJson<ActivityBucket>(kv, keys.activity(day, hour))

    // Skip if we don't have enough data to trust the prediction
    if (!bucket || bucket.dataPoints < config.surge.minDataPoints) continue

    const ratio = safeDivide(bucket.avgCount, currentRate, 1)
    if (ratio < config.surge.surgeRatioThreshold) continue

    const severity = ratioToSeverity(ratio)
    const confidence = Math.min(
      safeDivide(bucket.dataPoints, config.surge.weeksOfHistory * 7), 1
    )

    const prediction: SurgePrediction = {
      severity,
      confidence,
      predictedPeakHour: hour,
      predictedPeakDay: day,
      currentRatio: ratio,
      message: buildSurgeMessage(severity, day, hour, hoursAhead, tzOffsetHours),
    }

    // Cache the latest forecast so the UI can read it without recalculating
    await writeJson(kv, keys.surgeForecast(), prediction)
    return prediction
  }

  // No surge predicted — clear any cached forecast
  await writeJson(kv, keys.surgeForecast(), null)
  return null
}

// Read the last cached surge forecast (for the UI to use without recalculating)
export async function getCachedForecast(kv: KVStore): Promise<SurgePrediction | null> {
  return readJson<SurgePrediction>(kv, keys.surgeForecast())
}

// How many weeks of hourly data have been collected so far.
// Checks a sample of time slots to estimate data density.
export async function getWeeksCollected(kv: KVStore): Promise<number> {
  // Check a sample of time slots — max data points in any slot = weeks of data
  let maxPoints = 0
  for (let day = 0; day < 7; day += 2) {
    for (let hour = 8; hour < 22; hour += 4) {
      const bucket = await readJson<ActivityBucket>(kv, keys.activity(day, hour))
      if (bucket && bucket.dataPoints > maxPoints) maxPoints = bucket.dataPoints
    }
  }
  return maxPoints
}

function ratioToSeverity(ratio: number): SurgeSeverity {
  if (ratio >= 5) return 'critical'
  if (ratio >= 3.5) return 'high'
  if (ratio >= 2.5) return 'moderate'
  return 'low'
}

function buildSurgeMessage(
  severity: SurgeSeverity,
  day: number,
  hour: number,
  hoursAhead: number,
  tzOffsetHours = 0
): string {
  const timeLabel = hoursAhead === 1 ? 'in about 1 hour' : `in about ${hoursAhead} hours`
  const dayLabel  = DAY_NAMES[day]
  const timeOfDay = hourLabel(hour, tzOffsetHours)
  const tzNote    = tzOffsetHours === 0 ? ' UTC' : ''

  const prefix: Record<SurgeSeverity, string> = {
    critical: 'Heavy surge expected',
    high:     'High activity expected',
    moderate: 'Moderate surge likely',
    low:      'Queue may get busier',
  }

  return `${prefix[severity]} ${timeLabel} (${dayLabel} ${timeOfDay}${tzNote}). Consider having extra coverage ready.`
}
