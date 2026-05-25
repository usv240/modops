/**
 * Lightweight test runner for ModOps pure logic.
 * No framework needed — runs directly with: node tests/run.mjs
 * Tests only files with zero Devvit dependencies.
 */

import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'

const results = []
let passed = 0
let failed = 0

function test(name, fn) {
  try {
    fn()
    results.push(`✅ PASS  ${name}`)
    passed++
  } catch (err) {
    results.push(`❌ FAIL  ${name}\n         ${err.message}`)
    failed++
  }
}

// ─── time utils ──────────────────────────────────────────────────────────────

function timeAgoLabel(ms) {
  const mins = Math.floor((Date.now() - ms) / 60000)
  if (mins < 1)  return 'just now'
  if (mins < 60) return `${mins} minute${mins === 1 ? '' : 's'} ago`
  const hrs = Math.floor(mins / 60)
  if (hrs < 24)  return `${hrs} hour${hrs === 1 ? '' : 's'} ago`
  const days = Math.floor(hrs / 24)
  return `${days} day${days === 1 ? '' : 's'} ago`
}

function hourLabel(hour, tzOffsetHours = 0) {
  const adjusted = ((hour + tzOffsetHours) % 24 + 24) % 24
  return new Date(0, 0, 0, adjusted).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
}

test('timeAgoLabel — just now', () => {
  assert.equal(timeAgoLabel(Date.now() - 30000), 'just now')
})
test('timeAgoLabel — minutes ago', () => {
  assert.equal(timeAgoLabel(Date.now() - 5 * 60000), '5 minutes ago')
})
test('timeAgoLabel — 1 hour ago', () => {
  assert.equal(timeAgoLabel(Date.now() - 3600000), '1 hour ago')
})
test('timeAgoLabel — days ago', () => {
  assert.equal(timeAgoLabel(Date.now() - 2 * 86400000), '2 days ago')
})
test('hourLabel — no offset (8 = 8AM)', () => {
  assert.match(hourLabel(8, 0), /08:00|8:00/)
})
test('hourLabel — UTC-5 offset (13 UTC = 8AM EST)', () => {
  assert.match(hourLabel(13, -5), /08:00|8:00/)
})
test('hourLabel — timezone wrap (1 UTC, UTC+23 = midnight)', () => {
  const result = hourLabel(1, 23)
  assert.match(result, /12:00|0:00|00:00/)
})

// ─── format utils ─────────────────────────────────────────────────────────────

function plural(count, word) {
  return `${count} ${word}${count === 1 ? '' : 's'}`
}
function truncateTitle(title, max = 60) {
  if (title.length <= max) return title
  return title.slice(0, max - 3) + '...'
}
function formatPercent(ratio) {
  return `${Math.round(ratio * 100)}%`
}
function confidenceLabel(confidence) {
  if (confidence >= 0.8) return 'High confidence'
  if (confidence >= 0.5) return 'Moderate confidence'
  return 'Low confidence'
}

test('plural — singular', () => assert.equal(plural(1, 'item'), '1 item'))
test('plural — plural', () => assert.equal(plural(3, 'item'), '3 items'))
test('truncateTitle — short (no truncation)', () => {
  assert.equal(truncateTitle('Short title'), 'Short title')
})
test('truncateTitle — long (adds ellipsis)', () => {
  const long = 'A'.repeat(70)
  assert.equal(truncateTitle(long).length, 60)
  assert.ok(truncateTitle(long).endsWith('...'))
})
test('formatPercent — 0.75 → 75%', () => assert.equal(formatPercent(0.75), '75%'))
test('formatPercent — 0.091 → 9%', () => assert.equal(formatPercent(0.091), '9%'))
test('confidenceLabel — high', () => assert.equal(confidenceLabel(0.9), 'High confidence'))
test('confidenceLabel — moderate', () => assert.equal(confidenceLabel(0.6), 'Moderate confidence'))
test('confidenceLabel — low', () => assert.equal(confidenceLabel(0.2), 'Low confidence'))

// ─── math utils ───────────────────────────────────────────────────────────────

function safeDivide(a, b, fallback = 0) {
  if (b === 0) return fallback
  return a / b
}
function rollingAverage(current, n, newValue) {
  return (current * n + newValue) / (n + 1)
}

