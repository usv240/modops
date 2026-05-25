import { Hono } from 'hono'
import { reddit, context } from '@devvit/web/server'
import { kvStore }               from '../kv.js'
import { getActiveTeam, heartbeat } from '../../modules/modsync/presence.js'
import { getLock, acquireLock, getPreventedToday, incrementPreventedToday } from '../../modules/modsync/locks.js'
import { getHandoffSummary }     from '../../modules/modsync/handoff.js'
import { getCachedForecast, getWeeksCollected } from '../../modules/surge/analyzer.js'
import { isAttackFlagged }       from '../../modules/integrity/detection.js'
import { getQueue, removeFromQueue } from '../../store/queue.js'
import { setManualTrust }        from '../../modules/integrity/scorer.js'
import { getReasonSignal, getReasonDigest } from '../../modules/integrity/reasonScorer.js'
import { readJson, writeJson }   from '../../store/helpers.js'
import { keys }                  from '../../store/keys.js'
import { getUserNotes, addUserNote } from '../../modules/usernotes/store.js'
import { REMOVAL_REASONS }       from '../../modules/removal/reasons.js'
import { getRecentModmail, getModmailUnreadCount } from '../../modules/modmail/reader.js'
import { AUTOMOD_TEMPLATES, countRules } from '../../modules/automod/templates.js'
import { readNetworkStats }      from '../../modules/network/stats.js'
import type { AppSettings, TrustLevel, QueueEntry } from '../../types.js'

export const api = new Hono()

// ── Mod-check middleware ───────────────────────────────────────────────────────
// Devvit Web does NOT inject devvit-* headers on client fetch() POST calls.
// Primary auth: /api/init generates a session token stored in KV; the client
// sends it as X-Token on every POST request. Falls back to header-based
// username lookup for trigger/menu contexts where headers are injected.
async function requireMod(c: any, next: any) {
  // Path 1 — session token (primary path for all client POST calls)
  const token = c.req.header('x-token') || ''
  if (token) {
    try {
      const sess = await readJson<{ at: number; sub?: string; username?: string }>(kvStore, `sess:${token}`)
      if (sess && Date.now() - sess.at < 4 * 3_600_000) {
        c.set('modSub',  sess.sub      || '')
        c.set('modUser', sess.username || '')
        await next()
        return
      }
    } catch {}
  }

  // Path 2 — username from Devvit-injected headers (trigger/menu contexts)
  const meta = (context as any).metadata ?? {}
  const sub = context.subredditName
    || c.req.header('devvit-subreddit-name')
    || meta['devvit-subreddit-name']?.values?.[0]
    || ''
  const user = context.username
    || c.req.header('devvit-user-name')
    || meta['devvit-user-name']?.values?.[0]
    || c.req.header('x-caller')
    || ''

  if (sub && user) {
    const cacheKey = `modcache:${sub}`
    let isMod = false
    try {
      const cached = await readJson<{ mods: string[]; at: number }>(kvStore, cacheKey)
      if (cached && Date.now() - cached.at < 5 * 60_000) {
        isMod = cached.mods.includes(user)
      } else {
        const listing = await (reddit as any).getModerators({ subredditName: sub })
        const names: string[] = []
        for await (const mod of listing) {
          const n = (mod as any).username ?? (mod as any).name ?? ''
          if (n) names.push(n)
          if (names.length >= 100) break
        }
        if (names.length > 0) await writeJson(kvStore, cacheKey, { mods: names, at: Date.now() })
        isMod = names.includes(user)
      }
    } catch {}
    if (isMod) {
      c.set('modUser', user)
      c.set('modSub',  sub)
      await next()
      return
    }
    return c.json({ error: 'Moderator access required' }, 403)
  }

  return c.json({ error: 'Unauthorized' }, 403)
}

// Returns the verified username for the current request.
function resolvedUser(c: any): string {
  return (c.get('modUser') as string | undefined) ?? context.username ?? 'unknown'
}

