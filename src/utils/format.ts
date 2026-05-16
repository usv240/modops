// Display formatting helpers

export function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? '' : 's'}`
}

// Truncate a post title to a readable length
export function truncateTitle(title: string, maxLength = 60): string {
  if (title.length <= maxLength) return title
  return title.slice(0, maxLength - 3) + '...'
}

// Format a percentage for display: 0.75 → "75%"
export function formatPercent(ratio: number): string {
  return `${Math.round(ratio * 100)}%`
}

// Format a confidence level for display
export function confidenceLabel(confidence: number): string {
  if (confidence >= 0.8) return 'High confidence'
  if (confidence >= 0.5) return 'Moderate confidence'
  return 'Low confidence'
}
