// Every data shape used across the app lives here.
// Modules import from this file — nothing defines its own types locally.

// ─── ModSync ─────────────────────────────────────────────────────────────────

export type LockEntry = {
  modUsername: string
  lockedAt: number   // Unix ms timestamp
  postId: string
}

export type PresenceEntry = {
  username: string
  lastSeen: number          // Unix ms timestamp
  currentItem: string | null  // postId being reviewed, null if idle
  actionsTaken: number        // Actions taken in this session
}

export type HandoffAction = {
  postId: string
  postTitle: string
  action: 'approved' | 'removed' | 'ignored'
  byMod: string
  at: number  // Unix ms timestamp
}

export type HandoffSummary = {
  since: number             // Unix ms — start of this handoff window
  actioned: HandoffAction[]
  pendingCount: number
  flaggedItems: string[]    // postIds flagged for team attention
}

// ─── Report Integrity ────────────────────────────────────────────────────────

export type ReporterStats = {
  username: string
  totalReports: number
  actionedReports: number
  lastReportAt: number      // Unix ms timestamp
  isTrustedByMod: boolean   // Manually elevated by a moderator
}

// The three trust states shown as traffic lights in the queue
export type TrustLevel = 'trusted' | 'neutral' | 'untrusted'

export type TrustSignal = {
  level: TrustLevel
  score: number       // 0.0 – 1.0
  reason: string      // One plain-English sentence shown in the tooltip
  reportCount: number
}

export type CoordinatedAttackSignal = {
  postId: string
  reporterCount: number
  avgTrustScore: number
  detectedAt: number        // Unix ms timestamp
  reporterUsernames: string[]
}

// ─── Surge Prediction ────────────────────────────────────────────────────────

export type ActivityBucket = {
  dayOfWeek: number   // 0 = Sunday … 6 = Saturday
  hour: number        // 0 – 23
  avgCount: number    // Rolling average post count for this slot
  dataPoints: number  // Number of weeks contributing to the average
}

export type SurgeSeverity = 'low' | 'moderate' | 'high' | 'critical'

export type SurgePrediction = {
  severity: SurgeSeverity
  confidence: number        // 0.0 – 1.0
  predictedPeakHour: number
  predictedPeakDay: number
  currentRatio: number      // Current rate ÷ historical average
  message: string           // Human-readable alert for display
}

export type CoverageGap = {
  dayOfWeek: number
  hour: number
  avgQueueLoad: number
  label: string   // e.g. "Sunday 3am — high volume, usually no coverage"
}

// ─── Queue ───────────────────────────────────────────────────────────────────

export type QueueEntry = {
  postId: string
  title: string
  addedAt: number
  reportCount: number
  reason?: string      // primary report reason — used for per-reason reliability scoring
  authorName?: string  // post author username — used for usernotes and ban
  source?: 'report' | 'ai' | 'comment'  // how the item entered the queue
  aiViolation?: string       // which rule AI flagged, e.g. "Rule 2: No spam"
  aiConfidence?: number      // 0–100
  commentId?: string         // set when the report is on a comment (t1_xxx)
  commentBody?: string       // truncated comment text for queue preview
}

// Unified display type used by both demo and live queue rendering
export type QueueDisplayItem = {
  postId: string
  title: string
  authorName?: string
  reporterUsername: string
  trustSignal: TrustSignal
  isLocked: boolean
  lockedBy?: string
  lockedAt?: number        // Unix ms — for "locked 2m ago" display
  isAttackFlagged?: boolean
}

// ─── Usernotes ────────────────────────────────────────────────────────────────

export type UserNoteType = 'warning' | 'spam' | 'abusive' | 'helpful' | 'info'

export type UserNote = {
  text:   string
  mod:    string
  at:     number   // Unix ms
  postId: string
  type:   UserNoteType
}

// ─── App Settings ─────────────────────────────────────────────────────────────

export type AppSettings = {
  trustGreenThreshold: number
  trustRedThreshold: number
  surgeAlertEnabled: boolean
  surgeLeadTimeHours: number
  demoMode: boolean
  timezoneOffsetHours: number  // UTC offset, e.g. -5 for EST, +5.5 for IST
  openaiApiKey?: string     // Optional — enables AI features (handoff summary, modmail triage)
}

// ─── Network Stats (cross-subreddit benchmarking) ─────────────────────────────

export type NetworkStats = {
  subredditCount: number          // how many subs have contributed stats
  avgCollisionRate: number        // average % of lock collisions across network
  avgQueueSizeSmall: number       // avg queue for subs < 100k members
  avgQueueSizeLarge: number       // avg queue for subs > 100k members
  updatedAt: number               // Unix ms
}
