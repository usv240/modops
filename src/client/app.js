
import { navigateTo, context as devvitCtx } from '@devvit/web/client'

// ── State ──────────────────────────────────────────────────────────────────
let S            = null
let currentTab   = 'queue'
let tplPage      = 0
let showSettings = false
let showTeam     = false
let showHelp     = false
let tzIdx        = 4
let surgeOn      = true
let demoMode     = false   // local settings copy — toggled before save
let addingTpl    = null
let notesModal   = null  // { username, postId, notes }

const sessionStats  = { removed: 0, approved: 0 }
let   _sessionToken    = ''   // issued by /api/init, sent as X-Token on all POSTs
const _mmDrafts        = {}   // convoId → draft text
let   _mmDraftLoading  = null // convoId currently loading
const _postContent  = new Map()  // postId → { selftext, url, loading }
const _pendingActions = new Map() // postId → { type, timeoutId, item }
const _suggestions    = new Map() // postId → { action, confidence, reason, loading }
const noteCounts   = {}   // username → cached note count from last fetch
let   _lastDataAt  = Date.now()
const _expanded    = new Set()  // postIds of expanded queue cards
let   _handoffExp  = false      // handoff log expanded to show all actions
let   _tooltip     = null       // which section tooltip is open (null = none)

// ── Demo data — shown when demo mode is on and queue/handoff are empty ─────
const DEMO_QUEUE = [
  {
    postId: 'demo_flood1',
    title: 'Make $500/day from home — GUARANTEED (no experience needed) [LINK]',
    authorName: 'fastcash_promo99',
    trustSignal: { level: 'untrusted', score: 0.08, reason: 'Spam', reportCount: 11 },
    isLocked: false, isAttackFlagged: true,
  },
  {
    postId: 'demo_flood2',
    title: 'Earn passive income in 2 days — click here NOW (not a scam)',
    authorName: 'fastcash_promo99',
    trustSignal: { level: 'untrusted', score: 0.08, reason: 'Spam', reportCount: 9 },
    isLocked: false, isAttackFlagged: true,
  },
  {
    postId: 'demo_lowsig1',
    title: 'This mod team is corrupt and silencing people for no reason',
    authorName: 'angry_lurker_2019',
    trustSignal: { level: 'untrusted', score: 0.18, reason: 'Harassment or bullying', reportCount: 4 },
    isLocked: false, isAttackFlagged: false,
  },
  {
    postId: 'demo_routine1',
    title: 'Best coffee shops in NYC — my top 10 picks after 3 years of searching',
    authorName: 'coffee_wanderer',
    trustSignal: { level: 'neutral', score: 0.52, reason: 'Off-topic', reportCount: 1 },
    isLocked: true, lockedBy: 'mod_alice', lockedAt: Date.now() - 95000, isAttackFlagged: false,
  },
  {
    postId: 'demo_routine2',
    title: 'Anyone else think the new season finale was way too rushed?',
    authorName: 'tv_critic_fan',
    trustSignal: { level: 'trusted', score: 0.81, reason: 'Misinformation', reportCount: 2 },
    isLocked: false, isAttackFlagged: false,
  },
]

const DEMO_HANDOFF = {
  since: Date.now() - 4 * 3600 * 1000,
  actioned: [
    { postTitle: 'Crypto giveaway — send 0.01 BTC get 0.1 back (100% real)', action: 'removed', byMod: 'mod_alice', at: Date.now() - 3200000 },
    { postTitle: 'Help identifying this plant found in my garden', action: 'approved', byMod: 'mod_bob', at: Date.now() - 2800000 },
    { postTitle: 'RANT: mods here are literal fascists', action: 'removed', byMod: 'mod_alice', at: Date.now() - 2100000 },
    { postTitle: 'Weekly discussion thread — what are you reading?', action: 'approved', byMod: 'mod_bob', at: Date.now() - 1500000 },
    { postTitle: 'This post was reported but seems fine to me', action: 'ignored', byMod: 'mod_alice', at: Date.now() - 800000 },
  ],
}

const DEMO_TEAM = [
  { username: 'mod_alice', actionsTaken: 7, currentItem: null,         lastSeen: Date.now() - 55000 },
  { username: 'mod_bob',   actionsTaken: 5, currentItem: 'demo_flood1', lastSeen: Date.now() - 20000 },
]

const DEMO_MODMAIL = {
  count: 3,
  convos: [
    { id: 'demo_mm1', subject: 'Appeal — I was wrongly banned last week', author: 'unfairban_appeal', isNew: true },
    { id: 'demo_mm2', subject: 'Why was my post removed? It follows all rules', author: 'confused_poster', isNew: true },
    { id: 'demo_mm3', subject: 'Spam bot reports — cluster of accounts promoting same link', author: 'helpful_mod_tip', isNew: false },
  ],
}

// Track postIds the user has actioned this session (so they disappear immediately)
const _actioned = new Set()

const DEMO_SURGE = {
  severity: 'high',
  message: 'Queue surge predicted in ~2 hours — Sunday 8:00 PM window',
  confidence: 0.82,
  currentRatio: 2.4,
}

const DEMO_COVERAGE_GAPS = [
  { label: 'Sunday 8:00 PM — 3.1× average volume, historically high load' },
  { label: 'Friday 6:00 PM — 2.4× average volume, historically high load' },
  { label: 'Saturday 12:00 PM — 2.1× average volume, historically high load' },
]

const DEMO_REASON_DIGEST = [
  { reason: 'Spam',                  actionRate: 0.89, label: 'High signal',  reportCount: 47 },
  { reason: 'Harassment or bullying',actionRate: 0.72, label: 'High signal',  reportCount: 31 },
  { reason: 'Misinformation',        actionRate: 0.58, label: 'Mixed signal', reportCount: 18 },
  { reason: 'Off-topic',             actionRate: 0.31, label: 'Low signal',   reportCount: 22 },
]

// In demo mode always return demo data so the dashboard looks full regardless of real store state
function demoQueue()   {
  const base = S?.isDemo ? DEMO_QUEUE : S?.queue ?? []
  return base.filter(q => !_actioned.has(q.postId))
}
function demoTeam()    { return S?.isDemo ? DEMO_TEAM     : S?.team     ?? [] }
function demoHandoff() { return S?.isDemo ? DEMO_HANDOFF  : S?.handoff  ?? null }
function demoMail()    { return S?.isDemo ? DEMO_MODMAIL  : S?.modmail  ?? { count: 0, convos: [] } }

const TZ = [
  { l: 'UTC-8 Pacific',   v: -8   },
  { l: 'UTC-7 Mountain',  v: -7   },
  { l: 'UTC-6 Central',   v: -6   },
  { l: 'UTC-5 Eastern',   v: -5   },
  { l: 'UTC+0 London',    v:  0   },
  { l: 'UTC+1 CET',       v:  1   },
  { l: 'UTC+2 EET',       v:  2   },
  { l: 'UTC+5.5 India',   v:  5.5 },
  { l: 'UTC+8 Singapore', v:  8   },
  { l: 'UTC+9 Japan',     v:  9   },
  { l: 'UTC+10 Sydney',   v:  10  },
]

// ── API bridge — fetch-based (Devvit Web architecture) ─────────────────────
// context.username is only available server-side for trigger/menu calls.
// For client fetch() calls, we get the username from the CLIENT-SIDE Devvit
// context (@devvit/web/client) and send it as X-Caller so the server can
// verify it against the mod list.
async function apiPost(path, body = {}) {
  try {
    const headers = { 'Content-Type': 'application/json' }
    if (_sessionToken) headers['X-Token'] = _sessionToken
    const res = await fetch(path, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
    })
    return await res.json()
  } catch (e) { return null }
}

// send() — maps old message types to fetch API calls
async function send(data) {
  const { type, ...rest } = data
  switch (type) {
    case 'ready': return // no-op in new arch
    case 'openUrl': if (rest.url) navigateTo(String(rest.url)); return
    case 'approve':         console.log('[ModOps] Approve clicked', rest.postId); await apiPost('/api/approve', { postId: rest.postId }); break
    case 'view':            { const r = await apiPost('/api/view', { postId: rest.postId, commentId: rest.commentId ?? null }); if (r?.url) navigateTo(r.url); } break
    case 'flag':            showToast('Tap an author name in the queue to view and flag their report history.', 'info'); return
    case 'openModmail':     navigateTo('https://mod.reddit.com/mail/all'); return
    case 'replyModmail':    navigateTo(`https://mod.reddit.com/mail/all/${rest.convoId ?? ''}`); return
    case 'addTemplate':     { addingTpl = rest.templateId; renderContent(); const r = await apiPost('/api/add-automod', { templateId: rest.templateId }); addingTpl = null; if (S) S.autoModRuleCount = (S.autoModRuleCount ?? 0) + 1; renderContent(); } break
    case 'saveSettings':    await apiPost('/api/save-settings', { timezone: rest.timezone, surgeOn: rest.surgeOn, demoMode: rest.demoMode, apiKey: rest.apiKey }); break
    case 'aiHandoffSummary': {
      _aiLoading = true; _aiSummary = ''; renderContent()
      const r = await apiPost('/api/ai-briefing', {})
      _aiLoading = false
      if (!r)          _aiSummary = '⚠ Request failed — try reopening the app.'
      else if (r.error) _aiSummary = `⚠ ${r.error}`
      else              _aiSummary = r.text || '⚠ No summary returned.'
      renderContent()
      return
    }
    default: console.log('[ModOps] unhandled send type:', type)
  }
}

function applyTheme(theme) {
  const dark = theme === 'dark'
  document.body.classList.toggle('dark',  dark)
  document.body.classList.toggle('light', !dark)
}

// Theme messages from Reddit still come via postMessage
window.addEventListener('message', (e) => {
  const raw = e.data
  if (raw && (raw.type === 'devvit-theme' || raw.type === 'theme')) {
    applyTheme(raw.theme ?? raw.data?.theme ?? 'light')
  }
})

// ── Initialise from server on load ──────────────────────────────────────────
let _initDone = false

async function initFromServer() {
  try {
    const res  = await fetch('/api/init')
    const data = await res.json()

    // Non-mod gate
    if (data.isMod === false) {
      document.getElementById('content').innerHTML = `
        <div class="empty" style="padding-top:60px;">
          <div style="font-size:32px;margin-bottom:12px;">🔒</div>
          <div style="font-size:16px;font-weight:700;margin-bottom:6px;">Moderators only</div>
          <div style="font-size:13px;color:var(--weak);">This dashboard is only accessible to r/${esc(data.subredditName || '')} moderators.</div>
        </div>`
      document.getElementById('header').innerHTML = `<div style="font-size:17px;font-weight:700;">ModOps</div>`
      document.getElementById('stats').innerHTML  = ''
      document.getElementById('tabs').innerHTML   = ''
      return
    }

    _initDone     = true
    _lastDataAt   = Date.now()
    _sessionToken = data.sessionToken || ''
    S             = data
    const savedTz = TZ.findIndex(t => t.v === (S.tzOffset || 0))
    tzIdx    = savedTz >= 0 ? savedTz : 4
    surgeOn  = S.surgeOn !== false
    demoMode = S.isDemo === true
    if (!localStorage.getItem('modops_visited')) {
      localStorage.setItem('modops_visited', '1')
      showHelp = true
    }
    console.log('[ModOps] init ok — queue:', S.queue?.length, '| hasApiKey:', S.hasApiKey, '| demo:', S.isDemo, '| user:', S.username)
    renderAll()
    startTimers()
    startPolling()
    // Kick off a proactive AI scan in the background — flags unreported posts
    if (S.hasApiKey) {
      console.log('[ModOps] triggering proactive AI scan...')
      apiPost('/api/proactive-scan', {}).then(r => {
        console.log('[ModOps] AI scan result — flagged:', r?.flagged ?? 'null', r)
        if (r?.flagged > 0) { return fetch('/api/init').then(res => res.json()).then(d => { S = { ...S, queue: d.queue }; renderContent() }).catch(() => {}) }
      })
    } else {
      console.warn('[ModOps] AI scan skipped — no API key saved in Settings')
    }
  } catch (e) {
    console.error('[ModOps] init failed', e)
    setTimeout(initFromServer, 2000) // retry
  }
}

