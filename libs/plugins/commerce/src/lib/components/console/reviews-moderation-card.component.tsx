/**
 * @license
 * Copyright 2026 Aglyn LLC
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *   http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */
'use client'

import { SAMPLE_DATA_NOTE, isSampleRecord } from '@aglyn/aglyn/plugin-manager/plugin-sample-data'
import { CardDisplay } from '@aglyn/shared-ui-jsx'
import { ListPagination } from '@aglyn/shared-ui-jsx/components/list-pagination.component'
import { OpenableListRow } from '@aglyn/shared-ui-jsx/components/openable-list-row.component'
import type { RowActionsMenuItem } from '@aglyn/shared-ui-jsx/components/row-actions-menu.component'
import {
  mdiCancel,
  mdiCheckCircleOutline,
  mdiEyeOffOutline,
  mdiReplyOutline,
} from '@aglyn/shared-data-mdi'
import { useSnackbar } from '@aglyn/shared-ui-snackstack'
import {
  Button,
  Chip,
  MenuItem,
  Rating,
  Stack,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material'
import { collection, doc, limit, orderBy, query, where } from 'firebase/firestore'
import { useMemo, useState } from 'react'
import { useFirestore, useUser } from '@aglyn/tenant-feature-instance'
import { writeSiteWideChange } from '@aglyn/tenant-feature-instance/hooks/helpers/site-wide-change'
import { usePagedCollection } from '@aglyn/tenant-feature-instance'
import { EntitlementGatedCard } from './entitlement-gate.component'
import { pluginDocsHelp } from '@aglyn/aglyn'
import {
  REVIEW_MODERATION_REASONS,
  REVIEW_MODERATION_REASON_LABELS,
  type ReviewModerationReason,
} from '../../model/product-reviews'

export interface ReviewsModerationCardProps {
  hostId: string
}

/**
 * The status a "Hide" writes (AGL-3736): a published review is hidden, a
 * pending one is rejected. Either way a content reason goes with it.
 */
export function hiddenStatusFor(review: { status?: string }): 'hidden' | 'rejected' {
  return review.status === 'pending' ? 'rejected' : 'hidden'
}

/**
 * The fields a moderation decision writes. Exactly the keys the Firestore
 * rules let a site editor change on a review: never `verified`, the rating
 * or the text. Approving clears the reason; hiding records it.
 */
export function moderationUpdate(
  status: 'approved' | 'hidden' | 'rejected',
  reason: ReviewModerationReason | null,
  nowMs: number,
): Record<string, unknown> {
  return {
    status,
    moderationReason: status === 'approved' ? null : reason,
    moderatedAtMs: nowMs,
  }
}

/**
 * Review moderation (AGL-324, AGL-3736): the queue of reviews waiting for
 * approval (unverified ones, under the store's "anyone" policy), with
 * approve, hide-for-a-reason and inline seller replies. Verified reviews
 * publish on their own; the merchant may hide one only for a content reason
 * (spam, abuse, off topic, private information) — the FTC's 2024 rule bars
 * suppressing an honest review for being negative — and the reason is kept.
 * Seller replies; approved reviews render on the product-reviews
 * block with the aggregate in JSON-LD.
 *
 * Gated on `productReviews` since AGL-2080. `server/reviews.ts:108` enforces
 * it, and this card rendered identically on Free — an operator could work a
 * moderation queue whose approvals the renderer would never honour.
 */

const reviewsHelp = pluginDocsHelp('catalog', { anchor: '#review-moderation' })

export function ReviewsModerationCard(props: ReviewsModerationCardProps) {
  const { hostId } = props
  const firestore = useFirestore()
  const { data: user } = useUser()
  const { enqueueSnackbar } = useSnackbar()
  const [filter, setFilter] = useState('pending')
  /*
   * The status filter is the QUERY, and the order is the server's.
   *
   * This read `limit(200)` with no `orderBy` and then filtered and sorted in
   * the browser. A limited Firestore query with no ordering returns
   * DOCUMENT-ID order, and reviews are written with `.add()`, so those two
   * hundred were a pseudo-random sample — "Pending" showed whichever pending
   * reviews happened to fall in it, which on a busy shop is not the queue and
   * cannot be worked through.
   *
   * Filtering here rather than in the browser is what lets the window shrink:
   * a page of 25 mixed reviews might hold three pending ones, and a card that
   * rendered those three would call it a page while the queue sat behind it.
   * `reviews(status ASC, createdAtMs DESC)` is in
   * cloud/firebase-firestore.indexes.json for exactly this.
   */
  const {
    rows: reviews,
    hasMore,
    page,
    setPage,
    pageSize,
    setPageSize,
  } = usePagedCollection<any>(
    (pageLimit) =>
      query(
        collection(firestore, 'hosts', hostId, 'reviews'),
        ...(filter === 'all' ? [] : [where('status', '==', filter)]),
        orderBy('createdAtMs', 'desc'),
        limit(pageLimit),
      ),
    [firestore, hostId, filter],
    { idField: '$id' },
  )
  const [replyFor, setReplyFor] = useState<string | null>(null)
  const [reply, setReply] = useState('')
  const [hideFor, setHideFor] = useState<string | null>(null)
  const [hideReason, setHideReason] = useState<ReviewModerationReason>('spam')

  // An approved review is on the product page — its star aggregate and its
  // reply — so moderating one carries the site's cache drop (AGL-3386).
  const setStatus = (
    review: any,
    status: 'approved' | 'hidden' | 'rejected',
    reason: ReviewModerationReason | null = null,
  ) =>
    writeSiteWideChange({
      firestore,
      user,
      hostId,
      write: (batch) =>
        batch.update(
          doc(firestore, 'hosts', hostId, 'reviews', review.$id),
          moderationUpdate(status, reason, Date.now()),
        ),
    })

  /*
   * The row's ⋮ menu: the same three actions on every review. One that does
   * not apply to the review's status is disabled with the reason, not hidden.
   */
  const reviewActions = (review: any): RowActionsMenuItem[] => {
    const pending = review.status === 'pending'
    const alreadyHidden = review.status === 'rejected' || review.status === 'hidden'
    return [
      {
        key: 'approve',
        label: 'Approve',
        icon: { path: mdiCheckCircleOutline.path },
        // A new site's sample review (AGL-4285) is made up, so it is never published.
        disabled: review.status === 'approved' || isSampleRecord(review),
        disabledReason: isSampleRecord(review) ? 'A sample review is never published' : 'Already published',
        onClick: () => void setStatus(review, 'approved'),
      },
      {
        key: 'reply',
        label: review.reply ? 'Edit reply' : 'Reply',
        icon: { path: mdiReplyOutline.path },
        onClick: () => {
          setReplyFor(review.$id)
          setReply(review.reply ?? '')
        },
      },
      {
        key: 'hide',
        label: pending ? 'Reject…' : 'Hide…',
        icon: { path: pending ? mdiCancel.path : mdiEyeOffOutline.path },
        destructive: true,
        disabled: alreadyHidden,
        disabledReason:
          review.status === 'rejected' ? 'Already rejected' : 'Already hidden',
        onClick: () => {
          setHideFor(review.$id)
          setHideReason('spam')
        },
      },
    ]
  }

  return (
    <EntitlementGatedCard
      help={reviewsHelp}
      hostId={hostId}
      feature="productReviews"
      header={'Review moderation'}
      upsell={
        'Verified-buyer reviews let customers rate what they bought and ' +
        'show the star aggregate on your product pages and in search ' +
        'results.'
      }
    >
    <CardDisplay
      header={'Review moderation'}
      help={reviewsHelp}
      contentGutterX
      contentGutterY
    >
      <Stack spacing={1}>
        <TextField
          label="Show"
          value={filter}
          onChange={(event) => setFilter(event.target.value)}
          size="small"
          select
          sx={{ maxWidth: 180 }}
        >
          <MenuItem value="pending">{'Pending'}</MenuItem>
          <MenuItem value="approved">{'Published'}</MenuItem>
          <MenuItem value="hidden">{'Hidden'}</MenuItem>
          <MenuItem value="rejected">{'Rejected'}</MenuItem>
          <MenuItem value="all">{'All'}</MenuItem>
        </TextField>
        {reviews.length === 0 ? (
          <Typography variant="body2" color="text.secondary">
            {'Nothing to moderate.'}
          </Typography>
        ) : (
          reviews.map((review: any) => (
            <Stack key={review.$id} spacing={0.5}>
              {/* A review has no editor of its own, so the row opens nothing;
                  its actions sit in the ⋮ menu. */}
              <OpenableListRow
                label={`Review by ${review.authorName || 'a customer'}`}
                items={reviewActions(review)}
                sx={{ alignItems: 'flex-start' }}
              >
                <Stack spacing={0.5} sx={{ flex: 1, minWidth: 0 }}>
                  <Stack direction="row" spacing={1} sx={{ alignItems: 'center', minWidth: 0 }}>
                    <Rating value={review.rating} size="small" readOnly />
                    <Typography variant="body2" sx={{ fontWeight: 600, minWidth: 0 }} noWrap>
                      {review.authorName}
                    </Typography>
                    {review.verified ? (
                      <Chip label="Verified" size="small" color="success" variant="outlined" />
                    ) : null}
                    <Chip label={review.status} size="small" variant="outlined" />
                    {isSampleRecord(review) ? (
                      <Tooltip title={SAMPLE_DATA_NOTE}>
                        <Chip label="Sample" size="small" color="info" variant="outlined" />
                      </Tooltip>
                    ) : null}
                  </Stack>
                  {review.moderationReason &&
                  review.moderationReason in REVIEW_MODERATION_REASON_LABELS ? (
                    <Typography variant="caption" color="text.secondary">
                      {`Hidden: ${
                        REVIEW_MODERATION_REASON_LABELS[
                          review.moderationReason as ReviewModerationReason
                        ]
                      }`}
                    </Typography>
                  ) : null}
                  <Typography
                    variant="body2"
                    color="text.secondary"
                    sx={{ overflowWrap: 'anywhere' }}
                  >
                    {review.body}
                  </Typography>
                </Stack>
              </OpenableListRow>
              {hideFor === review.$id ? (
                <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
                  <TextField
                    label="Reason"
                    value={hideReason}
                    onChange={(event) =>
                      setHideReason(event.target.value as ReviewModerationReason)
                    }
                    size="small"
                    select
                    sx={{ minWidth: 220 }}
                    helperText="Reviews can't be hidden for being negative."
                  >
                    {REVIEW_MODERATION_REASONS.map((reason) => (
                      <MenuItem key={reason} value={reason}>
                        {REVIEW_MODERATION_REASON_LABELS[reason]}
                      </MenuItem>
                    ))}
                  </TextField>
                  <Button
                    size="small"
                    variant="contained"
                    color="error"
                    onClick={async () => {
                      await setStatus(review, hiddenStatusFor(review), hideReason)
                      setHideFor(null)
                    }}
                  >
                    {review.status === 'pending' ? 'Reject' : 'Hide'}
                  </Button>
                  <Button size="small" onClick={() => setHideFor(null)}>
                    {'Cancel'}
                  </Button>
                </Stack>
              ) : null}
              {replyFor === review.$id ? (
                <Stack direction="row" spacing={1}>
                  <TextField
                    value={reply}
                    onChange={(event) => setReply(event.target.value)}
                    size="small"
                    sx={{ flex: 1 }}
                    placeholder="Public seller reply"
                  />
                  <Button
                    size="small"
                    variant="contained"
                    color="primary"
                    onClick={async () => {
                      await writeSiteWideChange({
                        firestore,
                        user,
                        hostId,
                        write: (batch) =>
                          batch.update(
                            doc(firestore, 'hosts', hostId, 'reviews', review.$id),
                            { reply: reply.trim().slice(0, 500) || null },
                          ),
                      })
                      setReplyFor(null)
                      enqueueSnackbar('Reply saved', {
                        variant: 'success',
                        persist: false,
                      })
                    }}
                  >
                    {'Save'}
                  </Button>
                </Stack>
              ) : null}
            </Stack>
          ))
        )}
        <ListPagination
          page={page}
          pageSize={pageSize}
          rowCount={reviews.length}
          hasMore={hasMore}
          onPageChange={setPage}
          onPageSizeChange={setPageSize}
        />
      </Stack>
    </CardDisplay>
    </EntitlementGatedCard>
  )
}
ReviewsModerationCard.displayName = 'ReviewsModerationCard'

export default ReviewsModerationCard
