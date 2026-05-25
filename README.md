# ModOps

**Real-time operations dashboard for Reddit mod teams.**

ModOps gives your whole mod team one shared view — built directly into Reddit, no browser extensions, no third-party tools. Just install and open.

Most mod teams work out of a shared queue with no coordination. Two mods review the same report. Things slip through during shift changes. Nobody knows who else is online. ModOps fixes that.

## What it does

**One queue for everything**
Post reports, comment reports, and AI-flagged content all show up in the same place, handled the same way.

**Item locking**
The moment a mod opens something, it locks for 5 minutes. Nobody else can act on it at the same time. No more stepping on each other.

**Flood detection**
If 8+ reports come in on the same post within 10 minutes, ModOps flags it as a coordinated attack, moves it to the top, and alerts the whole team.

**Reporter trust scoring**
Every reporter builds a track record over time. Reports from accounts that rarely lead to actual removals get deprioritized automatically.

**Removal messages**
When a mod removes a post, the author gets a DM explaining why. Optional ban included. No more writing the same message over and over.

**Usernotes**
Leave notes on users that the whole team can see. Color-coded by type: warning, spam, abusive, helpful, info.

**Shift handoff log**
Shows the last 50 actions taken, by which mod. When you come back online, you know exactly what happened before you arrived.

**Live mod presence**
See who's online right now and what each person is currently reviewing.

**Surge prediction**
Based on your subreddit's mod log history, ModOps predicts busy periods up to 6 hours ahead so your team isn't caught off guard.

**Coverage gap analysis**
Identifies recurring time slots where your subreddit gets busy but nobody's around. Helps you schedule coverage proactively.

**Modmail preview**
Top 3 unread threads shown directly in the dashboard. No need to leave to check your inbox.

**AutoMod templates**
10 ready-to-use AutoModerator rules (spam filters, karma gates, keyword blocks). One click adds them to your subreddit's wiki.

**Instant history on install**
On install, ModOps pulls up to 500 recent mod actions from your mod log so the dashboard isn't starting from zero.

**Demo mode**
Explore the full dashboard with realistic sample data before your queue populates. Toggle between demo and live from Settings.

**AI assistance (optional)**
If you add an API key in Settings, ModOps can scan new posts every 15 minutes for rule violations, show a suggested action on each queue card, write a shift summary when a mod logs in, and draft modmail replies. The app works completely without this.

## Installation

1. Find ModOps in the [Reddit App Directory](https://developers.reddit.com/apps/mod-queue)
2. Click Install on your subreddit
3. Open from Mod Tools → ModOps

No configuration required. Works immediately after install.

## Settings

| Setting | Default | Description |
|---|---|---|
| Timezone | UTC | Adjusts surge prediction display times |
| Surge alerts | On | Toggle advance warnings on/off |
| Data mode | Live | Switch to Demo to preview without real data |

## Tech Stack

- **Devvit Web**: Reddit's developer platform
- **TypeScript**: strict mode, all types centralized
- **Hono**: HTTP server framework running inside Devvit
- **Devvit KV Store**: all data stored in Reddit's own infrastructure
- **Devvit Scheduler**: hourly surge prediction and maintenance jobs
- **Devvit Triggers**: PostReport, CommentReport, ModAction, AppInstall

No external servers. No third-party data sharing. Everything runs inside Reddit's platform.

## Architecture

```
src/
  client/
    splash.html    # Inline post view — stats card + launch button
    game.html      # Expanded dashboard shell
    app.js         # Dashboard UI (CSP-compliant, no inline handlers)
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
    ai/            # AI integration
  store/           # KV store key registry + helpers
  ui/
    demo/          # Demo data seed
  types.ts         # All shared types
  config.ts        # Thresholds and tunable constants
tests/
  run.mjs          # 68 unit tests
  e2e.mjs          # 72 E2E tests with MockKVStore
```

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

## Known Platform Limitations

| Issue | Workaround |
|---|---|
| Dashboard post visible to non-mods | Server-side mod gate: `/api/init` returns `{ isMod: false }` for non-mods; dashboard shows a locked screen |
| setTimeout unavailable server-side | All async work done in triggers and scheduler jobs |
| Reporter identity not in PostReport/CommentReport payloads | Trust scoring reads `event.reporter?.name` from ModAction events instead. If the field is empty, that report is skipped and trust scores stay neutral — degrades gracefully |

These are Devvit platform constraints, not bugs in ModOps.

## Privacy & Data

All data is stored in Reddit's own infrastructure via the Devvit KV Store. Nothing leaves Reddit's platform.

## License

MIT
