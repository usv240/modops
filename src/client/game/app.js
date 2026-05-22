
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

const sessionStats = { removed: 0, approved: 0 }
const noteCounts   = {}   // username → cached note count from last fetch
let   _lastDataAt  = Date.now()
const _expanded    = new Set()  // postIds of expanded queue cards
let   _handoffExp  = false      // handoff log expanded to show all actions
let   _tooltip     = null       // which section tooltip is open (null = none)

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
async function apiPost(path, body = {}) {
  try {
    const res = await fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    return await res.json()
  } catch (e) { console.warn('API error', path, e); return null }
}

// send() — maps old message types to fetch API calls
async function send(data) {
  const { type, ...rest } = data
  switch (type) {
    case 'ready': return // no-op in new arch
    case 'openUrl': if (rest.url) showLinkOverlay(String(rest.url), rest.label || 'Open link'); return
    case 'approve':         await apiPost('/api/approve', { postId: rest.postId }); break
    case 'view':            { const r = await apiPost('/api/view', { postId: rest.postId }); if (r?.url) showLinkOverlay(r.url, 'View post'); } break
    case 'flag':            showToast('Use the Flag Reporter form in the queue card.', 'info'); return
    case 'openModmail':     showLinkOverlay('https://mod.reddit.com/mail/all', 'Open Modmail'); return
    case 'replyModmail':    showLinkOverlay(`https://mod.reddit.com/mail/all/${rest.convoId ?? ''}`, 'Reply in Modmail'); return
    case 'addTemplate':     { addingTpl = rest.templateId; renderContent(); const r = await apiPost('/api/add-automod', { templateId: rest.templateId }); addingTpl = null; if (S) S.autoModRuleCount = (S.autoModRuleCount ?? 0) + 1; renderContent(); } break
    case 'saveSettings':    await apiPost('/api/save-settings', { timezone: rest.timezone, surgeOn: rest.surgeOn, demoMode: rest.demoMode, apiKey: rest.apiKey }); break
    case 'aiHandoffSummary':
      _aiLoading = true; _aiSummary = ''; renderContent()
      const r = await apiPost('/api/ai-briefing', {})
      _aiLoading = false; _aiSummary = r?.text || ''; renderContent()
      return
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
    _initDone   = true
    _lastDataAt = Date.now()
    S = data
    const savedTz = TZ.findIndex(t => t.v === (S.tzOffset || 0))
    tzIdx    = savedTz >= 0 ? savedTz : 4
    surgeOn  = S.surgeOn !== false
    demoMode = S.isDemo === true
    if (!localStorage.getItem('modops_visited')) {
      localStorage.setItem('modops_visited', '1')
      showHelp = true
    }
    renderAll()
    startTimers()
    startPolling()
  } catch (e) {
    console.error('[ModOps] init failed', e)
    setTimeout(initFromServer, 2000) // retry
  }
}

// Poll for team/queue changes (replaces realtime push)
function startPolling() {
  setInterval(async () => {
    if (!S) return
    try {
      const r = await apiPost('/api/poll', {})
      if (!r) return
      _lastDataAt = Date.now()
      if (r.team) { S.team = r.team; renderHeader(); renderStats() }
    } catch {}
  }, 15000)
}

window.addEventListener('load', () => initFromServer())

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

// ── Auto-refresh & live indicator ──────────────────────────────────────────
let _timersStarted = false

