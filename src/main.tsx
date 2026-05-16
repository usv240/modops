import { Devvit } from '@devvit/public-api'
import { Dashboard } from './ui/pages/Dashboard.js'
import { onModAction }   from './triggers/onModAction.js'
import { onReportFiled } from './triggers/onReportFiled.js'
import { runHourlyJobs } from './triggers/scheduled.js'

// ─── Permissions ─────────────────────────────────────────────────────────────

Devvit.configure({
  redditAPI: true,
  kvStore:   true,
  realtime:  true,
})

// ─── Custom Post Type (single — Devvit renders only one per app) ─────────────

Devvit.addCustomPostType({
  name:   'ModOps Dashboard',
  height: 'tall',
  render: Dashboard,
})

// ─── Mod Menu Entry ───────────────────────────────────────────────────────────

Devvit.addMenuItem({
  label:       'Open ModOps',
  location:    'subreddit',
  forUserType: 'moderator',
  onPress: async (_event, context) => {
    const subreddit = await context.reddit.getCurrentSubreddit()
    await context.reddit.submitPost({
      subredditName: subreddit.name,
      title:         'ModOps Dashboard',
      preview: (
        <vstack alignment="middle center" grow>
          <text size="xlarge" weight="bold">ModOps</text>
          <text size="small" color="neutral-content-weak">Loading dashboard...</text>
        </vstack>
      ),
    })
    context.ui.showToast('ModOps dashboard created!')
  },
})

// ─── Triggers ────────────────────────────────────────────────────────────────

// eslint-disable-next-line @typescript-eslint/no-explicit-any
Devvit.addTrigger({ event: 'ModAction',   onEvent: onModAction   as any })
// eslint-disable-next-line @typescript-eslint/no-explicit-any
Devvit.addTrigger({ event: 'PostReport',  onEvent: onReportFiled as any })

// ─── Scheduled Jobs ───────────────────────────────────────────────────────────

Devvit.addSchedulerJob({
  name:  'hourly',
  onRun: runHourlyJobs,
})

Devvit.addTrigger({
  event: 'AppInstall',
  onEvent: async (_event, context) => {
    await context.scheduler.runJob({
      name: 'hourly',
      cron: '0 * * * *',
    })
  },
})

export default Devvit
