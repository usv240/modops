import { getQueue, addToQueue } from '../../store/queue.js'
import { readJson }            from '../../store/helpers.js'
import { keys }                from '../../store/keys.js'
import type { AppSettings }    from '../../types.js'

// Scan the subreddit's newest posts and flag likely rule violations
// before any user reports them. Adds AI-sourced entries to the queue.
export async function proactiveScan(reddit: any, kv: any, subredditName: string): Promise<number> {
  const settings = await readJson<AppSettings>(kv, keys.settings())
  const apiKey   = settings?.openaiApiKey ?? ''
  if (!apiKey) return 0

  // Fetch subreddit rules for the AI prompt
  let rulesText = ''
  try {
    const rulesData = await reddit.getSubredditRules({ subredditName })
    const list = Array.isArray(rulesData) ? rulesData : (rulesData?.rules ?? [])
    rulesText = list.slice(0, 8).map((r: any, i: number) => {
      const name = r.shortName ?? r.name ?? `Rule ${i + 1}`
      const desc = (r.description ?? r.descriptionHtml ?? '').replace(/<[^>]+>/g, '').slice(0, 120)
      return `${name}${desc ? ': ' + desc : ''}`
    }).join('\n')
  } catch {}

  if (!rulesText) rulesText = 'No spam. No harassment. No self-promotion. Stay on topic.'

  // Get posts from the last 2 hours that aren't already in queue
  let posts: any[] = []
  try {
    const listing = reddit.getNewPosts({ subredditName, limit: 25 })
    const cutoff  = Date.now() - 2 * 3_600_000
    for await (const p of listing) {
      const created = p.createdAt?.getTime?.() ?? 0
      if (created > cutoff) posts.push(p)
      if (posts.length >= 25) break
    }
  } catch (e) { console.log('[AI scan] getNewPosts error', String(e)); return 0 }

  console.log('[AI scan] fetched', posts.length, 'recent posts')
  if (!posts.length) return 0

  // Skip posts already in the queue, and skip the ModOps dashboard post itself
  const queue      = await getQueue(kv)
  const dashPostId = (await readJson<string>(kv, 'app:dashboard_post' as any))?.replace(/^t3_/, '') ?? ''
  const existingIds = new Set(queue.flatMap(e => [e.postId, e.postId.replace('t3_', ''), `t3_${e.postId.replace('t3_', '')}`]))
  const newPosts   = posts.filter((p: any) => {
    const id = String(p.id ?? '').replace('t3_', '')
    if (!id) return false
    if (dashPostId && id === dashPostId) return false
    if ((p.title ?? '') === 'ModOps Dashboard') return false
    return !existingIds.has(id) && !existingIds.has(`t3_${id}`)
  })

  if (!newPosts.length) return 0

  // Check up to 6 posts per scan — balances freshness vs API cost
  const { checkPostForViolations } = await import('./openai.js')
  let flagged = 0
  console.log('[AI scan] checking', newPosts.slice(0, 6).length, 'new posts in', subredditName)

  for (const post of newPosts.slice(0, 6)) {
    try {
      const title  = String(post.title ?? '')
      const body   = String(post.body ?? post.selftext ?? '')
      const author = post.author?.name ?? post.authorName ?? ''
      const created = post.author?.createdAt?.getTime?.() ?? post.authorCreatedAt?.getTime?.() ?? Date.now()
      const ageDays = Math.floor((Date.now() - created) / 86_400_000)

      const result = await checkPostForViolations(title, body, ageDays, rulesText, apiKey)
      console.log('[AI scan]', title.slice(0, 50), '→', result ? `${result.confidence}% ${result.rule}` : 'no violation')
      if (result && result.confidence >= 72) {
        const postId = String(post.id ?? '').startsWith('t3_') ? post.id : `t3_${post.id}`
        console.log('[AI scan] FLAGGED', postId, title.slice(0, 40))
        await addToQueue(kv, postId, title, result.rule, author, 'ai', result.rule, result.confidence)
        flagged++
      }
    } catch (e) { console.log('[AI scan] error on post', String(e)) }
  }

  return flagged
}
