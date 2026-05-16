import type { KVStore } from '@devvit/public-api'
import type { JSONValue } from '@devvit/public-api'

// KV Store stores JSONValue objects natively — no JSON.stringify/parse needed.

// Read a typed value — returns null if the key doesn't exist or on error
export async function readJson<T extends JSONValue>(kv: KVStore, key: string): Promise<T | null> {
  try {
    const value = await kv.get<T>(key)
    return value ?? null
  } catch {
    return null
  }
}

// Write a typed value — silently no-ops on error to avoid crashing triggers
export async function writeJson<T extends JSONValue>(kv: KVStore, key: string, value: T): Promise<void> {
  try {
    await kv.put(key, value)
  } catch {
    // Non-fatal: KV quota or network issue — operation is best-effort
  }
}

// Delete a key — safe to call even if the key doesn't exist
export async function removeKey(kv: KVStore, key: string): Promise<void> {
  try {
    await kv.delete(key)
  } catch {
    // Non-fatal
  }
}