// ── Input validation helpers ──────────────────────────────────────────────────
// Reddit postIds: optional "t3_" prefix + base36 id, max 20 chars
function sanitizePostId(raw: unknown): string {
  const s = String(raw ?? '').trim()
  return /^(t[1-6]_)?[a-zA-Z0-9]{1,20}$/.test(s) ? s : ''
}

// Reddit usernames: letters, digits, underscore, hyphen, 3–20 chars
function sanitizeUsername(raw: unknown): string {
  const s = String(raw ?? '').trim()
  return /^[a-zA-Z0-9_-]{3,20}$/.test(s) ? s : ''
}

// Cap a string to a max byte length
function capStr(raw: unknown, max: number): string {
  return String(raw ?? '').slice(0, max)
}

// Coerce to boolean with a safe fallback
function toBool(raw: unknown, fallback: boolean): boolean {
  if (typeof raw === 'boolean') return raw
  if (raw === 'true')  return true
  if (raw === 'false') return false
  return fallback
}

// Coerce to number clamped within [min, max]
function toNum(raw: unknown, fallback: number, min: number, max: number): number {
  const n = Number(raw)
  return isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback
}

const VALID_NOTE_TYPES  = new Set(['warning', 'spam', 'abusive', 'helpful', 'info'])
const VALID_REASON_IDS  = new Set(REMOVAL_REASONS.map(r => r.id))
const VALID_TRUST_LEVELS = new Set(['trusted', 'neutral', 'untrusted'])

// ── AI rate limiting — 20 calls per mod per hour via KV ───────────────────────
async function checkAIRateLimit(username: string): Promise<boolean> {
  const window = Math.floor(Date.now() / 3_600_000)
  const key    = `ratelimit:ai:${username}:${window}`
  const count  = (await readJson<number>(kvStore, key)) ?? 0
  if (count >= 20) return false
  await writeJson(kvStore, key, (count + 1) as any)
  return true
}

// ── GET /api/debug — shows every auth signal the server can see ───────────────
api.get('/debug', async (c) => {
  const meta = (context as any).metadata ?? {}
  return c.json({
    // context object fields
    contextUsername:        context.username      ?? null,
    contextSubreddit:       context.subredditName ?? null,
    contextUserId:          (context as any).userId ?? null,
    // raw Devvit-injected headers
    hdrDevvitUser:          c.req.header('devvit-user')          ?? null,
    hdrDevvitUserName:      c.req.header('devvit-user-name')     ?? null,
    hdrDevvitSubreddit:     c.req.header('devvit-subreddit-name') ?? null,
    hdrDevvitModPerms:      c.req.header('devvit-mod-permissions') ?? null,
    hdrXCaller:             c.req.header('x-caller')             ?? null,
    // raw metadata (protobuf header bag)
    metaUserName:           meta['devvit-user-name']?.values?.[0]     ?? null,
    metaSubreddit:          meta['devvit-subreddit-name']?.values?.[0] ?? null,
    metaModPerms:           meta['devvit-mod-permissions']?.values?.[0] ?? null,
    sessionInKV:            !!(await readJson<{at:number}>(kvStore, 'modverified')),
    sessionToken:           c.req.header('x-token') ?? null,
    sessionValid:           await (async () => {
      const t = c.req.header('x-token')
      if (!t) return false
      const s = await readJson<{at:number}>(kvStore, `sess:${t}`)
      return !!(s && Date.now() - s.at < 4 * 3_600_000)
    })(),
    appVersion:             '0.0.125',
    time: Date.now(),
  })
})

