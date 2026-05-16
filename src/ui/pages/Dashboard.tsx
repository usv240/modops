import { Devvit, useChannel, useState, useForm } from '@devvit/public-api'
import type { PresenceEntry, SurgePrediction, HandoffSummary, QueueDisplayItem, CoverageGap } from '../../types.js'
import { ModPresence }        from '../components/ModPresence.js'
import { SurgeCard }          from '../components/SurgeCard.js'
import { HandoffSummaryView } from '../components/HandoffSummary.js'
import { QueuePressure }      from '../components/QueuePressure.js'
import { TrustBadge }         from '../components/TrustBadge.js'
import { StatsBar }           from '../components/StatsBar.js'
import { CoverageGapCard }    from '../components/CoverageGapCard.js'
import { DataCollectingCard } from '../components/DataCollectingCard.js'
import { RulesTab }           from '../components/RulesTab.js'
import { ModmailCard }        from '../components/ModmailCard.js'
import { config }             from '../../config.js'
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

// Falls back to config.demo.enabled if no saved setting exists yet
const DEFAULT_DEMO = config.demo.enabled

const TZ_OPTIONS = [
  { label: 'UTC−8 Pacific',   value: -8   },
  { label: 'UTC−7 Mountain',  value: -7   },
  { label: 'UTC−6 Central',   value: -6   },
  { label: 'UTC−5 Eastern',   value: -5   },
  { label: 'UTC+0 London',    value:  0   },
  { label: 'UTC+1 CET',       value:  1   },
  { label: 'UTC+2 EET',       value:  2   },
  { label: 'UTC+5.5 India',   value:  5.5 },
  { label: 'UTC+8 Singapore', value:  8   },
  { label: 'UTC+9 Japan',     value:  9   },
  { label: 'UTC+10 Sydney',   value: 10   },
]

