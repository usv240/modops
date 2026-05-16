// All thresholds and constants live here.
// No module hardcodes a value — they all import from this file.

export const appConfig = {
  locks: {
    // How long a lock stays alive without activity
    ttlMs: 5 * 60 * 1000,
    // Show "expiring soon" warning before auto-release
    warningMs: 4 * 60 * 1000,
  },

  presence: {
    // A mod counts as "active" if seen within this window
    activeThresholdMs: 10 * 60 * 1000,
    // Drop the presence record entirely after this long
    staleThresholdMs: 30 * 60 * 1000,
  },

  trust: {
    // Report actioned rate >= this → green badge
    greenThreshold: 0.6,
    // Report actioned rate < this → red badge
    redThreshold: 0.3,
    // Need at least this many reports before showing a score
    minReportsToScore: 5,
  },

  detection: {
    // Window for counting coordinated reports on one post
    coordinatedWindowMs: 10 * 60 * 1000,
    // How many reporters in that window triggers an alert
    coordinatedMinReporters: 5,
    // Only flag if the average trust of reporters is low
    coordinatedMaxTrustScore: 0.35,
  },

  surge: {
    // How many weeks of history to analyze for patterns
    weeksOfHistory: 8,
    // Current rate / historical average must exceed this to call it a surge
    surgeRatioThreshold: 2.5,
    // Warn mod team this far ahead of a predicted surge
    alertLeadTimeMs: 2 * 60 * 60 * 1000,
    // Minimum historical data points needed before predicting
    minDataPoints: 3,
  },

  handoff: {
    // Maximum mod actions to keep in the rolling handoff log
    maxLogEntries: 50,
  },

  demo: {
    // Toggle true to show pre-seeded data for demonstrations
    enabled: true,
  },
} as const
