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

import { CardDisplay } from '@aglyn/shared-ui-jsx'
import { ListPagination } from '@aglyn/shared-ui-jsx/components/list-pagination.component'
import { OpenableListRow } from '@aglyn/shared-ui-jsx/components/openable-list-row.component'
import { mdiDeleteOutline } from '@aglyn/shared-data-mdi'
import { useSnackbar } from '@aglyn/shared-ui-snackstack'
import {
  Button,
  Checkbox,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  MenuItem,
  Stack,
  TextField,
  Typography,
} from '@mui/material'
import {
  collection,
  deleteDoc,
  doc,
  limit,
  orderBy,
  query,
} from 'firebase/firestore'
import { useCallback, useState } from 'react'
import { useFirestore, useUser } from '@aglyn/tenant-feature-instance'
import {
  useFirestoreCollection,
  usePagedCollection,
} from '@aglyn/tenant-feature-instance'
import { EntitlementGatedCard } from './entitlement-gate.component'
import { pluginDocsHelp } from '@aglyn/aglyn'
import { authorizedFetch } from '@aglyn/shared-util-http/authorized-token'

export interface MemberPostsCardProps {
  hostId: string
}

/**
 * Member updates (AGL-316): posts for entitled subscribers, published
 * through a manager-gated API that can also email the audience. The
 * member-feed block renders them on the site.
 *
 * Gated on `contentGating` since AGL-2080, and this is the one of the five
 * that failed OPEN. `server/gate.ts:48` (`hostHasContentGating`) is what
 * decides whether `membership-content.ts`, `member-feed.ts` and `stream.ts`
 * withhold anything; without the entitlement it withholds nothing. So an
 * unentitled operator could mark a post members-only, see it accepted, and
 * have the renderer serve it to the public — believing content was protected
 * while it was not. A refusal the operator can see is the fix.
 */

const memberPostsHelp = pluginDocsHelp('commerceEndToEnd', {
  anchor: '#member-updates',
})