// Sort queue so the most urgent items appear first:
// attack-flagged → untrusted reporters → neutral → trusted
// within each tier, higher report count wins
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

  // ─── State ────────────────────────────────────────────────────────────────

  const [tab,          setTab]          = useState<'queue' | 'intel' | 'rules'>('queue')
  const [addingRuleId,  setAddingRuleId]  = useState<string | null>(null)
  const [templatePage,  setTemplatePage]  = useState(0)
  const [showTeam,     setShowTeam]     = useState(false)
  const [showSettings, setShowSettings] = useState(false)
  const [tzIndex,      setTzIndex]      = useState(4)
  const [surgeOn,      setSurgeOn]      = useState(true)
  const [settingSaved, setSettingSaved] = useState(false)

  // isDemo loaded from KV so Settings page toggle takes effect on next open
  const [isDemo] = useState<boolean>(async () => {
    const settings = await readJson<AppSettings>(context.kvStore, keys.settings())
    const demo = settings?.demoMode ?? DEFAULT_DEMO
    console.log(`[ModOps] Demo mode: ${demo} (source: ${settings ? 'KV settings' : 'config default'})`)
    return demo
  })

  const [subredditName] = useState<string>(async () => {
    try {
      const sub = await context.reddit.getCurrentSubreddit()
      return sub.name
    } catch { return '' }
  })

  const [team, setTeam] = useState<PresenceEntry[]>(async () => {
    if (isDemo) return demoPresence
    return await getActiveTeam(context.kvStore)
  })

  const [pendingCount, setPendingCount] = useState<number>(async () => {
    if (isDemo) return demoHandoff.pendingCount
    const h = await getHandoffSummary(context.kvStore)
    return h?.pendingCount ?? 0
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

    // Merge trigger-sourced items with recent posts from Reddit API so the
    // queue is never empty on a fresh install.
    const [raw, sub] = await Promise.all([
      getQueue(context.kvStore),
      context.reddit.getCurrentSubreddit().catch(() => null),
    ])

    // Supplement with recent posts that may not have been reported through Devvit yet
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
      } catch { /* non-fatal — fall back to trigger-sourced items only */ }
    }

    const items = await Promise.all(raw.slice(0, 20).map(async entry => {
      const lock    = await getLock(context.kvStore, entry.postId)
      const flagged = await isAttackFlagged(context.kvStore, entry.postId)

      // Use per-reason reliability signal if this entry has a reason recorded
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
        postId:           entry.postId,
        title:            entry.title,
        reporterUsername: '',
        trustSignal,
        isLocked:         lock !== null,
        lockedBy:         lock?.modUsername,
        isAttackFlagged:  flagged,
      }
    }))
    return prioritySort(items)
  })

  const [coverageGaps] = useState<CoverageGap[]>(async () => {
    if (isDemo) return demoCoverageGaps
    return []
  })

  const [weeksCollected] = useState<number>(async () => {
    if (isDemo) return config.surge.weeksOfHistory  // demo = fully trained
    return await getWeeksCollected(context.kvStore)
  })

  const [tzOffset] = useState<number>(async () => {
    const settings = await readJson<AppSettings>(context.kvStore, keys.settings())
    return settings?.timezoneOffsetHours ?? 0
  })

  // Modmail — unread count and recent conversations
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

  // AutoMod — current rule count from wiki (-1 = API unavailable)
  const [autoModRuleCount] = useState<number>(async () => {
    if (isDemo) return demoAutoModRuleCount
    try {
      const sub  = await context.reddit.getCurrentSubreddit()
      const wiki = await (context.reddit as any).getWikiPage(sub.name, 'config/automoderator')
      const count = countRules(String(wiki?.content ?? ''))
      console.log(`[ModOps][AutoMod] wiki read OK — ${count} rules found`)
      return count
    } catch (e) {
      console.log(`[ModOps][AutoMod] wiki read failed: ${(e as Error).message}`)
      return -1
    }
  })

  // Record this mod as online when they open the dashboard
  const [_hb] = useState<null>(async () => {
    if (!isDemo) {
      try {
        const user = await context.reddit.getCurrentUser()
        if (user?.username) {
          console.log(`[ModOps] Dashboard opened by u/${user.username}`)
          await heartbeat(context.kvStore, user.username, null)
          const active = await getActiveTeam(context.kvStore)
          await context.realtime.send('modops_updates', { type: 'presence', data: active })
        }
      } catch { /* non-fatal */ }
    }
    return null
  })

  // API probe — runs once on mount, logs which Reddit APIs are available
  // Check results in: npx devvit playtest terminal
  const [_apiProbe] = useState<null>(async () => {
    if (isDemo) return null
    try {
      const sub = await context.reddit.getCurrentSubreddit()

      // Probe 1: Wiki pages (needed for AutoMod templates)
      try {
        const wiki = await (context.reddit as any).getWikiPage({
          subredditName: sub.name, page: 'config/automoderator',
        })
        console.log(`[ModOps][API] ✅ getWikiPage — AutoMod length: ${String(wiki?.content ?? '').length} chars`)
      } catch (e) {
        console.log(`[ModOps][API] ❌ getWikiPage — ${(e as Error).message}`)
      }

      // Probe 2: Modmail conversations (needed for modmail quick view)
      try {
        const convos = await (context.reddit as any).getModMailConversations({
          subredditName: sub.name, state: 'inprogress', limit: 3,
        })
        console.log(`[ModOps][API] ✅ getModMailConversations — ${Array.isArray(convos) ? convos.length : '?'} convos`)
      } catch (e) {
        console.log(`[ModOps][API] ❌ getModMailConversations — ${(e as Error).message}`)
      }

      // Probe 3: updateWikiPage (needed for AutoMod write)
      console.log(`[ModOps][API] ℹ updateWikiPage — will test on first template add`)

    } catch (e) {
      console.log(`[ModOps][API] probe failed: ${(e as Error).message}`)
    }
    return null
  })

  // ─── Flag reporter form ───────────────────────────────────────────────────

  const [flagTargetUsername, setFlagTargetUsername] = useState<string>('')

  const flagReporterForm = useForm(
    {
      title:  'Flag reporter',
      fields: [
        {
          name:    'username',
          label:   'Reporter username',
          type:    'string' as const,
          required: true,
        },
        {
          name:    'trusted',
          label:   'Mark as',
          type:    'select' as const,
          options: [
            { label: 'Trusted — reports are usually valid',     value: 'true'  },
            { label: 'Untrusted — reports are often bad faith', value: 'false' },
          ],
          multiSelect: false,
          required: true,
        },
      ],
    },
    async (values) => {
      const username = (values.username as string ?? flagTargetUsername).trim()
      const trusted  = (values.trusted as string[])[0] === 'true'
      if (!username) return
      if (!isDemo) {
        await setManualTrust(context.kvStore, username, trusted)
      }
      context.ui.showToast(
        `u/${username} marked as ${trusted ? 'trusted' : 'untrusted'}`
      )
    }
  )

  // ─── Real-time ────────────────────────────────────────────────────────────

  const channel = useChannel({
    name: 'modops_updates',
    onMessage: (raw) => {
      const msg = raw as { type: string; data: unknown }
      if (msg.type === 'presence')    setTeam(msg.data as PresenceEntry[])
      if (msg.type === 'queue_count') setPendingCount(msg.data as number)
      if (msg.type === 'surge')       setSurge(msg.data as SurgePrediction)
      if (msg.type === 'attack_detected') {
        const { postId } = msg.data as { postId: string }
        setQueueItems(prioritySort(queueItems.map(q =>
          q.postId === postId ? { ...q, isAttackFlagged: true } : q
        )))
      }
    },
  })
  channel.subscribe()

  // ─── Actions ──────────────────────────────────────────────────────────────

  async function handleRemove(item: QueueDisplayItem): Promise<void> {
    const removeLocal = (): void => {
      const updated = queueItems.filter(q => q.postId !== item.postId)
      setQueueItems(updated)
      setPendingCount(Math.max(0, pendingCount - 1))
    }

    if (isDemo) {
      removeLocal()
      context.ui.showToast(`Removed: "${truncateTitle(item.title, 40)}"`)
      return
    }

    try {
      const post = await context.reddit.getPostById(item.postId)
      await post.remove(false)
      await removeFromQueue(context.kvStore, item.postId)
      removeLocal()
      await context.realtime.send('modops_updates', {
        type: 'queue_count', data: Math.max(0, pendingCount - 1),
      })
    } catch {
      context.ui.showToast('Could not remove — check mod permissions')
    }
  }

  async function handleApprove(item: QueueDisplayItem): Promise<void> {
    const approveLocal = (): void => {
      const updated = queueItems.filter(q => q.postId !== item.postId)
      setQueueItems(updated)
      setPendingCount(Math.max(0, pendingCount - 1))
    }

    if (isDemo) {
      approveLocal()
      context.ui.showToast(`Approved: "${truncateTitle(item.title, 40)}"`)
      return
    }

    try {
      const post = await context.reddit.getPostById(item.postId)
      await post.approve()
      await removeFromQueue(context.kvStore, item.postId)
      approveLocal()
      await context.realtime.send('modops_updates', {
        type: 'queue_count', data: Math.max(0, pendingCount - 1),
      })
    } catch {
      context.ui.showToast('Could not approve — check mod permissions')
    }
  }

  async function handleReview(item: QueueDisplayItem): Promise<void> {
    if (isDemo) {
      context.ui.showToast('Opening post for review…')
      return
    }
    const user = await context.reddit.getCurrentUser()
    const username = user?.username ?? 'unknown'
    const locked = await acquireLock(context.kvStore, item.postId, username)
    if (!locked) {
      context.ui.showToast(`Already being reviewed by u/${item.lockedBy ?? 'another mod'}`)
      return
    }
    setQueueItems(queueItems.map(q =>
      q.postId === item.postId ? { ...q, isLocked: true, lockedBy: username } : q
    ))
    const shortId = item.postId.startsWith('t3_') ? item.postId.slice(3) : item.postId
    context.ui.navigateTo(`https://www.reddit.com/comments/${shortId}`)
  }

  // ─── Split queue into urgent vs routine for section headers ───────────────

  const urgentItems  = queueItems.filter(q => q.isAttackFlagged || q.trustSignal.level === 'untrusted')
  const routineItems = queueItems.filter(q => !q.isAttackFlagged && q.trustSignal.level !== 'untrusted')

  // ─── Render ───────────────────────────────────────────────────────────────

  return (
    <blocks height="tall">
      <vstack gap="small" padding="small" grow>

        {/* Header — single row */}
        <hstack alignment="middle start" gap="small">
          <text size="large" weight="bold" grow>
            {subredditName !== '' ? `ModOps  r/${subredditName}` : 'ModOps'}
          </text>
          <button size="small" appearance="plain" onPress={() => context.ui.showForm(flagReporterForm)}>
            Flag
          </button>
          <button size="small" appearance="plain" onPress={() => setShowSettings(!showSettings)}>
            Settings
          </button>
          <button size="small" appearance="plain" onPress={() => setShowTeam(!showTeam)}>
            {showTeam ? 'Hide' : `${team.length} online`}
          </button>
        </hstack>

        {/* Inline settings panel */}
        {showSettings
          ? (
            <vstack gap="small" padding="small" backgroundColor="secondary-background" cornerRadius="small">
              <text size="small" weight="bold">Settings</text>
              <hstack gap="small" alignment="middle start">
                <text size="xsmall" color="neutral-content-weak" grow>Timezone</text>
                <text size="xsmall" weight="bold">{TZ_OPTIONS[tzIndex]?.label ?? 'UTC'}</text>
              </hstack>
              <hstack gap="small">
                <button size="small" appearance="plain" onPress={() => setTzIndex(Math.max(0, tzIndex - 1))}>Prev</button>
                <button size="small" appearance="plain" onPress={() => setTzIndex(Math.min(TZ_OPTIONS.length - 1, tzIndex + 1))}>Next</button>
              </hstack>
              <hstack gap="small" alignment="middle start">
                <text size="xsmall" color="neutral-content-weak" grow>Surge alerts</text>
                <button size="small" appearance="plain" onPress={() => setSurgeOn(!surgeOn)}>
                  {surgeOn ? 'On — turn off' : 'Off — turn on'}
                </button>
              </hstack>
              <hstack gap="small" alignment="middle start">
                <text size="xsmall" color="neutral-content-weak" grow>Data mode</text>
                <text size="xsmall" weight="bold">{isDemo ? 'Demo' : 'Live'}</text>
              </hstack>
              <text size="xsmall" color="neutral-content-weak">
                {isDemo ? 'Showing demo data. Save settings below to switch modes.' : 'Showing live data from your subreddit.'}
              </text>
              <hstack gap="small">
                <button
                  size="small"
                  appearance="primary"
                  onPress={async () => {
                    const tzOffset = TZ_OPTIONS[tzIndex]?.value ?? 0
                    await writeJson(context.kvStore, keys.settings(), {
                      trustGreenThreshold: config.trust.greenThreshold,
                      trustRedThreshold:   config.trust.redThreshold,
                      surgeAlertEnabled:   surgeOn,
                      surgeLeadTimeHours:  2,
                      demoMode:            isDemo,
                      timezoneOffsetHours: tzOffset,
                    })
                    setSettingSaved(true)
                    context.ui.showToast('Settings saved — reload to apply')
                    setShowSettings(false)
                  }}
                >
                  {settingSaved ? 'Saved' : 'Save'}
                </button>
                <button size="small" appearance="plain" onPress={() => setShowSettings(false)}>Cancel</button>
              </hstack>
            </vstack>
          )
          : <text>{''}</text>
        }

        {/* Stats bar — always visible */}
        <StatsBar team={team} handoff={handoff} queueItems={queueItems} modmailCount={modmailCount} />

        {/* Tab bar */}
        <hstack gap="small" alignment="middle start">
          <button
            size="small"
            appearance={tab === 'queue' ? 'primary' : 'secondary'}
            onPress={() => setTab('queue')}
          >
            Queue ({queueItems.length})
          </button>
          <button
            size="small"
            appearance={tab === 'intel' ? 'primary' : 'secondary'}
            onPress={() => setTab('intel')}
          >
            Intel
          </button>
          <button
            size="small"
            appearance={tab === 'rules' ? 'primary' : 'secondary'}
            onPress={() => setTab('rules')}
          >
            Rules
          </button>
          {isDemo && (
            <text size="xsmall" color="neutral-content-weak">demo</text>
          )}
        </hstack>

        {/* ── QUEUE TAB ─────────────────────────────────────────────────────── */}
        {tab === 'queue'
          ? (
            <vstack gap="small" grow>
              {queueItems.length === 0 && (
                <vstack gap="small" alignment="middle center" padding="medium">
                  <text size="large" weight="bold" color="green">All clear</text>
                  <text size="small" color="neutral-content-weak">Queue is empty — great work.</text>
                </vstack>
              )}

              {urgentItems.map(item => (
                <QueueCard
                  key={item.postId}
                  item={item}
                  onRemove={() => { void handleRemove(item) }}
                  onApprove={() => { void handleApprove(item) }}
                  onReview={() => { void handleReview(item) }}
                />
              ))}

              {routineItems.map(item => (
                <QueueCard
                  key={item.postId}
                  item={item}
                  onRemove={() => { void handleRemove(item) }}
                  onApprove={() => { void handleApprove(item) }}
                  onReview={() => { void handleReview(item) }}
                />
              ))}
            </vstack>
          )
          : tab === 'intel'
            ? (
              /* ── INTEL TAB ──────────────────────────────────────────────────── */
              <vstack gap="small" grow>
                <ModmailCard
                  convos={modmailConvos}
                  unreadCount={modmailCount}
                  onOpen={() => context.ui.navigateTo('https://mod.reddit.com/mail/all')}
                />

                {surge && surge.severity !== 'low'
                  ? <SurgeCard prediction={surge} />
                  : <DataCollectingCard
                      feature="Surge Prediction"
                      weeksNeeded={config.surge.weeksOfHistory}
                      weeksIn={weeksCollected}
                    />
                }

                {coverageGaps.length > 0
                  ? <CoverageGapCard gaps={coverageGaps} />
                  : <DataCollectingCard
                      feature="Coverage Gap Analysis"
                      weeksNeeded={config.surge.weeksOfHistory}
                      weeksIn={weeksCollected}
                    />
                }

                {handoff && handoff.actioned.length > 0
                  ? <HandoffSummaryView summary={handoff} />
                  : <text size="small" color="neutral-content-weak">
                      No handoff yet — actions appear here as mods review items.
                    </text>
                }
              </vstack>
            )
            : (
              /* ── RULES TAB ──────────────────────────────────────────────────── */
              <RulesTab
                templates={AUTOMOD_TEMPLATES}
                ruleCount={autoModRuleCount}
                addingId={addingRuleId}
                page={templatePage}
                totalPages={Math.ceil(AUTOMOD_TEMPLATES.length / 3)}
                onPrevPage={() => setTemplatePage(Math.max(0, templatePage - 1))}
                onNextPage={() => setTemplatePage(Math.min(Math.ceil(AUTOMOD_TEMPLATES.length / 3) - 1, templatePage + 1))}
                onAdd={async (template) => {
                  setAddingRuleId(template.id)
                  if (isDemo) {
                    await new Promise(r => setTimeout(r, 600))
                    context.ui.showToast(`"${template.name}" added to AutoMod (demo)`)
                    setAddingRuleId(null)
                    return
                  }
                  try {
                    const sub  = await context.reddit.getCurrentSubreddit()
                    const wiki = await (context.reddit as any).getWikiPage(sub.name, 'config/automoderator')
                    const existing  = String(wiki?.content ?? '')
                    const separator = existing.trim() ? '\n\n---\n\n' : ''
                    await (context.reddit as any).updateWikiPage({
                      subredditName: sub.name,
                      page:          'config/automoderator',
                      content:       existing + separator + template.yaml.trim(),
                      reason:        `Added "${template.name}" via ModOps`,
                    })
                    context.ui.showToast(`"${template.name}" added to AutoMod`)
                    console.log(`[ModOps][AutoMod] Added template: ${template.id}`)
                  } catch (e) {
                    context.ui.showToast('Could not update AutoMod — check wiki permissions')
                    console.log(`[ModOps][AutoMod] Add failed: ${(e as Error).message}`)
                  }
                  setAddingRuleId(null)
                }}
              />
            )
        }

      </vstack>
    </blocks>
  )
}

