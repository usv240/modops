// Math helpers — score calculations, averages, ratios

// Calculate a rolling average without storing all historical values
export function rollingAverage(
  currentAvg: number,
  currentCount: number,
  newValue: number
): number {
  return (currentAvg * currentCount + newValue) / (currentCount + 1)
}

// Clamp a number between min and max
export function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max)
}

// Safe division — returns fallback if divisor is 0
export function safeDivide(numerator: number, denominator: number, fallback = 0): number {
  if (denominator === 0) return fallback
  return numerator / denominator
}

// Round to two decimal places for display
export function roundTwo(value: number): number {
  return Math.round(value * 100) / 100
}
