import type { KVStore, JSONValue } from '@devvit/public-api'
import type { UserNote } from '../../types.js'
import { keys } from '../../store/keys.js'
import { readJson, writeJson } from '../../store/helpers.js'
import { nowMs } from '../../utils/time.js'

export async function getUserNotes(kv: KVStore, username: string): Promise<UserNote[]> {
  return (await readJson<UserNote[]>(kv, keys.usernote(username))) ?? []
}

export async function addUserNote(
  kv: KVStore,
  username: string,
  note: Omit<UserNote, 'at'>
): Promise<UserNote[]> {
  const existing = await getUserNotes(kv, username)
  const entry: UserNote = { ...note, at: nowMs() }
  const updated = [entry, ...existing].slice(0, 50) // cap at 50 notes per user
  await writeJson(kv, keys.usernote(username), updated as unknown as JSONValue)
  return updated
}

export async function getUserNoteCount(kv: KVStore, username: string): Promise<number> {
  return (await getUserNotes(kv, username)).length
}