// Poll every 5 s — fast enough for the collision demo to feel real-time.
// The response includes lock states so a mod sees "Locked by u/..." within 5 s
// of another mod clicking View →, without a full page reload.
function startPolling() {
  setInterval(async () => {
    if (!S) return
    try {
      const r = await apiPost('/api/poll', {})
      if (!r) return
      _lastDataAt = Date.now()
      const lockCount = Object.values(r.locks ?? {}).filter(Boolean).length
      if (lockCount > 0) console.log('[ModOps] poll — locks active:', lockCount, r.locks)
      if (r.queueLength !== S.queue?.length) {
        console.log('[ModOps] poll — queue changed:', r.queueLength, '→ refreshing')
        fetch('/api/init').then(res => res.json()).then(d => { if (d.queue) { S = { ...S, queue: d.queue }; renderContent() } }).catch(() => {})
      }
      if (r.team) { S.team = r.team; renderHeader(); renderStats() }

      // Apply live lock states and flash cards that just became locked
      if (r.locks && S.queue) {
        let anyChange = false
        for (const q of S.queue) {
          const newLock  = r.locks[q.postId] ?? null
          const wasLocked = q.isLocked
          const wasBy     = q.lockedBy
          q.isLocked  = newLock !== null
          q.lockedBy  = newLock?.lockedBy
          q.lockedAt  = newLock?.lockedAt
          // Flash only when lock is new AND held by someone else
          if (!wasLocked && newLock && newLock.lockedBy !== S.username) {
            anyChange = true
            setTimeout(() => {
              const card = document.querySelector(`[data-expand="${q.postId}"]`)
              if (card) {
                card.classList.add('lock-flash')
                setTimeout(() => card.classList.remove('lock-flash'), 800)
              }
            }, 30)
          } else if (wasLocked && wasBy !== q.lockedBy) {
            anyChange = true
          }
        }
        if (anyChange) renderContent()
      }
    } catch {}
  }, 5000)
}

// ── Swipe-to-action (mobile) ───────────────────────────────────────────────
// Swipe a queue card right → Approve   |   left → Remove modal
let _touch = null
const SWIPE_THRESHOLD = 60  // px before action fires
const SWIPE_MAX       = 90  // px max visual travel

function _swipeStart(e) {
  const card = e.target.closest('.card[data-expand]')
  if (!card) return
  const t = e.touches[0]
  _touch = { card, startX: t.clientX, startY: t.clientY, dx: 0, decided: false }
}

function _swipeMove(e) {
  if (!_touch) return
  const t  = e.touches[0]
  const dx = t.clientX - _touch.startX
  const dy = t.clientY - _touch.startY

  // If purely vertical, abandon to allow normal page scroll
  if (!_touch.decided) {
    if (Math.abs(dy) > Math.abs(dx)) { _touch = null; return }
    if (Math.abs(dx) > 8) _touch.decided = true
  }
  if (!_touch.decided) return

  e.preventDefault()
  _touch.dx = dx
  const clamped  = Math.max(-SWIPE_MAX, Math.min(SWIPE_MAX, dx))
  const progress = Math.abs(clamped) / SWIPE_MAX

  const { card } = _touch
  card.style.transform  = `translateX(${clamped}px)`
  card.style.transition = 'none'
  card.style.background = dx > 0
    ? `rgba(70,209,96,${progress * 0.18})`    // green tint = approve
    : `rgba(217,48,37,${progress * 0.18})`    // red tint = remove

  // Hint labels
  const approveHint = card.querySelector('.swipe-hint-approve')
  const removeHint  = card.querySelector('.swipe-hint-remove')
  if (approveHint) approveHint.style.opacity = dx > SWIPE_THRESHOLD * 0.6 ? '1' : '0'
  if (removeHint)  removeHint.style.opacity  = dx < -SWIPE_THRESHOLD * 0.6 ? '1' : '0'
}

function _swipeEnd() {
  if (!_touch) return
  const { card, dx } = _touch
  _touch = null

  // Reset visual
  card.style.transition = 'transform 0.22s ease, background 0.22s ease'
  card.style.transform  = ''
  card.style.background = ''
  setTimeout(() => { card.style.transition = '' }, 220)

  const expandId = card.dataset.expand
  if (!expandId || expandId.startsWith('demo_') || Math.abs(dx) < SWIPE_THRESHOLD) return

  const q = demoQueue().find(item => (item.commentId ?? item.postId) === expandId)
  if (!q) return
  // Don't allow swipe actions on items locked by another mod
  if (q.isLocked && q.lockedBy !== S?.username) return

  if (dx > 0) {
    // Swipe right → Approve
    sessionStats.approved++
    scheduleAction(postId, 'approved', q, () => apiPost('/api/approve', { postId }))
  } else {
    // Swipe left → Remove modal
    sessionStats.removed++
    renderStats()
    showRemoveModal(postId, q.authorName || '')
  }
}

window.addEventListener('load', () => {
  initFromServer()

  // Backdrop click dismisses overlays
  document.getElementById('overlay-zone').addEventListener('click', (e) => {
    if (e.target === document.getElementById('overlay-zone')) {
      showHelp = false; showSettings = false; showTeam = false
      renderHeader(); renderOverlay()
    }
  })

  // Swipe gestures on queue cards
  const content = document.getElementById('content')
  content.addEventListener('touchstart',  _swipeStart,  { passive: true })
  content.addEventListener('touchmove',   _swipeMove,   { passive: false })
  content.addEventListener('touchend',    _swipeEnd,    { passive: true })
  content.addEventListener('touchcancel', () => { _touch = null }, { passive: true })
})

