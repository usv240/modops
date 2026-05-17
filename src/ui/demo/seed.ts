import type { PresenceEntry, TrustSignal, SurgePrediction, HandoffSummary, QueueDisplayItem, CoverageGap } from '../../types.js'
import type { ModmailConvo } from '../../modules/modmail/reader.js'

// Pre-seeded data for demo mode.
// Uses realistic usernames, post titles, and report reasons.

const now = Date.now()

export const demoPresence: PresenceEntry[] = [
  { username: 'Morrigan_404',   lastSeen: now - 2  * 60000, currentItem: 'post_002', actionsTaken: 12 },
  { username: 'QuietPatrol',    lastSeen: now - 8  * 60000, currentItem: null,       actionsTaken: 7  },
  { username: 'dev_watchdog91', lastSeen: now - 1  * 60000, currentItem: 'post_005', actionsTaken: 19 },
]

export const demoQueue: QueueDisplayItem[] = [
  {
    // Attack-flagged spam burst — highest urgency
    postId: 'post_001',
    title:  'CRYPTO PRESALE — 1000x potential!! Join our Telegram: t.me/cryptopump2026',
    authorName: 'cryptopump_bot99',
    reporterUsername: '',
    trustSignal: {
      level:       'untrusted',
      score:       0.09,
      reason:      '"Spam" → actioned only 9% of the time from this account — likely bad-faith reporter',
      reportCount: 23,
    },
    isLocked:       false,
    isAttackFlagged: true,
  },
  {
    // Low-trust reporter flagging a borderline post
    postId: 'post_002',
    title:  'Hot take: the entire moderation team here is corrupt and should resign immediately',
    authorName: 'throwaway_ranting',
    reporterUsername: '',
    trustSignal: {
      level:       'untrusted',
      score:       0.12,
      reason:      '"Personal attack" → actioned 12% of the time (2 of 17) — low-signal reporter',
      reportCount: 17,
    },
    isLocked:  true,
    lockedBy:  'Morrigan_404',
  },
  {
    // High-trust reporter — genuine rule violation, act first
    postId: 'post_003',
    title:  '[Repost] Same user posted this exact link 4 times in the past 24 hours',
    authorName: 'repeat_poster_22',
    reporterUsername: '',
    trustSignal: {
      level:       'trusted',
      score:       0.91,
      reason:      '"Spam" → actioned 91% of the time (21 of 23) — high-signal reporter',
      reportCount: 23,
    },
    isLocked: false,
  },
  {
    // Neutral — new reporter, not enough history yet
    postId: 'post_004',
    title:  'Does anyone know if it\'s against the rules to share affiliate links in comments?',
    authorName: 'newish_user_2024',
    reporterUsername: '',
    trustSignal: {
      level:       'neutral',
      score:       0.5,
      reason:      '"Rules violation" — only 3 reports on record, not enough history to score',
      reportCount: 3,
    },
    isLocked:  true,
    lockedBy:  'dev_watchdog91',
  },
  {
    // High-trust reporter, clear harassment
    postId: 'post_005',
    title:  'User in the comments is doxxing another member — full address posted',
    authorName: 'doxxer_acct',
    reporterUsername: '',
    trustSignal: {
      level:       'trusted',
      score:       0.88,
      reason:      '"Harassment" → actioned 88% of the time (15 of 17) — reliable reporter',
      reportCount: 17,
    },
    isLocked: false,
  },
  {
    // Borderline — mixed signal reason
    postId: 'post_006',
    title:  'My honest 6-month review of the product everyone here recommends [not sponsored]',
    authorName: 'honest_reviewer',
    reporterUsername: '',
    trustSignal: {
      level:       'neutral',
      score:       0.47,
      reason:      '"Misinformation" → actioned 47% of the time (8 of 17) — review carefully',
      reportCount: 17,
    },
    isLocked: false,
  },
]

export const demoSurgePrediction: SurgePrediction = {
  severity:         'high',
  confidence:       0.87,
  predictedPeakHour: 20,
  predictedPeakDay:  new Date().getDay(),
  currentRatio:     3.8,
  message:          'High activity expected in about 2 hours (around 8:00 PM). Consider having extra coverage ready.',
}

export const demoHandoff: HandoffSummary = {
  since:   now - 6 * 3600000,
  actioned: [
    { postId: 'h1', postTitle: 'Crypto spam — removed and account banned',        action: 'removed',  byMod: 'Morrigan_404',   at: now - 18  * 60000 },
    { postId: 'h2', postTitle: 'False report — off-topic post was actually fine',  action: 'approved', byMod: 'QuietPatrol',    at: now - 47  * 60000 },
    { postId: 'h3', postTitle: 'Self-promotion link from new account — removed',   action: 'removed',  byMod: 'dev_watchdog91', at: now - 2.1 * 3600000 },
    { postId: 'h4', postTitle: 'Duplicate megathread — removed, redirected user',  action: 'removed',  byMod: 'Morrigan_404',   at: now - 3.5 * 3600000 },
    { postId: 'h5', postTitle: 'Quality discussion — approved despite low karma',  action: 'approved', byMod: 'QuietPatrol',    at: now - 5.2 * 3600000 },
  ],
  pendingCount: 6,
  flaggedItems: ['post_001'],
}

export const demoCoverageGaps: CoverageGap[] = [
  {
    dayOfWeek:    5,
    hour:         20,
    avgQueueLoad: 4.2,
    label:        'Friday 8:00 PM — 4x normal volume, historically high load',
  },
  {
    dayOfWeek:    0,
    hour:         14,
    avgQueueLoad: 3.1,
    label:        'Sunday 2:00 PM — weekend peak, queue typically backlogged by 30+ items',
  },
]

export const demoModmail: ModmailConvo[] = [
  { id: 'mm1', subject: 'Why was my post removed? I followed all the rules!', author: 'confused_user_99',  isNew: true  },
  { id: 'mm2', subject: 'Appeal: permanent ban for first offence seems harsh',  author: 'throwaway_appeal', isNew: true  },
  { id: 'mm3', subject: 'Collaboration request — we run a similar community',  author: 'partner_mod',      isNew: false },
]

export const demoAutoModRuleCount = 7
