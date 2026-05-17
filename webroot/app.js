
// ── State ──────────────────────────────────────────────────────────────────
let S            = null
let currentTab   = 'queue'
let tplPage      = 0
let showSettings = false
let showTeam     = false
let tzIdx        = 4
let surgeOn      = true
let demoMode     = false   // local settings copy — toggled before save
let addingTpl    = null
let notesModal   = null  // { username, postId, notes }

const sessionStats = { removed: 0, approved: 0 }
const noteCounts   = {}   // username → cached note count from last fetch
let   _lastDataAt  = Date.now()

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

// ── Devvit bridge ──────────────────────────────────────────────────────────
function send(data) {
  try { window.parent.postMessage(data, '*') } catch (_) {}
  try { if (window.top !== window.parent) window.top.postMessage(data, '*') } catch (_) {}
}

function extract(raw) {
  if (!raw || typeof raw !== 'object') return null
  // Format A: { type: 'devvit-message', data: { message: {...} } }
  if (raw.type === 'devvit-message') {
    return raw.data?.message ?? raw.data ?? null
  }
  // Format B: direct object with type
  if (raw.type) return raw
  // Format C: wrapped differently
  if (raw.data?.type) return raw.data
  return null
}

function applyTheme(theme) {
  const dark = theme === 'dark'
  document.body.classList.toggle('dark',  dark)
  document.body.classList.toggle('light', !dark)
}

window.addEventListener('message', (e) => {
  // Handle Devvit theme change (raw, not through extract — it's internal)
  const raw = e.data
  if (raw && (raw.type === 'devvit-theme' || raw.type === 'theme')) {
    applyTheme(raw.theme ?? raw.data?.theme ?? 'light')
    return
  }

  const msg = extract(raw)
  if (!msg) return

  if (msg.type === 'init') {
    _initDone   = true
    _lastDataAt = Date.now()
    S = msg
    const savedTz = TZ.findIndex(t => t.v === (S.tzOffset || 0))
    tzIdx    = savedTz >= 0 ? savedTz : 4
    surgeOn  = S.surgeOn !== false
    demoMode = S.isDemo === true
    // Navigate to the tab the user clicked in the preview card
    if (S.initialTab && ['queue','intel','rules'].includes(S.initialTab)) {
      currentTab = S.initialTab
    }
    renderAll()
    startTimers()
  } else if (msg.type === 'queueUpdate') {
    _lastDataAt = Date.now()
    if (S) { S.queue = msg.queue; renderContent(); renderTabs() }
  } else if (msg.type === 'teamUpdate') {
    _lastDataAt = Date.now()
    if (S) { S.team = msg.team; renderHeader(); renderStats() }
  } else if (msg.type === 'templateDone') {
    addingTpl = null
    if (S && msg.newCount !== undefined) S.autoModRuleCount = msg.newCount
    renderContent()
  } else if (msg.type === 'usernotesData') {
    const notes = msg.notes || []
    noteCounts[msg.username] = notes.length
    showNotesModal(msg.username, msg.postId || '', notes)
  } else if (msg.type === 'openUrl') {
    // Show URL in a dismissible overlay — webview sandbox blocks all external navigation
    if (msg.url) showLinkOverlay(String(msg.url), msg.label ? String(msg.label) : 'Open link')
  } else if (msg.type === 'aiSummaryLoading') {
    _aiLoading = true; _aiSummary = ''; renderContent()
  } else if (msg.type === 'aiSummary') {
    _aiLoading = false; _aiSummary = String(msg.text || ''); renderContent()
  }
})

// Send ready immediately and retry until init arrives
let _initDone = false
const _origRenderAll = () => { _initDone = true }

function sendReady() {
  if (_initDone) return
  send({ type: 'ready' })
}

