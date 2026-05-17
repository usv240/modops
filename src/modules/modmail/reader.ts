// Modmail reader — wraps Devvit's modmail API with graceful fallbacks.
// Uses 'as any' casts because modmail methods may not be in 0.12.x public types
// but exist at runtime. The API probe on Dashboard mount confirms availability.

export type ModmailConvo = {
  id:        string
  subject:   string
  author:    string
  isNew:     boolean
  triageTag?: string  // AI/rule-based classification: Appeal, Removal, Spam, etc.
}

// Fetch recent in-progress modmail conversations
export async function getRecentModmail(
  reddit: unknown,
  subredditName: string,
  limit = 3
): Promise<ModmailConvo[]> {
  try {
    const r = reddit as any
    const result = await r.getModMailConversations({
      subredditName,
      state: 'inprogress',
      limit,
    })

    const convos: unknown[] = Array.isArray(result)
      ? result
      : Array.isArray(result?.conversations)
        ? result.conversations
        : []

    return convos.slice(0, limit).map((c: any) => ({
      id:      String(c?.id ?? c?.conversationId ?? ''),
      subject: String(c?.subject ?? c?.firstMessage?.bodyMD ?? '(no subject)').slice(0, 80),
      author:  String(c?.authors?.[0]?.name ?? c?.owner?.displayName ?? 'unknown'),
      isNew:   Boolean(c?.isHighlighted ?? c?.numUnread > 0),
    }))
  } catch {
    return []
  }
}

// Count unread modmail conversations
export async function getModmailUnreadCount(
  reddit: unknown,
  subredditName: string
): Promise<number> {
  try {
    const r = reddit as any
    // Try getUnreadCount first (cheaper API call)
    if (typeof r.getUnreadCount === 'function') {
      const counts = await r.getUnreadCount()
      return (counts?.modmail ?? 0) as number
    }
    // Fall back to fetching conversations and counting
    const convos = await getRecentModmail(reddit, subredditName, 25)
    return convos.length
  } catch {
    return 0
  }
}