// ── GET /api/init ─────────────────────────────────────────────────────────────
api.get('/init', async (c) => {
  const kv  = kvStore

  const meta        = (context as any).metadata ?? {}
  const currentUser = context.username ?? c.req.header('devvit-user-name') ?? meta['devvit-user-name']?.values?.[0] ?? ''
  const modPerms    = c.req.header('devvit-mod-permissions') ?? meta['devvit-mod-permissions']?.values?.[0] ?? ''

  // context.subredditName is null in webview GET requests — fall back to getCurrentSubreddit()
  let sub = context.subredditName ?? c.req.header('devvit-subreddit-name') ?? meta['devvit-subreddit-name']?.values?.[0] ?? ''
  if (!sub) {
    try { sub = (await (reddit as any).getCurrentSubreddit())?.name ?? '' } catch {}
  }

  let verifiedMod = false
  let modNames: string[] = []

  if (currentUser && sub) {
    try {
      const cacheKey = `modcache:${sub}`
      const cached   = await readJson<{ mods: string[]; at: number }>(kvStore, cacheKey)
      if (cached && cached.mods?.length > 0 && Date.now() - cached.at < 5 * 60_000) {
        modNames = cached.mods
      } else {
        // getModerators returns a Listing (async iterable) — .children is always empty
        const listing = await (reddit as any).getModerators({ subredditName: sub })
        for await (const mod of listing) {
          const n = (mod as any).username ?? (mod as any).name ?? ''
          if (n) modNames.push(n)
          if (modNames.length >= 100) break
        }
        if (modNames.length > 0) await writeJson(kv, cacheKey, { mods: modNames, at: Date.now() })
      }
      verifiedMod = modNames.includes(currentUser)
    } catch {
      if (modPerms) verifiedMod = true
    }
  } else if (modPerms) {
    verifiedMod = true
  }

  if (!verifiedMod) {
    return c.json({ type: 'init', isMod: false, subredditName: sub })
  }


  const [settings, team, handoff, forecast, weeksCollected, prevented, digest, coverageGaps, networkStats] =
    await Promise.all([
      readJson<AppSettings>(kv, keys.settings()),
      getActiveTeam(kv),
      getHandoffSummary(kv),
      getCachedForecast(kv),
      getWeeksCollected(kv),
      getPreventedToday(kv),
      getReasonDigest(kv),
      readJson(kv, keys.coverageGaps()),
      readNetworkStats(reddit as any).catch(() => null),
    ])

  const isDemo    = settings?.demoMode ?? true
  const tzOffset  = settings?.timezoneOffsetHours ?? 0
  const surgeOn   = settings?.surgeAlertEnabled ?? true
  const hasApiKey = !!(settings?.openaiApiKey?.trim())

  const dashPostId = await kv.get('app:dashboard_post') as string | undefined
  const rawAll = await getQueue(kv)
  const normDash = dashPostId?.replace(/^t3_/, '') ?? ''
  const raw = rawAll.filter((e: any) => {
    if (normDash && (e.postId ?? '').replace(/^t3_/, '') === normDash) return false
    if (e.title === 'ModOps Dashboard') return false
    return true
  })
  let modmailCount  = 0
  let modmailConvos: any[] = []
  try {
    modmailCount  = await getModmailUnreadCount(reddit as any, sub)
    modmailConvos = await getRecentModmail(reddit as any, sub, 3)
  } catch {}

  let autoModRuleCount = -1
  try {
    const wiki = await (reddit as any).getWikiPage(sub, 'config/automoderator')
    autoModRuleCount = countRules(String(wiki?.content ?? ''))
  } catch {}

  const itemResults = await Promise.all((raw as QueueEntry[]).slice(0, 20).map(async (entry) => {
    // Remove deleted/unavailable items from the queue automatically
    try {
      if (entry.commentId) {
        await (reddit as any).getCommentById(entry.commentId)
      } else {
        const post = await (reddit as any).getPostById(entry.postId)
        if (!post || post.isDeleted || post.authorName === '[deleted]') {
          await removeFromQueue(kv, entry.postId).catch(() => {})
          return null
        }
      }
    } catch {
      await removeFromQueue(kv, entry.commentId ?? entry.postId).catch(() => {})
      return null
    }
    const [lock, flagged] = await Promise.all([
      getLock(kv, entry.postId),
      isAttackFlagged(kv, entry.postId),
    ])
    let trustSignal: any
    if (entry.reason) {
      const sig   = await getReasonSignal(kv, entry.reason)
      const level: TrustLevel = sig.actionRate >= 0.7 ? 'trusted' : sig.actionRate < 0.4 ? 'untrusted' : 'neutral'
      trustSignal = { level, score: sig.actionRate, reason: sig.description, reportCount: sig.reportCount }
    } else {
      const label = (entry.reportCount ?? 0) > 0
        ? `Reported ${entry.reportCount} time${entry.reportCount === 1 ? '' : 's'}`
        : 'Recently posted — no reports yet'
      trustSignal = { level: 'neutral', score: 0.5, reason: label, reportCount: entry.reportCount ?? 0 }
    }
    return {
      postId: entry.postId, title: entry.title, authorName: entry.authorName,
      reporterUsername: '', trustSignal,
      isLocked: lock !== null, lockedBy: lock?.modUsername, lockedAt: lock?.lockedAt,
      isAttackFlagged: flagged,
      source: entry.source ?? 'report',
      aiViolation: entry.aiViolation ?? null,
      aiConfidence: entry.aiConfidence ?? null,
      commentId: entry.commentId ?? null,
      commentBody: entry.commentBody ?? null,
    }
  }))
  const items = itemResults.filter(Boolean)

  // Heartbeat for presence tracking
  if (currentUser) await heartbeat(kv, currentUser, null).catch(() => {})

  // Issue session token — stores username so POST calls know who's acting
  const sessionToken = Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2)
  await writeJson(kv, `sess:${sessionToken}`, { at: Date.now(), sub, username: currentUser } as any)
  await writeJson(kv, 'modverified', { at: Date.now(), sub } as any).catch(() => {})

  return c.json({
    type: 'init', isDemo, subredditName: sub, username: currentUser, sessionToken,
    queue: items, team,
    surge: forecast, handoff, weeksCollected, preventedToday: prevented,
    reasonDigest: digest, coverageGaps: coverageGaps ?? [],
    networkStats, modmail: { count: modmailCount, convos: modmailConvos },
    autoModTemplates: AUTOMOD_TEMPLATES, autoModRuleCount,
    hasApiKey, tzOffset, surgeOn,
  })
})

