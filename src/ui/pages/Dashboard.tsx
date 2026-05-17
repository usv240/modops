import { Devvit, useChannel, useState, useForm, useWebView } from '@devvit/public-api'
import type { PresenceEntry, SurgePrediction, HandoffSummary, QueueDisplayItem, CoverageGap } from '../../types.js'
import { appConfig as config } from '../../config.js'
import {
  demoPresence, demoQueue, demoSurgePrediction, demoHandoff, demoCoverageGaps,
  demoModmail, demoAutoModRuleCount,
} from '../demo/seed.js'
import { AUTOMOD_TEMPLATES, countRules } from '../../modules/automod/templates.js'
import { getRecentModmail, getModmailUnreadCount } from '../../modules/modmail/reader.js'
import type { ModmailConvo } from '../../modules/modmail/reader.js'
import { truncateTitle }            from '../../utils/format.js'
import { getActiveTeam, heartbeat } from '../../modules/modsync/presence.js'
import { getLock, acquireLock, getPreventedToday, incrementPreventedToday } from '../../modules/modsync/locks.js'
import { getHandoffSummary }        from '../../modules/modsync/handoff.js'
import { getCachedForecast, getWeeksCollected } from '../../modules/surge/analyzer.js'
import { isAttackFlagged }          from '../../modules/integrity/detection.js'
import { getQueue, removeFromQueue }         from '../../store/queue.js'
import { setManualTrust }                     from '../../modules/integrity/scorer.js'
import { getReasonSignal, getReasonDigest }  from '../../modules/integrity/reasonScorer.js'
import type { ReasonSignal }                  from '../../modules/integrity/reasonScorer.js'
import { readJson, writeJson }                from '../../store/helpers.js'
import { keys }                               from '../../store/keys.js'
import type { AppSettings, TrustLevel, NetworkStats } from '../../types.js'
import { getUserNotes, addUserNote }          from '../../modules/usernotes/store.js'
import { REMOVAL_REASONS, getReasonById }    from '../../modules/removal/reasons.js'
import { generateHandoffBriefing, classifyModmail } from '../../modules/ai/claude.js'
import { readNetworkStats, publishNetworkStats }    from '../../modules/network/stats.js'

const DEFAULT_DEMO = config.demo.enabled

function prioritySort(items: QueueDisplayItem[]): QueueDisplayItem[] {
  const trustOrder = { untrusted: 0, neutral: 1, trusted: 2 }
  return [...items].sort((a, b) => {
    const aFlag = a.isAttackFlagged ? 0 : 1
    const bFlag = b.isAttackFlagged ? 0 : 1
    if (aFlag !== bFlag) return aFlag - bFlag
    const ta = trustOrder[a.trustSignal.level]
    const tb = trustOrder[b.trustSignal.level]
    if (ta !== tb) return ta - tb
    return b.trustSignal.reportCount - a.trustSignal.reportCount
  })
}