test('safeDivide — normal', () => assert.equal(safeDivide(10, 2), 5))
test('safeDivide — zero denominator returns fallback', () => assert.equal(safeDivide(10, 0, -1), -1))
test('safeDivide — zero denominator default fallback', () => assert.equal(safeDivide(10, 0), 0))
test('rollingAverage — first data point', () => assert.equal(rollingAverage(0, 0, 10), 10))
test('rollingAverage — accumulates correctly', () => {
  let avg = rollingAverage(0, 0, 10)    // avg=10, n=1
  avg = rollingAverage(avg, 1, 20)       // avg=15, n=2
  avg = rollingAverage(avg, 2, 30)       // avg=20, n=3
  assert.equal(avg, 20)
})

// ─── reason scoring logic ──────────────────────────────────────────────────────

function reasonSignalLevel(actionRate) {
  if (actionRate >= 0.7) return 'trusted'
  if (actionRate <  0.4) return 'untrusted'
  return 'neutral'
}
function reasonLabel(actionRate, total, actioned) {
  const pct = Math.round(actionRate * 100)
  if (total < 5) return `Not enough history yet (${total} report${total === 1 ? '' : 's'})`
  if (actionRate >= 0.7) return `High signal`
  if (actionRate <  0.4) return `Low signal`
  return `Mixed signal`
}

test('reasonSignalLevel — high signal (≥70%)', () => assert.equal(reasonSignalLevel(0.91), 'trusted'))
test('reasonSignalLevel — low signal (<40%)', () => assert.equal(reasonSignalLevel(0.09), 'untrusted'))
test('reasonSignalLevel — mixed (40-70%)', () => assert.equal(reasonSignalLevel(0.50), 'neutral'))
test('reasonSignalLevel — boundary 0.7 = trusted', () => assert.equal(reasonSignalLevel(0.7), 'trusted'))
test('reasonSignalLevel — boundary 0.4 = neutral', () => assert.equal(reasonSignalLevel(0.4), 'neutral'))
test('reasonLabel — not enough data', () => assert.match(reasonLabel(0.5, 3, 1), /Not enough/))
test('reasonLabel — high signal', () => assert.equal(reasonLabel(0.91, 23, 21), 'High signal'))
test('reasonLabel — low signal', () => assert.equal(reasonLabel(0.09, 23, 2), 'Low signal'))

// ─── priority sort logic ────────────────────────────────────────────────────

const TRUST_ORDER = { untrusted: 0, neutral: 1, trusted: 2 }
function prioritySort(items) {
  return [...items].sort((a, b) => {
    const aFlag = a.isAttackFlagged ? 0 : 1
    const bFlag = b.isAttackFlagged ? 0 : 1
    if (aFlag !== bFlag) return aFlag - bFlag
    const ta = TRUST_ORDER[a.trustSignal.level]
    const tb = TRUST_ORDER[b.trustSignal.level]
    if (ta !== tb) return ta - tb
    return b.trustSignal.reportCount - a.trustSignal.reportCount
  })
}

const sampleQueue = [
  { postId: '1', trustSignal: { level: 'trusted',   reportCount: 5  }, isAttackFlagged: false },
  { postId: '2', trustSignal: { level: 'untrusted', reportCount: 3  }, isAttackFlagged: false },
  { postId: '3', trustSignal: { level: 'neutral',   reportCount: 8  }, isAttackFlagged: false },
  { postId: '4', trustSignal: { level: 'trusted',   reportCount: 2  }, isAttackFlagged: true  },
]
const sorted = prioritySort(sampleQueue)

test('prioritySort — attack-flagged first', () => assert.equal(sorted[0].postId, '4'))
test('prioritySort — untrusted before neutral', () => assert.equal(sorted[1].postId, '2'))
test('prioritySort — neutral before trusted', () => assert.equal(sorted[2].postId, '3'))
test('prioritySort — does not mutate original', () => assert.equal(sampleQueue[0].postId, '1'))

// ─── mapActionType logic ─────────────────────────────────────────────────────