// ── POST /api/approve ─────────────────────────────────────────────────────────
api.post('/approve', requireMod, async (c) => {
  const body      = await c.req.json()
  const postId    = sanitizePostId(body.postId)
  const commentId = body.commentId ? String(body.commentId).replace(/[^a-z0-9_]/gi, '') : null
  if (!postId) return c.json({ ok: false, error: 'Invalid postId' }, 400)

  if (commentId) {
    const cid = commentId.startsWith('t1_') ? commentId : `t1_${commentId}`
    try { await (reddit as any).approve(cid) } catch {}
    await removeFromQueue(kvStore, commentId.startsWith('t1_') ? commentId : `t1_${commentId}`)
  } else {
    await removeFromQueue(kvStore, postId)
    const approveId = postId.startsWith('t3_') ? postId : `t3_${postId}`
    try { await (reddit as any).approve(approveId) } catch {}
  }
  return c.json({ ok: true })
})

// ── POST /api/remove ──────────────────────────────────────────────────────────
api.post('/remove', requireMod, async (c) => {
  const body          = await c.req.json()
  const postId        = sanitizePostId(body.postId)
  const commentId     = body.commentId ? String(body.commentId).replace(/[^a-z0-9_]/gi, '') : null
  const reasonId      = VALID_REASON_IDS.has(String(body.reasonId)) ? String(body.reasonId) : 'custom'
  const customMessage = capStr(body.customMessage, 2000).trim()
  const authorName    = sanitizeUsername(body.authorName)
  if (!postId) return c.json({ ok: false, error: 'Invalid postId' }, 400)

  const reason = REMOVAL_REASONS.find(r => r.id === reasonId)
  if (commentId) {
    const cid = commentId.startsWith('t1_') ? commentId : `t1_${commentId}`
    try { await (reddit as any).remove(cid, false) } catch {}
    await removeFromQueue(kvStore, commentId.startsWith('t1_') ? commentId : `t1_${commentId}`)
  } else {
    const removeId = postId.startsWith('t3_') ? postId : `t3_${postId}`
    try { await (reddit as any).remove(removeId, false) } catch {}
    await removeFromQueue(kvStore, postId)
  }

  if (reason && authorName) {
    const msg = customMessage || reason.message || reason.label
    try {
      await reddit.sendPrivateMessage({
        to: authorName,
        subject: `Post removed: ${reason.label}`,
        text: msg,
      })
    } catch {}
  }
  return c.json({ ok: true })
})