export const Dashboard: Devvit.CustomPostComponent = (context) => {

  // ─── Data state ───────────────────────────────────────────────────────────

  const [isDemo] = useState<boolean>(async () => {
    const s = await readJson<AppSettings>(context.kvStore, keys.settings())
    return s?.demoMode ?? DEFAULT_DEMO
  })

  const [hasApiKey] = useState<boolean>(async () => {
    const s = await readJson<AppSettings>(context.kvStore, keys.settings())
    return !!(s?.anthropicApiKey?.trim())
  })

  const [networkStats] = useState<NetworkStats | null>(async () => {
    if (isDemo) return {
      subredditCount: 47, avgCollisionRate: 0.23,
      avgQueueSizeSmall: 8, avgQueueSizeLarge: 31, updatedAt: Date.now(),
    }
    try { return await readNetworkStats(context.reddit) } catch { return null }
  })

  const [subredditName] = useState<string>(async () => {
    try { return (await context.reddit.getCurrentSubreddit()).name } catch { return '' }
  })

  const [team, setTeam] = useState<PresenceEntry[]>(async () => {
    if (isDemo) return demoPresence
    return await getActiveTeam(context.kvStore)
  })

  const [pendingCount, setPendingCount] = useState<number>(async () => {
    if (isDemo) return demoHandoff.pendingCount
    return (await getHandoffSummary(context.kvStore))?.pendingCount ?? 0
  })

  const [surge, setSurge] = useState<SurgePrediction | null>(async () => {
    if (isDemo) return demoSurgePrediction
    return await getCachedForecast(context.kvStore)
  })

  const [handoff] = useState<HandoffSummary | null>(async () => {
    if (isDemo) return demoHandoff
    return await getHandoffSummary(context.kvStore)
  })

  const [queueItems, setQueueItems] = useState<QueueDisplayItem[]>(async () => {
    if (isDemo) return prioritySort(demoQueue)

    const [raw, sub] = await Promise.all([
      getQueue(context.kvStore),
      context.reddit.getCurrentSubreddit().catch(() => null),
    ])
    const seenIds = new Set(raw.map(e => e.postId))
    if (sub) {
      try {
        const listing = await context.reddit.getNewPosts({ subredditName: sub.name, limit: 25 })
        for await (const post of listing) {
          if (!seenIds.has(post.id) && !seenIds.has(`t3_${post.id}`)) {
            // Skip the app's own dashboard posts (created on install/upgrade by the app account)
            if (post.title === 'ModOps Dashboard') continue
            raw.push({ postId: post.id, title: post.title, addedAt: post.createdAt.getTime(), reportCount: 0, authorName: post.authorName ?? undefined })
            seenIds.add(post.id)
          }
        }
      } catch { /* non-fatal */ }
    }

    const items = await Promise.all(raw.slice(0, 20).map(async entry => {
      const lock    = await getLock(context.kvStore, entry.postId)
      const flagged = await isAttackFlagged(context.kvStore, entry.postId)
      let trustSignal: QueueDisplayItem['trustSignal']
      if (entry.reason) {
        const sig = await getReasonSignal(context.kvStore, entry.reason)
        const level: TrustLevel =
          sig.actionRate >= 0.7 ? 'trusted' :
          sig.actionRate <  0.4 ? 'untrusted' : 'neutral'
        trustSignal = { level, score: sig.actionRate, reason: sig.description, reportCount: sig.reportCount }
      } else {
        const label = entry.reportCount > 0
          ? `Reported ${entry.reportCount} time${entry.reportCount === 1 ? '' : 's'}`
          : 'Recently posted — no reports yet'
        trustSignal = { level: 'neutral', score: 0.5, reason: label, reportCount: entry.reportCount }
      }
      return {
        postId: entry.postId, title: entry.title,
        authorName: entry.authorName,
        reporterUsername: '', trustSignal,
        isLocked: lock !== null, lockedBy: lock?.modUsername, lockedAt: lock?.lockedAt,
        isAttackFlagged: flagged,
      }
    }))
    return prioritySort(items)
  })

  const [coverageGaps] = useState<CoverageGap[]>(async () => {
    if (isDemo) return demoCoverageGaps
    return (await readJson<CoverageGap[]>(context.kvStore, keys.coverageGaps())) ?? []
  })

  const [preventedToday] = useState<number>(async () => {
    if (isDemo) return 12   // demo: impressive number for judges
    return await getPreventedToday(context.kvStore)
  })

  const [reasonDigest] = useState<ReasonSignal[]>(async () => {
    if (isDemo) return [
      { reason: 'Spam',           actionRate: 0.91, label: 'High signal',   description: '"Spam" → actioned 91% of the time (21 of 23)',         reportCount: 23 },
      { reason: 'Harassment',     actionRate: 0.78, label: 'High signal',   description: '"Harassment" → actioned 78% of the time (14 of 18)',    reportCount: 18 },
      { reason: 'Off-topic',      actionRate: 0.45, label: 'Mixed signal',  description: '"Off-topic" → actioned 45% of the time (9 of 20)',      reportCount: 20 },
      { reason: 'Misinformation', actionRate: 0.23, label: 'Low signal',    description: '"Misinformation" → actioned 23% of the time (5 of 22)', reportCount: 22 },
    ]
    return await getReasonDigest(context.kvStore)
  })

  const [weeksCollected] = useState<number>(async () => {
    if (isDemo) return config.surge.weeksOfHistory
    return await getWeeksCollected(context.kvStore)
  })

  const [tzOffset] = useState<number>(async () => {
    const s = await readJson<AppSettings>(context.kvStore, keys.settings())
    return s?.timezoneOffsetHours ?? 0
  })

  const [surgeEnabled] = useState<boolean>(async () => {
    const s = await readJson<AppSettings>(context.kvStore, keys.settings())
    return s?.surgeAlertEnabled ?? true
  })

  const [modmailCount] = useState<number>(async () => {
    if (isDemo) return demoModmail.length
    try {
      const sub = await context.reddit.getCurrentSubreddit()
      return await getModmailUnreadCount(context.reddit, sub.name)
    } catch { return 0 }
  })

  const [modmailConvos] = useState<ModmailConvo[]>(async () => {
    if (isDemo) return demoModmail
    try {
      const sub   = await context.reddit.getCurrentSubreddit()
      const convos = await getRecentModmail(context.reddit, sub.name, 3)
      // If AI key is set, classify modmail subjects for smart triage
      if (hasApiKey) {
        const s = await readJson<AppSettings>(context.kvStore, keys.settings())
        const apiKey = s?.anthropicApiKey ?? ''
        if (apiKey) {
          await Promise.all(convos.map(async c => {
            c.triageTag = await classifyModmail(c.subject, apiKey)
          }))
        }
      }
      return convos
    } catch { return [] }
  })

  const [autoModRuleCount] = useState<number>(async () => {
    if (isDemo) return demoAutoModRuleCount
    try {
      const sub  = await context.reddit.getCurrentSubreddit()
      const wiki = await (context.reddit as any).getWikiPage(sub.name, 'config/automoderator')
      return countRules(String(wiki?.content ?? ''))
    } catch { return -1 }
  })

  const [_hb] = useState<null>(async () => {
    if (!isDemo) {
      try {
        const user = await context.reddit.getCurrentUser()
        if (user?.username) {
          await heartbeat(context.kvStore, user.username, null)
          const active = await getActiveTeam(context.kvStore)
          await context.realtime.send('modops_updates', { type: 'presence', data: active })
        }
      } catch { /* non-fatal */ }
    }
    return null
  })

  // ─── Modmail navigation ───────────────────────────────────────────────────
  // navigateTo only works in form submit handlers (not webView.onMessage or useChannel).
  // We store the target URL in state, unmount the webview, show the form,
  // and call navigateTo in the submit handler — the only context where it works.

  const [pendingNavUrl, setPendingNavUrl] = useState<string>('')

  const mailNavForm = useForm(
    {
      title:       'Open Reddit Modmail',
      description: 'Tap Open to go to mod.reddit.com',
      fields:      [],
      acceptLabel: 'Open',
    },
    async () => {
      const url = pendingNavUrl
      if (!url) return
      // browser-lite worker lacks URL.canParse (added Chrome 120 / Nov 2023).
      // UIClient.navigateTo calls URL.canParse internally — polyfill it so the
      // SDK code doesn't throw before it can queue the navigation effect.
      if (typeof (URL as any).canParse !== 'function') {
        ;(URL as any).canParse = (u: string) => {
          try { new URL(u); return true } catch { return false }
        }
      }
      try { context.ui.navigateTo(url) } catch { /* non-fatal */ }
    }
  )

  // ─── Flag reporter form ───────────────────────────────────────────────────

  const flagReporterForm = useForm(
    {
      title: 'Flag reporter',
      fields: [
        { name: 'username', label: 'Reporter username', type: 'string' as const, required: true },
        {
          name: 'trusted', label: 'Mark as', type: 'select' as const,
          options: [
            { label: 'Trusted — reports are usually valid',     value: 'true'  },
            { label: 'Untrusted — reports are often bad faith', value: 'false' },
          ],
          multiSelect: false, required: true,
        },
      ],
    },
    async (values) => {
      const username = (values.username as string ?? '').trim()
      const trusted  = (values.trusted as string[])[0] === 'true'
      if (!username) return
      if (!isDemo) await setManualTrust(context.kvStore, username, trusted)
      context.ui.showToast(`u/${username} marked as ${trusted ? 'trusted' : 'untrusted'}`)
    }
  )

  // ─── Removal reason form ─────────────────────────────────────────────────

  const [removalTarget, setRemovalTarget] = useState<{ postId: string; authorName: string } | null>(null)

  const removeReasonForm = useForm(
    {
      title:       'Remove post',
      description: 'Choose a removal reason. The user will be notified by private message.',
      fields: [
        {
          name:        'reason',
          label:       'Removal reason',
          type:        'select' as const,
          options:     REMOVAL_REASONS.map(r => ({ label: r.label, value: r.id })),
          multiSelect: false,
          required:    true,
        },
        {
          name:         'customMessage',
          label:        'Custom message (leave blank to use the template)',
          type:         'paragraph' as const,
        },
        {
          name:         'notifyUser',
          label:        'Send removal reason to user via DM',
          type:         'boolean' as const,
          defaultValue: true,
        },
        {
          name:         'banUser',
          label:        'Permanently ban this user',
          type:         'boolean' as const,
          defaultValue: false,
        },
      ],
    },
    async (values) => {
      const target = removalTarget
      if (!target) return

      const reasonId  = ((values.reason as string[]) ?? [])[0] ?? 'rules'
      const reason    = getReasonById(reasonId)
      const custom    = ((values.customMessage as string) ?? '').trim()
      const message   = custom || (reason?.message ?? '')
      const notify    = values.notifyUser as boolean
      const ban       = values.banUser as boolean

      const item = queueItems.find(q => q.postId === target.postId)
      if (item) {
        const updated = await handleRemove(item)
        webView.postMessage({ type: 'queueUpdate', queue: updated } as any)
      }

      if (notify && message && target.authorName && !isDemo) {
        try {
          const sub = await context.reddit.getCurrentSubreddit()
          await context.reddit.sendPrivateMessage({
            to:      target.authorName,
            subject: `About your post in r/${sub.name}`,
            text:    message,
          })
        } catch { /* non-fatal — message send failure doesn't block removal */ }
      }

      if (ban && target.authorName && !isDemo) {
        try {
          const sub = await context.reddit.getCurrentSubreddit()
          await context.reddit.banUser({
            subredditName: sub.name,
            username:      target.authorName,
            reason:        reason?.label ?? 'Rule violation',
            message:       message,
            duration:      0,
          })
          context.ui.showToast(`u/${target.authorName} banned`)
        } catch { context.ui.showToast('Ban failed — check mod permissions') }
      } else if (isDemo && ban) {
        context.ui.showToast(`u/${target.authorName ?? 'user'} would be banned (demo)`)
      }

      setRemovalTarget(null)
    }
  )

  // ─── Usernote form ────────────────────────────────────────────────────────

  const [noteTarget, setNoteTarget] = useState<{ username: string; postId: string } | null>(null)

  const addNoteForm = useForm(
    {
      title:  'Add user note',
      fields: [
        {
          name:        'type',
          label:       'Note type',
          type:        'select' as const,
          options: [
            { label: 'Warning',  value: 'warning'  },
            { label: 'Spam',     value: 'spam'      },
            { label: 'Abusive',  value: 'abusive'   },
            { label: 'Helpful',  value: 'helpful'   },
            { label: 'Info',     value: 'info'      },
          ],
          multiSelect: false,
          required:    true,
        },
        {
          name:     'text',
          label:    'Note text',
          type:     'paragraph' as const,
          required: true,
        },
      ],
    },
    async (values) => {
      const target = noteTarget
      if (!target) return

      const noteType = (((values.type as string[]) ?? [])[0] ?? 'info') as 'warning' | 'spam' | 'abusive' | 'helpful' | 'info'
      const text = (values.text as string ?? '').trim()
      if (!text) return

      const user = await context.reddit.getCurrentUser()
      const updated = await addUserNote(context.kvStore, target.username, {
        text, mod: user?.username ?? 'mod', postId: target.postId, type: noteType,
      })

      context.ui.showToast(`Note added for u/${target.username}`)
      webView.postMessage({ type: 'usernotesData', username: target.username, notes: updated } as any)
      setNoteTarget(null)
    }
  )

  // ─── Action handlers ──────────────────────────────────────────────────────

  async function handleRemove(item: QueueDisplayItem): Promise<QueueDisplayItem[]> {
    const updated = queueItems.filter(q => q.postId !== item.postId)
    if (isDemo) {
      setQueueItems(updated)
      setPendingCount(Math.max(0, pendingCount - 1))
      context.ui.showToast(`Removed: "${truncateTitle(item.title, 40)}"`)
      return updated
    }
    try {
      const post = await context.reddit.getPostById(item.postId)
      await post.remove(false)
      await removeFromQueue(context.kvStore, item.postId)
      setQueueItems(updated)
      setPendingCount(Math.max(0, pendingCount - 1))
      await context.realtime.send('modops_updates', { type: 'queue_count', data: Math.max(0, pendingCount - 1) })
    } catch {
      context.ui.showToast('Could not remove — check mod permissions')
    }
    return updated
  }

  async function handleApprove(item: QueueDisplayItem): Promise<QueueDisplayItem[]> {
    const updated = queueItems.filter(q => q.postId !== item.postId)
    if (isDemo) {
      setQueueItems(updated)
      setPendingCount(Math.max(0, pendingCount - 1))
      context.ui.showToast(`Approved: "${truncateTitle(item.title, 40)}"`)
      return updated
    }
    try {
      const post = await context.reddit.getPostById(item.postId)
      await post.approve()
      await removeFromQueue(context.kvStore, item.postId)
      setQueueItems(updated)
      setPendingCount(Math.max(0, pendingCount - 1))
      await context.realtime.send('modops_updates', { type: 'queue_count', data: Math.max(0, pendingCount - 1) })
    } catch {
      context.ui.showToast('Could not approve — check mod permissions')
    }
    return updated
  }

  async function handleView(item: QueueDisplayItem): Promise<{ queue: QueueDisplayItem[]; url?: string }> {
    if (isDemo) {
      context.ui.showToast('Opening post for review...')
      return { queue: queueItems }
    }
    try {
      const user = await context.reddit.getCurrentUser()
      const username = user?.username ?? 'unknown'
      const locked = await acquireLock(context.kvStore, item.postId, username)
      if (!locked) {
        context.ui.showToast(`Already being reviewed by u/${item.lockedBy ?? 'another mod'}`)
        await incrementPreventedToday(context.kvStore).catch(() => { /* non-fatal */ })
        return { queue: queueItems }
      }
      const updated = queueItems.map(q =>
        q.postId === item.postId ? { ...q, isLocked: true, lockedBy: username } : q
      )
      setQueueItems(updated)
      const shortId = item.postId.startsWith('t3_') ? item.postId.slice(3) : item.postId
      return { queue: updated, url: `https://www.reddit.com/comments/${shortId}` }
    } catch {
      context.ui.showToast('Could not open post')
      return { queue: queueItems }
    }
  }

  async function handleAddTemplate(templateId: string): Promise<number> {
    const template = AUTOMOD_TEMPLATES.find(t => t.id === templateId)
    if (!template) return autoModRuleCount
    if (isDemo) {
      context.ui.showToast(`"${template.name}" added to AutoMod (demo)`)
      return autoModRuleCount
    }
    try {
      const sub  = await context.reddit.getCurrentSubreddit()
      const wiki = await (context.reddit as any).getWikiPage(sub.name, 'config/automoderator')
      const existing  = String(wiki?.content ?? '')
      const separator = existing.trim() ? '\n\n---\n\n' : ''
      await (context.reddit as any).updateWikiPage({
        subredditName: sub.name,
        page:    'config/automoderator',
        content: existing + separator + template.yaml.trim(),
        reason:  `Added "${template.name}" via ModOps`,
      })
      context.ui.showToast(`"${template.name}" added to AutoMod`)
      return autoModRuleCount + 1
    } catch {
      context.ui.showToast('Could not update AutoMod — check wiki permissions')
      return autoModRuleCount
    }
  }

  // ─── Real-time ────────────────────────────────────────────────────────────

  const channel = useChannel({
    name: 'modops_updates',
    onSubscribed: () => {
      webView.postMessage({ type: 'channelReady' } as any)
    },
    onMessage: (raw) => {
      const msg = raw as { type: string; data: unknown }
      if (msg.type === 'ping') return  // channel warm-up, no-op
      if (msg.type === 'presence') {
        const updated = msg.data as PresenceEntry[]
        setTeam(updated)
        webView.postMessage({ type: 'teamUpdate', team: updated } as any)
      }
      if (msg.type === 'queue_count') setPendingCount(msg.data as number)
      if (msg.type === 'surge')       setSurge(msg.data as SurgePrediction)
      if (msg.type === 'attack_detected') {
        const { postId } = msg.data as { postId: string }
        const updated = prioritySort(queueItems.map(q =>
          q.postId === postId ? { ...q, isAttackFlagged: true } : q
        ))
        setQueueItems(updated)
        webView.postMessage({ type: 'queueUpdate', queue: updated } as any)
      }
    },
  })
  channel.subscribe()

  // ─── WebView ──────────────────────────────────────────────────────────────

  const webView = useWebView({
    url: 'index.html',
    onMessage: async (rawMsg, hook) => {
      const msg = rawMsg as { type: string; [k: string]: unknown }

      switch (msg.type) {

        case 'ready':
          hook.postMessage({
            type: 'init',
            queue:            queueItems,
            team,
            surge,
            handoff,
            coverageGaps,
            modmail:          { count: modmailCount, convos: modmailConvos },
            autoModRuleCount,
            autoModTemplates: AUTOMOD_TEMPLATES,
            isDemo,
            subredditName,
            weeksCollected,
            tzOffset,
            surgeOn:          surgeEnabled,
            initialTab:       pendingTab,
            preventedToday,
            reasonDigest,
            hasApiKey,
            networkStats,
          } as any)
          // Warm up the realtime channel so navigation works on first click.
          // The channel subscriber needs an active connection before nav messages arrive.
          try { await context.realtime.send('modops_updates', { type: 'ping' } as any) } catch { /* non-fatal */ }
          break

        case 'refreshQueue':
          // Heartbeat — re-send current queue so the live indicator stays green
          hook.postMessage({ type: 'queueUpdate', queue: queueItems } as any)
          break

        case 'remove': {
          const item = queueItems.find(q => q.postId === msg.postId as string)
          if (item) hook.postMessage({ type: 'queueUpdate', queue: await handleRemove(item) } as any)
          break
        }

        case 'openRemoveReason': {
          const postId     = msg.postId as string
          const authorName = (msg.authorName as string) ?? ''
          setRemovalTarget({ postId, authorName })
          context.ui.showForm(removeReasonForm)
          break
        }

        case 'getUsernotes': {
          const username = msg.username as string
          const notes = await getUserNotes(context.kvStore, username)
          hook.postMessage({ type: 'usernotesData', username, notes } as any)
          break
        }

        case 'addUsernote': {
          const uname = msg.username as string
          const pid   = (msg.postId as string) ?? ''
          setNoteTarget({ username: uname, postId: pid })
          context.ui.showForm(addNoteForm)
          break
        }

        case 'approve': {
          const item = queueItems.find(q => q.postId === msg.postId as string)
          if (item) hook.postMessage({ type: 'queueUpdate', queue: await handleApprove(item) } as any)
          break
        }

        case 'view': {
          const item = queueItems.find(q => q.postId === msg.postId as string)
          if (item) {
            const { queue, url } = await handleView(item)
            hook.postMessage({ type: 'queueUpdate', queue } as any)
            if (url) {
              try { context.ui.navigateTo(url) } catch { /* no-op */ }
              hook.postMessage({ type: 'openUrl', url, label: 'View post on Reddit' } as any)
            }
          }
          break
        }

        case 'flag':
          context.ui.showForm(flagReporterForm)
          break

        case 'openModmail': {
          setPendingNavUrl('https://mod.reddit.com/mail/all')
          hook.unmount()
          context.ui.showForm(mailNavForm)
          break
        }

        case 'replyModmail': {
          const convoId = msg.convoId as string
          const replyUrl = convoId
            ? `https://mod.reddit.com/mail/inprogress/${convoId}`
            : 'https://mod.reddit.com/mail/all'
          setPendingNavUrl(replyUrl)
          hook.unmount()
          context.ui.showForm(mailNavForm)
          break
        }

        case 'addTemplate': {
          const newCount = await handleAddTemplate(msg.templateId as string)
          hook.postMessage({ type: 'templateDone', newCount } as any)
          break
        }

        case 'saveSettings': {
          const existing = await readJson<AppSettings>(context.kvStore, keys.settings())
          await writeJson(context.kvStore, keys.settings(), {
            trustGreenThreshold: config.trust.greenThreshold,
            trustRedThreshold:   config.trust.redThreshold,
            surgeAlertEnabled:   msg.surgeOn as boolean,
            surgeLeadTimeHours:  2,
            demoMode:            msg.demoMode as boolean,
            timezoneOffsetHours: msg.timezone as number,
            anthropicApiKey:     (msg.apiKey as string)?.trim() || existing?.anthropicApiKey || '',
          })
          context.ui.showToast('Settings saved — reload to apply')
          break
        }

        case 'aiHandoffSummary': {
          const h = await getHandoffSummary(context.kvStore)
          if (!h?.actioned.length) { hook.postMessage({ type: 'aiSummary', text: 'No recent actions to summarize.' } as any); break }
          const s = await readJson<AppSettings>(context.kvStore, keys.settings())
          const key = s?.anthropicApiKey ?? ''
          if (!key) { hook.postMessage({ type: 'aiSummary', text: '' } as any); break }
          hook.postMessage({ type: 'aiSummaryLoading' } as any)
          const text = await generateHandoffBriefing(h, key)
          hook.postMessage({ type: 'aiSummary', text } as any)
          break
        }

        case 'close':
          webView.unmount()
          break
      }
    },
  })

  // ─── Render (preview card + open button) ─────────────────────────────────

  const urgentItems  = queueItems.filter(q => q.isAttackFlagged || q.trustSignal.level === 'untrusted')
  const routineItems = queueItems.filter(q => !q.isAttackFlagged && q.trustSignal.level !== 'untrusted')
  const floodCount   = queueItems.filter(q => q.isAttackFlagged).length
  const showUrgent   = urgentItems.slice(0, 2)
  const showRoutine  = routineItems.slice(0, 3)
  const overflow     = Math.max(0, queueItems.length - showUrgent.length - showRoutine.length)

  // Track which tab the preview row click should open to
  const [pendingTab, setPendingTab] = useState<string>('queue')
  const openTo = (tab: string) => { setPendingTab(tab); webView.mount() }

  return (
    <blocks height="tall">
      <vstack gap="small" padding="medium" grow>

        {/* Header */}
        <hstack alignment="middle start">
          <vstack gap="none" grow>
            <text size="xlarge" weight="bold">ModOps</text>
            <text size="xsmall" color="neutral-content-weak">
              {subredditName ? `r/${subredditName}${isDemo ? '  ·  demo' : ''}` : 'Real-time mod operations dashboard'}
            </text>
          </vstack>
        </hstack>

        {/* Stats bar — clickable, opens dashboard to queue */}
        <hstack gap="small" padding="small" backgroundColor="secondary-background"
          cornerRadius="small" alignment="middle start" onPress={() => openTo('queue')}>
          <text size="xsmall" color="green" weight="bold">{team.length} online</text>
          <text size="xsmall" color="neutral-content-weak">·</text>
          <text size="xsmall">{queueItems.length} in queue</text>
          {floodCount > 0 && (
            <text size="xsmall" color="red" weight="bold">  · FLOOD: {floodCount}</text>
          )}
          {modmailCount > 0 && (
            <text size="xsmall" color="orange" weight="bold">  · {modmailCount} modmail</text>
          )}
        </hstack>

        {/* Urgent section — each row opens Queue tab */}
        {urgentItems.length > 0 ? (
          <vstack gap="small">
            <text size="xsmall" color="red" weight="bold">
              URGENT — {urgentItems.length} item{urgentItems.length !== 1 ? 's' : ''} need attention
            </text>
            {showUrgent.map(item => (
              <hstack key={item.postId} gap="small" padding="small"
                backgroundColor="secondary-background" cornerRadius="small" alignment="middle start"
                onPress={() => openTo('queue')}>
                <text size="xsmall" color={item.isAttackFlagged ? 'red' : 'orange'} weight="bold">
                  {item.isAttackFlagged ? 'FLOOD' : 'LOW SIG'}
                </text>
                <text size="xsmall" color="neutral-content" grow>
                  {truncateTitle(item.title, 44)}
                </text>
              </hstack>
            ))}
          </vstack>
        ) : (
          <hstack gap="small" padding="small" backgroundColor="secondary-background"
            cornerRadius="small" alignment="middle start" onPress={() => openTo('queue')}>
            <text size="xsmall" color="green" weight="bold">No urgent items</text>
            <text size="xsmall" color="neutral-content-weak">Queue looks healthy</text>
          </hstack>
        )}

        {/* Routine queue preview — opens Queue tab */}
        {showRoutine.length > 0 && (
          <vstack gap="small">
            <text size="xsmall" color="neutral-content-weak" weight="bold">
              For review — {routineItems.length} item{routineItems.length !== 1 ? 's' : ''}
            </text>
            {showRoutine.map(item => (
              <hstack key={item.postId} gap="small" padding="small"
                backgroundColor="secondary-background" cornerRadius="small" alignment="middle start"
                onPress={() => openTo('queue')}>
                <text size="xsmall"
                  color={item.trustSignal.level === 'trusted' ? 'green' : 'neutral-content-weak'}
                  weight="bold">
                  {item.trustSignal.level === 'trusted' ? 'HIGH' : 'MIX'}
                </text>
                <text size="xsmall" color="neutral-content" grow>
                  {truncateTitle(item.title, 48)}
                </text>
              </hstack>
            ))}
            {overflow > 0 && (
              <text size="xsmall" color="neutral-content-weak">
                +{overflow} more — open dashboard to review
              </text>
            )}
          </vstack>
        )}

        {/* Surge alert — opens Intel tab directly */}
        {surge && surge.severity !== 'low' && (
          <hstack gap="small" padding="small" backgroundColor="secondary-background"
            cornerRadius="small" alignment="middle start" onPress={() => openTo('intel')}>
            <text size="xsmall" color="orange" weight="bold">
              {surge.severity === 'critical' ? '[CRITICAL]' : '[HIGH]'}
            </text>
            <text size="xsmall" color="neutral-content" grow>
              {truncateTitle(surge.message, 52)}
            </text>
          </hstack>
        )}

        {/* Open button anchored to bottom */}
        <vstack grow alignment="bottom center">
          <button appearance="primary" size="large" onPress={() => openTo('queue')}>
            Open Dashboard
          </button>
        </vstack>

      </vstack>
    </blocks>
  )
}
