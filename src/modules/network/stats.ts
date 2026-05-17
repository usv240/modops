import type { RedditAPIClient } from '@devvit/public-api'
import type { NetworkStats } from '../../types.js'

// Hub subreddit where all ModOps installations write anonymized aggregate stats.
// The mod-queue app account is a mod here, so it can read/write the wiki page.
const HUB_SUB  = 'mod_queue_dev'
const WIKI_PAGE = 'modops-network-stats'

// Each installation writes one line to the wiki in CSV format:
// subredditId_hash, collisionRate, avgQueueSize, memberTier (small/large), timestamp
// We hash the subreddit ID so no subreddit is identifiable.

function hashSub(subredditId: string): string {
  let h = 0
  for (let i = 0; i < subredditId.length; i++) {
    h = Math.imul(31, h) + subredditId.charCodeAt(i) | 0
  }
  return Math.abs(h).toString(36)
}

export async function publishNetworkStats(
  reddit: RedditAPIClient,
  subredditId: string,
  collisionRate: number,   // 0.0 – 1.0
  avgQueueSize: number,
  memberCount: number
): Promise<void> {
  try {
    const tier      = memberCount > 100_000 ? 'large' : 'small'
    const hash      = hashSub(subredditId)
    const timestamp = Date.now()
    const line      = `${hash},${collisionRate.toFixed(3)},${avgQueueSize},${tier},${timestamp}`

    // Read current wiki content, remove any existing entry for this subreddit, append new one
    let content = ''
    try {
      const wiki = await (reddit as any).getWikiPage(HUB_SUB, WIKI_PAGE)
      content = String(wiki?.content ?? '')
    } catch { /* wiki page doesn't exist yet — will be created */ }

    const lines = content.split('\n').filter(l => l.trim() && !l.startsWith(hash))
    lines.push(line)

    // Keep only the last 500 entries to avoid bloat
    const trimmed = lines.slice(-500).join('\n')
    await (reddit as any).updateWikiPage({
      subredditName: HUB_SUB,
      page:          WIKI_PAGE,
      content:       trimmed,
      reason:        'ModOps network stats update',
    })
  } catch { /* non-fatal — network stats are optional */ }
}

export async function readNetworkStats(reddit: RedditAPIClient): Promise<NetworkStats | null> {
  try {
    const wiki    = await (reddit as any).getWikiPage(HUB_SUB, WIKI_PAGE)
    const content = String(wiki?.content ?? '')
    if (!content.trim()) return null

    const cutoff = Date.now() - 7 * 24 * 60 * 60 * 1000  // only last 7 days
    const rows   = content.split('\n')
      .map(l => l.split(','))
      .filter(r => r.length === 5 && Number(r[4]) > cutoff)

    if (rows.length < 3) return null  // not enough data to be meaningful

    const small  = rows.filter(r => r[3] === 'small')
    const large  = rows.filter(r => r[3] === 'large')
    const avgOf  = (arr: string[][], idx: number) =>
      arr.length ? arr.reduce((s, r) => s + Number(r[idx]), 0) / arr.length : 0

    return {
      subredditCount:    rows.length,
      avgCollisionRate:  avgOf(rows, 1),
      avgQueueSizeSmall: avgOf(small, 2),
      avgQueueSizeLarge: avgOf(large, 2),
      updatedAt:         Date.now(),
    }
  } catch { return null }
}