// ── POST /api/view ────────────────────────────────────────────────────────────
api.post('/view', requireMod, async (c) => {
  const body      = await c.req.json()
  const postId    = sanitizePostId(body.postId)
  const commentId = body.commentId ? String(body.commentId).replace(/[^a-z0-9_]/gi, '') : null
  const username  = resolvedUser(c)
  if (!postId) return c.json({ ok: false, error: 'Invalid postId' }, 400)

  const acquired = await acquireLock(kvStore, postId, username)
  if (!acquired) await incrementPreventedToday(kvStore)
  await heartbeat(kvStore, username, postId).catch(() => {})
  const baseUrl = `https://www.reddit.com/comments/${postId.replace('t3_', '')}`
  const url = commentId ? `${baseUrl}/_/${commentId.replace('t1_', '')}` : baseUrl
  return c.json({ acquired, url })
})

// ── POST /api/flag-reporter ───────────────────────────────────────────────────
api.post('/flag-reporter', requireMod, async (c) => {
  const body     = await c.req.json()
  const username = sanitizeUsername(body.username)
  const trusted  = toBool(body.trusted, false)
  if (!username) return c.json({ ok: false, error: 'Invalid username' }, 400)

  await setManualTrust(kvStore, username, trusted)
  return c.json({ ok: true })
})

// ── GET /api/notes/:username ──────────────────────────────────────────────────
api.get('/notes/:username', requireMod, async (c) => {
  const username = sanitizeUsername(c.req.param('username'))
  if (!username) return c.json([])
  const notes = await getUserNotes(kvStore, username)
  return c.json(notes)
})

// ── POST /api/add-note ────────────────────────────────────────────────────────
api.post('/add-note', requireMod, async (c) => {
  const body     = await c.req.json()
  const username = sanitizeUsername(body.username)
  const type     = VALID_NOTE_TYPES.has(String(body.type)) ? String(body.type) : 'info'
  const text     = capStr(body.text, 500).trim()
  const postId   = sanitizePostId(body.postId) || ''
  if (!username) return c.json({ ok: false, error: 'Invalid username' }, 400)
  if (!text)     return c.json({ ok: false, error: 'Note text is required' }, 400)

  const byMod = resolvedUser(c)
  await addUserNote(kvStore, username, { type: type as any, text, mod: byMod, postId })
  return c.json({ ok: true })
})

// ── POST /api/add-automod ─────────────────────────────────────────────────────
api.post('/add-automod', requireMod, async (c) => {
  const body       = await c.req.json()
  const templateId = String(body.templateId ?? '').trim()
  const template   = AUTOMOD_TEMPLATES.find(t => t.id === templateId)
  const sub        = context.subredditName ?? ''
  if (!template || !sub) return c.json({ ok: false })

  try {
    const wiki    = await (reddit as any).getWikiPage(sub, 'config/automoderator')
    const current = String(wiki?.content ?? '')
    await (reddit as any).updateWikiPage({
      subredditName: sub,
      page:          'config/automoderator',
      content:       current + '\n\n' + template.yaml,
      reason:        `ModOps: added ${template.name}`,
    })
  } catch {}
  return c.json({ ok: true })
})

// ── POST /api/save-settings ───────────────────────────────────────────────────
api.post('/save-settings', requireMod, async (c) => {
  const body     = await c.req.json()
  const timezone = toNum(body.timezone, 0, -12, 14)
  const surgeOn  = toBool(body.surgeOn, true)
  const demoMode = toBool(body.demoMode, false)
  const rawKey   = capStr(body.apiKey, 200).trim()

  const existing = await readJson<AppSettings>(kvStore, keys.settings())

  let openaiApiKey: string
  if (rawKey === '__CLEAR__') {
    openaiApiKey = ''
  } else if (rawKey) {
    openaiApiKey = rawKey
  } else {
    openaiApiKey = existing?.openaiApiKey ?? ''
  }

  await writeJson(kvStore, keys.settings(), {
    ...existing,
    timezoneOffsetHours: timezone,
    surgeAlertEnabled:   surgeOn,
    demoMode,
    openaiApiKey,
  } as any)
  return c.json({ ok: true })
})

