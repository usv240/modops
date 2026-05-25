import type { KVStore, JSONValue } from '@devvit/public-api'
import type { QueueEntry } from '../types.js'
import { keys } from './keys.js'
import { readJson, writeJson } from './helpers.js'
import { nowMs } from '../utils/time.js'

export async function addToQueue(
  kv: KVStore,
  postId: string,
  title: string,
  reason?: string,
  authorName?: string,
  source: 'report' | 'ai' | 'comment' = 'report',
  aiViolation?: string,
  aiConfidence?: number,
  commentId?: string,
  commentBody?: string
): Promise<void> {
  const queue = await getQueue(kv)
  // For comment reports, deduplicate by commentId; for posts/ai, deduplicate by postId
  const idx = commentId
    ? queue.findIndex(q => q.commentId === commentId)
    : queue.findIndex(q => q.postId === postId && !q.commentId)
  if (idx >= 0) {
    if (source === 'report' || source === 'comment') queue[idx].reportCount++
    if (authorName && !queue[idx].authorName) queue[idx].authorName = authorName
  } else {
    queue.unshift({ postId, title, addedAt: nowMs(), reportCount: 1, reason, authorName, source, aiViolation, aiConfidence, commentId, commentBody })
  }
  await writeJson(kv, keys.queue(), queue as unknown as JSONValue)
}

export async function removeFromQueue(kv: KVStore, id: string): Promise<void> {
  const queue = await getQueue(kv)
  // t1_ = comment ID → remove only that specific comment entry
  // t3_ = post ID   → remove all entries for that post (post + any comments on it)
  const filtered = id.startsWith('t1_')
    ? queue.filter(q => q.commentId !== id)
    : queue.filter(q => q.postId !== id)
  if (filtered.length !== queue.length) {
    await writeJson(kv, keys.queue(), filtered as unknown as JSONValue)
  }
}

export async function getQueue(kv: KVStore): Promise<QueueEntry[]> {
  return (await readJson<QueueEntry[]>(kv, keys.queue())) ?? []
}
