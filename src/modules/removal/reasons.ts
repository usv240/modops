export interface RemovalReason {
  id:      string
  label:   string
  message: string   // default message sent to the user
}

export const REMOVAL_REASONS: RemovalReason[] = [
  {
    id:      'spam',
    label:   'Spam',
    message: 'Your post was removed because it was identified as spam. If you believe this was a mistake, please contact the moderators.',
  },
  {
    id:      'self-promo',
    label:   'Self-promotion',
    message: 'Your post was removed for excessive self-promotion. Please review our community guidelines on self-promotion before posting again.',
  },
  {
    id:      'off-topic',
    label:   'Off-topic',
    message: 'Your post was removed as it was not relevant to this community. Please make sure your posts are on-topic before submitting.',
  },
  {
    id:      'rules',
    label:   'Rules violation',
    message: 'Your post was removed for violating our community rules. Please read the sidebar and community guidelines before posting again.',
  },
  {
    id:      'duplicate',
    label:   'Duplicate post',
    message: 'Your post was removed as a duplicate. Please search the community before posting to avoid duplicates.',
  },
  {
    id:      'low-quality',
    label:   'Low quality / effort',
    message: 'Your post was removed as it did not meet our quality standards. Please put more effort into your posts before submitting.',
  },
  {
    id:      'misinformation',
    label:   'Misinformation',
    message: 'Your post was removed as it contained misleading or false information. Please ensure your posts are factually accurate.',
  },
  {
    id:      'harassment',
    label:   'Harassment / personal attack',
    message: 'Your post was removed for harassment or personal attacks. Please keep interactions civil and respectful.',
  },
  {
    id:      'custom',
    label:   'Custom reason',
    message: '',
  },
]

export function getReasonById(id: string): RemovalReason | undefined {
  return REMOVAL_REASONS.find(r => r.id === id)
}
