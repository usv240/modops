import type { KVStore, JSONValue } from '@devvit/public-api'
import type { LockEntry } from '../../types.js'
import { keys } from '../../store/keys.js'
import { readJson, writeJson, removeKey } from '../../store/helpers.js'
import { appConfig as config } from '../../config.js'
import { isOlderThan, nowMs } from '../../utils/time.js'

function todayDate(): string {
  return new Date().toISOString().slice(0, 10) // 'YYYY-MM-DD'
}

export async function incrementPreventedToday(kv: KVStore): Promise<void> {
  const key     = keys.lockPrevented(todayDate())
  const current = (await readJson<number>(kv, key)) ?? 0
  await writeJson(kv, key, (current + 1) as unknown as JSONValue)
}

export async function getPreventedToday(kv: KVStore): Promise<number> {
  return (await readJson<number>(kv, keys.lockPrevented(todayDate()))) ?? 0
}

// Try to claim a review lock on a queue item.
// Returns false if someone else is actively reviewing it.
// Note: KV store is not transactional — in the rare case two mods click Review
// simultaneously, the second write wins. We surface this via a post-write
// verification check to catch most collisions.
export async function acquireLock(
  kv: KVStore,
  postId: string,
  modUsername: string
): Promise<boolean> {
  const existing = await readJson<LockEntry>(kv, keys.lock(postId))

  if (existing && !isOlderThan(existing.lockedAt, config.locks.ttlMs)) {
    // Active lock held by someone else
    if (existing.modUsername !== modUsername) return false
  }

  const lockedAt = nowMs()
  await writeJson<LockEntry>(kv, keys.lock(postId), { modUsername, lockedAt, postId })

  // Post-write verification: re-read to detect the rare simultaneous-click race.
  // If another mod's write landed after ours, their username will appear.
  const confirmed = await readJson<LockEntry>(kv, keys.lock(postId))
  if (confirmed && confirmed.modUsername !== modUsername) return false

  return true
}

// Release a lock when a mod finishes with an item
export async function releaseLock(kv: KVStore, postId: string): Promise<void> {
  await removeKey(kv, keys.lock(postId))
}

// Read the current lock on an item — returns null if unlocked or expired
export async function getLock(kv: KVStore, postId: string): Promise<LockEntry | null> {
  const entry = await readJson<LockEntry>(kv, keys.lock(postId))
  if (!entry) return null

  if (isOlderThan(entry.lockedAt, config.locks.ttlMs)) {
    await removeKey(kv, keys.lock(postId))
    return null
  }

  return entry
}

// Called by the hourly scheduler to clean up any stale locks
export async function cleanExpiredLocks(kv: KVStore, postIds: string[]): Promise<void> {
  for (const postId of postIds) {
    const entry = await readJson<LockEntry>(kv, keys.lock(postId))
    if (entry && isOlderThan(entry.lockedAt, config.locks.ttlMs)) {
      await removeKey(kv, keys.lock(postId))
    }
  }
}

// Check if a lock is approaching expiry (shows warning in UI)
export async function isLockExpiringSoon(kv: KVStore, postId: string): Promise<boolean> {
  const entry = await readJson<LockEntry>(kv, keys.lock(postId))
  if (!entry) return false
  return isOlderThan(entry.lockedAt, config.locks.warningMs)
}
