
// ── State ──────────────────────────────────────────────────────────────────
let S            = null
let currentTab   = 'queue'
let tplPage      = 0
let showSettings = false
let showTeam     = false
let tzIdx        = 4
let surgeOn      = true
let addingTpl    = null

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
    _initDone = true
    S = msg
    const savedTz = TZ.findIndex(t => t.v === (S.tzOffset || 0))
    tzIdx = savedTz >= 0 ? savedTz : 4
    surgeOn = S.surgeOn !== false
    renderAll()
  } else if (msg.type === 'queueUpdate') {
    if (S) { S.queue = msg.queue; renderContent() }
  } else if (msg.type === 'teamUpdate') {
    if (S) { S.team = msg.team; renderHeader(); renderStats() }
  } else if (msg.type === 'templateDone') {
    addingTpl = null
    if (S && msg.newCount !== undefined) S.autoModRuleCount = msg.newCount
    renderContent()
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
  const actions = S.team.reduce((s, m) => s + m.actionsTaken, 0)
  const cleared = S.handoff ? S.handoff.actioned.length : 0
  const floods  = S.queue.filter(q => q.isAttackFlagged).length
  const mail    = S.modmail.count
  const parts   = [
    `<span style="color:var(--green);font-weight:600;">${S.team.length} online</span>`,
    `<span class="sep">|</span>`,
    `<span>${actions} actions today</span>`,
    `<span class="sep">|</span>`,
    `<span>${cleared} cleared</span>`,
  ]
  if (floods > 0)
    parts.push(`<span class="sep">|</span>`,
      `<span style="color:var(--red);font-weight:700;">FLOOD: ${floods} alert${floods !== 1 ? 's' : ''}</span>`)
  if (mail > 0)
    parts.push(`<span class="sep">|</span>`,
      `<span style="color:${mail > 10 ? 'var(--red)' : 'var(--orange)'};font-weight:700;">${mail} modmail</span>`)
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
  const tz = TZ[tzIdx] || TZ[4]
  return `
    <div class="overlay">
      <div style="font-weight:700;margin-bottom:6px;">Settings</div>
      <div class="set-row">
        <span class="set-lbl">Timezone</span>
        <div style="display:flex;align-items:center;gap:6px;">
          <button class="btn btn-sm" id="tz-p">Prev</button>
          <span class="set-val">${esc(tz.l)}</span>
          <button class="btn btn-sm" id="tz-n">Next</button>
        </div>
      </div>
      <div class="set-row">
        <span class="set-lbl">Surge alerts</span>
        <button class="btn btn-sm" id="surge-tog">${surgeOn ? 'On — turn off' : 'Off — turn on'}</button>
      </div>
      <div class="set-row">
        <span class="set-lbl">Data mode</span>
        <span class="set-val">${S.isDemo ? 'Demo' : 'Live'}</span>
      </div>
      <div style="display:flex;gap:8px;margin-top:10px;">
        <button class="btn btn-pri btn-sm" id="set-save">Save</button>
        <button class="btn btn-sm" id="set-cancel">Cancel</button>
      </div>
    </div>`
}

