# ModOps

**Real-time operations dashboard for Reddit mod teams.**

ModOps replaces the fragmented, browser-extension-dependent workflow most mod teams rely on today with a single always-on command center — built natively on Devvit, running entirely inside Reddit.

---

## Features

### Live Team Coordination
- See which mods are online and what each person is currently reviewing
- Queue items **lock automatically** while being reviewed — two mods never work the same report simultaneously
- **Shift handoff log** — when you come back online, see exactly what changed while you were away (last 50 actions, with who took them)

### Intelligent Queue
- **Flood detection** — 8+ reports on a single post in 10 minutes flags a coordinated attack, sorts it to the top, and alerts the team in real time
- **Reporter trust scoring** — every reporter builds a history. Reports from accounts whose reports rarely lead to action are deprioritized automatically
- **Priority sorting** — attack-flagged items → low-trust reporters → everything else
- Lock owner shown inline ("Locked by u/Morrigan_404")

### Surge Prediction
- Learns your subreddit's activity patterns from historical mod log data
- Warns your team up to 6 hours before a predicted high-volume period
- Identifies recurring peak traffic windows (days/times that are historically understaffed)
- Confidence grows over time as data accumulates — full accuracy after ~8 weeks

### Modmail Quick View
- Top 3 unread conversations with NEW badges, shown directly in the Intel tab
- Unread count in the stats bar at all times

### AutoMod Template Library
- 10 pre-built AutoModerator rule templates (anti-spam, domain allowlist, karma minimum, no all-caps, and more)
- One-click install appends directly to your subreddit's AutoModerator wiki page

### Toolbox Replacement (native, no extension required)
- **Removal reasons** — 9 built-in reasons with automatic DM to the author and optional permanent ban
- **Usernotes** — shared across the mod team, color-coded by type (warning, spam, abusive, helpful, info), capped at 50 per user

### Demo Mode
- Full realistic dataset included — evaluate the interface before your queue populates
- Toggle between demo and live data from Settings at any time

---

## Installation

1. Find **ModOps** in the [Reddit App Directory](https://developers.reddit.com/apps/mod-queue)
2. Click **Install** on your subreddit
3. Open from **Mod Tools → ModOps**

No configuration required. Works immediately after install. The mod log bootstrap seeds activity data from your subreddit's last 500 mod actions so surge prediction starts working right away.

---

## Settings

| Setting | Default | Description |
|---|---|---|
| Timezone | UTC | Adjusts surge prediction display times |
| Surge alerts | On | Toggle advance warnings on/off |
| Data mode | Live | Switch to Demo to preview without real data |

---

## Tech Stack

- **[Devvit](https://developers.reddit.com/docs)** — Reddit's developer platform
- **TypeScript** — strict mode, all types centralized
- **Devvit KV Store** — all data stored in Reddit's own infrastructure
- **Devvit Realtime** — live updates pushed to all open dashboards
- **Devvit Scheduler** — hourly surge prediction and data maintenance jobs
- **Devvit Triggers** — PostReport, ModAction, AppInstall event handlers

No external servers. No third-party data sharing. Everything runs inside Reddit's platform.

---

## Architecture

```
src/
  modules/
    integrity/     # Reporter trust scoring, flood detection
    modsync/       # Presence, locks, handoff log
    surge/         # Activity recording, prediction, alerts
    modmail/       # Modmail reader
    automod/       # AutoMod template library
    usernotes/     # Per-user note storage
    removal/       # Removal reasons
    bootstrap/     # Mod log seeding on install
  store/           # KV store key registry + helpers
  triggers/        # PostReport, ModAction, Scheduled job handlers
  ui/
    pages/         # Dashboard component (Devvit Blocks)
    demo/          # Demo data seed
  types.ts         # All shared types
  config.ts        # Thresholds and tunable constants
webroot/
  index.html       # Webview shell + CSS
  app.js           # Webview JavaScript (CSP-compliant, no inline scripts)
tests/
  run.mjs          # 68 unit tests
  e2e.mjs          # 72 E2E tests with MockKVStore
```

---

## Key Numbers

| Metric | Value |
|---|---|
| KV ops per report filed | 6 |
| KV ops per dashboard load | ~62 |
| Surge detection lookahead | 6 hours |
| Lock TTL | 5 minutes |
| Flood threshold | 8 reports / 10 minutes |
| Removal reasons | 9 |
| AutoMod templates | 10 |
| Usernote types | 5 |
| Handoff log depth | 50 entries |
| Mod log bootstrap depth | 500 actions |
| Tests | 140 (68 unit + 72 E2E), all passing |

---

## Known Platform Limitations

| Issue | Workaround |
|---|---|
| External navigation from webview | Link overlay with Copy URL button |
| `context.ui.navigateTo` unavailable in async callbacks | Form-based navigation via submit handler |
| `URL.canParse` missing in browser-lite worker | Runtime polyfill applied before navigateTo |
| `setTimeout` unavailable server-side | Removed from all trigger/scheduler code |

These are Devvit platform constraints, not bugs in ModOps.

---

## Privacy & Data

All data is stored in Reddit's own infrastructure via the Devvit KV Store. Nothing leaves Reddit's platform.

---

## License

MIT