// ── POST /api/poll ────────────────────────────────────────────────────────────
// Returns team presence + live lock states so clients update within 5 s
// without a full /api/init reload.
api.post('/poll', requireMod, async (c) => {
  const kv = kvStore
  const [team, queue, prevented] = await Promise.all([
    getActiveTeam(kv),
    getQueue(kv),
    getPreventedToday(kv),
  ])
  // Resolve current lock state for up to 20 queue items (one KV read each)
  const lockEntries = await Promise.all(
    (queue as QueueEntry[]).slice(0, 20).map(async (entry) => {
      const lock = await getLock(kv, entry.postId)
      return [entry.postId, lock ? { lockedBy: lock.modUsername, lockedAt: lock.lockedAt } : null] as const
    })
  )
  const locks = Object.fromEntries(lockEntries)
  return c.json({ team, queueLength: (queue as any[]).length, preventedToday: prevented, locks })
})

// ── POST /api/ban ─────────────────────────────────────────────────────────────
api.post('/ban', requireMod, async (c) => {
  const body     = await c.req.json()
  const username = sanitizeUsername(body.username)
  const note     = capStr(body.note, 500)
  if (!username) return c.json({ ok: false, error: 'Invalid username' }, 400)

  const sub = context.subredditName ?? ''
  try {
    await (reddit as any).banUser({
      subredditName: sub,
      username,
      duration: 0,
      reason: 'Banned via ModOps',
      note,
    })
  } catch (e) { console.error('Ban failed:', e) }
  return c.json({ ok: true })
})

// ── GET /api/post/:postId ─────────────────────────────────────────────────────
api.get('/post/:postId', requireMod, async (c) => {
  const postId = sanitizePostId(c.req.param('postId'))
  if (!postId) return c.json({ selftext: '', url: '', permalink: '' })

  try {
    const post = await reddit.getPostById(postId as any)
    return c.json({
      selftext:  (post as any).body      ?? '',
      url:       (post as any).url       ?? '',
      permalink: (post as any).permalink ?? '',
      isLink:    !!(post as any).url && !(post as any).selfPost,
    })
  } catch {
    return c.json({ selftext: '', url: '', permalink: '' })
  }
})

// ── POST /api/ai-suggest ──────────────────────────────────────────────────────
api.post('/ai-suggest', requireMod, async (c) => {
  const kv       = kvStore
  const username = context.username ?? ''
  const settings = await readJson<AppSettings>(kv, keys.settings())
  const apiKey   = settings?.openaiApiKey ?? ''
  if (!apiKey) return c.json({ action: null })

  if (!(await checkAIRateLimit(username)))
    return c.json({ action: null, error: 'Rate limit: max 20 AI requests per hour' }, 429)

  const body = await c.req.json()
  const sanitized = {
    title:       capStr(body.title,    300),
    selftext:    capStr(body.selftext, 500),
    reason:      capStr(body.reason,   200),
    reportCount: toNum(body.reportCount, 1, 1, 10_000),
    signalLevel: VALID_TRUST_LEVELS.has(body.signalLevel) ? body.signalLevel : 'neutral',
    signalScore: toNum(body.signalScore, 0.5, 0, 1),
  }

  try {
    const { suggestAction } = await import('../../modules/ai/openai.js')
    const result = await suggestAction(sanitized, apiKey)
    return c.json(result ?? { action: null })
  } catch (e: any) {
    return c.json({ action: null, error: e?.message })
  }
})

