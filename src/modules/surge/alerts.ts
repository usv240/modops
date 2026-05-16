import type { SurgePrediction } from '../../types.js'

// Build a short notification message for a surge alert
export function buildAlertMessage(prediction: SurgePrediction): string {
  const severityPrefix: Record<SurgePrediction['severity'], string> = {
    critical: 'CRITICAL: Heavy surge incoming',
    high:     'HIGH: High queue activity ahead',
    moderate: 'Queue surge likely',
    low:      'Queue may get busier',
  }

  return `${severityPrefix[prediction.severity]}: ${prediction.message}`
}

// Decide if this prediction is worth sending an alert for
export function shouldAlert(prediction: SurgePrediction): boolean {
  // Only alert for moderate or worse — low-severity isn't worth the noise
  if (prediction.severity === 'low') return false
  // Only alert if we have reasonable confidence
  if (prediction.confidence < 0.4) return false
  return true
}