export function MemberPostsCard(props: MemberPostsCardProps) {
  const { hostId } = props
  const firestore = useFirestore()
  const { data: user } = useUser()
  const { enqueueSnackbar } = useSnackbar()
  /*
   * Ordered by the SERVER, and a growing window rather than a fixed read.
   *
   * This was `limit(50)` with no `orderBy`, rendering `.slice(0, 8)`. A
   * Firestore query with a limit and no ordering returns DOCUMENT-ID order,
   * and posts are created with `.add()`, so those fifty were a pseudo-random
   * sample of the feed — the client sort below then ordered the sample and
   * showed eight of it, which looks newest-first and is not. Past fifty
   * posts, one written this morning could simply never appear.
   */
  const {
    rows: posts,
    hasMore,
    page,
    setPage,
    pageSize,
    setPageSize,
  } = usePagedCollection<any>(
    (pageLimit) =>
      query(
        collection(firestore, 'hosts', hostId, 'memberPosts'),
        orderBy('createdAtMs', 'desc'),
        limit(pageLimit),
      ),
    [firestore, hostId],
    { idField: '$id' },
  )
  const { data: productDocs } = useFirestoreCollection<any>(
    () => query(collection(firestore, 'hosts', hostId, 'products'), limit(200)),
    [firestore, hostId],
    { idField: '$id' },
  )
  const [draft, setDraft] = useState<{
    title: string
    body: string
    productId: string
    emailSubscribers: boolean
    busy?: boolean
  } | null>(null)

  const handlePublish = useCallback(async () => {
    if (!draft?.title.trim()) return
    setDraft((prev) => (prev ? { ...prev, busy: true } : prev))
    try {
      const response = await authorizedFetch(
        user,
        '/api/commerce/member-post',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ hostId, ...draft }),
        },
      )
      const payload = await response.json()
      if (!response.ok) {
        return void enqueueSnackbar(payload?.error ?? 'Publish failed', {
          variant: 'error',
          allowDuplicate: true,
        })
      }
      enqueueSnackbar(
        payload.emailed
          ? `Published — emailed ${payload.emailed} subscribers`
          : 'Published',
        { variant: 'success', persist: false },
      )
      setDraft(null)
    } finally {
      setDraft((prev) => (prev ? { ...prev, busy: false } : prev))
    }
  }, [draft, user, hostId, enqueueSnackbar])

  return (
    <EntitlementGatedCard
      help={memberPostsHelp}
      hostId={hostId}
      feature="contentGating"
      header={'Member updates'}
      upsell={
        'Memberships and gated content keep posts, pages and video behind ' +
        'a subscription, and publish updates to the members entitled to ' +
        'them.'
      }
    >
    <CardDisplay
      header={'Member updates'}
      help={memberPostsHelp}
      contentGutterX
      contentGutterY
    >
      <Stack spacing={1}>
        {posts.length === 0 ? (
          <Typography variant="body2" color="text.secondary">
            {'Post updates only your subscribers can see (and optionally ' +
              'email them). Add a Member feed block to a members-only page.'}
          </Typography>
        ) : (
          posts.map((post: any) => (
            // A post has no editor here, so the row opens nothing and its
            // one action sits in the ⋮ menu.
            <OpenableListRow
              key={post.$id}
              label={post.title || 'Update'}
              items={[
                {
                  key: 'delete',
                  label: 'Delete',
                  icon: { path: mdiDeleteOutline.path },
                  destructive: true,
                  onClick: () =>
                    void deleteDoc(
                      doc(firestore, 'hosts', hostId, 'memberPosts', post.$id),
                    ),
                },
              ]}
            >
              <Stack sx={{ flex: 1, minWidth: 0 }}>
                <Typography variant="body2" noWrap>
                  {post.title}
                </Typography>
                <Typography variant="caption" color="text.secondary">
                  {new Date(post.createdAtMs ?? 0).toLocaleDateString()}
                </Typography>
              </Stack>
            </OpenableListRow>
          ))
        )}
        <ListPagination
          page={page}
          pageSize={pageSize}
          rowCount={posts.length}
          hasMore={hasMore}
          onPageChange={setPage}
          onPageSizeChange={setPageSize}
        />
        <Button
          size="small"
          sx={{ alignSelf: 'flex-start' }}
          onClick={() =>
            setDraft({
              title: '',
              body: '',
              productId: '',
              emailSubscribers: true,
            })
          }
        >
          {'New update'}
        </Button>
      </Stack>
      <Dialog
        open={Boolean(draft)}
        onClose={() => setDraft(null)}
        maxWidth="sm"
        fullWidth
      >
        <DialogTitle>{'New member update'}</DialogTitle>
        <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          <TextField
            label="Title"
            value={draft?.title ?? ''}
            onChange={(event) =>
              setDraft((prev) =>
                prev ? { ...prev, title: event.target.value } : prev,
              )
            }
            size="small"
            autoFocus
            sx={{ mt: 1 }}
          />
          <TextField
            label="Body"
            value={draft?.body ?? ''}
            onChange={(event) =>
              setDraft((prev) =>
                prev ? { ...prev, body: event.target.value } : prev,
              )
            }
            size="small"
            multiline
            minRows={4}
          />
          <TextField
            label="Audience"
            value={draft?.productId ?? ''}
            onChange={(event) =>
              setDraft((prev) =>
                prev ? { ...prev, productId: event.target.value } : prev,
              )
            }
            size="small"
            select
          >
            <MenuItem value="">{'All live subscribers'}</MenuItem>
            {(productDocs ?? [])
              .filter((product: any) => product.subscription)
              .map((product: any) => (
                <MenuItem key={product.$id} value={product.$id}>
                  {`Subscribers of ${product.name}`}
                </MenuItem>
              ))}
          </TextField>
          <FormControlLabel
            control={
              <Checkbox
                size="small"
                checked={draft?.emailSubscribers ?? true}
                onChange={(event) =>
                  setDraft((prev) =>
                    prev
                      ? { ...prev, emailSubscribers: event.target.checked }
                      : prev,
                  )
                }
              />
            }
            label="Email subscribers"
          />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDraft(null)}>{'Cancel'}</Button>
          <Button
            variant="contained"
            color="primary"
            disabled={!draft?.title.trim() || draft?.busy}
            onClick={handlePublish}
          >
            {'Publish'}
          </Button>
        </DialogActions>
      </Dialog>
    </CardDisplay>
    </EntitlementGatedCard>
  )
}
MemberPostsCard.displayName = 'MemberPostsCard'

export default MemberPostsCard