// ── Helpers ────────────────────────────────────────────────────────────────
function esc(s) {
  return String(s ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;')
    .replace(/>/g,'&gt;').replace(/"/g,'&quot;')
}
function trunc(s, n) {
  s = String(s ?? '')
  return s.length <= n ? s : s.slice(0, n - 3) + '...'
}
function ago(ms) {
  const m = Math.floor((Date.now() - ms) / 60000)
  if (m <  1) return 'just now'
  if (m < 60) return `${m}m ago`
  const h = Math.floor(m / 60)
  if (h < 24) return `${h}h ago`
  return `${Math.floor(h / 24)}d ago`
}
function sigCls(lvl) {
  return lvl === 'trusted' ? 'sig-h' : lvl === 'untrusted' ? 'sig-l' : 'sig-m'
}
function sigLbl(lvl) {
  return lvl === 'trusted' ? 'High signal' : lvl === 'untrusted' ? 'Low signal' : 'Mixed signal'
}
// Surfaces historical signal accuracy for a report reason — data ModOps already
// computes, now shown at the decision point rather than buried in the Intel tab.
function reasonAccBadge(reason) {
  if (!S?.reasonDigest || !reason) return ''
  const sig = S.reasonDigest.find(r => r.reason === reason)
  if (!sig || (sig.dataPoints ?? sig.reportCount ?? 0) < 5) return ''
  const pct = Math.round(sig.actionRate * 100)
  const cls = pct >= 70 ? 'racc-hi' : pct >= 40 ? 'racc-mid' : 'racc-lo'
  return `<span class="racc ${cls}">${pct}% accurate</span>`
}
function set(id, html) {
  const el = document.getElementById(id)
  if (el) el.innerHTML = html
}

// ── Toast system ───────────────────────────────────────────────────────────
function showToast(msg, type) {
  const zone = document.getElementById('toast-zone')
  if (!zone) return
  const el = document.createElement('div')
  el.className = `toast toast-${type || 'info'}`
  el.textContent = msg
  zone.appendChild(el)
  setTimeout(() => el.classList.add('fading'), 2300)
  setTimeout(() => { if (el.parentNode) el.remove() }, 2650)
}

// ── Undo system ────────────────────────────────────────────────────────────
function showUndoToast(postId, label) {
  const zone = document.getElementById('toast-zone')
  if (!zone) return
  const el = document.createElement('div')
  el.className = 'toast toast-ok'
  el.style.cssText = 'pointer-events:all;display:block;width:160px;cursor:pointer;'
  el.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px;">
      <span style="font-weight:600;">${label}</span>
      <span class="undo-cd" style="font-size:10px;opacity:0.6;">5s</span>
    </div>
    <button data-undo="${postId}" style="display:block;width:100%;background:#e53935;border:none;color:#fff;padding:4px 0;border-radius:8px;cursor:pointer;font-size:12px;font-weight:700;font-family:inherit;">Undo</button>`
  zone.appendChild(el)

  let secs = 5
  const iv = setInterval(() => {
    secs--
    const cd = el.querySelector('.undo-cd')
    if (cd) cd.textContent = `${secs}s`
    if (secs <= 0) { clearInterval(iv); el.classList.add('fading'); setTimeout(() => el.remove(), 300) }
  }, 1000)

  el.querySelector('[data-undo]').addEventListener('click', () => {
    clearInterval(iv); el.remove(); undoAction(postId)
  })
  setTimeout(() => { clearInterval(iv); if (el.parentNode) { el.classList.add('fading'); setTimeout(() => el.remove(), 300) } }, 5500)
}

function scheduleAction(postId, type, item, apiCall) {
  _actioned.add(postId)
  if (S) S.queue = S.queue.filter(q => q.postId !== postId)
  renderContent(); renderTabs(); renderStats()

  const timeoutId = setTimeout(() => { apiCall(); _pendingActions.delete(postId) }, 5000)
  _pendingActions.set(postId, { type, timeoutId, item })
  showUndoToast(postId, type === 'removed' ? 'Post removed' : 'Post approved')
}

function undoAction(postId) {
  const pending = _pendingActions.get(postId)
  if (!pending) return
  clearTimeout(pending.timeoutId)
  _pendingActions.delete(postId)
  _actioned.delete(postId)
  if (S && pending.item && !S.queue.find(q => q.postId === postId))
    S.queue.unshift(pending.item)
  renderContent(); renderTabs(); renderStats()
  showToast('Action undone', 'info')
}

// ── Auto-refresh & live indicator ──────────────────────────────────────────
let _timersStarted = false

function startTimers() {
  if (_timersStarted) return
  _timersStarted = true

  // Refresh full queue state every 60 seconds
  setInterval(async () => {
    if (!_initDone || !S) return
    try {
      const res  = await fetch('/api/init')
      const data = await res.json()
      _lastDataAt = Date.now()
      S.queue = data.queue ?? S.queue
      S.team  = data.team  ?? S.team
      S.handoff = data.handoff ?? S.handoff
      renderAll()
    } catch {}
  }, 60000)

  // Tick the live indicator every 20 seconds (no server call)
  setInterval(() => {
    if (_initDone && S) renderStats()
  }, 20000)
}

// ── Render ─────────────────────────────────────────────────────────────────
function renderAll() {
  renderHeader()
  renderStats()
  renderTabs()
  renderOverlay()
  renderContent()
}

function safeRender(fn) {
  try { fn() } catch (e) {
    const el = document.getElementById('content')
    if (el) el.innerHTML = `<div class="empty"><p>Render error: ${esc(String(e.message || e))}</p><p style="margin-top:8px;font-size:11px;">Try closing and reopening the dashboard.</p></div>`
  }
}

function renderHeader() {
  const sub  = S?.subredditName
  const team = demoTeam()
  // Single row: title + right-side controls — replaces the old 2-row header
  set('header', `
    <div style="display:flex;align-items:center;justify-content:space-between;gap:0.375rem;">
      <div style="font-size:1rem;font-weight:700;line-height:1.2;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
        ModOps${sub ? `<span style="font-weight:400;color:var(--weak);font-size:0.75rem;margin-left:0.3rem;">r/${esc(sub)}</span>` : ''}
      </div>
      <div style="display:flex;align-items:center;gap:0.25rem;flex-shrink:0;">
        <button class="btn btn-hdr grn" id="b-team" style="gap:0.25rem;padding:0.2rem 0.5rem;font-size:0.7rem;min-height:26px;">
          <span style="width:6px;height:6px;border-radius:50%;background:var(--green);display:inline-block;flex-shrink:0;"></span>${team.length}
        </button>
        <button class="btn btn-hdr btn-icon" id="b-settings" style="font-size:0.875rem;width:28px;height:28px;min-height:28px;">${showSettings ? '✕' : '⚙'}</button>
        <button class="btn btn-hdr btn-icon" id="b-help" style="font-size:0.75rem;font-weight:700;width:28px;height:28px;min-height:28px;">?</button>
      </div>
    </div>
  `)
}

function renderStats() {
  const team    = demoTeam()
  const h       = demoHandoff()
  const actions = team.reduce((s, m) => s + m.actionsTaken, 0)
  const cleared = h ? h.actioned.length : 0
  const floods  = demoQueue().filter(q => q.isAttackFlagged).length
  const mail    = demoMail().count
  const ageSec  = Math.floor((Date.now() - _lastDataAt) / 1000)

  // One row: alerts first, then muted stats — everything inline
  const parts = []
  if (floods > 0) parts.push(`<span style="background:var(--red);color:#fff;font-size:0.65rem;font-weight:700;padding:0.1rem 0.4rem;border-radius:4px;white-space:nowrap;">⚠ Flood: ${floods}</span>`)
  if (mail   > 0) parts.push(`<span style="background:rgba(244,164,40,0.15);color:#7a3c00;font-size:0.65rem;font-weight:700;padding:0.1rem 0.4rem;border-radius:4px;white-space:nowrap;">${mail} modmail</span>`)

  const dot = `<span style="color:var(--border);margin:0 0.15rem;">·</span>`
  const st  = (n, l, c) => `<span style="font-size:0.7rem;white-space:nowrap;${c?`color:${c};font-weight:600;`:''}">${n}<span style="color:var(--weak);font-weight:400;margin-left:0.1rem;font-size:0.65rem;">${l}</span></span>`

  const stats = [st(actions,'actions'), st(cleared,'cleared')]
  if (sessionStats.removed + sessionStats.approved > 0) stats.push(st(sessionStats.removed + sessionStats.approved,'done','var(--blue)'))
  stats.push(ageSec < 90
    ? `<span style="color:var(--green);font-size:0.65rem;font-weight:700;">● Live</span>`
    : `<span style="color:var(--weak);font-size:0.65rem;">${Math.floor(ageSec/60)}m ago</span>`)

  set('stats', `<div style="display:flex;align-items:center;gap:0.25rem;flex-wrap:wrap;width:100%;">
    ${parts.join('')}${parts.length ? dot : ''}${stats.join(dot)}
  </div>`)
}

function renderTabs() {
  const qLen = demoQueue().length
  const defs = [
    { id: 'queue', lbl: `Queue (${qLen})` },
    { id: 'intel', lbl: 'Intel' },
    { id: 'rules', lbl: 'Rules' },
  ]
  const demoPill = S?.isDemo
    ? `<span style="margin-left:auto;font-size:0.6rem;color:var(--blue);font-weight:600;background:rgba(0,121,211,0.08);padding:0.1rem 0.4rem;border-radius:4px;white-space:nowrap;cursor:pointer;" id="b-settings-demo">📊 Demo</span>`
    : ''
  set('tabs', defs.map(d =>
    `<button class="tab${currentTab === d.id ? ' on' : ''}" data-tab="${d.id}">${d.lbl}</button>`
  ).join('') + demoPill)
}

function renderOverlay() {
  let html = ''
  if (showHelp)     html += helpHtml()
  if (showSettings) html += settingsHtml()
  if (showTeam)     html += teamHtml()
  const zone = document.getElementById('overlay-zone')
  if (!zone) return
  zone.innerHTML = html
  zone.className = html ? 'open' : ''
}

function demoBanner() {
  // Demo indicator is now shown inline in the tabs row — no separate banner row
  return ''
}

function renderContent() {
  safeRender(() => {
    const tabContent =
      currentTab === 'queue' ? queueHtml() :
      currentTab === 'intel' ? intelHtml() : rulesHtml()
    set('content', demoBanner() + tabContent)
  })
}

// ── Settings ───────────────────────────────────────────────────────────────
function settingsHtml() {
  const tzOptions = TZ.map((t, i) =>
    `<option value="${i}"${i === tzIdx ? ' selected' : ''}>${esc(t.l)}</option>`
  ).join('')

  function setRow(label, desc, control) {
    return `
      <div style="padding:10px 0;border-top:1px solid var(--border);">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:3px;">
          <span style="font-size:13px;font-weight:600;">${label}</span>
          ${control}
        </div>
        <div style="font-size:11px;color:var(--weak);line-height:1.4;">${desc}</div>
      </div>`
  }

  return `
    <div class="overlay">
      <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:4px;">
        <span style="font-weight:700;font-size:14px;">Settings</span>
        <button class="btn btn-sm" id="set-cancel">Cancel</button>
      </div>

      ${setRow('Data mode',
        demoMode
          ? '📊 <b>Demo mode on</b> — showing sample data. Switch to Live to see your subreddit\'s real queue and modmail.'
          : '✅ <b>Live mode</b> — showing real data. Switch to Demo to explore features with sample data.',
        `<button class="btn btn-sm${demoMode ? ' btn-pri' : ''}" id="demo-tog" style="min-width:86px;">${demoMode ? '📊 Demo on' : 'Try demo'}</button>`
      )}

      ${setRow('Timezone',
        'Used for surge predictions and peak traffic windows. Set to your local timezone so times display correctly.',
        `<select id="tz-sel" class="tz-select">${tzOptions}</select>`
      )}

      ${setRow('Surge alerts',
        'Predict high-traffic periods 2 hours ahead based on 8+ weeks of historical data. Sends a mod team notification and highlights in the Intel tab.',
        `<button class="btn btn-sm" id="surge-tog" style="min-width:70px;">${surgeOn ? 'On ✓' : 'Off'}</button>`
      )}

      ${setRow('AI shift briefings',
        S.hasApiKey
          ? 'Active — AI summaries of recent mod actions for shift handoffs.'
          : 'Optional. Paste your OpenAI API key (sk-...) to enable AI-generated shift briefings and per-post suggestions. All other features work without it.',
        S.hasApiKey
          ? `<button class="btn btn-sm" id="ai-disable-btn">Disable</button>`
          : `<input id="api-key-inp" type="password" placeholder="sk-ant-…"
               style="font-size:11px;padding:4px 8px;border:1px solid var(--border);border-radius:7px;background:var(--surface);color:var(--text);width:130px;" />`
      )}

      <div style="margin-top:10px;display:flex;gap:8px;">
        <button class="btn btn-pri btn-sm" id="set-save">Save changes</button>
      </div>
      <div style="font-size:11px;color:var(--weak);margin-top:6px;">Changes apply on next dashboard open.</div>
    </div>`
}

// ── Team ───────────────────────────────────────────────────────────────────
function teamHtml() {
  const team = demoTeam()
  if (!team.length) return ''
  const total = team.reduce((s, m) => s + m.actionsTaken, 0)
  const topLoad = total > 0 ? Math.max(...team.map(m => m.actionsTaken)) / total : 0
  const uneven  = team.length > 1 && topLoad > 0.6
  return `
    <div class="overlay">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
        <span style="font-weight:600;font-size:13px;">Online now</span>
        ${uneven ? `<span style="color:var(--orange);font-size:11px;font-weight:600;">⚠ Uneven load</span>` : ''}
      </div>
      ${team.map(m => {
        const pct = total > 0 ? Math.round((m.actionsTaken / total) * 100) : 0
        const barW = Math.round(pct * 0.8) // max 80px bar
        return `
          <div class="team-row">
            <span class="dot-grn">●</span>
            <div style="flex:1;">
              <div style="display:flex;align-items:center;gap:6px;">
                <strong>u/${esc(m.username)}</strong>
                <span style="color:var(--weak);font-size:11px;">${m.currentItem ? 'reviewing' : 'idle'} · ${ago(m.lastSeen)}</span>
              </div>
              <div style="display:flex;align-items:center;gap:6px;margin-top:2px;">
                <div style="height:4px;width:${barW}px;background:${pct > 60 ? 'var(--orange)' : 'var(--green)'};border-radius:2px;"></div>
                <span style="color:var(--weak);font-size:11px;">${m.actionsTaken} actions${total > 0 ? ` (${pct}%)` : ''}</span>
              </div>
            </div>
          </div>`
      }).join('')}
    </div>`
}

// ── Help overlay ──────────────────────────────────────────────────────────
function helpHtml() {
  if (!showHelp) return ''
  const row = (icon, term, desc) =>
    `<div style="display:flex;gap:10px;padding:7px 0;border-top:1px solid var(--border);">
       <span style="font-size:15px;flex-shrink:0;width:22px;text-align:center;">${icon}</span>
       <div>
         <div style="font-size:12px;font-weight:700;margin-bottom:2px;">${term}</div>
         <div style="font-size:11px;color:var(--weak);line-height:1.4;">${desc}</div>
       </div>
     </div>`
  return `
    <div class="overlay" style="margin-bottom:0;">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
        <span style="font-weight:700;font-size:13px;">Dashboard guide</span>
        <button class="btn btn-sm" id="help-close">Done</button>
      </div>

      <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.5px;color:var(--weak);margin-bottom:2px;">The three tabs</div>
      ${row('📋', 'Queue', 'Reported posts sorted by urgency. FLOOD and low-signal items need immediate action. Tap any card to expand the full title and reason.')}
      ${row('🧠', 'Intel', 'Live intelligence: modmail previews, upcoming surge alerts, peak traffic windows based on historical data, and report accuracy by reason.')}
      ${row('🛡️', 'Rules', 'One-tap AutoMod templates. Browse pre-written rules and append them to your subreddit\'s automoderator config instantly.')}

      <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.5px;color:var(--weak);margin:10px 0 2px;">Key terms</div>
      ${row('🟢', 'High / Mixed / Low signal', 'How reliable the reporter\'s history is. High = consistently accurate reports. Low = frequent false reports or first-time reporters.')}
      ${row('🚨', 'FLOOD Detected', 'Multiple similar posts from the same or related accounts in quick succession — coordinated spam pattern.')}
      ${row('🔒', 'Locked', 'A teammate is actively reviewing this item. Locks expire automatically so nothing gets stuck.')}
      ${row('✅', 'X prevented', 'How many times today the lock system stopped two mods reviewing the same post at the same time.')}
      ${row('📊', '% accurate', 'Historical accuracy: how often past reports with this reason led to a removal in your subreddit.')}
      ${row('⚡', 'Surge alert', 'Predicted traffic spike based on 8+ weeks of hourly post volume data. Helps you prepare coverage before it hits.')}
      ${row('🌐', 'Network benchmarks', 'Your collision rate compared anonymously against other subreddits running ModOps.')}
    </div>`
}

// ── AI Suggestion ──────────────────────────────────────────────────────────
async function requestSuggestion(postId) {
  const q = demoQueue().find(item => item.postId === postId)
  if (!q) return
  const content = _postContent.get(postId) ?? {}
  const data = await apiPost('/api/ai-suggest', {
    title:       q.title,
    selftext:    content.selftext || '',
    reason:      q.trustSignal?.reason    || '',
    reportCount: q.trustSignal?.reportCount ?? 1,
    signalLevel: q.trustSignal?.level     || 'neutral',
    signalScore: q.trustSignal?.score     ?? 0.5,
  })
  if (data?.action) {
    _suggestions.set(postId, { ...data, loading: false })
    renderContent()
  } else {
    _suggestions.delete(postId)
  }
}

function suggestionHtml(postId, q) {
  if (!S.hasApiKey) return ''
  const s = _suggestions.get(postId)
  if (!s) return ''
  if (s.loading) return `<div style="font-size:11px;color:var(--blue);margin-top:8px;padding:8px 10px;background:rgba(0,120,255,.05);border:1px solid rgba(0,120,255,.12);border-radius:10px;">✦ AI is analyzing…</div>`
  const col   = s.action === 'remove' ? 'var(--red)' : s.action === 'approve' ? '#1a7a35' : 'var(--weak)'
  const lbl   = s.action === 'remove' ? 'Remove' : s.action === 'approve' ? 'Approve' : 'Ignore'
  const icon  = s.action === 'remove' ? '✕' : s.action === 'approve' ? '✓' : '~'
  const conf  = s.confidence ?? 0
  const confBar = `<div style="height:3px;border-radius:2px;background:var(--border);margin:4px 0 6px;"><div style="height:3px;border-radius:2px;background:${col};width:${conf}%;"></div></div>`
  return `
    <div style="background:rgba(0,120,255,.04);border:1px solid rgba(0,120,255,.15);border-radius:10px;padding:10px 12px;margin-top:8px;">
      <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:2px;">
        <span style="font-size:10px;font-weight:700;color:var(--blue);letter-spacing:.3px;">✦ AI Suggestion</span>
        <span style="font-size:10px;color:var(--weak);">${conf}% confidence</span>
      </div>
      ${confBar}
      <div style="font-size:12px;color:var(--weak);margin-bottom:8px;line-height:1.45;">${esc(s.reason)}</div>
      <button class="btn btn-sm" data-do="use-suggestion" data-id="${esc(postId)}" data-action="${s.action}" data-author="${esc(q.authorName || '')}"
        style="background:${col};color:#fff;border-color:${col};font-weight:700;font-size:12px;gap:4px;">
        ${icon} Use: ${lbl}
      </button>
    </div>`
}

// ── Priority Score Algorithm ────────────────────────────────────────────────
// Composite 0-100 score, 4 weighted factors:
// Flood (40) + Reporter signal accuracy (30) + Report volume (20) + Reason severity (10)
function calcPriority(q) {
  const rc     = q.trustSignal?.reportCount ?? 1
  const sig    = q.trustSignal?.score       ?? 0.5
  const reason = (q.trustSignal?.reason     ?? '').toLowerCase()

  const flood  = q.isAttackFlagged ? 40 : 0
  const signal = Math.round(sig * 30)
  const volume = Math.min(20, Math.round(Math.log2(rc + 1) * 8))
  const sev    = /harass|threat|doxx|hate|violen|spam|scam|bot/.test(reason)  ? 10
               : /misinfo|mislead|fake|fraud|disinform/.test(reason)           ? 6
               : /self.?promo|promot|advert/.test(reason)                     ? 4
               : 2

  return { total: Math.min(100, flood + signal + volume + sev), flood, signal, volume, sev }
}

function priorityColor(total) {
  return total >= 80 ? 'var(--red)' : total >= 60 ? 'var(--orange)' : total >= 40 ? '#b08000' : 'var(--weak)'
}

function priorityLabel(total) {
  return total >= 80 ? 'Critical' : total >= 60 ? 'High' : total >= 40 ? 'Medium' : 'Low'
}

function priorityBadge(q) {
  const p   = calcPriority(q)
  const cls = p.total >= 60 ? 'pri-hi' : p.total >= 35 ? 'pri-med' : 'pri-lo'
  return `<span class="pri-chip ${cls}">${p.total} · ${priorityLabel(p.total)}</span>`
}

function priorityBreakdown(q) {
  const p   = calcPriority(q)
  const rc  = q.trustSignal?.reportCount ?? 1
  const row = (icon, lbl, pts) =>
    `<div style="display:flex;justify-content:space-between;align-items:center;font-size:11px;padding:3px 0;color:var(--weak);">
       <span>${icon} ${lbl}</span>
       <span style="font-weight:700;color:var(--text);">+${pts}</span>
     </div>`
  return `
    <div style="background:var(--bg);border:1px solid var(--border);border-radius:10px;padding:10px 12px;margin-top:8px;">
      <div style="font-size:10px;font-weight:700;color:var(--weak);text-transform:uppercase;letter-spacing:.6px;margin-bottom:6px;">Priority score breakdown</div>
      ${p.flood > 0 ? row('⚠', 'Coordinated flood pattern detected', p.flood) : ''}
      ${row('◎', `Reporter signal accuracy (${Math.round((q.trustSignal?.score ?? 0.5) * 100)}%)`, p.signal)}
      ${row('📊', `${rc} report${rc !== 1 ? 's' : ''} received`, p.volume)}
      ${row('⚡', 'Report reason severity', p.sev)}
      <div style="border-top:1px solid var(--border);margin-top:6px;padding-top:6px;display:flex;justify-content:space-between;align-items:center;">
        <span style="font-size:12px;font-weight:700;">Total priority score</span>
        <span style="font-size:16px;font-weight:800;color:${priorityColor(p.total)};">${p.total}<span style="font-size:11px;font-weight:400;color:var(--weak);">/100</span></span>
      </div>
    </div>`
}

// Post content preview — shown inline when a card is expanded
function postPreviewHtml(postId) {
  const c = _postContent.get(postId)
  if (!c) return ''
  if (c.loading) return `<div style="font-size:12px;color:var(--weak);margin-top:8px;padding:8px 10px;background:var(--bg);border-radius:8px;">Loading preview…</div>`
  if (c.selftext?.trim()) {
    const text = c.selftext.trim()
    return `<div style="font-size:12px;color:var(--weak);margin-top:8px;padding:8px 10px;background:var(--bg);border-radius:8px;line-height:1.55;word-break:break-word;">${esc(text.slice(0, 320))}${text.length > 320 ? '<span style="color:var(--border);">…</span>' : ''}</div>`
  }
  if (c.url && !c.url.includes('reddit.com/r/')) {
    return `<div style="font-size:11px;color:var(--blue);margin-top:8px;padding:6px 10px;background:rgba(0,121,211,0.05);border-radius:8px;word-break:break-all;">🔗 ${esc(c.url.slice(0, 80))}${c.url.length > 80 ? '…' : ''}</div>`
  }
  return ''
}

// ── Queue tab ──────────────────────────────────────────────────────────────
function queueHtml() {
  const items = demoQueue()

  if (!items.length) return `
    <div class="empty">
      <div class="empty-ok">All clear</div>
      <p>Queue is empty — great work.</p>
    </div>`

  const byScore = (a, b) => calcPriority(b).total - calcPriority(a).total
  const urgent  = items.filter(q => q.isAttackFlagged || q.source === 'ai' || q.trustSignal.level === 'untrusted').sort(byScore)
  const routine = items.filter(q => !q.isAttackFlagged && q.source !== 'ai' && q.trustSignal.level !== 'untrusted').sort(byScore)

  // Gestalt grouping — explicit section headers make the priority system obvious
  let html = ''
  if (urgent.length) {
    const floodCount = urgent.filter(q => q.isAttackFlagged).length
    html += `<div class="q-section q-section-urgent">
      <span>Urgent</span>
      <span class="q-section-count">${urgent.length}</span>
      ${floodCount > 1 ? `<button class="btn btn-sm btn-remove" id="b-remove-all-flood" style="margin-left:auto;padding:0.1rem 0.5rem;min-height:22px;font-size:0.65rem;">⚡ Remove flood (${floodCount})</button>` : ''}
    </div>`
    html += urgent.map(urgentCard).join('')
  }
  if (routine.length) {
    html += `<div class="q-section q-section-routine">
      For review
      <span class="q-section-count">${routine.length} item${routine.length !== 1 ? 's' : ''}</span>
    </div>`
    html += routine.map(routineCard).join('')
  }
  if (items.length > 0)
    html += `<div style="font-size:11px;color:var(--weak);text-align:center;padding:8px 0 2px;letter-spacing:.2px;"><kbd style="background:var(--bg);border:1px solid var(--border);border-radius:4px;padding:1px 5px;font-family:inherit;font-size:10px;">R</kbd> Remove &nbsp;·&nbsp; <kbd style="background:var(--bg);border:1px solid var(--border);border-radius:4px;padding:1px 5px;font-family:inherit;font-size:10px;">A</kbd> Approve &nbsp;·&nbsp; <kbd style="background:var(--bg);border:1px solid var(--border);border-radius:4px;padding:1px 5px;font-family:inherit;font-size:10px;">V</kbd> View &nbsp;·&nbsp; <kbd style="background:var(--bg);border:1px solid var(--border);border-radius:4px;padding:1px 5px;font-family:inherit;font-size:10px;">?</kbd> Guide</div>`
  return html
}

const _SWIPE_HINTS = `<span class="swipe-hint swipe-hint-approve">✓ Approve</span><span class="swipe-hint swipe-hint-remove">✕ Remove</span>`

function actionBtns(postId, authorName, commentId) {
  const cid = commentId ? ` data-comment-id="${esc(commentId)}"` : ''
  return `
    <div class="q-acts">
      <button class="btn btn-sm btn-remove"  data-do="open-remove" data-id="${esc(postId)}"${cid} data-author="${esc(authorName || '')}">Remove</button>
      <button class="btn btn-sm btn-approve" data-do="approve"     data-id="${esc(postId)}"${cid}>Approve</button>
      <button class="btn btn-sm btn-view"    data-do="view"        data-id="${esc(postId)}"${cid}>View →</button>
    </div>`
}

function authorLink(username, postId) {
  if (!username) return ''
  const n = noteCounts[username]
  const badge = n > 0 ? ` <em class="note-count">[${n}]</em>` : ''
  return `<span class="q-author" data-do="show-notes" data-user="${esc(username)}" data-pid="${esc(postId)}">u/${esc(username)}${badge}</span>`
}

// Row 2: meta text LEFT, action buttons RIGHT — all on one line, 2-row card total
function metaAndActions(q, postId, authorName, theirLock) {
  const flood  = q.isAttackFlagged
  const isAI   = q.source === 'ai'
  const dot    = `<span style="color:var(--border);margin:0 0.15rem;">·</span>`
  const parts  = []

  if (flood)     parts.push(`<span style="color:var(--red);font-weight:600;">⚠ Flood</span>`)
  else if (isAI) parts.push(`<span style="color:#7c3aed;font-weight:600;">🤖 AI</span>`)

  const sigColor = q.trustSignal?.level === 'trusted'   ? '#1a7a35'
                 : q.trustSignal?.level === 'untrusted' ? 'var(--red)' : 'var(--weak)'
  parts.push(`<span style="color:${sigColor};">${sigLbl(q.trustSignal?.level ?? 'neutral')}</span>`)

  if (q.trustSignal?.reason) parts.push(`<span style="color:var(--weak);">${esc(trunc(q.trustSignal.reason, 22))}</span>`)
  if (authorName) parts.push(`<a class="q-author" style="font-size:0.7rem;" data-do="show-notes" data-user="${esc(authorName)}" data-pid="${esc(postId)}">u/${esc(trunc(authorName, 16))}</a>`)

  const meta = `<div style="display:flex;align-items:center;flex:1;min-width:0;overflow:hidden;gap:0;font-size:0.7rem;flex-wrap:nowrap;">${parts.join(dot)}</div>`

  const acts = theirLock
    ? `<span style="font-size:0.7rem;color:var(--weak);flex-shrink:0;">🔒 ${esc(q.lockedBy||'')}${q.lockedAt?' · '+ago(q.lockedAt):''}</span>`
    : actionBtns(postId, authorName)

  return `<div style="display:flex;align-items:center;justify-content:space-between;gap:0.375rem;margin-top:0.2rem;">${meta}${acts}</div>`
}

function urgentCard(q) {
  const flood     = q.isAttackFlagged
  const isAI      = q.source === 'ai'
  const cardCls   = flood ? 'card-flood' : isAI ? 'card-ai' : 'card-lowrep'
  const expandKey = q.commentId ?? q.postId
  const expanded  = _expanded.has(expandKey)
  const p         = calcPriority(q)
  const priColor  = p.total >= 60 ? 'var(--red)' : p.total >= 35 ? 'var(--orange)' : 'var(--weak)'
  const myLock    = q.isLocked && q.lockedBy === S?.username
  const theirLock = q.isLocked && !myLock
  const title     = esc(expanded ? q.title : trunc(q.title, 90))

  const dot = `<span style="color:var(--border);margin:0 0.15rem;">·</span>`
  const metaParts = []
  if (flood) {
    metaParts.push(`<span style="color:var(--red);font-weight:600;">⚠ Flood</span>`)
  } else if (isAI) {
    metaParts.push(`<span style="color:#7c3aed;font-weight:600;">✦ AI flagged</span>`)
    if (q.aiViolation) metaParts.push(`<span style="color:var(--weak);">${esc(trunc(q.aiViolation, 24))}</span>`)
    if (q.aiConfidence) metaParts.push(`<span style="color:#7c3aed;">${q.aiConfidence}% confidence</span>`)
  } else {
    const sc = q.trustSignal?.level === 'trusted' ? '#1a7a35' : q.trustSignal?.level === 'untrusted' ? 'var(--red)' : 'var(--weak)'
    metaParts.push(`<span style="color:${sc};">${sigLbl(q.trustSignal?.level??'neutral')}</span>`)
    if (q.trustSignal?.reason) metaParts.push(`<span style="color:var(--weak);">${esc(trunc(q.trustSignal.reason,30))}</span>`)
  }

  return `
    <div class="card ${cardCls}" data-expand="${esc(expandKey)}" style="cursor:pointer;position:relative;">
      ${_SWIPE_HINTS}
      <div style="display:flex;align-items:baseline;justify-content:space-between;gap:0.375rem;margin-bottom:0.2rem;">
        <span style="font-size:0.875rem;font-weight:600;line-height:1.35;flex:1;min-width:0;${expanded?'':'overflow:hidden;text-overflow:ellipsis;white-space:nowrap;'}">${title}</span>
        <span style="font-size:0.7rem;font-weight:700;color:${priColor};flex-shrink:0;">${p.total}</span>
      </div>
      <div style="display:flex;align-items:center;justify-content:space-between;gap:0.25rem;margin-bottom:0.3rem;">
        <div style="display:flex;align-items:center;font-size:0.7rem;min-width:0;overflow:hidden;white-space:nowrap;">${metaParts.join(dot)}</div>
        ${q.authorName ? `<a class="q-author" style="font-size:0.7rem;margin-left:0.25rem;flex-shrink:0;" data-do="show-notes" data-user="${esc(q.authorName)}" data-pid="${esc(q.postId)}">u/${esc(trunc(q.authorName,18))}</a>` : ''}
      </div>
      ${myLock  ? `<div style="font-size:0.65rem;color:var(--blue);margin-bottom:0.2rem;">You're reviewing this</div>` : ''}
      ${isAI && q.aiViolation && expanded ? `<div style="font-size:0.65rem;color:#7c3aed;margin-bottom:0.2rem;">Likely: ${esc(q.aiViolation)}</div>` : ''}
      ${expanded ? priorityBreakdown(q) : ''}
      ${expanded && !q.commentBody ? postPreviewHtml(q.postId) : ''}
      ${expanded && q.commentBody ? `<div style="font-size:0.72rem;color:var(--fg);background:rgba(255,255,255,0.05);border-left:3px solid #60a5fa;padding:0.3rem 0.5rem;border-radius:0 4px 4px 0;margin-bottom:0.3rem;">💬 "${esc(q.commentBody)}"</div>` : ''}
      ${expanded && !theirLock ? suggestionHtml(q.postId, q) : ''}
      ${theirLock ? `<div style="display:flex;align-items:center;gap:0.4rem;padding:0.3rem 0.5rem;background:rgba(59,130,246,0.12);border:1px solid rgba(59,130,246,0.3);border-radius:6px;font-size:0.72rem;color:#60a5fa;font-weight:600;">🔒 ${esc(q.lockedBy||'')} is reviewing</div>` : actionBtns(q.postId, q.authorName, q.commentId)}
    </div>`
}

function routineCard(q) {
  const myLock    = q.isLocked && q.lockedBy === S?.username
  const theirLock = q.isLocked && !myLock
  const expandKey = q.commentId ?? q.postId
  const expanded  = _expanded.has(expandKey)
  const p         = calcPriority(q)
  const priColor  = p.total >= 60 ? 'var(--red)' : p.total >= 35 ? 'var(--orange)' : 'var(--weak)'
  const title     = esc(expanded ? q.title : trunc(q.title, 90))

  const dot = `<span style="color:var(--border);margin:0 0.15rem;">·</span>`
  const isAIr = q.source === 'ai'
  const sc  = q.trustSignal?.level === 'trusted' ? '#1a7a35' : q.trustSignal?.level === 'untrusted' ? 'var(--red)' : 'var(--weak)'
  const metaParts = isAIr
    ? [
        `<span style="color:#7c3aed;font-weight:600;">✦ AI flagged</span>`,
        ...(q.aiViolation ? [`<span style="color:var(--weak);">${esc(trunc(q.aiViolation,24))}</span>`] : []),
        ...(q.aiConfidence ? [`<span style="color:#7c3aed;">${q.aiConfidence}%</span>`] : []),
      ]
    : [
        `<span style="color:${sc};">${sigLbl(q.trustSignal?.level??'neutral')}</span>`,
        ...(q.trustSignal?.reason ? [`<span style="color:var(--weak);">${esc(trunc(q.trustSignal.reason,32))}</span>`] : [])
      ]

  return `
    <div class="card card-routine" data-expand="${esc(expandKey)}" style="cursor:pointer;position:relative;">
      ${_SWIPE_HINTS}
      <div style="display:flex;align-items:baseline;justify-content:space-between;gap:0.375rem;margin-bottom:0.2rem;">
        <span style="font-size:0.875rem;font-weight:600;line-height:1.35;flex:1;min-width:0;${expanded?'':'overflow:hidden;text-overflow:ellipsis;white-space:nowrap;'}">${title}</span>
        <span style="font-size:0.7rem;font-weight:600;color:${priColor};flex-shrink:0;">${p.total}</span>
      </div>
      <div style="display:flex;align-items:center;justify-content:space-between;gap:0.25rem;margin-bottom:0.3rem;">
        <div style="display:flex;align-items:center;font-size:0.7rem;min-width:0;overflow:hidden;white-space:nowrap;">${metaParts.join(dot)}</div>
        ${q.authorName ? `<a class="q-author" style="font-size:0.7rem;margin-left:0.25rem;flex-shrink:0;" data-do="show-notes" data-user="${esc(q.authorName)}" data-pid="${esc(q.postId)}">u/${esc(trunc(q.authorName,18))}</a>` : ''}
      </div>
      ${myLock ? `<div style="font-size:0.65rem;color:var(--blue);margin-bottom:0.2rem;">You're reviewing this</div>` : ''}
      ${expanded ? priorityBreakdown(q) : ''}
      ${expanded && !q.commentBody ? postPreviewHtml(q.postId) : ''}
      ${expanded && q.commentBody ? `<div style="font-size:0.72rem;color:var(--fg);background:rgba(255,255,255,0.05);border-left:3px solid #60a5fa;padding:0.3rem 0.5rem;border-radius:0 4px 4px 0;margin-bottom:0.3rem;">💬 "${esc(q.commentBody)}"</div>` : ''}
      ${expanded && !theirLock ? suggestionHtml(q.postId, q) : ''}
      ${theirLock ? `<div style="display:flex;align-items:center;gap:0.4rem;padding:0.3rem 0.5rem;background:rgba(59,130,246,0.12);border:1px solid rgba(59,130,246,0.3);border-radius:6px;font-size:0.72rem;color:#60a5fa;font-weight:600;">🔒 ${esc(q.lockedBy||'')} is reviewing${q.lockedAt?' · '+ago(q.lockedAt):''}</div>` : actionBtns(q.postId, q.authorName, q.commentId)}
    </div>`
}

// ── Intel tab ──────────────────────────────────────────────────────────────
function intelHtml() {
  return modmailHtml() + surgeHtml() + coverageHtml() + reasonDigestHtml() + networkStatsHtml() + handoffHtml()
}

function networkStatsHtml() {
  const n = S.networkStats
  if (!n || n.subredditCount < 3) return ''
  const myRate   = S.preventedToday > 0
    ? Math.round((S.preventedToday / Math.max(S.queue.length + S.preventedToday, 1)) * 100)
    : null
  const avgRate  = Math.round(n.avgCollisionRate * 100)
  const better   = myRate !== null && myRate < avgRate
  const label    = S.isDemo ? ' (demo)' : ''
  return `
    <div class="card">
      <div class="intel-hdr">
        <span>Network benchmarks${label}${tipBtn('network')}</span>
        <span style="font-size:11px;color:var(--weak);font-weight:400;">${n.subredditCount} subreddits</span>
      </div>
      ${tipBox('network', 'Your <b>collision rate</b> is how often two mods tried to review the same post today — ModOps\'s lock system prevented that. Compared anonymously against other subs. Lower is better: it means your team has less duplicated effort.')}
      <div style="font-size:12px;color:var(--weak);">
        ${myRate !== null
          ? `Your collision rate: <strong style="color:${better ? 'var(--green)' : 'var(--orange)'};">${myRate}%</strong> vs. network avg <strong>${avgRate}%</strong> ${better ? '✓ below average' : '↑ above average'}`
          : `Network avg collision rate: <strong>${avgRate}%</strong> · Avg queue (small subs): ${Math.round(n.avgQueueSizeSmall)} items`
        }
      </div>
    </div>`
}

function reasonDigestHtml() {
  const digest = (S.isDemo && !S.reasonDigest?.length) ? DEMO_REASON_DIGEST : S.reasonDigest
  if (!digest || !digest.length) return ''
  const sigColor = (level) => level === 'High signal' ? 'var(--green)' : level === 'Low signal' ? 'var(--red)' : 'var(--orange)'
  return `
    <div class="card">
      <div class="intel-hdr"><span>Report signal by reason${tipBtn('signal')}</span></div>
      ${tipBox('signal', 'How reliably each report reason leads to a removal in your subreddit. <b>High signal (&gt;70%)</b> = act with confidence. <b>Mixed (40–70%)</b> = review carefully. <b>Low (&lt;40%)</b> = verify before removing. Calculated from your sub\'s own history.')}
      ${digest.map(d => `
        <div style="display:flex;align-items:center;gap:8px;padding:4px 0;font-size:12px;border-top:1px solid var(--border);">
          <span style="color:${sigColor(d.label)};font-size:9px;flex-shrink:0;">●</span>
          <span style="flex:1;">${esc(d.reason)}</span>
          <span style="color:var(--weak);">${Math.round(d.actionRate * 100)}% accurate</span>
          <span style="color:${sigColor(d.label)};font-weight:600;font-size:11px;">${esc(d.label)}</span>
        </div>`).join('')}
    </div>`
}

// Smart modmail triage — classify subject line without needing an API call
function mmTriage(subject) {
  const s = (subject || '').toLowerCase()
  if (s.includes('ban') || s.includes('appeal') || s.includes('unban'))
    return { label: 'Appeal', color: 'var(--red)' }
  if (s.includes('remov') || s.includes('delet') || s.includes('taken down') || s.includes('why was my'))
    return { label: 'Removal', color: 'var(--orange)' }
  if (s.includes('spam') || s.includes('bot') || s.includes('scam') || s.includes('fake'))
    return { label: 'Spam', color: 'var(--red)' }
  if (s.includes('collabo') || s.includes('partner') || s.includes('we run') || s.includes('promo'))
    return { label: 'Partnership', color: 'var(--blue)' }
  if (s.includes('harass') || s.includes('threat') || s.includes('hate') || s.includes('doxx'))
    return { label: 'Safety', color: 'var(--red)' }
  if (s.includes('question') || s.includes('help') || s.includes('how') || s.includes('why'))
    return { label: 'Question', color: 'var(--blue)' }
  return { label: 'General', color: 'var(--weak)' }
}

// Inline contextual ⓘ button and its tooltip
function tipBtn(id) {
  return `<button data-tip="${id}" style="width:18px;height:18px;border-radius:50%;border:1px solid var(--border);background:var(--bg);cursor:pointer;font-size:11px;display:inline-flex;align-items:center;justify-content:center;color:var(--weak);flex-shrink:0;vertical-align:middle;margin-left:5px;line-height:1;">ⓘ</button>`
}
function tipBox(id, text) {
  if (_tooltip !== id) return ''
  return `<div style="background:var(--bg);border:1px solid var(--border);border-radius:10px;padding:10px 12px;margin-top:6px;font-size:11px;line-height:1.55;color:var(--weak);">${text}</div>`
}

function modmailHtml() {
  const { count, convos } = demoMail()
  if (!count && !convos.length)
    return `<div class="card"><span style="color:var(--weak);font-size:12px;">Modmail — inbox clear</span></div>`
  const col = count > 10 ? 'var(--red)' : 'var(--orange)'
  return `
    <div class="card">
      <div class="intel-hdr">
        <span>Modmail${tipBtn('modmail')}</span>
        <div style="display:flex;align-items:center;gap:8px;">
          <span style="color:${col};font-weight:700;font-size:12px;">${count} unread</span>
          <button class="btn btn-sm" id="b-mail">Open all</button>
        </div>
      </div>
      ${tipBox('modmail', 'Your last 3 modmail conversations. <b>NEW</b> = unread. Triage tags (Removal, Appeal, Safety…) are auto-classified from the subject line so you can prioritise without opening each one.')}
      ${convos.map(c => {
        const triage = c.triageTag
          ? { label: c.triageTag, color: mmTriage(c.subject).color }
          : mmTriage(c.subject)
        const draft = _mmDrafts[c.id]
        const loading = _mmDraftLoading === c.id
        return `
        <div class="mm-row">
          <div class="mm-top">
            ${c.isNew ? '<span class="new-tag">NEW</span>' : ''}
            <span class="mm-subj">${esc(trunc(c.subject, 55))}</span>
          </div>
          <div class="mm-bot">
            <span class="mm-triage" style="color:${triage.color};">${triage.label}</span>
            <span class="mm-auth">u/${esc(c.author)}</span>
            ${S.hasApiKey ? `<button class="mm-reply" style="background:rgba(0,120,255,.1);color:var(--blue);border:1px solid rgba(0,120,255,.2);" data-do="draft-mail" data-id="${esc(c.id)}" data-subj="${esc(c.subject)}">${loading ? '…' : '✦ Draft'}</button>` : ''}
            <button class="mm-reply" data-do="reply-mail" data-id="${esc(c.id)}">Reply</button>
          </div>
          ${draft ? `<div style="margin-top:6px;padding:8px;background:rgba(0,120,255,.05);border:1px solid rgba(0,120,255,.2);border-radius:6px;font-size:12px;line-height:1.5;color:var(--text);">${esc(draft)}<br><button class="btn btn-sm" style="margin-top:6px;" data-do="copy-draft" data-draft="${esc(draft)}">Copy draft</button></div>` : ''}
        </div>`
      }).join('')}
    </div>`
}

function surgeHtml() {
  const surge = S.isDemo ? DEMO_SURGE : S.surge
  if (!surge || surge.severity === 'low') {
    const p = Math.min(100, Math.round((S.weeksCollected / 8) * 100))
    return p >= 100 ? '' : `<div class="collecting">Surge Prediction — collecting baseline (${p}% of 8 weeks)</div>`
  }
  const cls = surge.severity === 'critical' ? 'surge-crit' : surge.severity === 'high' ? 'surge-hi' : 'surge-mod'
  const pfx = surge.severity === 'critical' ? '[CRITICAL]' : surge.severity === 'high' ? '[HIGH]' : '[SURGE]'
  const con = surge.confidence >= 0.8 ? 'High confidence' : surge.confidence >= 0.5 ? 'Moderate confidence' : 'Low confidence'
  return `
    <div class="surge ${cls}">
      <div class="surge-ttl">${pfx} ${esc(surge.message)}${tipBtn('surge')}</div>
      ${tipBox('surge', 'Predicted from 8+ weeks of hourly post-volume data. We compare the current pace to your sub\'s historical average for this exact day and time. <b>380% of normal</b> means the queue is likely to be ~4× the usual size.')}
      <div class="surge-sub">${con} | ${Math.round(surge.currentRatio * 100)}% of normal</div>
    </div>`
}

function coverageHtml() {
  const gaps = S.isDemo ? DEMO_COVERAGE_GAPS : S.coverageGaps
  if (!gaps || !gaps.length) {
    const p = Math.min(100, Math.round((S.weeksCollected / 8) * 100))
    return p >= 100 ? '' : `<div class="collecting">Peak Traffic Analysis — collecting baseline (${p}% of 8 weeks)</div>`
  }
  return `
    <div class="card">
      <div class="intel-hdr">
        <span>Peak traffic windows${tipBtn('peaks')} <span style="font-weight:400;font-size:11px;color:var(--weak);">${S.weeksCollected >= 8 ? '8' : S.weeksCollected}+ weeks of data</span></span>
      </div>
      ${tipBox('peaks', 'Recurring time slots when your queue gets significantly busier than average — calculated from hourly post volume over 8+ weeks. Use these to schedule extra mod coverage before the rush hits.')}
      ${gaps.map(g => `<div class="gap-row"><span class="gap-icon">!</span><span>${esc(g.label)}</span></div>`).join('')}
    </div>`
}

let _aiSummary = ''
let _aiLoading = false

function handoffHtml() {
  const h = demoHandoff()
  if (!h || !h.actioned.length)
    return `<div class="card"><span style="color:var(--weak);font-size:12px;">No handoff yet — actions appear here as mods review items.</span></div>`
  const shown    = _handoffExp ? h.actioned : h.actioned.slice(0, 3)
  const overflow = h.actioned.length - 3
  const aiBadge  = S.hasApiKey ? `<span style="color:var(--blue);font-size:10px;font-weight:600;background:rgba(0,120,255,.1);padding:1px 5px;border-radius:3px;">✦ AI</span>` : ''
  const aiBlock  = S.hasApiKey
    ? (_aiLoading
        ? `<div style="font-size:11px;color:var(--weak);padding:4px 0;">✦ Generating briefing…</div>`
        : _aiSummary
          ? `<div style="font-size:12px;color:var(--text);background:rgba(0,120,255,.06);border-left:2px solid var(--blue);padding:6px 8px;margin:6px 0;border-radius:0 4px 4px 0;">${esc(_aiSummary)}</div>`
          : `<div style="padding:4px 0;"><button class="btn btn-sm" id="b-ai-briefing">✦ Generate AI briefing</button></div>`)
    : ''
  return `
    <div class="card">
      <div class="intel-hdr">
        <span>Since ${ago(h.since)} — ${h.actioned.length} action${h.actioned.length !== 1 ? 's' : ''} taken${tipBtn('handoff')}</span>
        ${aiBadge}
      </div>
      ${tipBox('handoff', 'A timestamped log of every mod action since the last shift change — removals (red), approvals (green), and ignores (grey). Use this to brief the next mod on what was already handled so nothing gets reviewed twice.')}
      ${aiBlock}
      ${shown.map(a => {
        const dotCls = a.action === 'removed' ? 'hf-dot-rm' : a.action === 'approved' ? 'hf-dot-ok' : 'hf-dot-ig'
        const actLbl = a.action === 'removed' ? 'Removed' : a.action === 'approved' ? 'Approved' : 'Ignored'
        return `
        <div class="hf-row">
          <div class="hf-dot ${dotCls}" title="${actLbl}"></div>
          <span class="hf-ttl">${esc(trunc(a.postTitle, 46))}</span>
          <span class="hf-mod">u/${esc(a.byMod)}</span>
        </div>`}).join('')}
      ${overflow > 0 && !_handoffExp ? `<span class="show-more" id="hf-expand">Show ${overflow} more actions</span>` : ''}
      ${_handoffExp && overflow > 0 ? `<span class="show-more" id="hf-collapse">Show less</span>` : ''}
    </div>`
}

// ── Rules tab ──────────────────────────────────────────────────────────────
function rulesHtml() {
  const tpls   = S.autoModTemplates || []
  const total  = Math.ceil(tpls.length / 3)
  const vis    = tpls.slice(tplPage * 3, tplPage * 3 + 3)
  const rc     = (S.isDemo && S.autoModRuleCount === -1) ? 4 : S.autoModRuleCount

  return `
    <div class="section-ttl">AutoMod Templates</div>
    <div class="section-sub">${rc === -1
      ? 'AutoMod wiki not accessible — check mod permissions'
      : `${rc} rule${rc !== 1 ? 's' : ''} currently in AutoMod | Add templates below`}
    </div>
    ${rc === -1
      ? `<div class="card"><div style="color:var(--orange);font-weight:700;margin-bottom:4px;">Wiki access required</div>
           <div style="font-size:12px;color:var(--weak);">AutoMod is stored in the subreddit wiki. Make sure this app has wiki edit permissions, then reload.</div></div>`
      : `
        ${vis.map(t => `
          <div class="card">
            <div class="tpl-row">
              <div class="tpl-info">
                <div class="tpl-name">${esc(t.name)}</div>
                <div class="tpl-desc">${esc(t.description)}</div>
              </div>
              <button class="btn btn-sm${addingTpl === t.id ? ' btn-pri' : ''}"
                data-do="add-tpl" data-id="${esc(t.id)}"
                ${addingTpl === t.id ? 'disabled' : ''}>
                ${addingTpl === t.id ? 'Adding...' : 'Add'}
              </button>
            </div>
          </div>`).join('')}
        <div class="pager">
          <button class="btn btn-sm" id="tpl-p" ${tplPage === 0 ? 'disabled' : ''}>Prev</button>
          <span>${tplPage + 1} of ${total}</span>
          <button class="btn btn-sm" id="tpl-n" ${tplPage >= total - 1 ? 'disabled' : ''}>Next</button>
        </div>
        <div class="footer-note">Rules are appended to config/automoderator — existing rules are not changed.</div>
      `}
  `
}

// ── Link overlay (fallback when Devvit sandbox blocks navigation) ──────────
function showLinkOverlay(url, label) {
  const existing = document.getElementById('link-overlay')
  if (existing) existing.remove()

  const el = document.createElement('div')
  el.id = 'link-overlay'
  el.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.55);z-index:300;display:flex;align-items:center;justify-content:center;'
  el.innerHTML = `
    <div style="background:var(--surface);border:1px solid var(--border);border-radius:10px;padding:20px;width:min(400px,90vw);font-size:13px;">
      <div style="font-weight:700;margin-bottom:8px;">${esc(label)}</div>
      <div style="font-size:12px;color:var(--weak);margin-bottom:6px;">Open this URL in a new tab:</div>
      <div id="lo-url" style="background:var(--bg);border:1px solid var(--border);border-radius:6px;padding:8px 10px;word-break:break-all;font-size:11px;font-family:monospace;user-select:all;cursor:text;margin-bottom:12px;">${esc(url)}</div>
      <div style="display:flex;gap:8px;justify-content:flex-end;">
        <button id="lo-copy" class="btn btn-pri btn-sm">Copy URL</button>
        <button id="lo-close" class="btn btn-sm">Close</button>
      </div>
    </div>`
  document.body.appendChild(el)

  el.querySelector('#lo-copy').addEventListener('click', function() {
    const btn = this
    if (navigator.clipboard) {
      navigator.clipboard.writeText(url).then(() => {
        btn.textContent = 'Copied!'
        showToast('URL copied to clipboard', 'ok')
        setTimeout(() => { btn.textContent = 'Copy URL' }, 2000)
      }).catch(() => selectFallback())
    } else {
      selectFallback()
    }
    function selectFallback() {
      const box = el.querySelector('#lo-url')
      const r = document.createRange()
      r.selectNodeContents(box)
      const sel = window.getSelection()
      sel.removeAllRanges()
      sel.addRange(r)
      showToast('Text selected — press Ctrl+C to copy', 'info')
    }
  })

  el.querySelector('#lo-close').addEventListener('click', () => el.remove())
  el.addEventListener('click', (e) => { if (e.target === el) el.remove() })
}

// ── Usernotes modal ────────────────────────────────────────────────────────
const NOTE_COLORS = {
  warning: 'var(--orange)', spam: 'var(--red)', abusive: 'var(--red)',
  helpful: 'var(--green)',  info: 'var(--blue)',
}

function notesModalHtml() {
  const { username, postId, notes } = notesModal
  const rows = notes.length
    ? notes.map(n => `
        <div class="note-row">
          <span class="note-badge" style="color:${NOTE_COLORS[n.type] || 'var(--weak)'};">${esc(n.type)}</span>
          <span class="note-text">${esc(n.text)}</span>
          <span class="note-time">${ago(n.at)} · u/${esc(n.mod)}</span>
        </div>`).join('')
    : `<div class="note-empty">No notes yet for this user.</div>`
  return `
    <div class="modal-card">
      <div class="modal-ttl">Usernotes — u/${esc(username)}</div>
      ${rows}
      <div class="modal-footer">
        <button class="btn btn-pri btn-sm" data-do="add-note-modal">Add note</button>
        <button class="btn btn-sm" style="color:var(--orange);border-color:rgba(244,164,40,0.4);" data-do="flag-reporter-btn">Flag reporter</button>
        <button class="btn btn-sm" id="notes-close">Close</button>
      </div>
    </div>`
}

function showNotesModal(username, postId, notes) {
  notesModal = { username, postId, notes }
  const el = document.getElementById('notes-modal')
  el.innerHTML = notesModalHtml()
  el.style.display = 'flex'
}

function closeNotesModal() {
  notesModal = null
  const el = document.getElementById('notes-modal')
  el.style.display = 'none'
  el.innerHTML = ''
}

// ── Events ─────────────────────────────────────────────────────────────────
document.addEventListener('change', (e) => {
  if (e.target.id === 'tz-sel') {
    tzIdx = parseInt(e.target.value, 10)
    // no re-render needed — value already shown by the select element itself
  }
})

document.addEventListener('click', (e) => {
  // Section tooltip toggle
  const tipEl = e.target.closest('[data-tip]')
  if (tipEl) {
    const id = tipEl.dataset.tip
    _tooltip = (_tooltip === id) ? null : id
    renderContent()
    return
  }

  // Card expand — tap anywhere on card that isn't a button/link
  const card = e.target.closest('[data-expand]')
  if (card && !e.target.closest('button,a,[data-do]')) {
    const id = card.dataset.expand
    if (_expanded.has(id)) {
      _expanded.delete(id)
    } else {
      _expanded.add(id)
      // Fetch post content + AI suggestion for real posts
      if (!id.startsWith('demo_')) {
        if (!_postContent.has(id)) {
          _postContent.set(id, { loading: true })
          fetch('/api/post/' + encodeURIComponent(id))
            .then(r => r.json())
            .then(d => {
              _postContent.set(id, { selftext: d.selftext || '', url: d.url || '', loading: false })
              // Trigger AI suggestion after content is loaded
              if (S.hasApiKey && !_suggestions.has(id)) {
                _suggestions.set(id, { loading: true })
                requestSuggestion(id)
              }
              renderContent()
            })
            .catch(() => { _postContent.set(id, { selftext: '', url: '', loading: false }) })
        } else if (S.hasApiKey && !_suggestions.has(id)) {
          _suggestions.set(id, { loading: true })
          requestSuggestion(id)
        }
      }
    }
    renderContent()
    return
  }

  const t = e.target.closest('[data-tab],[data-do],[id]')
  if (!t) return

  // Tabs
  if (t.dataset.tab) {
    currentTab = t.dataset.tab
    renderTabs()
    renderContent()
    return
  }

  // Usernotes modal close
  if (t.id === 'notes-close') { closeNotesModal(); return }

  // Queue actions
  const action = t.dataset.do
  const id     = t.dataset.id

  // Apply AI suggestion
  if (action === 'use-suggestion') {
    const sugAction = t.dataset.action
    const sugAuthor = t.dataset.author || ''
    console.log('[ModOps] AI suggestion used', sugAction, id)
    if (sugAction === 'remove') {
      const sugItem = demoQueue().find(q => q.postId === id)
      sessionStats.removed++
      renderStats()
      scheduleAction(id, 'removed', sugItem,
        () => apiPost('/api/remove', { postId: id, reasonId: 'custom', customMessage: '', authorName: sugAuthor })
          .then(r => console.log('[ModOps] AI Remove response', r)))
    } else if (sugAction === 'approve') {
      sessionStats.approved++
      const sugItem = demoQueue().find(q => q.postId === id)
      scheduleAction(id, 'approved', sugItem, () => apiPost('/api/approve', { postId: id })
        .then(r => console.log('[ModOps] AI Approve response', r)))
    } else {
      _actioned.add(id)
      if (S) S.queue = S.queue.filter(q => q.postId !== id)
      renderContent(); renderTabs(); renderStats()
      showToast('Post ignored — dismissed from queue', 'info')
    }
    return
  }

  // Remove directly with 5-second undo window (no modal)
  if (action === 'open-remove') {
    sessionStats.removed++
    renderStats()
    const commentId = t.dataset.commentId || null
    const removeItem = demoQueue().find(q => q.postId === id)
    scheduleAction(id, 'removed', removeItem,
      () => apiPost('/api/remove', { postId: id, commentId, reasonId: 'custom', customMessage: '', authorName: t.dataset.author || '' })
        .then(r => console.log('[ModOps] Remove response', r)))
    return
  }

  // Show usernotes for author — fetch directly
  if (action === 'show-notes') {
    const username = t.dataset.user
    const postId   = t.dataset.pid || ''
    fetch('/api/notes/' + encodeURIComponent(username)).then(r => r.json()).then(notes => {
      const list = Array.isArray(notes) ? notes : []
      noteCounts[username] = list.length
      showNotesModal(username, postId, list)
    }).catch(() => showNotesModal(username, postId, []))
    return
  }

  // Add note from inside modal
  if (action === 'add-note-modal') {
    if (!notesModal) return
    showAddNoteModal(notesModal.username, notesModal.postId || '')
    return
  }

  // Flag reporter — mark as untrusted (low signal)
  if (action === 'flag-reporter-btn') {
    if (!notesModal) return
    const username = notesModal.username
    apiPost('/api/flag-reporter', { username, trusted: false })
    closeNotesModal()
    showToast(`u/${username} flagged as low-signal reporter`, 'ok')
    return
  }

  // Approve — animate card out, show toast
  if (action === 'approve') {
    sessionStats.approved++
    const commentId = t.dataset.commentId || null
    const approveItem = demoQueue().find(q => q.postId === id)
    scheduleAction(id, 'approved', approveItem, () => apiPost('/api/approve', { postId: id, commentId }))
    return
  }
  if (action === 'view') {
    const commentId = t.dataset.commentId || null
    showToast(commentId ? 'Opening comment...' : 'Opening post...', 'info')
    send({ type: 'view', postId: id, commentId })
    return
  }

  if (action === 'reply-mail') {
    send({ type: 'replyModmail', convoId: id })
    return
  }

  if (action === 'draft-mail') {
    const subj = t.dataset.subj || ''
    _mmDraftLoading = id
    renderContent()
    apiPost('/api/modmail-draft', { convoId: id, subject: subj }).then(r => {
      _mmDraftLoading = null
      if (r?.draft) _mmDrafts[id] = r.draft
      else showToast(r?.error || 'Draft failed', 'info')
      renderContent()
    })
    return
  }

  if (action === 'copy-draft') {
    const text = t.dataset.draft || ''
    navigator.clipboard?.writeText(text).then(() => showToast('Draft copied!', 'success')).catch(() => showToast('Copy failed', 'info'))
    return
  }

  // Template add
  if (action === 'add-tpl' && !addingTpl) {
    addingTpl = id
    renderContent()
    send({ type: 'addTemplate', templateId: id })
    return
  }

  // Remove all flood posts in one click
  if (t.id === 'b-remove-all-flood') {
    const floodItems = demoQueue().filter(q => q.isAttackFlagged && !_actioned.has(q.postId))
    if (!floodItems.length) return
    for (const item of floodItems) {
      _actioned.add(item.postId)
      if (S) S.queue = S.queue.filter(q => q.postId !== item.postId)
      apiPost('/api/remove', { postId: item.postId, reasonId: 'spam', customMessage: '', authorName: item.authorName })
    }
    showToast(`Removed ${floodItems.length} flood post${floodItems.length !== 1 ? 's' : ''}`, 'ok')
    renderContent(); renderTabs(); renderStats()
    return
  }

  // Pagination
  if (t.id === 'tpl-p') { tplPage = Math.max(0, tplPage - 1); renderContent(); return }
  if (t.id === 'tpl-n') { tplPage = Math.min(Math.ceil((S?.autoModTemplates?.length || 0) / 3) - 1, tplPage + 1); renderContent(); return }

  // Header
  if (t.id === 'b-help')     { showHelp = !showHelp; showSettings = false; showTeam = false; renderHeader(); renderOverlay(); return }
  if (t.id === 'help-close') { showHelp = false; renderHeader(); renderOverlay(); return }
  if (t.id === 'hf-expand')  { _handoffExp = true;  renderContent(); return }
  if (t.id === 'hf-collapse'){ _handoffExp = false; renderContent(); return }
  if (t.id === 'b-settings' || t.id === 'b-settings-demo') { showSettings = !showSettings; showHelp = false; renderHeader(); renderOverlay(); return }
  if (t.id === 'b-team')     { showTeam = !showTeam; renderHeader(); renderOverlay(); return }
  if (t.id === 'b-mail') { send({ type: 'openModmail' }); return }
  if (t.id === 'b-ai-briefing') {
    _aiLoading = true; _aiSummary = ''; renderContent()
    send({ type: 'aiHandoffSummary' }); return
  }

  // Settings
  if (t.id === 'surge-tog')  { surgeOn = !surgeOn; renderOverlay(); return }
  if (t.id === 'demo-tog')   { demoMode = !demoMode; renderOverlay(); return }
  if (t.id === 'set-cancel') { showSettings = false; renderHeader(); renderOverlay(); return }
  if (t.id === 'ai-disable-btn') {
    apiPost('/api/save-settings', { timezone: TZ[tzIdx].v, surgeOn, demoMode, apiKey: '__CLEAR__' })
    if (S) S.hasApiKey = false
    showSettings = false; renderHeader(); renderOverlay(); return
  }
  if (t.id === 'set-save') {
    const apiKeyInp = document.getElementById('api-key-inp')
    const apiKey    = apiKeyInp ? apiKeyInp.value.trim() : ''
    showSettings = false
    showToast('Settings saved — refreshing…', 'ok')
    renderHeader(); renderOverlay()
    apiPost('/api/save-settings', { timezone: TZ[tzIdx].v, surgeOn, demoMode, apiKey }).then(() => {
      _initDone = false; S = null; initFromServer()
    })
    return
  }
})

// ── Remove modal (inline) ──────────────────────────────────────────────────
const REMOVAL_REASONS_CLIENT = [
  { id: 'spam',           label: 'Spam' },
  { id: 'harassment',     label: 'Harassment / personal attack' },
  { id: 'misinformation', label: 'Misinformation' },
  { id: 'off-topic',      label: 'Off-topic' },
  { id: 'rules',          label: 'Rules violation' },
  { id: 'self-promo',     label: 'Self-promotion' },
  { id: 'duplicate',      label: 'Duplicate post' },
  { id: 'low-quality',    label: 'Low quality / effort' },
  { id: 'custom',         label: 'Custom reason' },
]

let _removeTarget = null

function showRemoveModal(postId, authorName) {
  _removeTarget = { postId, authorName }
  const el = document.getElementById('notes-modal')
  if (!el) return
  el.style.display = 'flex'
  el.innerHTML = `
    <div class="modal-card">
      <div class="modal-ttl">Remove post</div>
      <select id="remove-reason-sel" class="tz-select" style="width:100%;margin-bottom:8px;">
        ${REMOVAL_REASONS_CLIENT.map(r => `<option value="${r.id}">${r.label}</option>`).join('')}
      </select>
      <textarea id="remove-msg" placeholder="Custom message to author (optional)" style="width:100%;height:56px;font-size:12px;padding:6px 8px;border:1px solid var(--border);border-radius:8px;background:var(--surface);color:var(--text);resize:none;font-family:inherit;"></textarea>
      ${authorName ? `
      <div style="display:flex;align-items:center;gap:8px;padding:10px 0 4px;border-top:1px solid var(--border);margin-top:10px;">
        <input type="checkbox" id="ban-user-chk" style="width:16px;height:16px;cursor:pointer;accent-color:var(--red);flex-shrink:0;">
        <label for="ban-user-chk" style="font-size:12px;cursor:pointer;line-height:1.4;">
          Also <strong style="color:var(--red);">permanently ban</strong> u/${esc(authorName)}
        </label>
      </div>` : ''}
      <div class="modal-footer" style="margin-top:10px;">
        <button class="btn btn-remove btn-sm" id="remove-confirm" style="flex:1;">Remove</button>
        <button class="btn btn-sm" id="remove-cancel">Cancel</button>
      </div>
    </div>`
  document.getElementById('remove-cancel').onclick = () => { el.style.display = 'none'; _removeTarget = null }
  // Update button label dynamically when ban checkbox is toggled
  const banChk = document.getElementById('ban-user-chk')
  const confirmBtn = document.getElementById('remove-confirm')
  if (banChk) banChk.addEventListener('change', () => {
    confirmBtn.textContent = banChk.checked ? 'Remove + Ban' : 'Remove'
  })
  document.getElementById('remove-confirm').onclick = async () => {
    const reasonId      = document.getElementById('remove-reason-sel').value
    const customMessage = document.getElementById('remove-msg').value.trim()
    const shouldBan     = !!(document.getElementById('ban-user-chk')?.checked)
    el.style.display = 'none'
    const target = { ..._removeTarget }
    _removeTarget = null

    if (shouldBan) {
      // Ban = no undo (can't undo a ban easily), execute immediately
      sessionStats.removed++
      _actioned.add(target.postId)
      if (S) S.queue = S.queue.filter(q => q.postId !== target.postId)
      renderContent(); renderTabs(); renderStats()
      await apiPost('/api/remove', { postId: target.postId, reasonId, customMessage, authorName: target.authorName })
      await apiPost('/api/ban', { username: target.authorName, note: `ModOps: ${reasonId}` })
      showToast(`Removed · u/${target.authorName} permanently banned`, 'ok')
    } else {
      // Remove only — supports undo
      sessionStats.removed++
      const removeItem = demoQueue().find(q => q.postId === target.postId)
      scheduleAction(target.postId, 'removed', removeItem,
        () => apiPost('/api/remove', { postId: target.postId, reasonId, customMessage, authorName: target.authorName }))
    }
  }
}

// ── Keyboard shortcuts ─────────────────────────────────────────────────────
document.addEventListener('keydown', (e) => {
  if (!_initDone || !S) return
  // Ignore when typing in inputs
  if (['INPUT','TEXTAREA','SELECT'].includes(e.target.tagName)) return
  // Ignore when a modal is open
  if (document.getElementById('notes-modal')?.style.display === 'flex') return

  const queue = demoQueue()
  const top   = queue.find(q => !q.isLocked || q.lockedBy === S.username)

  switch (e.key) {
    case 'r': case 'R':
      if (!top) return
      currentTab = 'queue'; renderTabs(); renderContent()
      showRemoveModal(top.postId, top.authorName)
      e.preventDefault(); break

    case 'a': case 'A':
      if (!top) return
      currentTab = 'queue'; renderTabs()
      sessionStats.approved++
      scheduleAction(top.postId, 'approved', top, () => apiPost('/api/approve', { postId: top.postId }))
      e.preventDefault(); break

    case 'v': case 'V':
      if (!top) return
      currentTab = 'queue'; renderTabs()
      showToast('Opening post…', 'info')
      send({ type: 'view', postId: top.postId, commentId: top.commentId ?? null })
      e.preventDefault(); break

    case '1': currentTab = 'queue'; renderTabs(); renderContent(); break
    case '2': currentTab = 'intel'; renderTabs(); renderContent(); break
    case '3': currentTab = 'rules'; renderTabs(); renderContent(); break

    case '?':
      showHelp = !showHelp; showSettings = false; showTeam = false
      renderHeader(); renderOverlay()
      e.preventDefault(); break
  }
})

// ── Add note modal ─────────────────────────────────────────────────────────
function showAddNoteModal(username, postId) {
  const el = document.getElementById('notes-modal')
  if (!el) return
  el.style.display = 'flex'
  el.innerHTML = `
    <div class="modal-card">
      <div class="modal-ttl">Add note for u/${username}</div>
      <select id="note-type-sel" class="tz-select" style="width:100%;margin-bottom:8px;">
        <option value="warning">Warning</option>
        <option value="abusive">Abusive</option>
        <option value="spam">Spam</option>
        <option value="helpful">Positive / helpful</option>
        <option value="info">General note</option>
      </select>
      <textarea id="note-text" placeholder="Note text..." style="width:100%;height:64px;font-size:12px;padding:6px;border:1px solid var(--border);border-radius:7px;background:var(--surface);color:var(--text);resize:none;"></textarea>
      <div class="modal-footer">
        <button class="btn btn-pri btn-sm" id="note-save">Save note</button>
        <button class="btn btn-sm" id="note-cancel">Cancel</button>
      </div>
    </div>`
  document.getElementById('note-cancel').onclick = () => { el.style.display = 'none' }
  document.getElementById('note-save').onclick = async () => {
    const type = document.getElementById('note-type-sel').value
    const text = document.getElementById('note-text').value.trim()
    el.style.display = 'none'
    if (text) {
      await apiPost('/api/add-note', { username, postId, type, text })
      noteCounts[username] = (noteCounts[username] || 0) + 1
      showToast('Note saved', 'ok')
      renderContent()
    }
  }
}

