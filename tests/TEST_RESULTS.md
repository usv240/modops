# ModOps Test Results
Run: 2026-05-24T22:46:21.918Z

## Summary
- **Passed:** 81
- **Failed:** 0
- **Total:** 81

## Results

✅ PASS  timeAgoLabel — just now
✅ PASS  timeAgoLabel — minutes ago
✅ PASS  timeAgoLabel — 1 hour ago
✅ PASS  timeAgoLabel — days ago
✅ PASS  hourLabel — no offset (8 = 8AM)
✅ PASS  hourLabel — UTC-5 offset (13 UTC = 8AM EST)
✅ PASS  hourLabel — timezone wrap (1 UTC, UTC+23 = midnight)
✅ PASS  plural — singular
✅ PASS  plural — plural
✅ PASS  truncateTitle — short (no truncation)
✅ PASS  truncateTitle — long (adds ellipsis)
✅ PASS  formatPercent — 0.75 → 75%
✅ PASS  formatPercent — 0.091 → 9%
✅ PASS  confidenceLabel — high
✅ PASS  confidenceLabel — moderate
✅ PASS  confidenceLabel — low
✅ PASS  safeDivide — normal
✅ PASS  safeDivide — zero denominator returns fallback
✅ PASS  safeDivide — zero denominator default fallback
✅ PASS  rollingAverage — first data point
✅ PASS  rollingAverage — accumulates correctly
✅ PASS  reasonSignalLevel — high signal (≥70%)
✅ PASS  reasonSignalLevel — low signal (<40%)
✅ PASS  reasonSignalLevel — mixed (40-70%)
✅ PASS  reasonSignalLevel — boundary 0.7 = trusted
✅ PASS  reasonSignalLevel — boundary 0.4 = neutral
✅ PASS  reasonLabel — not enough data
✅ PASS  reasonLabel — high signal
✅ PASS  reasonLabel — low signal
✅ PASS  prioritySort — attack-flagged first
✅ PASS  prioritySort — untrusted before neutral
✅ PASS  prioritySort — neutral before trusted
✅ PASS  prioritySort — does not mutate original
✅ PASS  mapActionType — removelink → removed
✅ PASS  mapActionType — approvelink → approved
✅ PASS  mapActionType — ignorereports → ignored
✅ PASS  mapActionType — lock → ignored (not dropped)
✅ PASS  mapActionType — sticky → ignored (not dropped)
✅ PASS  mapActionType — unknown → null
✅ PASS  mapActionType — banuser → removed
✅ PASS  config — greenThreshold > redThreshold
✅ PASS  config — minReportsToScore is positive integer
✅ PASS  config — surgeRatioThreshold > 1.0
✅ PASS  config — lock ttlMs > warningMs
✅ PASS  config — staleThreshold > activeThreshold
✅ PASS  config — coordinatedMinReporters is positive
✅ PASS  config — coordinatedMaxTrustScore in [0,1]
✅ PASS  demo post_001 — level matches score
✅ PASS  demo post_001 — score in [0,1]
✅ PASS  demo post_001 — reportCount positive
✅ PASS  demo post_002 — level matches score
✅ PASS  demo post_002 — score in [0,1]
✅ PASS  demo post_002 — reportCount positive
✅ PASS  demo post_003 — level matches score
✅ PASS  demo post_003 — score in [0,1]
✅ PASS  demo post_003 — reportCount positive
✅ PASS  demo post_004 — level matches score
✅ PASS  demo post_004 — score in [0,1]
✅ PASS  demo post_004 — reportCount positive
✅ PASS  demo post_005 — level matches score
✅ PASS  demo post_005 — score in [0,1]
✅ PASS  demo post_005 — reportCount positive
✅ PASS  demo post_006 — level matches score
✅ PASS  demo post_006 — score in [0,1]
✅ PASS  demo post_006 — reportCount positive
✅ PASS  demo queue — attack-flagged items have untrusted or flood signal
✅ PASS  demo queue — has both urgent and routine items
✅ PASS  KV keys — no duplicate prefixes
✅ PASS  addToQueue — new post entry added
✅ PASS  addToQueue — duplicate post increments reportCount
✅ PASS  addToQueue — new comment entry added alongside post entry
✅ PASS  addToQueue — comment entry stores commentBody
✅ PASS  addToQueue — duplicate comment increments reportCount (not a new entry)
✅ PASS  addToQueue — different commentIds on same post are separate entries
✅ PASS  addToQueue — comment title uses 💬 prefix
✅ PASS  removeFromQueue — t1_ removes only that comment entry
✅ PASS  removeFromQueue — t1_ does not remove the parent post entry
✅ PASS  removeFromQueue — t3_ removes post entry AND all its comment entries
✅ PASS  removeFromQueue — t3_ leaves unrelated post untouched
✅ PASS  removeFromQueue — removing non-existent id returns same queue
✅ PASS  removeFromQueue — t3_ on post with no comment entries works
