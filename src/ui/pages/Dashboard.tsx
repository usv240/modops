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
import { getLock, acquireLock }     from '../../modules/modsync/locks.js'
import { getHandoffSummary }        from '../../modules/modsync/handoff.js'
import { getCachedForecast, getWeeksCollected } from '../../modules/surge/analyzer.js'
import { isAttackFlagged }          from '../../modules/integrity/detection.js'
import { getQueue, removeFromQueue }         from '../../store/queue.js'
import { setManualTrust }                     from '../../modules/integrity/scorer.js'
import { getReasonSignal }                    from '../../modules/integrity/reasonScorer.js'
import { readJson, writeJson }                from '../../store/helpers.js'
import { keys }                               from '../../store/keys.js'
import type { AppSettings, TrustLevel }       from '../../types.js'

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
            raw.push({ postId: post.id, title: post.title, addedAt: post.createdAt.getTime(), reportCount: 0 })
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
        reporterUsername: '', trustSignal,
        isLocked: lock !== null, lockedBy: lock?.modUsername,
        isAttackFlagged: flagged,
      }
    }))
    return prioritySort(items)
  })

  const [coverageGaps] = useState<CoverageGap[]>(async () => {
    if (isDemo) return demoCoverageGaps
    return []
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
      const sub = await context.reddit.getCurrentSubreddit()
      return await getRecentModmail(context.reddit, sub.name, 3)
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

  async function handleView(item: QueueDisplayItem): Promise<QueueDisplayItem[]> {
    if (isDemo) {
      context.ui.showToast('Opening post for review...')
      return queueItems
    }
    try {
      const user = await context.reddit.getCurrentUser()
      const username = user?.username ?? 'unknown'
      const locked = await acquireLock(context.kvStore, item.postId, username)
      if (!locked) {
        context.ui.showToast(`Already being reviewed by u/${item.lockedBy ?? 'another mod'}`)
        return queueItems
      }
      const updated = queueItems.map(q =>
        q.postId === item.postId ? { ...q, isLocked: true, lockedBy: username } : q
      )
      setQueueItems(updated)
      const shortId = item.postId.startsWith('t3_') ? item.postId.slice(3) : item.postId
      context.ui.navigateTo(`https://www.reddit.com/comments/${shortId}`)
      return updated
    } catch {
      context.ui.showToast('Could not open post')
      return queueItems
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
    onMessage: (raw) => {
      const msg = raw as { type: string; data: unknown }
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
          } as any)
          break

        case 'remove': {
          const item = queueItems.find(q => q.postId === msg.postId as string)
          if (item) hook.postMessage({ type: 'queueUpdate', queue: await handleRemove(item) } as any)
          break
        }

        case 'approve': {
          const item = queueItems.find(q => q.postId === msg.postId as string)
          if (item) hook.postMessage({ type: 'queueUpdate', queue: await handleApprove(item) } as any)
          break
        }

        case 'view': {
          const item = queueItems.find(q => q.postId === msg.postId as string)
          if (item) { const q = await handleView(item); hook.postMessage({ type: 'queueUpdate', queue: q } as any) }
          break
        }

        case 'flag':
          context.ui.showForm(flagReporterForm)
          break

        case 'openModmail':
          context.ui.navigateTo('https://mod.reddit.com/mail/all')
          break

        case 'replyModmail': {
          // Navigate directly to the specific conversation for quick reply
          const convoId = msg.convoId as string
          const url = convoId
            ? `https://mod.reddit.com/mail/inprogress/${convoId}`
            : 'https://mod.reddit.com/mail/all'
          context.ui.navigateTo(url)
          break
        }

        case 'addTemplate': {
          const newCount = await handleAddTemplate(msg.templateId as string)
          hook.postMessage({ type: 'templateDone', newCount } as any)
          break
        }

        case 'saveSettings':
          await writeJson(context.kvStore, keys.settings(), {
            trustGreenThreshold: config.trust.greenThreshold,
            trustRedThreshold:   config.trust.redThreshold,
            surgeAlertEnabled:   msg.surgeOn as boolean,
            surgeLeadTimeHours:  2,
            demoMode:            msg.demoMode as boolean,
            timezoneOffsetHours: msg.timezone as number,
          })
          context.ui.showToast('Settings saved — reload to apply')
          break

        case 'close':
          webView.unmount()
          break
      }
    },
  })

  // ─── Render (preview card + open button) ─────────────────────────────────

  const urgentItems = queueItems.filter(q => q.isAttackFlagged || q.trustSignal.level === 'untrusted')
  const floodCount  = queueItems.filter(q => q.isAttackFlagged).length
  const previewItems = urgentItems.slice(0, 2)

  return (
    <blocks height="tall">
      <vstack gap="small" padding="medium" grow>

        {/* Header */}
        <hstack alignment="middle start">
          <vstack gap="none" grow>
            <text size="xlarge" weight="bold">ModOps</text>
            {subredditName !== ''
              ? <text size="xsmall" color="neutral-content-weak">r/{subredditName}{isDemo ? '  ·  demo' : ''}</text>
              : <text>{''}</text>
            }
          </vstack>
        </hstack>

        {/* Stats bar */}
        <hstack gap="small" padding="small" backgroundColor="secondary-background" cornerRadius="small" alignment="middle start">
          <text size="xsmall" color="green" weight="bold">{team.length} online</text>
          <text size="xsmall" color="neutral-content-weak">|</text>
          <text size="xsmall">{queueItems.length} in queue</text>
          {floodCount > 0 && (
            <text size="xsmall" color="red" weight="bold">| FLOOD: {floodCount}</text>
          )}
          {modmailCount > 0 && (
            <text size="xsmall" color="orange" weight="bold">| {modmailCount} modmail</text>
          )}
        </hstack>

        {/* Top urgent items preview */}
        {previewItems.length > 0
          ? (
            <vstack gap="small">
              <text size="xsmall" color="red" weight="bold">
                URGENT — {urgentItems.length} item{urgentItems.length !== 1 ? 's' : ''} need attention
              </text>
              {previewItems.map(item => (
                <hstack
                  key={item.postId}
                  gap="small"
                  padding="small"
                  backgroundColor="secondary-background"
                  cornerRadius="small"
                  alignment="middle start"
                >
                  <text size="xsmall" color="red" weight="bold">
                    {item.isAttackFlagged ? 'FLOOD' : 'LOW SIG'}
                  </text>
                  <text size="xsmall" color="neutral-content" grow>
                    {truncateTitle(item.title, 48)}
                  </text>
                </hstack>
              ))}
            </vstack>
          )
          : (
            <vstack gap="none" padding="small" backgroundColor="secondary-background" cornerRadius="small" alignment="middle start">
              <text size="xsmall" color="green" weight="bold">Queue looks clear</text>
              <text size="xsmall" color="neutral-content-weak">No urgent items at this time</text>
            </vstack>
          )
        }

        {/* Spacer + open button */}
        <vstack grow alignment="bottom center">
          <button appearance="primary" size="large" onPress={() => webView.mount()}>
            Open Dashboard
          </button>
        </vstack>

      </vstack>
    </blocks>
  )
}
