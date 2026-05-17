import type { HandoffSummary } from '../../types.js'

const API_URL = 'https://api.anthropic.com/v1/messages'
const MODEL   = 'claude-haiku-4-5-20251001'  // fastest + cheapest, perfect for short tasks

async function callClaude(apiKey: string, prompt: string, maxTokens = 120): Promise<string> {
  try {
    const res = await fetch(API_URL, {
      method:  'POST',
      headers: {
        'x-api-key':         apiKey,
        'anthropic-version': '2023-06-01',
        'content-type':      'application/json',
      },
      body: JSON.stringify({
        model:      MODEL,
        max_tokens: maxTokens,
        messages:   [{ role: 'user', content: prompt }],
      }),
    })
    if (!res.ok) return ''
    const data = await res.json() as { content?: { text?: string }[] }
    return data.content?.[0]?.text?.trim() ?? ''
  } catch {
    return ''
  }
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

  return callClaude(apiKey, prompt, 120)
}

// Classify a modmail subject line into a category
export async function classifyModmail(
  subject: string,
  apiKey: string
): Promise<string> {
  const prompt =
    `Classify this Reddit modmail subject into EXACTLY ONE word from: ` +
    `Appeal, Removal, Spam, Safety, Partnership, Question, General.\n` +
    `Subject: "${subject}"\nReply with only the single category word.`

  const result = await callClaude(apiKey, prompt, 10)
  const valid  = ['Appeal', 'Removal', 'Spam', 'Safety', 'Partnership', 'Question', 'General']
  return valid.includes(result) ? result : 'General'
}