function mapActionType(action) {
  if (['removelink','removecomment','banuser','spamlink','spamcomment'].includes(action)) return 'removed'
  if (['approvelink','approvecomment'].includes(action)) return 'approved'
  if (['ignorereports','ignoreReports','muteuser','lock','sticky','marknsfw','spoiler','distinguish'].includes(action)) return 'ignored'
  return null
}

test('mapActionType — removelink → removed', () => assert.equal(mapActionType('removelink'), 'removed'))
test('mapActionType — approvelink → approved', () => assert.equal(mapActionType('approvelink'), 'approved'))
test('mapActionType — ignorereports → ignored', () => assert.equal(mapActionType('ignorereports'), 'ignored'))
test('mapActionType — lock → ignored (not dropped)', () => assert.equal(mapActionType('lock'), 'ignored'))
test('mapActionType — sticky → ignored (not dropped)', () => assert.equal(mapActionType('sticky'), 'ignored'))
test('mapActionType — unknown → null', () => assert.equal(mapActionType('unknownaction'), null))
test('mapActionType — banuser → removed', () => assert.equal(mapActionType('banuser'), 'removed'))

// ─── config consistency ──────────────────────────────────────────────────────

const config = {
  trust: { greenThreshold: 0.6, redThreshold: 0.3, minReportsToScore: 5 },
  surge: { surgeRatioThreshold: 2.5, weeksOfHistory: 8, minDataPoints: 3 },
  locks: { ttlMs: 5 * 60 * 1000, warningMs: 4 * 60 * 1000 },
  presence: { activeThresholdMs: 10 * 60 * 1000, staleThresholdMs: 30 * 60 * 1000 },
  detection: { coordinatedMinReporters: 5, coordinatedMaxTrustScore: 0.35 },
}

test('config — greenThreshold > redThreshold', () =>
  assert.ok(config.trust.greenThreshold > config.trust.redThreshold))
test('config — minReportsToScore is positive integer', () =>
  assert.ok(Number.isInteger(config.trust.minReportsToScore) && config.trust.minReportsToScore > 0))
test('config — surgeRatioThreshold > 1.0', () =>
  assert.ok(config.surge.surgeRatioThreshold > 1.0))
test('config — lock ttlMs > warningMs', () =>
  assert.ok(config.locks.ttlMs > config.locks.warningMs))
test('config — staleThreshold > activeThreshold', () =>
  assert.ok(config.presence.staleThresholdMs > config.presence.activeThresholdMs))
test('config — coordinatedMinReporters is positive', () =>
  assert.ok(config.detection.coordinatedMinReporters > 0))
test('config — coordinatedMaxTrustScore in [0,1]', () =>
  assert.ok(config.detection.coordinatedMaxTrustScore >= 0 && config.detection.coordinatedMaxTrustScore <= 1))

// ─── demo data integrity ──────────────────────────────────────────────────────

function scoreToLevel(score) {
  if (score >= config.trust.greenThreshold) return 'trusted'
  if (score <  config.trust.redThreshold)   return 'untrusted'
  return 'neutral'
}

const demoQueue = [
  { postId: 'post_001', trustSignal: { level: 'untrusted', score: 0.09, reportCount: 23 }, isAttackFlagged: true  },
  { postId: 'post_002', trustSignal: { level: 'untrusted', score: 0.12, reportCount: 17 }, isAttackFlagged: false },
  { postId: 'post_003', trustSignal: { level: 'trusted',   score: 0.91, reportCount: 23 }, isAttackFlagged: false },
  { postId: 'post_004', trustSignal: { level: 'neutral',   score: 0.5,  reportCount: 3  }, isAttackFlagged: false },
  { postId: 'post_005', trustSignal: { level: 'trusted',   score: 0.88, reportCount: 17 }, isAttackFlagged: false },
  { postId: 'post_006', trustSignal: { level: 'neutral',   score: 0.47, reportCount: 17 }, isAttackFlagged: false },
]

for (const item of demoQueue) {
  const { postId, trustSignal } = item
  test(`demo ${postId} — level matches score`, () => {
    // post_004 has too few reports to score (3 < 5) — neutral by fallback, not by score
    if (trustSignal.reportCount < config.trust.minReportsToScore) return
    assert.equal(scoreToLevel(trustSignal.score), trustSignal.level,
      `score ${trustSignal.score} should map to level '${trustSignal.level}'`)
  })
  test(`demo ${postId} — score in [0,1]`, () =>
    assert.ok(trustSignal.score >= 0 && trustSignal.score <= 1))
  test(`demo ${postId} — reportCount positive`, () =>
    assert.ok(trustSignal.reportCount > 0))
}

