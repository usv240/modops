import type { HandoffSummary } from '../../types.js'

// OpenAI is on Devvit's global fetch allowlist — works without domain review.
// api.anthropic.com is not an approved provider per Devvit's AI provider policy.
const OPENAI_URL = 'https://api.openai.com/v1/chat/completions'
const MODEL      = 'gpt-4o-mini'

export async function callAI(apiKey: string, prompt: string, maxTokens = 150): Promise<string> {
  const res = await fetch(OPENAI_URL, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${apiKey}`,
      'Content-Type':  'application/json',
    },
    body: JSON.stringify({
      model:      MODEL,
      max_tokens: maxTokens,
      messages:   [{ role: 'user', content: prompt }],
    }),
  })

  if (!res.ok) {
    const err = await res.json().catch(() => ({})) as any
    throw new Error(`OpenAI ${res.status}: ${err?.error?.message ?? res.statusText}`)
  }

  const data = await res.json() as any
  return data?.choices?.[0]?.message?.content?.trim() ?? ''
}

function normalizeConfidence(raw: unknown): number {
  const n = Number(raw)
  if (!isFinite(n)) return 0
  const pct = n <= 1 ? Math.round(n * 100) : Math.round(n)
  return Math.max(0, Math.min(100, pct))
}

// Generate a plain-English shift handoff briefing from recent mod actions
export async function generateHandoffBriefing(
  handoff: HandoffSummary,
  apiKey: string
): Promise<string> {
  if (!handoff.actioned.length) return ''

  const lines = handoff.actioned.slice(0, 15).map(a =>
    `${a.action.toUpperCase()}: "${a.postTitle.slice(0, 50)}" by u/${a.byMod}`
  ).join('\n')

  const prompt =
    `You are a Reddit mod team assistant writing a shift handoff note.\n` +
    `Summarize these recent actions in 1-2 concise sentences. Highlight anything needing follow-up.\n\n` +
    `${lines}\n\nPending items: ${handoff.pendingCount}. Reply with just the briefing text, no preamble.`

  try {
    return await callAI(apiKey, prompt, 150)
  } catch {
    return buildFallbackBriefing(handoff)
  }
}

function buildFallbackBriefing(h: HandoffSummary): string {
  const removed  = h.actioned.filter(a => a.action === 'removed')
  const approved = h.actioned.filter(a => a.action === 'approved')
  const mods     = [...new Set(h.actioned.map(a => `u/${a.byMod}`))]
  const parts: string[] = []
  if (removed.length)  parts.push(`${removed.length} post${removed.length > 1 ? 's' : ''} removed`)
  if (approved.length) parts.push(`${approved.length} approved`)
  const summary  = parts.length ? `Shift summary: ${parts.join(', ')} across ${mods.join(', ')}.` : `${h.actioned.length} items actioned this shift.`
  const floodItems = removed.filter(a => /spam|flood|promo|guaranteed|earn|btc|crypto/i.test(a.postTitle))
  const followUp = floodItems.length >= 2
    ? ` Possible flood from repeat spammer — consider monitoring for linked accounts.`
    : h.pendingCount > 3 ? ` ${h.pendingCount} items still pending — next shift should prioritise the queue.` : ''
  return summary + followUp
}

// Suggest a moderation action for a reported post
export async function suggestAction(
  post: { title: string; selftext: string; reason: string; reportCount: number; signalLevel: string; signalScore: number },
  apiKey: string
): Promise<{ action: 'remove' | 'approve' | 'ignore'; confidence: number; reason: string } | null> {
  const prompt =
    `You are a Reddit moderator assistant. Analyze this reported post and recommend one action.\n\n` +
    `Title: "${post.title}"\n` +
    `Content: "${post.selftext.slice(0, 400) || '[no text — link post]'}"\n` +
    `Report reason: "${post.reason}"\n` +
    `Reports: ${post.reportCount} | Reporter reliability: ${post.signalLevel} (${Math.round(post.signalScore * 100)}% accuracy)\n\n` +
    `Reply with JSON only — no other text:\n` +
    `{"action":"remove","confidence":85,"reason":"one clear sentence why"}`

  try {
    const text = await callAI(apiKey, prompt, 100)
    if (!text) return null
    const parsed = JSON.parse(text.match(/\{[\s\S]*\}/)?.[0] ?? '')
    if (!['remove', 'approve', 'ignore'].includes(parsed.action)) return null
    return {
      action:     parsed.action,
      confidence: normalizeConfidence(parsed.confidence),
      reason:     String(parsed.reason ?? '').slice(0, 300),
    }
  } catch {
    return null
  }
}

// Check a single post against subreddit rules — returns violation info or null
export async function checkPostForViolations(
  title: string,
  body: string,
  authorAgeDays: number,
  rulesText: string,
  apiKey: string
): Promise<{ rule: string; confidence: number } | null> {
  const prompt =
    `You are a Reddit moderator. Does this post likely violate a subreddit rule?\n\n` +
    `Title: "${title.slice(0, 200)}"\n` +
    `Content: "${body.slice(0, 300) || '[link post]'}"\n` +
    `Author account age: ${authorAgeDays} days\n\n` +
    `Rules:\n${rulesText}\n\n` +
    `Reply with JSON only. If violation: {"violates":true,"rule":"exact rule name","confidence":85}\n` +
    `If no violation: {"violates":false,"rule":"","confidence":90}`

  try {
    const text = await callAI(apiKey, prompt, 60)
    const parsed = JSON.parse(text.match(/\{[\s\S]*\}/)?.[0] ?? '')
    if (!parsed.violates) return null
    return { rule: String(parsed.rule ?? 'Policy violation').slice(0, 80), confidence: normalizeConfidence(parsed.confidence) }
  } catch {
    return null
  }
}

// Draft a professional modmail reply
export async function draftModmailReply(
  subject: string,
  messages: string,
  subredditName: string,
  apiKey: string
): Promise<string> {
  const prompt =
    `You are a Reddit mod for r/${subredditName} writing a professional reply to a modmail message.\n\n` +
    `Subject: "${subject}"\n` +
    `Message thread:\n${messages.slice(0, 800)}\n\n` +
    `Write a concise, helpful 2-3 sentence response. Be clear and professional. Just the reply text, no greeting or signature.`

  return callAI(apiKey, prompt, 200)
}

// Classify a modmail subject line into a triage category
export async function classifyModmail(subject: string, apiKey: string): Promise<string> {
  const prompt =
    `Classify this Reddit modmail subject into EXACTLY ONE word from: ` +
    `Appeal, Removal, Spam, Safety, Partnership, Question, General.\n` +
    `Subject: "${subject}"\nReply with only the single category word.`

  try {
    const result = await callAI(apiKey, prompt, 10)
    const valid  = ['Appeal', 'Removal', 'Spam', 'Safety', 'Partnership', 'Question', 'General']
    return valid.includes(result) ? result : 'General'
  } catch {
    return 'General'
  }
}
