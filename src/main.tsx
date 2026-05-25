import { Devvit } from '@devvit/public-api'
import { Dashboard } from './ui/pages/Dashboard.js'
import { onModAction }             from './triggers/onModAction.js'
import { onReportFiled }           from './triggers/onReportFiled.js'
import { onCommentReportFiled }    from './triggers/onCommentReportFiled.js'
import { runHourlyJobs } from './triggers/scheduled.js'
import { bootstrapFromModLog } from './modules/bootstrap/modlog.js'
import { keys } from './store/keys.js'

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
    // Singleton pattern — reuse existing dashboard post if it still exists
    const existingId = await context.kvStore.get(keys.dashboardPostId())
    if (existingId) {
      try {
        const post = await context.reddit.getPostById(existingId as string)
        if (post && !post.isRemoved()) {
          context.ui.navigateTo(post)
          return
        }
      } catch {
        // Post was deleted — fall through to create a new one
      }
    }

    const subreddit = await context.reddit.getCurrentSubreddit()
    const post = await context.reddit.submitPost({
      subredditName: subreddit.name,
      title:         'ModOps Dashboard',
      preview: (
        <vstack alignment="middle center" grow>
          <text size="xlarge" weight="bold">ModOps</text>
          <text size="small" color="neutral-content-weak">Loading dashboard...</text>
        </vstack>
      ),
    })
    await context.kvStore.put(keys.dashboardPostId(), post.id)
    context.ui.navigateTo(post)
  },
})

// ─── Triggers ────────────────────────────────────────────────────────────────

// eslint-disable-next-line @typescript-eslint/no-explicit-any
Devvit.addTrigger({ event: 'ModAction',       onEvent: onModAction          as any })
// eslint-disable-next-line @typescript-eslint/no-explicit-any
Devvit.addTrigger({ event: 'PostReport',      onEvent: onReportFiled        as any })
// eslint-disable-next-line @typescript-eslint/no-explicit-any
Devvit.addTrigger({ event: 'CommentReport',   onEvent: onCommentReportFiled as any })

// ─── Scheduled Jobs ───────────────────────────────────────────────────────────

Devvit.addSchedulerJob({
  name:  'hourly',
  onRun: runHourlyJobs,
})

Devvit.addTrigger({
  event: 'AppInstall',
  onEvent: async (_event, context) => {
    // Start the recurring hourly job
    await context.scheduler.runJob({ name: 'hourly', cron: '0 * * * *' })

    // Seed historical data from the mod log so features work immediately
    const sub = await context.reddit.getCurrentSubreddit()
    await bootstrapFromModLog(context.reddit, context.kvStore, sub.name)
  },
})

// Re-bootstrap on upgrade in case the subreddit has grown since install
Devvit.addTrigger({
  event: 'AppUpgrade',
  onEvent: async (_event, context) => {
    const sub = await context.reddit.getCurrentSubreddit()
    await bootstrapFromModLog(context.reddit, context.kvStore, sub.name)
  },
})

export default Devvit