test('demo queue — attack-flagged items have untrusted or flood signal', () => {
  const flagged = demoQueue.filter(q => q.isAttackFlagged)
  assert.ok(flagged.length > 0, 'need at least one attack-flagged item')
  for (const item of flagged) {
    assert.ok(['untrusted', 'neutral'].includes(item.trustSignal.level),
      `attack-flagged ${item.postId} should not have trusted signal`)
  }
})

test('demo queue — has both urgent and routine items', () => {
  const urgent  = demoQueue.filter(q => q.isAttackFlagged || q.trustSignal.level === 'untrusted')
  const routine = demoQueue.filter(q => !q.isAttackFlagged && q.trustSignal.level !== 'untrusted')
  assert.ok(urgent.length > 0,  'need at least one urgent item')
  assert.ok(routine.length > 0, 'need at least one routine item')
})

// ─── KV key uniqueness ────────────────────────────────────────────────────────

const KV_KEYS = [
  'presence',
  'queue',
  'handoff',
  'surge_history',
  'settings',
  'reason_stats:Spam',
  'reason_stats:Harassment',
]

test('KV keys — no duplicate prefixes', () => {
  const prefixes = KV_KEYS.map(k => k.split(':')[0])
  const unique = new Set(prefixes)
  // Only check that keys that share a prefix are intentional (reason_stats:*)
  for (const key of KV_KEYS) {
    if (key.includes(':')) {
      const prefix = key.split(':')[0]
      assert.equal(prefix, 'reason_stats', `unexpected namespaced key: ${key}`)
    }
  }
  assert.ok(unique.size >= 5, 'expect at least 5 distinct key namespaces')
})

// ─── queue: addToQueue logic ──────────────────────────────────────────────────

// Inline pure version of addToQueue (no KV / Devvit deps)
function addToQueue(queue, postId, title, { reason, authorName, source = 'report', commentId, commentBody } = {}) {
  const q = [...queue]
  const idx = commentId
    ? q.findIndex(e => e.commentId === commentId)
    : q.findIndex(e => e.postId === postId && !e.commentId)
  if (idx >= 0) {
    if (source === 'report' || source === 'comment') q[idx] = { ...q[idx], reportCount: q[idx].reportCount + 1 }
    if (authorName && !q[idx].authorName) q[idx] = { ...q[idx], authorName }
  } else {
    q.unshift({ postId, title, addedAt: Date.now(), reportCount: 1, reason, authorName, source, commentId, commentBody })
  }
  return q
}

// Inline pure version of removeFromQueue
function removeFromQueue(queue, id) {
  return id.startsWith('t1_')
    ? queue.filter(e => e.commentId !== id)
    : queue.filter(e => e.postId !== id)
}

test('addToQueue — new post entry added', () => {
  const q = addToQueue([], 't3_abc', 'Some post', { source: 'report' })
  assert.equal(q.length, 1)
  assert.equal(q[0].postId, 't3_abc')
  assert.equal(q[0].source, 'report')
})

test('addToQueue — duplicate post increments reportCount', () => {
  let q = addToQueue([], 't3_abc', 'Some post', { source: 'report' })
  q = addToQueue(q, 't3_abc', 'Some post', { source: 'report' })
  assert.equal(q.length, 1)
  assert.equal(q[0].reportCount, 2)
})

test('addToQueue — new comment entry added alongside post entry', () => {
  let q = addToQueue([], 't3_abc', 'Some post', { source: 'report' })
  q = addToQueue(q, 't3_abc', '💬 Some post', { source: 'comment', commentId: 't1_xyz', commentBody: 'bad comment' })
  assert.equal(q.length, 2)
  assert.ok(q.some(e => e.commentId === 't1_xyz'))
  assert.ok(q.some(e => !e.commentId))
})

