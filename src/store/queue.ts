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
  source: 'report' | 'ai' = 'report',
  aiViolation?: string,
  aiConfidence?: number
): Promise<void> {
  const queue = await getQueue(kv)
  const idx = queue.findIndex(q => q.postId === postId)
  if (idx >= 0) {
    if (source === 'report') queue[idx].reportCount++
    if (authorName && !queue[idx].authorName) queue[idx].authorName = authorName
  } else {
    queue.unshift({ postId, title, addedAt: nowMs(), reportCount: source === 'report' ? 1 : 0, reason, authorName, source, aiViolation, aiConfidence })
  }
  await writeJson(kv, keys.queue(), queue as unknown as JSONValue)
}

export async function removeFromQueue(kv: KVStore, postId: string): Promise<void> {
  const queue = await getQueue(kv)
  const filtered = queue.filter(q => q.postId !== postId)
  if (filtered.length !== queue.length) {
    await writeJson(kv, keys.queue(), filtered as unknown as JSONValue)
  }
}

export async function getQueue(kv: KVStore): Promise<QueueEntry[]> {
  return (await readJson<QueueEntry[]>(kv, keys.queue())) ?? []
}
