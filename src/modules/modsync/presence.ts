import type { KVStore } from '@devvit/public-api'
import type { PresenceEntry } from '../../types.js'
import { keys } from '../../store/keys.js'
import { readJson, writeJson, removeKey } from '../../store/helpers.js'
import { appConfig as config } from '../../config.js'
import { isOlderThan, nowMs } from '../../utils/time.js'

// Update a mod's presence — called whenever they interact with the queue
export async function heartbeat(
  kv: KVStore,
  username: string,
  currentItem: string | null
): Promise<void> {
  const existing = await readJson<PresenceEntry>(kv, keys.presence(username))

  await writeJson<PresenceEntry>(kv, keys.presence(username), {
    username,
    lastSeen: nowMs(),
    currentItem,
    actionsTaken: existing?.actionsTaken ?? 0,
  })

  // Keep the presence list index up to date
  await addToPresenceList(kv, username)
}

// Increment action count when a mod takes a moderation action
export async function recordAction(kv: KVStore, username: string): Promise<void> {
  const entry = await readJson<PresenceEntry>(kv, keys.presence(username))
  if (!entry) return

  await writeJson<PresenceEntry>(kv, keys.presence(username), {
    ...entry,
    actionsTaken: entry.actionsTaken + 1,
    lastSeen: nowMs(),
  })
}

// Return all mods who have been active recently
export async function getActiveTeam(kv: KVStore): Promise<PresenceEntry[]> {
  const list = await getPresenceList(kv)
  const active: PresenceEntry[] = []

  for (const username of list) {
    const entry = await readJson<PresenceEntry>(kv, keys.presence(username))
    if (!entry) continue
    if (!isOlderThan(entry.lastSeen, config.presence.activeThresholdMs)) {
      active.push(entry)
    }
  }

  return active
}

// Remove presence entries that have gone stale
export async function cleanStalePresence(kv: KVStore): Promise<void> {
  const list = await getPresenceList(kv)
  const stillActive: string[] = []

  for (const username of list) {
    const entry = await readJson<PresenceEntry>(kv, keys.presence(username))
    if (entry && !isOlderThan(entry.lastSeen, config.presence.staleThresholdMs)) {
      stillActive.push(username)
    } else {
      await removeKey(kv, keys.presence(username))
    }
  }

  await writeJson(kv, keys.presenceList(), stillActive)
}

// Internal: read the presence username index
async function getPresenceList(kv: KVStore): Promise<string[]> {
  return (await readJson<string[]>(kv, keys.presenceList())) ?? []
}

// Internal: add a username to the presence index if not already there
async function addToPresenceList(kv: KVStore, username: string): Promise<void> {
  const list = await getPresenceList(kv)
  if (!list.includes(username)) {
    list.push(username)
    await writeJson(kv, keys.presenceList(), list)
  }
}
