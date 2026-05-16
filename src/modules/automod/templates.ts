// AutoMod rule templates — practical, copy-paste-ready YAML snippets.
// Each template solves a common mod pain point with zero YAML knowledge required.

export type AutoModTemplate = {
  id:          string
  name:        string
  description: string
  yaml:        string
}

export const AUTOMOD_TEMPLATES: AutoModTemplate[] = [
  {
    id:          'spam_links',
    name:        'Block spam links',
    description: 'Removes posts linking to common spam/shortener domains',
    yaml: `# Added by ModOps — Spam link filter
type: submission
url_includes:
  - bit.ly
  - tinyurl.com
  - discord.gg/
  - t.me/
action: remove
action_reason: "Spam or shortened link — contact mods if this was a mistake"`,
  },
  {
    id:          'new_account',
    name:        'Hold new accounts',
    description: 'Sends posts from accounts < 7 days old to the mod queue',
    yaml: `# Added by ModOps — New account filter
type: submission
author:
  account_age: "< 7 days"
action: filter
action_reason: "New account — post held for mod review"`,
  },
  {
    id:          'low_karma',
    name:        'Minimum karma check',
    description: 'Filters posts from accounts with fewer than 10 combined karma',
    yaml: `# Added by ModOps — Low karma filter
type: submission
author:
  combined_karma: "< 10"
action: filter
action_reason: "Low account karma — post held for review"`,
  },
  {
    id:          'require_flair',
    name:        'Require post flair',
    description: 'Removes posts that have no flair assigned',
    yaml: `# Added by ModOps — Require flair
type: submission
flair_text: null
action: remove
action_reason: "Please add a flair to your post and resubmit"`,
  },
  {
    id:          'self_promo_limit',
    name:        'Self-promotion guard',
    description: 'Filters posts where the link domain matches the author\'s username',
    yaml: `# Added by ModOps — Self-promotion limit
type: link
url_includes:
  - "{{author}}"
action: filter
action_reason: "Possible self-promotion — held for mod review"`,
  },
  {
    id:          'all_caps_title',
    name:        'Block ALL CAPS titles',
    description: 'Removes posts where the title is mostly uppercase (common spam signal)',
    yaml: `# Added by ModOps — ALL CAPS title filter
type: submission
title (full-exact, case-sensitive): "[A-Z ]{20,}"
action: remove
action_reason: "Please repost with a normal title"`,
  },
]

// Count AutoMod rules in a wiki page content string (rules separated by ---)
export function countRules(content: string): number {
  if (!content.trim()) return 0
  return content.split('---').filter(s => s.trim().length > 0).length
}