window.addEventListener('load', () => {
  sendReady()
  // Retry on increasing delays in case of timing issues (avoid ASI bug with leading [)
  const retryDelays = [300, 800, 1600, 3000, 5000]
  retryDelays.forEach(ms => setTimeout(sendReady, ms))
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
  set('header', `
    <span class="title">${title}</span>
    ${S.isDemo ? '<span class="demo-pill">demo</span>' : ''}
    <button class="btn btn-hdr" id="b-flag">Flag</button>
    <button class="btn btn-hdr" id="b-settings">${showSettings ? 'Close' : 'Settings'}</button>
    <button class="btn btn-hdr grn" id="b-team">${S.team.length} online</button>
    <button class="btn btn-hdr" id="b-close" style="color:#878a8c;border-color:#d93025;">Close</button>
  `)
}

function renderStats() {
  const actions  = S.team.reduce((s, m) => s + m.actionsTaken, 0)
  const cleared  = S.handoff ? S.handoff.actioned.length : 0
  const floods   = S.queue.filter(q => q.isAttackFlagged).length
  const mail     = S.modmail.count
  const session  = sessionStats.removed + sessionStats.approved

  const parts = [
    `<span style="color:var(--green);font-weight:600;">${S.team.length} online</span>`,
    `<span class="sep">|</span>`,
    `<span>${actions} actions today</span>`,
    `<span class="sep">|</span>`,
    `<span>${cleared} cleared</span>`,
  ]
  if ((S.preventedToday ?? 0) > 0)
    parts.push(`<span class="sep">|</span>`,
      `<span style="color:var(--green);font-weight:600;" title="Duplicate reviews prevented by lock system">${S.preventedToday} prevented</span>`)
  if (session > 0)
    parts.push(`<span class="sep">|</span>`,
      `<span style="color:var(--blue);font-weight:600;">${session} this session</span>`)
  if (floods > 0)
    parts.push(`<span class="sep">|</span>`,
      `<span style="color:var(--red);font-weight:700;">FLOOD: ${floods} alert${floods !== 1 ? 's' : ''}</span>`)
  if (mail > 0)
    parts.push(`<span class="sep">|</span>`,
      `<span style="color:${mail > 10 ? 'var(--red)' : 'var(--orange)'};font-weight:700;">${mail} modmail</span>`)

  // Live indicator — shows how fresh the data is
  const ageSec  = Math.floor((Date.now() - _lastDataAt) / 1000)
  const liveStr = ageSec < 90
    ? '<span style="color:var(--green);font-size:11px;">● Live</span>'
    : `<span style="color:var(--weak);font-size:11px;">${Math.floor(ageSec/60)}m ago</span>`
  parts.push(`<span class="sep">|</span>`, liveStr)

  set('stats', parts.join(''))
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
  if (showSettings) html += settingsHtml()
  if (showTeam)     html += teamHtml()
  set('overlay-zone', html)
}

function renderContent() {
  safeRender(() => {
    set('content',
      currentTab === 'queue' ? queueHtml() :
      currentTab === 'intel' ? intelHtml() : rulesHtml()
    )
  })
}

// ── Settings ───────────────────────────────────────────────────────────────
function settingsHtml() {
  const tzOptions = TZ.map((t, i) =>
    `<option value="${i}"${i === tzIdx ? ' selected' : ''}>${esc(t.l)}</option>`
  ).join('')
  return `
    <div class="overlay">
      <div style="font-weight:700;margin-bottom:4px;">Settings</div>
      <div class="set-row">
        <span class="set-lbl">Timezone</span>
        <select id="tz-sel" class="tz-select">${tzOptions}</select>
      </div>
      <div class="set-row">
        <span class="set-lbl">Surge alerts</span>
        <button class="btn btn-sm" id="surge-tog">${surgeOn ? 'On — turn off' : 'Off — turn on'}</button>
      </div>
      <div class="set-row">
        <span class="set-lbl">Data mode</span>
        <button class="btn btn-sm" id="demo-tog">${demoMode ? 'Demo — use live data' : 'Live — use demo data'}</button>
      </div>
      <div class="set-row">
        <span class="set-lbl">AI (optional)</span>
        <input id="api-key-inp" type="password" placeholder="sk-ant-… enables AI features"
          style="font-size:11px;padding:3px 6px;border:1px solid var(--border);border-radius:4px;background:var(--surface);color:var(--text);width:160px;"
          value="${S.hasApiKey ? '••••••••••••' : ''}" />
      </div>
      <div style="font-size:10px;color:var(--weak);padding:2px 0 4px;">
        Anthropic key — enables AI handoff briefings and modmail triage. Stored securely in Reddit's KV.
      </div>
      <div class="set-row" style="font-size:11px;color:var(--weak);border-top:none;padding-top:0;">
        Changes take effect after closing and reopening the dashboard.
      </div>
      <div style="display:flex;gap:8px;margin-top:6px;">
        <button class="btn btn-pri btn-sm" id="set-save">Save</button>
        <button class="btn btn-sm" id="set-cancel">Cancel</button>
      </div>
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
  const flood  = q.isAttackFlagged
  const author = authorLink(q.authorName, q.postId)
  return `
    <div class="card card-urgent">
      <div class="badge ${flood ? 'badge-flood' : 'badge-lowrep'}">${flood ? 'Flood Detected' : 'Low signal reporter'}</div>
      <div class="q-title">
        <span>${esc(trunc(q.title, 68))}</span>
        ${q.isLocked ? `<span class="lock-lbl">Locked by ${esc(q.lockedBy || '')}${q.lockedAt ? ' · ' + ago(q.lockedAt) : ''}</span>` : ''}
      </div>
      <div class="q-meta">
        <span class="sig ${sigCls(q.trustSignal.level)}">${sigLbl(q.trustSignal.level)}</span>
        <span class="q-reason">${esc(trunc(q.trustSignal.reason, 52))}</span>
        ${author}
      </div>
      ${q.isLocked ? '' : `<div style="margin-top:6px;">${actionBtns(q.postId, q.authorName)}</div>`}
    </div>`
}

function routineCard(q) {
  const author = authorLink(q.authorName, q.postId)
  return `
    <div class="card card-routine">
      <div class="q-row">
        <span class="sig ${sigCls(q.trustSignal.level)}">${sigLbl(q.trustSignal.level)}</span>
        <div class="q-col">
          <span class="q-name">${esc(trunc(q.title, 48))}</span>
          ${author}
        </div>
        ${q.isLocked
          ? `<span class="lock-lbl">Locked by ${esc(q.lockedBy || '')}</span>`
          : actionBtns(q.postId, q.authorName)}
      </div>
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
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px;">
        <span style="font-weight:600;font-size:13px;">Network benchmarks${label}</span>
        <span style="font-size:10px;color:var(--weak);">${n.subredditCount} subreddits</span>
      </div>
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
      <div style="font-weight:600;font-size:13px;margin-bottom:6px;">Report signal by reason</div>
      ${digest.map(d => `
        <div style="display:flex;align-items:center;gap:8px;padding:3px 0;font-size:12px;border-top:1px solid var(--border);">
          <span style="color:${sigColor(d.label)};font-weight:700;flex-shrink:0;width:10px;">●</span>
          <span style="flex:1;">${esc(d.reason)}</span>
          <span style="color:var(--weak);">${Math.round(d.actionRate * 100)}% actioned</span>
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

function modmailHtml() {
  const { count, convos } = S.modmail
  if (!count && !convos.length)
    return `<div class="card"><span style="color:var(--weak);font-size:12px;">Modmail — inbox clear</span></div>`
  const col = count > 10 ? 'var(--red)' : 'var(--orange)'
  return `
    <div class="card">
      <div class="mm-hdr">
        <span style="font-weight:700;flex:1;">Modmail</span>
        <span style="color:${col};font-weight:700;">${count} unread</span>
        <button class="btn btn-sm" id="b-mail">Open all</button>
      </div>
      ${convos.map(c => {
        const triage = mmTriage(c.subject)
        return `
        <div class="mm-row">
          ${c.isNew ? '<span class="new-tag">NEW</span>' : '<span style="width:29px"></span>'}
          <span class="mm-subj">${esc(trunc(c.subject, 30))}</span>
          <span style="font-size:10px;font-weight:600;color:${triage.color};flex-shrink:0;">${triage.label}</span>
          <span class="mm-auth">u/${esc(c.author)}</span>
          <button class="mm-reply" data-do="reply-mail" data-id="${esc(c.id)}">Reply</button>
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
      <div class="surge-ttl">${pfx} ${esc(surge.message)}</div>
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
      <div style="font-weight:600;font-size:13px;margin-bottom:6px;">Peak traffic windows (${S.weeksCollected >= 8 ? '8' : S.weeksCollected}+ weeks of data)</div>
      ${gaps.map(g => `<div class="gap-row"><span class="gap-icon">!</span><span>${esc(g.label)}</span></div>`).join('')}
    </div>`
}

let _aiSummary = ''
let _aiLoading = false

function handoffHtml() {
  const h = S.handoff
  if (!h || !h.actioned.length)
    return `<div class="card"><span style="color:var(--weak);font-size:12px;">No handoff yet — actions appear here as mods review items.</span></div>`
  const shown    = h.actioned.slice(0, 3)
  const overflow = h.actioned.length - shown.length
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
      <div style="display:flex;align-items:center;gap:6px;margin-bottom:4px;">
        <span style="font-weight:600;font-size:13px;flex:1;">Since ${ago(h.since)} — ${h.actioned.length} action${h.actioned.length !== 1 ? 's' : ''} taken</span>
        ${aiBadge}
      </div>
      ${aiBlock}
      ${shown.map(a => `
        <div class="hf-row">
          <span class="hf-res" style="color:${a.action === 'removed' ? 'var(--red)' : a.action === 'approved' ? 'var(--green)' : 'var(--weak)'}">
            ${a.action === 'removed' ? 'X' : a.action === 'approved' ? 'OK' : '-'}
          </span>
          <span class="hf-ttl">${esc(trunc(a.postTitle, 46))}</span>
          <span class="hf-mod">u/${esc(a.byMod)}</span>
        </div>`).join('')}
      ${overflow > 0 ? `<div style="font-size:11px;color:var(--weak);padding-top:4px;">+${overflow} more actions</div>` : ''}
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

  // Open removal reason form
  if (action === 'open-remove') {
    sessionStats.removed++
    showToast('Opening removal form...', 'info')
    renderStats()
    send({ type: 'openRemoveReason', postId: id, authorName: t.dataset.author || '' })
    return
  }

  // Show usernotes for author
  if (action === 'show-notes') {
    showToast('Loading notes...', 'info')
    send({ type: 'getUsernotes', username: t.dataset.user, postId: t.dataset.pid || '' })
    return
  }

  // Add note from inside modal
  if (action === 'add-note-modal') {
    if (!notesModal) return
    showToast('Opening note form...', 'info')
    send({ type: 'addUsernote', username: notesModal.username, postId: notesModal.postId || '' })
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
  if (t.id === 'b-close')    { send({ type: 'close' }); return }
  if (t.id === 'b-settings') { showSettings = !showSettings; renderHeader(); renderOverlay(); return }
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
  if (t.id === 'set-save') {
    const apiKeyInp = document.getElementById('api-key-inp')
    const apiKey = apiKeyInp && apiKeyInp.value !== '••••••••••••' ? apiKeyInp.value.trim() : ''
    send({ type: 'saveSettings', timezone: TZ[tzIdx].v, surgeOn, demoMode, apiKey })
    showSettings = false
    renderHeader()
    renderOverlay()
    return
  }
})