// ─── Queue card sub-component ─────────────────────────────────────────────────

type QueueCardProps = {
  key?:      string
  item:      QueueDisplayItem
  onRemove:  () => void
  onApprove: () => void
  onReview:  () => void
}

function QueueCard({ item, onRemove, onApprove, onReview }: QueueCardProps): JSX.Element {
  const isUrgent   = item.isAttackFlagged || item.trustSignal.level === 'untrusted'
  const badgeColor = item.isAttackFlagged ? 'red' : 'caution'
  const badgeText  = item.isAttackFlagged ? 'FLOOD DETECTED' : 'Low signal reporter'

  if (!isUrgent) {
    // Compact single-row layout for routine items
    return (
      <hstack
        gap="small"
        padding="small"
        backgroundColor="secondary-background"
        cornerRadius="small"
        alignment="middle start"
      >
        <text size="xsmall" color={signalColor(item.trustSignal.level)} weight="bold">
          {signalDot(item.trustSignal.level)}
        </text>
        <text size="xsmall" grow>{truncateTitle(item.title, 34)}</text>
        {item.isLocked
          ? <text size="xsmall" color="neutral-content-weak">Locked by {item.lockedBy ?? ''}</text>
          : (
            <hstack gap="small">
              <button size="small" appearance="secondary" onPress={onRemove}>Remove</button>
              <button size="small" appearance="secondary" onPress={onApprove}>Approve</button>
              <button size="small" appearance="plain"     onPress={onReview}>View</button>
            </hstack>
          )
        }
      </hstack>
    )
  }

  // Full 3-row layout for urgent items — badge + title + signal+reason+buttons
  const shortReason = item.trustSignal.reason.length > 42
    ? item.trustSignal.reason.slice(0, 39) + '...'
    : item.trustSignal.reason

  return (
    <vstack
      gap="small"
      padding="small"
      backgroundColor="secondary-background"
      cornerRadius="small"
    >
      <text size="xsmall" color={badgeColor} weight="bold">{badgeText}</text>

      <hstack gap="small" alignment="middle start">
        <text size="small" weight="bold" grow>{truncateTitle(item.title, 48)}</text>
        {item.isLocked
          ? <text size="xsmall" color="neutral-content-weak">Locked by {item.lockedBy ?? ''}</text>
          : <text>{''}</text>
        }
      </hstack>

      <hstack gap="small" alignment="middle start">
        <text size="xsmall" color={signalColor(item.trustSignal.level)} weight="bold">
          {signalDot(item.trustSignal.level)}
        </text>
        <text size="xsmall" color="neutral-content-weak" grow>{shortReason}</text>
        {item.isLocked
          ? <text>{''}</text>
          : (
            <hstack gap="small">
              <button size="small" appearance="secondary" onPress={onRemove}>Remove</button>
              <button size="small" appearance="secondary" onPress={onApprove}>Approve</button>
              <button size="small" appearance="plain"     onPress={onReview}>View</button>
            </hstack>
          )
        }
      </hstack>
    </vstack>
  )
}

function signalColor(level: 'trusted' | 'neutral' | 'untrusted'): string {
  switch (level) {
    case 'trusted':   return 'green'
    case 'untrusted': return 'red'
    default:          return 'caution'
  }
}

function signalDot(level: 'trusted' | 'neutral' | 'untrusted'): string {
  switch (level) {
    case 'trusted':   return 'High signal'
    case 'untrusted': return 'Low signal'
    default:          return 'Mixed signal'
  }
}
