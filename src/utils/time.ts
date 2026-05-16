// Time helpers used across the app

export function nowMs(): number {
  return Date.now()
}

export function isOlderThan(timestampMs: number, thresholdMs: number): boolean {
  return Date.now() - timestampMs > thresholdMs
}

export function minutesAgo(timestampMs: number): number {
  return Math.floor((Date.now() - timestampMs) / 60000)
}

export function hoursAgo(timestampMs: number): number {
  return Math.floor((Date.now() - timestampMs) / 3600000)
}

// Returns a friendly label like "2 minutes ago" or "3 hours ago"
export function timeAgoLabel(timestampMs: number): string {
  const mins = minutesAgo(timestampMs)
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins} minute${mins === 1 ? '' : 's'} ago`
  const hrs = hoursAgo(timestampMs)
  if (hrs < 24) return `${hrs} hour${hrs === 1 ? '' : 's'} ago`
  const days = Math.floor(hrs / 24)
  return `${days} day${days === 1 ? '' : 's'} ago`
}

// Returns hour label like "8:00 PM", adjusted for a UTC offset
export function hourLabel(hour: number, tzOffsetHours = 0): string {
  const adjusted = ((hour + tzOffsetHours) % 24 + 24) % 24
  return new Date(0, 0, 0, adjusted).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
  })
}

// Day of week label
export const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
