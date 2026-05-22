import { Hono } from 'hono'
import { reddit, context } from '@devvit/web/server'
import { kvStore }         from '../kv.js'

export const menu = new Hono()

const DASHBOARD_POST_KEY = 'app:dashboard_post'

menu.post('/open', async (c) => {
  const subredditName = context.subredditName ?? ''

  const existingId = await kvStore.get(DASHBOARD_POST_KEY) as string | undefined
  if (existingId) {
    try {
      const post = await reddit.getPostById(existingId as any)
      if (post && !(post as any).isRemoved?.()) {
        return c.json({ navigateTo: `https://www.reddit.com/${(post as any).permalink}` })
      }
    } catch {}
  }

  const post = await (reddit as any).submitCustomPost({ subredditName, title: 'ModOps Dashboard' })
  await kvStore.put(DASHBOARD_POST_KEY, post.id)

  // Lock post (no comments) + distinguish as mod post + mark spoiler so it's collapsed in feed
  try { await (reddit as any).lockPost(post.id) } catch {}
  try { await (reddit as any).distinguish({ postId: post.id, how: 'moderator' }) } catch {}
  try { await (reddit as any).markSpoiler(post.id) } catch {}

  return c.json({ navigateTo: `https://www.reddit.com/${post.permalink}` })
})