function startTimers() {
  if (_timersStarted) return
  _timersStarted = true

  // Refresh queue every 60 seconds
  setInterval(() => {
    if (_initDone) send({ type: 'refreshQueue' })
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
  const sub   = S.subredditName
  const title = sub ? `ModOps &nbsp;·&nbsp; r/${esc(sub)}` : 'ModOps'
  // Inline styles on both divs — layout works even if CSS is cached from a prior version
  set('header', `
    <div style="font-size:16px;font-weight:700;line-height:1.25;">${title}</div>
    <div style="display:flex;align-items:center;gap:6px;flex-wrap:nowrap;">
      ${S.isDemo ? '<span class="demo-pill">demo</span>' : ''}
      <button class="btn btn-hdr" id="b-flag">Flag</button>
      <button class="btn btn-hdr" id="b-settings">${showSettings ? 'Cancel' : 'Settings'}</button>
      <button class="btn btn-hdr grn" id="b-team">${S.team.length} online</button>
      <button class="btn btn-hdr btn-icon" id="b-help" title="Guide">ⓘ</button>
    </div>
  `)
}

function renderStats() {
  const actions = S.team.reduce((s, m) => s + m.actionsTaken, 0)
  const cleared = S.handoff ? S.handoff.actioned.length : 0
  const floods  = S.queue.filter(q => q.isAttackFlagged).length
  const mail    = S.modmail.count
  const session = sessionStats.removed + sessionStats.approved

  function chip(num, lbl, color) {
    const col = color ? `color:${color};` : ''
    return `<span style="white-space:nowrap;"><span class="stat-num" style="${col}">${num}</span><span class="stat-lbl">${lbl}</span></span>`
  }
  const div = `<div class="stat-div"></div>`

  // Critical alerts first — always visible before wrapping
  let html = ''
  if (floods > 0)
    html += `<span class="stat-num" style="color:var(--red);">FLOOD: ${floods}</span>` + div
  if (mail > 0)
    html += chip(mail, 'modmail', mail > 10 ? 'var(--red)' : 'var(--orange)') + div

  // Team activity — secondary, can wrap to line 2 without harm
  html += chip(S.team.length, 'online', 'var(--green)')
  html += `<span style="margin:0 3px;color:var(--border);">·</span>` + chip(actions, 'actions')
  html += `<span style="margin:0 3px;color:var(--border);">·</span>` + chip(cleared, 'cleared')
  if ((S.preventedToday ?? 0) > 0)
    html += `<span style="margin:0 3px;color:var(--border);">·</span>` + chip(S.preventedToday, 'prevented', 'var(--green)')
  if (session > 0)
    html += `<span style="margin:0 3px;color:var(--border);">·</span>` + chip(session, 'this session', 'var(--blue)')

  // Live indicator
  const ageSec = Math.floor((Date.now() - _lastDataAt) / 1000)
  const liveStr = ageSec < 90
    ? '<span style="color:var(--green);font-size:11px;margin-left:2px;">● Live</span>'
    : `<span style="color:var(--weak);font-size:11px;margin-left:2px;">${Math.floor(ageSec/60)}m ago</span>`
  html += div + liveStr

  set('stats', html)
}

function renderTabs() {
  const defs = [
    { id: 'queue', lbl: `Queue (${S.queue.length})` },
    { id: 'intel', lbl: 'Intel' },
    { id: 'rules', lbl: 'Rules' },
  ]
  set('tabs', defs.map(d =>
    `<button class="tab${currentTab === d.id ? ' on' : ''}" data-tab="${d.id}">${d.lbl}</button>`
  ).join(''))
}

function renderOverlay() {
  let html = ''
  if (showHelp)     html += helpHtml()
  if (showSettings) html += settingsHtml()
  if (showTeam)     html += teamHtml()
  set('overlay-zone', html)
}

function demoBanner() {
  if (!S?.isDemo) return ''
  return `<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;
    background:rgba(0,121,211,0.07);border:1px solid rgba(0,121,211,0.25);
    border-radius:10px;padding:8px 12px;margin-bottom:10px;font-size:12px;">
    <span>📊 <strong>Demo mode</strong> — showing sample data. Go to <strong>Settings → Data mode → Use live</strong> to see your subreddit's real queue.</span>
  </div>`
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
          ? '📊 Showing <b>demo data</b> so you can explore features. Switch to Live to see your subreddit\'s real queue and modmail.'
          : '✅ Showing <b>live data</b> from your subreddit.',
        `<button class="btn btn-sm${demoMode ? '' : ' btn-pri'}" id="demo-tog" style="min-width:70px;">${demoMode ? 'Use live' : 'Live ✓'}</button>`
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
          : 'Optional. Paste your Anthropic API key to enable AI-generated shift briefing summaries. All other features work without it.',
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
  if (!S.team.length) return ''
  const total = S.team.reduce((s, m) => s + m.actionsTaken, 0)
  const topLoad = total > 0 ? Math.max(...S.team.map(m => m.actionsTaken)) / total : 0
  const uneven  = S.team.length > 1 && topLoad > 0.6
  return `
    <div class="overlay">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
        <span style="font-weight:600;font-size:13px;">Online now</span>
        ${uneven ? `<span style="color:var(--orange);font-size:11px;font-weight:600;">⚠ Uneven load</span>` : ''}
      </div>
      ${S.team.map(m => {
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

// ── Queue tab ──────────────────────────────────────────────────────────────
function queueHtml() {
  if (!S.queue.length) return `
    <div class="empty">
      <div class="empty-ok">All clear</div>
      <p>Queue is empty — great work.</p>
    </div>`

  const urgent  = S.queue.filter(q => q.isAttackFlagged || q.trustSignal.level === 'untrusted')
  const routine = S.queue.filter(q => !q.isAttackFlagged && q.trustSignal.level !== 'untrusted')

  // Gestalt grouping — explicit section headers make the priority system obvious
  let html = ''
  if (urgent.length) {
    html += `<div class="q-section q-section-urgent">
      Needs immediate attention
      <span class="q-section-count">${urgent.length} item${urgent.length !== 1 ? 's' : ''}</span>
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
  return html
}

function actionBtns(postId, authorName) {
  // Remove separated from Approve/View by a divider (error prevention — Fitts's Law)
  return `
    <div class="q-acts">
      <button class="btn btn-sm btn-remove" data-do="open-remove" data-id="${esc(postId)}" data-author="${esc(authorName || '')}">Remove</button>
      <div class="act-sep"></div>
      <button class="btn btn-sm" style="color:var(--green)" data-do="approve" data-id="${esc(postId)}">Approve</button>
      <button class="btn btn-sm" style="color:var(--blue)"  data-do="view"    data-id="${esc(postId)}">View</button>
    </div>`
}

function authorLink(username, postId) {
  if (!username) return ''
  const n = noteCounts[username]
  const badge = n > 0 ? ` <em class="note-count">[${n}]</em>` : ''
  return `<span class="q-author" data-do="show-notes" data-user="${esc(username)}" data-pid="${esc(postId)}">u/${esc(username)}${badge}</span>`
}

function urgentCard(q) {
  const flood    = q.isAttackFlagged
  const author   = authorLink(q.authorName, q.postId)
  const cardCls  = flood ? 'card-flood' : 'card-lowrep'
  const expanded = _expanded.has(q.postId)
  const title    = expanded ? esc(q.title) : esc(trunc(q.title, 68))
  const reason   = expanded ? esc(q.trustSignal.reason) : esc(trunc(q.trustSignal.reason, 48))
  return `
    <div class="card ${cardCls}" data-expand="${esc(q.postId)}" style="cursor:pointer;">
      <div class="badge ${flood ? 'badge-flood' : 'badge-lowrep'}">${flood ? 'Flood Detected' : 'Low Signal Reporter'}</div>
      <div class="q-title">
        <span>${title}</span>
        ${q.isLocked ? `<span class="lock-lbl">Locked by ${esc(q.lockedBy || '')}${q.lockedAt ? ' · ' + ago(q.lockedAt) : ''}</span>` : ''}
      </div>
      <div class="q-meta">
        <span class="sig ${sigCls(q.trustSignal.level)}">${sigLbl(q.trustSignal.level)}</span>
        <span class="q-reason" style="white-space:${expanded ? 'normal' : 'nowrap'}">${reason}${reasonAccBadge(q.trustSignal.reason)}</span>
        ${author}
      </div>
      ${q.isLocked ? '' : `<div style="margin-top:8px;">${actionBtns(q.postId, q.authorName)}</div>`}
    </div>`
}

function routineCard(q) {
  const author = authorLink(q.authorName, q.postId)
  const acc    = reasonAccBadge(q.trustSignal.reason)
  const foot   = q.isLocked
    ? `<span class="lock-lbl">Locked by ${esc(q.lockedBy || '')}${q.lockedAt ? ' · ' + ago(q.lockedAt) : ''}</span>`
    : `${author}${actionBtns(q.postId, q.authorName)}`
  const expanded = _expanded.has(q.postId)
  const title    = expanded ? esc(q.title) : esc(trunc(q.title, 72))
  const reason   = expanded ? esc(q.trustSignal.reason) : esc(trunc(q.trustSignal.reason, 44))
  return `
    <div class="card card-routine" data-expand="${esc(q.postId)}" style="cursor:pointer;">
      <div style="font-size:13px;font-weight:500;line-height:1.35;margin-bottom:5px;">${title}</div>
      <div style="display:flex;align-items:center;gap:6px;margin-bottom:5px;flex-wrap:wrap;">
        <span class="sig ${sigCls(q.trustSignal.level)}">${sigLbl(q.trustSignal.level)}</span>
        <span style="font-size:11px;color:var(--weak);flex:1;white-space:${expanded ? 'normal' : 'nowrap'};overflow:hidden;text-overflow:ellipsis;min-width:0;">${reason}${acc}</span>
      </div>
      <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;">${foot}</div>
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
  const digest = S.reasonDigest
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
  const { count, convos } = S.modmail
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
        return `
        <div class="mm-row">
          <div class="mm-top">
            ${c.isNew ? '<span class="new-tag">NEW</span>' : ''}
            <span class="mm-subj">${esc(trunc(c.subject, 55))}</span>
          </div>
          <div class="mm-bot">
            <span class="mm-triage" style="color:${triage.color};">${triage.label}</span>
            <span class="mm-auth">u/${esc(c.author)}</span>
            <button class="mm-reply" data-do="reply-mail" data-id="${esc(c.id)}">Reply</button>
          </div>
        </div>`
      }).join('')}
    </div>`
}

function surgeHtml() {
  const surge = S.surge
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
  const gaps = S.coverageGaps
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
  const h = S.handoff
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
  const rc     = S.autoModRuleCount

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
    if (_expanded.has(id)) _expanded.delete(id)
    else _expanded.add(id)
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

  // Open removal reason form — show local modal then call API
  if (action === 'open-remove') {
    sessionStats.removed++
    renderStats()
    showRemoveModal(id, t.dataset.author || '')
    return
  }

  // Show usernotes for author — fetch directly
  if (action === 'show-notes') {
    const username = t.dataset.user
    const postId   = t.dataset.pid || ''
    apiPost('/api/notes/' + encodeURIComponent(username), {}).then(notes => {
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

  // Approve — animate card out, show toast
  if (action === 'approve') {
    sessionStats.approved++
    showToast('Post approved', 'ok')
    renderStats()
    const card = t.closest('.card')
    if (card) {
      card.classList.add('removing')
      setTimeout(() => { send({ type: 'approve', postId: id }) }, 140)
    } else {
      send({ type: 'approve', postId: id })
    }
    return
  }
  if (action === 'view') {
    showToast('Opening post...', 'info')
    send({ type: 'view', postId: id }) // acquires lock + server handles navigation
    return
  }

  if (action === 'reply-mail') {
    send({ type: 'replyModmail', convoId: id })
    return
  }

  // Template add
  if (action === 'add-tpl' && !addingTpl) {
    addingTpl = id
    renderContent()
    send({ type: 'addTemplate', templateId: id })
    return
  }

  // Pagination
  if (t.id === 'tpl-p') { tplPage = Math.max(0, tplPage - 1); renderContent(); return }
  if (t.id === 'tpl-n') { tplPage = Math.min(Math.ceil((S?.autoModTemplates?.length || 0) / 3) - 1, tplPage + 1); renderContent(); return }

  // Header
  if (t.id === 'b-flag')     { send({ type: 'flag' }); return }
  if (t.id === 'b-help')     { showHelp = !showHelp; showSettings = false; showTeam = false; renderHeader(); renderOverlay(); return }
  if (t.id === 'help-close') { showHelp = false; renderHeader(); renderOverlay(); return }
  if (t.id === 'hf-expand')  { _handoffExp = true;  renderContent(); return }
  if (t.id === 'hf-collapse'){ _handoffExp = false; renderContent(); return }
  if (t.id === 'b-settings') { showSettings = !showSettings; showHelp = false; renderHeader(); renderOverlay(); return }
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
    apiPost('/api/save-settings', { timezone: TZ[tzIdx].v, surgeOn, demoMode, apiKey })
    showToast('Settings saved', 'ok')
    showSettings = false; renderHeader(); renderOverlay(); return
  }
})

// ── Remove modal (inline) ──────────────────────────────────────────────────
const REMOVAL_REASONS_CLIENT = [
  { id: 'spam',        label: 'Spam' },
  { id: 'harassment',  label: 'Harassment or bullying' },
  { id: 'misinformation', label: 'Misinformation' },
  { id: 'offtopic',    label: 'Off-topic' },
  { id: 'rules',       label: 'Breaks subreddit rules' },
  { id: 'other',       label: 'Other' },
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
      <textarea id="remove-msg" placeholder="Custom message (optional)" style="width:100%;height:64px;font-size:12px;padding:6px;border:1px solid var(--border);border-radius:7px;background:var(--surface);color:var(--text);resize:none;"></textarea>
      <div class="modal-footer">
        <button class="btn btn-pri btn-sm" id="remove-confirm">Remove</button>
        <button class="btn btn-sm" id="remove-cancel">Cancel</button>
      </div>
    </div>`
  document.getElementById('remove-cancel').onclick = () => { el.style.display = 'none'; _removeTarget = null }
  document.getElementById('remove-confirm').onclick = async () => {
    const reasonId     = document.getElementById('remove-reason-sel').value
    const customMessage = document.getElementById('remove-msg').value.trim()
    el.style.display = 'none'
    if (S) S.queue = S.queue.filter(q => q.postId !== _removeTarget.postId)
    renderContent(); renderTabs()
    await apiPost('/api/remove', { postId: _removeTarget.postId, reasonId, customMessage, authorName: _removeTarget.authorName })
    showToast('Post removed', 'ok')
    _removeTarget = null
  }
}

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
        <option value="ban">Ban note</option>
        <option value="good">Positive note</option>
        <option value="spam">Spam</option>
        <option value="note">General note</option>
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

