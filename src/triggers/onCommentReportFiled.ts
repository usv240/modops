import type { TriggerContext } from '@devvit/public-api'
import { addToQueue } from '../store/queue.js'
import { recordReasonReport } from '../modules/integrity/reasonScorer.js'

type CommentReportEvent = {
  comment?: {
    id: string
    body: string
    author: string
    postId: string
  }
  subreddit?: { name?: string }
  reason: string
}

export async function onCommentReportFiled(
  event: CommentReportEvent,
  context: TriggerContext
): Promise<void> {
  console.log('[ModOps] CommentReport trigger FIRED — raw event:', JSON.stringify(event))

  const kv      = context.kvStore
  const comment = event.comment
  const reason  = event.reason ?? 'Other'

  if (!comment) {
    console.log('[ModOps] CommentReport — event.comment is missing/undefined, bailing')
    return
  }

  console.log(`[ModOps] CommentReport — comment.id=${comment.id} comment.postId=${comment.postId} comment.body="${String(comment.body ?? '').slice(0,40)}" comment.author=${comment.author}`)

  if (!comment.id || !comment.postId) {
    console.log(`[ModOps] CommentReport — missing id or postId, bailing. id=${comment.id} postId=${comment.postId}`)
    return
  }

  const commentId   = comment.id.startsWith('t1_') ? comment.id : `t1_${comment.id}`
  const postId      = comment.postId.startsWith('t3_') ? comment.postId : `t3_${comment.postId}`
  const commentBody = String(comment.body ?? '').slice(0, 120)
  const authorName  = comment.author ?? undefined

  console.log(`[ModOps] CommentReport — resolved commentId=${commentId} postId=${postId}`)

  let postTitle = ''
  try {
    const post = await context.reddit.getPostById(postId)
    postTitle = post.title ?? ''
    console.log(`[ModOps] CommentReport — fetched post title="${postTitle}"`)
  } catch (err) {
    console.log(`[ModOps] CommentReport — failed to fetch post title: ${err}`)
  }

  console.log(`[ModOps] CommentReport — calling addToQueue postId=${postId} commentId=${commentId} reason="${reason}"`)
  await addToQueue(kv, postId, `💬 ${postTitle}`, reason, authorName, 'comment', undefined, undefined, commentId, commentBody)
  console.log('[ModOps] CommentReport — addToQueue done')

  await recordReasonReport(kv, reason)
}
