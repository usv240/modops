// Every KV Store key pattern lives here.
// No module builds a key string by hand — they all call these functions.

export const keys = {
  // ModSync
  lock:         (postId: string)   => `lock:${postId}`,
  presence:     (username: string) => `presence:${username}`,
  presenceList: ()                 => `presence:list`,
  handoff:      ()                 => `handoff:latest`,

  // Report Integrity
  reporter:      (username: string) => `reporter:${username}`,
  reportWindow:  (postId: string)   => `report_window:${postId}`,
  attackFlag:    (postId: string)   => `attack:${postId}`,
  reasonStats:   (reason: string)   => `reason:${reason.slice(0, 80)}`,

  // Surge Prediction
  activity:     (day: number, hour: number) => `activity:${day}:${hour}`,
  surgeForecast: ()                => `surge:forecast`,

  // Queue
  queue:        ()                 => `queue:pending`,

  // Usernotes
  usernote: (username: string) => `usernote:${username.slice(0, 60)}`,

  // Coverage gaps cache
  coverageGaps: ()                 => `coverage:gaps`,

  // Lock collision prevention counter (daily)
  lockPrevented: (date: string)    => `lock:prevented:${date}`,

  // Reason stats index (tracks all seen reason strings)
  reasonIndex:  ()                 => `reason:index`,

  // App-wide
  settings:       ()               => `app:settings`,
  installDate:    ()               => `app:installed_at`,
  dashboardPostId: ()              => `app:dashboard_post`,
}