// ── POST /api/ai-briefing ─────────────────────────────────────────────────────
api.post('/ai-briefing', requireMod, async (c) => {
  const kv       = kvStore
  const username = context.username ?? ''
  const settings = await readJson<AppSettings>(kv, keys.settings())
  const apiKey   = settings?.openaiApiKey ?? ''
  if (!apiKey) return c.json({ text: '' })

  if (!(await checkAIRateLimit(username)))
    return c.json({ text: '', error: 'Rate limit: max 20 AI requests per hour' }, 429)

  let h = await getHandoffSummary(kv)

  // In demo mode with no real handoff data, use a realistic demo handoff so the
  // AI briefing feature is demonstrable without needing actual mod history.
  if (!h?.actioned.length && settings?.demoMode) {
    const now = Date.now()
    h = {
      since: now - 4 * 3_600_000,
      pendingCount: 5,
      flaggedItems: [],
      actioned: [
        { postId: 'demo1', postTitle: 'Crypto giveaway — send 0.01 BTC get 0.1 back (100% real)', action: 'removed', byMod: 'mod_alice', at: now - 3_200_000 },
        { postId: 'demo2', postTitle: 'Help identifying this plant found in my garden',              action: 'approved', byMod: 'mod_bob',   at: now - 2_800_000 },
        { postId: 'demo3', postTitle: 'RANT: mods here are literal fascists',                        action: 'removed', byMod: 'mod_alice', at: now - 2_100_000 },
        { postId: 'demo4', postTitle: 'Weekly discussion thread — what are you reading?',             action: 'approved', byMod: 'mod_bob',   at: now - 1_500_000 },
        { postId: 'demo5', postTitle: 'Make $500/day from home — GUARANTEED [LINK]',                 action: 'removed', byMod: 'mod_alice', at: now -   800_000 },
      ],
    }
  }

  if (!h?.actioned.length) return c.json({ text: 'No recent actions to summarize.' })

  try {
    const { generateHandoffBriefing } = await import('../../modules/ai/openai.js')
    const text = await generateHandoffBriefing(h, apiKey)
    return c.json({ text })
  } catch (e: any) {
    return c.json({ text: '', error: e?.message ?? 'AI API call failed' })
  }
})

// ── POST /api/modmail-draft ───────────────────────────────────────────────────
api.post('/modmail-draft', requireMod, async (c) => {
  const kv       = kvStore
  const settings = await readJson<AppSettings>(kv, keys.settings())
  const apiKey   = settings?.openaiApiKey ?? ''
  if (!apiKey) return c.json({ draft: '' })

  const body          = await c.req.json()
  const convoId       = capStr(body.convoId, 60).trim()
  const subject       = capStr(body.subject, 200).trim()
  const sub           = context.subredditName ?? (c.get('modSub') as string | undefined) ?? ''
  if (!convoId) return c.json({ draft: '' })

  // Fetch the modmail thread messages
  let messages = ''
  try {
    const thread = await (reddit as any).getModMailConversation({ conversationId: convoId, markRead: false })
    const msgs: any[] = Array.isArray(thread?.messages)
      ? thread.messages
      : Array.isArray(thread?.conversation?.messages)
        ? thread.conversation.messages
        : []
    messages = msgs.map((m: any) => (m.body ?? m.bodyMD ?? '').replace(/<[^>]+>/g, '')).filter(Boolean).join('\n---\n').slice(0, 1000)
  } catch {}

  if (!messages) messages = `[Message content unavailable — subject: "${subject}"]`

  try {
    const { draftModmailReply } = await import('../../modules/ai/openai.js')
    const draft = await draftModmailReply(subject, messages, sub, apiKey)
    return c.json({ draft })
  } catch (e: any) {
    return c.json({ draft: '', error: e?.message })
  }
})

// ── POST /api/proactive-scan ──────────────────────────────────────────────────
// On-demand scan — called when mod opens the dashboard to get fresh AI flags
api.post('/proactive-scan', requireMod, async (c) => {
  const sub = context.subredditName ?? (c.get('modSub') as string | undefined) ?? ''
  if (!sub) return c.json({ flagged: 0 })
  try {
    const { proactiveScan } = await import('../../modules/ai/proactive.js')
    const flagged = await proactiveScan(reddit as any, kvStore, sub)
    return c.json({ flagged })
  } catch {
    return c.json({ flagged: 0 })
  }
})
