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

### AI Assistance (requires OpenAI API key in Settings)
- **Proactive scanning** — scans new posts every 15 minutes against subreddit rules, flags potential violations before users report them
- **AI Suggestion** — each queue card shows a suggested action with confidence score and reasoning
- **Shift briefing** — one-tap AI summary of recent mod activity for team handoffs
- **Modmail drafts** — one-click AI-generated reply drafts for modmail threads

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

- **[Devvit Web](https://developers.reddit.com/docs)** — Reddit's developer platform (Devvit Web tier)
- **TypeScript** — strict mode, all types centralized
- **Hono** — lightweight HTTP server framework running inside Devvit's Node.js server
- **Devvit KV Store** — all data stored in Reddit's own infrastructure
- **Devvit Scheduler** — hourly surge prediction and data maintenance jobs (`cron: "0 * * * *"`)
- **Devvit Triggers** — PostReport, ModAction, AppInstall event handlers

No external servers. No third-party data sharing. Everything runs inside Reddit's platform.

---

## Architecture

```
src/
  client/
    splash.html    # Inline post view — stats card + launch button
    game.html      # Expanded dashboard shell
    app.js         # Dashboard application (CSP-compliant, no inline handlers)
  server/
    index.ts       # Hono server entry point
    kv.ts          # KV store adapter
    routes/
      api.ts       # REST API — all endpoints protected by requireMod middleware
      menu.ts      # Mod menu handler (Open ModOps)
      triggers.ts  # Event trigger handlers + hourly scheduler endpoint
    jobs/
      hourly.ts    # Surge prediction, lock cleanup, coverage gap analysis
  modules/
    integrity/     # Reporter trust scoring, flood detection
    modsync/       # Presence, locks, handoff log
    surge/         # Activity recording, prediction, alerts
    modmail/       # Modmail reader
    automod/       # AutoMod template library
    usernotes/     # Per-user note storage
    removal/       # Removal reasons
    bootstrap/     # Mod log seeding on install
    ai/            # AI integration — action suggestions, shift briefing, modmail drafts
    network/       # Cross-subreddit anonymized stats
  store/           # KV store key registry + helpers
  ui/
    demo/          # Demo data seed
  types.ts         # All shared types
  config.ts        # Thresholds and tunable constants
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
| Dashboard post visible to non-mods (no native mod-only post visibility) | Server-side mod gate: `/api/init` returns `{ isMod: false }` for non-mods; both splash and game show a locked screen |
| `setTimeout` unavailable server-side | All async work done in triggers and scheduler jobs; no timers in server code |

These are Devvit platform constraints, not bugs in ModOps.

---

## Privacy & Data

All data is stored in Reddit's own infrastructure via the Devvit KV Store. Nothing leaves Reddit's platform.

---

## License

MIT
