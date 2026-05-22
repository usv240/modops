// KVStore adapter — wraps @devvit/redis to match our existing KVStore interface
// so all existing modules (modsync, surge, integrity, etc.) work unchanged.
import { redis } from '@devvit/web/server'
import type { JSONValue } from '@devvit/public-api'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const kvStore: any = {
  async get(key: string): Promise<JSONValue | undefined> {
    const val = await redis.get(key)
    if (val === null || val === undefined) return undefined
    try { return JSON.parse(val) as JSONValue } catch { return val as JSONValue }
  },
  async put(key: string, value: JSONValue): Promise<void> {
    const str = typeof value === 'string' ? value : JSON.stringify(value)
    await redis.set(key, str)
  },
  async delete(key: string): Promise<void> {
    await redis.del(key)
  },
  async list(_opts?: { prefix?: string; count?: number }): Promise<{ keys: string[]; cursor: string; nextCursor: string }> {
    // Redis SCAN not needed by our modules; return empty safely
    return { keys: [], cursor: '', nextCursor: '' }
  },
}