test('addToQueue — comment entry stores commentBody', () => {
  const q = addToQueue([], 't3_abc', '💬 post', { source: 'comment', commentId: 't1_xyz', commentBody: 'spam content' })
  assert.equal(q[0].commentBody, 'spam content')
})

test('addToQueue — duplicate comment increments reportCount (not a new entry)', () => {
  let q = addToQueue([], 't3_abc', '💬 post', { source: 'comment', commentId: 't1_xyz' })
  q = addToQueue(q, 't3_abc', '💬 post', { source: 'comment', commentId: 't1_xyz' })
  assert.equal(q.length, 1)
  assert.equal(q[0].reportCount, 2)
})

test('addToQueue — different commentIds on same post are separate entries', () => {
  let q = addToQueue([], 't3_abc', '💬 post', { source: 'comment', commentId: 't1_aaa' })
  q = addToQueue(q, 't3_abc', '💬 post', { source: 'comment', commentId: 't1_bbb' })
  assert.equal(q.length, 2)
})

test('addToQueue — comment title uses 💬 prefix', () => {
  const postId = 't3_abc'
  const title = 'My post'
  const displayTitle = `💬 ${title}`
  const q = addToQueue([], postId, displayTitle, { source: 'comment', commentId: 't1_xyz' })
  assert.ok(q[0].title.startsWith('💬'))
})

// ─── queue: removeFromQueue logic ────────────────────────────────────────────

const mixedQueue = [
  { postId: 't3_post1', commentId: undefined,   reportCount: 3 },
  { postId: 't3_post1', commentId: 't1_cmnt1',  reportCount: 1 },
  { postId: 't3_post1', commentId: 't1_cmnt2',  reportCount: 2 },
  { postId: 't3_post2', commentId: undefined,   reportCount: 5 },
  { postId: 't3_post2', commentId: 't1_cmnt3',  reportCount: 1 },
]

test('removeFromQueue — t1_ removes only that comment entry', () => {
  const result = removeFromQueue(mixedQueue, 't1_cmnt1')
  assert.equal(result.length, 4)
  assert.ok(!result.some(e => e.commentId === 't1_cmnt1'))
  assert.ok(result.some(e => e.commentId === 't1_cmnt2'))
})

test('removeFromQueue — t1_ does not remove the parent post entry', () => {
  const result = removeFromQueue(mixedQueue, 't1_cmnt1')
  assert.ok(result.some(e => e.postId === 't3_post1' && !e.commentId))
})

test('removeFromQueue — t3_ removes post entry AND all its comment entries', () => {
  const result = removeFromQueue(mixedQueue, 't3_post1')
  assert.equal(result.length, 2)
  assert.ok(!result.some(e => e.postId === 't3_post1'))
})

test('removeFromQueue — t3_ leaves unrelated post untouched', () => {
  const result = removeFromQueue(mixedQueue, 't3_post1')
  assert.ok(result.some(e => e.postId === 't3_post2' && !e.commentId))
  assert.ok(result.some(e => e.commentId === 't1_cmnt3'))
})

test('removeFromQueue — removing non-existent id returns same queue', () => {
  const result = removeFromQueue(mixedQueue, 't1_ghost')
  assert.equal(result.length, mixedQueue.length)
})

test('removeFromQueue — t3_ on post with no comment entries works', () => {
  const q = [{ postId: 't3_solo', commentId: undefined, reportCount: 2 }]
  const result = removeFromQueue(q, 't3_solo')
  assert.equal(result.length, 0)
})

// ─── Results ─────────────────────────────────────────────────────────────────

const summary = [
  '',
  '═'.repeat(50),
  `  ${passed} passed  |  ${failed} failed  |  ${passed + failed} total`,
  '═'.repeat(50),
  '',
  ...results,
  '',
].join('\n')

console.log(summary)

const output = [
  `# ModOps Test Results`,
  `Run: ${new Date().toISOString()}`,
  '',
  `## Summary`,
  `- **Passed:** ${passed}`,
  `- **Failed:** ${failed}`,
  `- **Total:** ${passed + failed}`,
  '',
  '## Results',
  '',
  ...results,
  '',
].join('\n')

writeFileSync('tests/TEST_RESULTS.md', output)
console.log('Results written to tests/TEST_RESULTS.md')

if (failed > 0) process.exit(1)