// ── Team ───────────────────────────────────────────────────────────────────
function teamHtml() {
  if (!S.team.length) return ''
  return `
    <div class="overlay">
      ${S.team.map(m => `
        <div class="team-row">
          <span class="dot-grn">●</span>
          <strong>u/${esc(m.username)}</strong>
          <span style="color:var(--weak);font-size:12px;">${m.currentItem ? 'reviewing' : 'idle'} | ${m.actionsTaken} actions | ${ago(m.lastSeen)}</span>
        </div>`).join('')}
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
  return urgent.map(urgentCard).join('') + routine.map(routineCard).join('')
}

function actionBtns(postId) {
  return `
    <div class="q-acts">
      <button class="btn btn-sm" style="color:var(--red)"   data-do="remove"  data-id="${esc(postId)}">Remove</button>
      <button class="btn btn-sm" style="color:var(--green)" data-do="approve" data-id="${esc(postId)}">Approve</button>
      <button class="btn btn-sm" style="color:var(--blue)"  data-do="view"    data-id="${esc(postId)}">View</button>
    </div>`
}

function urgentCard(q) {
  const flood = q.isAttackFlagged
  return `
    <div class="card card-urgent">
      <div class="badge ${flood ? 'badge-flood' : 'badge-lowrep'}">${flood ? 'Flood Detected' : 'Low signal reporter'}</div>
      <div class="q-title">
        <span>${esc(trunc(q.title, 62))}</span>
        ${q.isLocked ? `<span class="lock-lbl">Locked by ${esc(q.lockedBy || '')}</span>` : ''}
      </div>
      <div class="q-meta">
        <span class="sig ${sigCls(q.trustSignal.level)}">${sigLbl(q.trustSignal.level)}</span>
        <span class="q-reason">${esc(trunc(q.trustSignal.reason, 52))}</span>
        ${q.isLocked ? '' : actionBtns(q.postId)}
      </div>
    </div>`
}

function routineCard(q) {
  return `
    <div class="card card-routine">
      <div class="q-row">
        <span class="sig ${sigCls(q.trustSignal.level)}">${sigLbl(q.trustSignal.level)}</span>
        <span class="q-name">${esc(trunc(q.title, 46))}</span>
        ${q.isLocked
          ? `<span class="lock-lbl">Locked by ${esc(q.lockedBy || '')}</span>`
          : actionBtns(q.postId)}
      </div>
    </div>`
}

// ── Intel tab ──────────────────────────────────────────────────────────────
function intelHtml() {
  return modmailHtml() + surgeHtml() + coverageHtml() + handoffHtml()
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
      ${convos.map(c => `
        <div class="mm-row">
          ${c.isNew ? '<span class="new-tag">NEW</span>' : '<span style="width:29px"></span>'}
          <span class="mm-subj">${esc(trunc(c.subject, 36))}</span>
          <span class="mm-auth">u/${esc(c.author)}</span>
          <button class="mm-reply" data-do="reply-mail" data-id="${esc(c.id)}">Reply</button>
        </div>`).join('')}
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
    return p >= 100 ? '' : `<div class="collecting">Coverage Gap Analysis — collecting baseline (${p}% of 8 weeks)</div>`
  }
  return `
    <div class="card">
      <div style="font-weight:600;font-size:13px;margin-bottom:6px;">Schedule gaps (8 weeks of data)</div>
      <div class="gap-row">
        <span class="gap-icon">!</span>
        <span>${esc(gaps[0].label)}</span>
      </div>
    </div>`
}

function handoffHtml() {
  const h = S.handoff
  if (!h || !h.actioned.length)
    return `<div class="card"><span style="color:var(--weak);font-size:12px;">No handoff yet — actions appear here as mods review items.</span></div>`
  const shown    = h.actioned.slice(0, 3)
  const overflow = h.actioned.length - shown.length
  return `
    <div class="card">
      <div style="font-weight:600;font-size:13px;margin-bottom:4px;">Since ${ago(h.since)} — ${h.actioned.length} action${h.actioned.length !== 1 ? 's' : ''} taken</div>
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

// ── Events ─────────────────────────────────────────────────────────────────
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

  // Queue actions — animate card out before removing
  const action = t.dataset.do
  const id     = t.dataset.id

  if (action === 'remove' || action === 'approve') {
    const card = t.closest('.card')
    if (card) {
      card.classList.add('removing')
      setTimeout(() => {
        send({ type: action, postId: id })
      }, 140)
    } else {
      send({ type: action, postId: id })
    }
    return
  }
  if (action === 'view') { send({ type: 'view', postId: id }); return }

  // Modmail quick-reply
  if (action === 'reply-mail') { send({ type: 'replyModmail', convoId: id }); return }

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
  if (t.id === 'b-mail')     { send({ type: 'openModmail' }); return }

  // Settings
  if (t.id === 'tz-p')       { tzIdx = Math.max(0, tzIdx - 1); renderOverlay(); return }
  if (t.id === 'tz-n')       { tzIdx = Math.min(TZ.length - 1, tzIdx + 1); renderOverlay(); return }
  if (t.id === 'surge-tog')  { surgeOn = !surgeOn; renderOverlay(); return }
  if (t.id === 'set-cancel') { showSettings = false; renderHeader(); renderOverlay(); return }
  if (t.id === 'set-save') {
    send({ type: 'saveSettings', timezone: TZ[tzIdx].v, surgeOn, demoMode: S.isDemo })
    showSettings = false
    renderHeader()
    renderOverlay()
    return
  }
})
