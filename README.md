# ModOps

Real-time operations for Reddit mod teams.

---

## What It Does

ModOps gives your mod team a coordination layer built directly into the mod queue. No external tools. No setup required.

### Live Coordination
See which moderators are active and what each person is currently reviewing. Queue items lock automatically while they are being reviewed — two mods will never work on the same report at the same time. When you come back online, a shift handoff summary tells you exactly what changed while you were away.

### Reporter Trust
Every reporter in your community builds a trust history based on whether their reports lead to mod action. Reports from accounts with poor accuracy are automatically deprioritized in the queue. If multiple low-trust accounts flood a single post with reports in a short window, ModOps flags it as a possible coordinated attack so your team can review it together.

### Queue Awareness
ModOps learns your subreddit's activity patterns over time. When a surge is coming, your team gets advance warning so you can plan coverage — not scramble after the fact. A live queue pressure indicator shows how busy things are right now.

---

## Install

1. Find **ModOps** in the Reddit App Directory
2. Click **Install** on your subreddit
3. Open it from **Mod Tools → ModOps**

No configuration required. Works immediately after install.

---

## Settings (Optional)

All settings have smart defaults. Mods can optionally adjust:

- **Trust signal thresholds** — what actioned-report percentage earns a green or red badge
- **Surge alerts** — toggle on or off, adjust how far in advance you want warnings
- **Demo mode** — shows example data to preview the interface before your queue populates

---

## Privacy & Data

All data is stored in Reddit's own infrastructure via the Devvit KV Store. Nothing leaves Reddit's platform. No external servers, no third-party data sharing.

---

## How the Queue Locking Works

When a mod opens a report to review it, ModOps places a temporary lock on that item. Other mods see it marked as "In Review by u/username" and skip to the next item. If the reviewing mod walks away without taking action, the lock automatically expires after 5 minutes and the item becomes available again.

---

## Reporter Trust Signals

| Badge | Meaning |
|---|---|
| 🟢 Trusted | This reporter's reports are usually actioned |
| 🟡 Neutral | Mixed history or not enough data yet |
| 🔴 Low trust | This reporter's reports are rarely actioned |

Badges only appear after 5 or more reports — new reporters always show as neutral until there is enough history to score them fairly.

Mods can manually mark any reporter as trusted from the reporter history panel, regardless of their score.
