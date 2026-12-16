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

import * as Aglyn from '@aglyn/aglyn'
import {
  getMdiIconPath,
  mdiCalendarClock,
  mdiCalendarEdit,
  mdiChevronDown,
  mdiClose,
  mdiCogOutline,
  mdiDeleteOutline,
  mdiFileDocumentMultipleOutline,
  mdiEyeOutline,
  mdiPencilOutline,
  mdiPublish,
  mdiPublishOff,
} from '@aglyn/shared-data-mdi'
import { IconSelectControl } from '@aglyn/shared-ui-jsx-forms'
import { IconButton } from '@mui/material'
import {
  CardDisplay,
  Container,
  HelpTip,
  MdiIcon,
} from '@aglyn/shared-ui-jsx'
import { useSnackbar } from '@aglyn/shared-ui-snackstack'
import { Timestamp } from '@aglyn/shared-util-timestamp'
import {
  Accordion,
  AccordionDetails,
  AccordionSummary,
  Alert,
  Avatar,
  Box,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  FormControlLabel,
  MenuItem,
  Stack,
  Switch,
  TextField,
  Typography,
} from '@mui/material'
import { type GridColDef, type GridSortModel } from '@mui/x-data-grid'
import {
  collection,
  deleteDoc,
  deleteField,
  doc,
  updateDoc,
} from 'firebase/firestore'
import { useRouter } from 'next/navigation'
import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  useFirestore,
  useHostResourceApi,
  useUser,
} from '@aglyn/tenant-feature-instance'
import { updateHostDocument } from '../../utils/host-document-writes'
import { useConfirmationContext } from '@aglyn/shared-ui-jsx'
import { useDeclareDocumentSubject } from '../document-subject'
import PageHoldBanner from '../page-holds/page-hold-banner.component'
import HostDisplayNameComponent from '../host-display-name.component'
import HubTabs from '../hub-tabs.component'
import DashboardLayout from '../layouts/dashboard.layout'
import MediaPickerDialog from '../media/media-picker-dialog.component'
import { ListPagination } from '@aglyn/shared-ui-jsx/components/list-pagination.component'
import {
  ListRowActions,
  ListTable,
  listActionsColumn,
} from '@aglyn/shared-ui-jsx/components/list-table.component'
import type { RowActionsMenuItem } from '@aglyn/shared-ui-jsx/components/row-actions-menu.component'
import ListFilterChips from '@aglyn/shared-ui-jsx/components/list-filter-chips.component'
import {
  ListQueryNotices,
  listQueryRefusals,
} from '@aglyn/shared-ui-jsx/components/list-query-notices.component'
import { hiddenFilterVisibility } from '@aglyn/shared-ui-jsx/const/list-filter'
import {
  type ListFilterOption,
  listFilterGridColumns,
} from '@aglyn/shared-ui-jsx/const/list-grid-filter'
import { useListGridFilter } from '@aglyn/shared-ui-jsx/hooks/use-list-grid-filter'
import { useListQuery } from '@aglyn/tenant-feature-instance/hooks/use-list-query'
import { useListColumnSort } from '@aglyn/shared-ui-jsx/hooks/use-list-column-sort'
import type { ListQuerySort } from '@aglyn/shared-ui-jsx/const/list-query-plan'
import { authorizedFetch } from '@aglyn/shared-util-http/authorized-token'
import { docsHelp } from '../../constants/docs-links'
import { buildRoute, Route } from '../../constants/route-links'
import { fetchArtifactUsage } from '../artifacts/artifact-delete-confirm.component'
import type { ArtifactUsageScan } from '../artifacts/artifact-usage-copy'
import CreateArtifactDrawer from '../create-artifact-drawer.component'
import CollectionDeleteDialog from './collection-delete-dialog.component'
import CollectionFieldsEditor from './collection-fields-editor.component'
import {
  AVATAR_HINT,
  SOCIAL_IMAGE_HINT,
} from '../../constants/media-size-hints'
import {
  MEDIA_ALT_MAX_LENGTH,
  inheritedMediaAlt,
} from '@aglyn/aglyn/app-utils/media-metadata'
import {
  collectionCreateBody,
  collectionTemplateBodies,
} from './collection-create-requests'
import {
  CONTENT_MAX_WIDTH,
  TABLE_ROW_HEIGHT,
} from '../../constants/shared'
import useBranding from '../../hooks/use-branding'
import useHostActivityLogger from '../../hooks/use-host-activity-logger'
import {
  collectionKey,
  formatStampFull,
  formatStampShort,
  entryPublishStamp,
  slugify,
  useContentScope,
} from './content-scope.context'
import {
  ENTRY_STATUS_OPTIONS,
  entryListSortFromModel,
} from './entry-list-query'
import {
  AUTHOR_LIST_FILTER_FIELDS,
  AUTHOR_LIST_FILTER_HEADERS,
  AUTHOR_LIST_FILTER_OPTIONS,
  AUTHOR_LIST_QUERY,
} from './author-list-query'
import {
  ENTRY_LIST_FILTER_FIELDS,
  ENTRY_LIST_FILTER_HEADERS,
} from '../../utils/list-filters'

/**
 * Entries tab id (AGL-2486); `?tab=entries` deep links land here. The value
 * the collection deep-link has always assumed.
 */
const ENTRIES_TAB_ID = 'entries'
/** Authors tab id (AGL-2486); `?tab=authors` deep links here. */
const AUTHORS_TAB_ID = 'authors'

/**
 * Every toolbar control is locked to one height (AGL-2486).
 *
 * A `TextField size="small"` is 40px and a `Button size="small"` is 30.8px, so
 * a select and a button placed on the same row with `alignItems: center` agree
 * about nothing: measured, the six controls came out 40 / 83.8 / 83.8 / 30.8 /
 * 53.5 / 53.5px tall with their tops spread over 26.5px. Both control kinds now
 * read their height from THIS constant, so the row cannot drift apart again
 * without someone editing one number.
 */
const TOOLBAR_CONTROL_HEIGHT = 40

/** A column sortable in exactly these directions, or not at all. */
const sortableAs = (
  orders: ReadonlyArray<'asc' | 'desc'>,
): Pick<GridColDef, 'sortable' | 'sortingOrder'> =>
  orders.length
    ? { sortable: true, sortingOrder: [...orders] }
    : { sortable: false }

/** The entries table's columns that show a value; the rest are filters only. */
const ENTRY_VISIBLE_COLUMNS = [
  'title',
  'status',
  'updatedAt',
  'publishedAt',
  'actions',
] as const

/**
 * The collections list and one collection's entries (AGL-2498).
 *
 * Its OWN route component, served at both `…/content` and
 * `…/content/{collectionSlug}`. Sharing a component with the entry editor
 * flashes the wrong screen: on a cold load of an entry URL, a component that
 * renders both has nothing else to show while the entry arrives, so it paints
 * the list first. This file cannot do that — it does not know the entry
 * editor exists.
 *
 * Everything it reads comes from `useContentScope()`, resolved in the layout
 * above both routes, so the split did not duplicate the data layer.
 */
export function CollectionEntriesPage() {
  const scope = useContentScope()
  const {
    hostId,
    orgSlug,
    host,
    siteBase,
    collections,
    selected,
    entries,
    entriesStatus,
    entriesHasMore,
    entryPage,
    setEntryPage,
    entriesPerPage,
    setEntriesPerPage,
    setEntrySort,
    entryClauses,
    setEntryClauses,
    entrySearch,
    setEntrySearch,
    clearEntryFilters,
    entryView,
    categories,
    authors,
    hostDoc,
    screenOptions,
    screensById,
    isSiteAdmin,
    contentHref,
    collectionHref,
    entryHref,
    claimNavigation,
    togglePublish,
    deleteEntry,
    openScheduler,
    openPublishDate,
    openCategories,
  } = scope

  const router = useRouter()
  const firestore = useFirestore()
  const { enqueueSnackbar } = useSnackbar()
  const { confirm } = useConfirmationContext()
  const logActivity = useHostActivityLogger(hostId)
  const { data: user } = useUser()
  const createResource = useHostResourceApi()
  // Help copy on this page names the product, and a white-label org must see
  // its own name rather than ours (AGL-2153).
  const { branding } = useBranding()

  /* ── template screens (AGL-105/551) ────────────────────────────────── */

  /**
   * Written through the API rather than with `updateDoc` (AGL-1390), and the
   * rules now deny the direct write. These three fields are the last exclusion
   * `countBillableScreens` makes that an editor can both apply and reverse:
   * pointing at a live screen drops it from the plan's screen allowance,
   * creating a screen spends the freed slot, and clearing the pointer leaves
   * the screen counted — one free page per cycle, and a create-time gate never
   * sees it. The route checks the cap against the state the write would leave,
   * so a clear that would put the site over is refused with the screen named.
   */
  const handleTemplateChange = useCallback(
    (collectionId: string, kind: 'list' | 'entry') =>
      async (event: { target: { value: string } }) => {
        const value = event.target.value
        try {
          const response = await authorizedFetch(
            user,
            '/api/hosts/collections',
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                hostId,
                action: 'templates',
                id: collectionId,
                // `null` is the clear — `deleteField()` does not survive
                // JSON, and an empty string has meant cleared in older
                // documents too.
                data:
                  kind === 'list'
                    ? { listScreenId: value || null }
                    : {
                        entryScreenId: value || null,
                        // Superseded AGL-105 pointer; clear it so the entry
                        // select stays the single source of truth.
                        templateScreenId: null,
                      },
              }),
            },
          )
          const result = await response.json().catch(() => ({}))
          if (!response.ok) {
            throw new Error(result?.error ?? 'Template assignment failed')
          }
        } catch (error: any) {
          return void enqueueSnackbar(
            error?.message ?? 'Template assignment failed',
            { variant: 'error' },
          )
        }
        enqueueSnackbar(
          value
            ? `${kind === 'list' ? 'List' : 'Entry'} template assigned — ` +
                `${kind === 'list' ? 'the list' : 'each entry'} renders through that page`
            : `${kind === 'list' ? 'List' : 'Entry'} template cleared — ` +
                'the built-in themed page renders instead',
          { variant: 'success', persist: false },
        )
      },
    [user, hostId, enqueueSnackbar],
  )

  /* ── create / delete a collection ──────────────────────────────────── */

  const [newCollectionOpen, setNewCollectionOpen] = useState(false)
  /**
   * Creating a collection is a DRAWER, like every other artifact (AGL-2498).
   *
   * The house rule the drawer itself states: creating is a drawer, picking is
   * a dialog (AGL-699). Screens, layouts and components all create this way.
   *
   * So the fields live in the drawer's schema and this component keeps only
   * what the drawer cannot: the error to show, because uniqueness is a
   * question about the OTHER collections and the server settles it in a
   * transaction (AGL-978).
   */
  const [createError, setCreateError] = useState<unknown>(null)

  /**
   * The rest of what a collection IS, as drawer fields (AGL-2498).
   *
   * A collection is defined by four things — its name, the ADDRESS it serves,
   * and the two screens that render its list and its entries. Offering only
   * the name here means every new collection is created and then immediately
   * reopened in settings to finish defining it.
   *
   * The address is the one that mattered: it is a live URL, it was silently
   * derived from the name with no way to say otherwise, and changing it later
   * moves every entry beneath it. Left blank it still derives from the name,
   * so the common case is still one field.
   *
   * The template screens are OFFERED, not required. Both fall back to a
   * built-in themed page, which is what lets a collection render on the day it
   * is made, and the docs teach that order: create, write entries, then design
   * the pages. An empty pair is the expected answer here, not a gap.
   */
  const collectionCreateFields = useMemo(
    () => [
      {
        component: 'text-field',
        name: 'slug',
        // SLUG, the word every other address field in the console uses —
        // screens create, screen detail, the besigner, entry detail, and this
        // collection's own settings editor. It was the only "Address" among
        // them, which makes the same concept read as two.
        label: 'Slug',
        type: 'text',
        helperText:
          'The path entries publish under, e.g. blog → /blog/{entry}. ' +
          'Leave blank to use the name.',
      },
      {
        component: 'select',
        name: 'listScreenId',
        label: 'List page',
        helperText: 'Lists every entry. Leave on the built-in themed list.',
        options: [
          { label: 'Built-in themed list', value: '' },
          ...screenOptions.map((screen: any) => ({
            label: String(screen.displayName ?? screen.$id),
            value: String(screen.$id),
          })),
        ],
      },
      {
        component: 'select',
        name: 'entryScreenId',
        label: 'Entry page',
        helperText:
          'Renders one entry. Leave on the built-in themed article.',
        options: [
          { label: 'Built-in themed article', value: '' },
          ...screenOptions.map((screen: any) => ({
            label: String(screen.displayName ?? screen.$id),
            value: String(screen.$id),
          })),
        ],
      },
    ],
    [screenOptions],
  )

  const handleCreateCollection = useCallback(
    async (values: Record<string, any>) => {
    const displayName = String(values?.displayName ?? '').trim()
    /*
      A blank address means "use the name", which is what it has always
      silently done — said out loud now, and overridable, because the slug is
      a LIVE URL and moving it later moves every entry beneath it.
    */
    const slug = slugify(String(values?.slug ?? '').trim() || displayName)
    const listScreenId = String(values?.listScreenId ?? '')
    const entryScreenId = String(values?.entryScreenId ?? '')
    if (!displayName || !slug) return
    setCreateError(null)
    /*
      The fast check, in front of the server's. Uniqueness is claimed in a
      transaction server-side because two people can create /blog at the same
      moment; this is only so the common mistake answers instantly.
    */
    if (Aglyn.findCollectionSlugOwner(slug, 'content', collections) !== null) {
      return void setCreateError(
        new Error(`Another collection already serves /${slug}`),
      )
    }
    // The slug is the collection's public address, so uniqueness is claimed in
    // a transaction server-side (AGL-978) — the check above is only the fast
    // feedback in this dialog. Rules deny a client create.
    let id: string
    try {
      const response = await authorizedFetch(user, '/api/hosts/collections', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          collectionCreateBody({ hostId, displayName, slug }),
        ),
      })
      const result = await response.json().catch(() => ({}))
      if (!response.ok) {
        throw new Error(result?.error ?? 'Collection create failed')
      }
      id = String(result.id)
    } catch (error: any) {
      // Into the drawer, not a snackbar: the drawer is still open with the
      // author's typing in it, and that is where the answer belongs.
      return void setCreateError(error)
    }
    /*
      The template pointers are a SECOND request, and deliberately so: the
      route's `create` allowlist is `displayName` + `slug`, and the pointers
      are written by its `templates` action, which exists because assigning a
      screen to a collection is a different permission question from naming
      one. Skipped entirely when both are the built-in default, which is the
      common case.

      After the create, never before: there is no document to point at yet.
      Best-effort — a failed pointer leaves a collection that renders on the
      built-in pages, which is a working collection, so it must not undo a
      create that succeeded.
    */
    const templateBodies = collectionTemplateBodies({
      hostId,
      id,
      displayName,
      slug,
      listScreenId,
      entryScreenId,
    })
    if (templateBodies.length) {
      try {
        await Promise.all(
          templateBodies.map((body) =>
            authorizedFetch(user, '/api/hosts/collections', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(body),
            }),
          ),
        )
      } catch {
        enqueueSnackbar(
          'Collection created, but its template pages were not saved — set them in Collection settings.',
          { variant: 'warning' },
        )
      }
    }
    setNewCollectionOpen(false)
    // The new collection IS the page now, so the address says so (AGL-2498).
    //
    // Claimed FIRST: the listener has not delivered the new document yet, and
    // the scope's address rewrite treats a collection it cannot see as one that
    // no longer exists — without the claim this bounces straight back off.
    const key = slug
    claimNavigation(key)
    router.push(collectionHref(key))
    enqueueSnackbar(`Collection "${displayName}" created`, {
      variant: 'success',
      persist: false,
    })
    },
  [
    collections,
    user,
    hostId,
    enqueueSnackbar,
    claimNavigation,
    router,
    collectionHref,
  ])

  /**
   * EDITING a collection (AGL-2498).
   *
   * A collection's name and slug are editable from this page, and that is the
   * only place they are editable from.
   *
   * The server half has existed since AGL-978: `/api/hosts/collections`
   * answers `action: 'update'` with `displayName` and `slug` on its allow-list
   * and the same transactional slug claim the create uses — its own docblock
   * says "Collection create/RENAME". With nothing calling the rename half, a
   * collection created as "Blg" stays "Blg" forever, and the only way to fix a
   * slug is to delete the collection and every entry under it.
   *
   * Through the API rather than `updateDoc`, and that is the substantive part:
   * the slug is the collection's public address, and two collections at
   * `/blog` means the tenant's resolver — which takes the first match of the
   * right kind — serves whichever Firestore returns and the other becomes
   * unreachable with nothing to say so. Only the transaction can refuse that.
   */
  const [editor, setEditor] = useState<{
    displayName: string
    slug: string
  } | null>(null)
  const [editorBusy, setEditorBusy] = useState(false)
  const editorSlug = slugify(editor?.slug ?? '')
  const editorSlugOwner = editor
    ? Aglyn.findCollectionSlugOwner(
        editorSlug,
        'content',
        collections,
        selected?.$id,
      )
    : null

  const handleSaveCollection = useCallback(async () => {
    if (!editor || !selected || editorBusy) return
    const displayName = editor.displayName.trim()
    const slug = slugify(editor.slug)
    if (!displayName || !slug || editorSlugOwner !== null) return
    setEditorBusy(true)
    try {
      const response = await authorizedFetch(user, '/api/hosts/collections', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          hostId,
          action: 'update',
          id: selected.$id,
          kind: 'content',
          data: { displayName, slug },
        }),
      })
      const result = await response.json().catch(() => ({}))
      if (!response.ok) {
        throw new Error(result?.error ?? 'Collection update failed')
      }
    } catch (error: any) {
      setEditorBusy(false)
      return void enqueueSnackbar(error?.message ?? 'Collection update failed', {
        variant: 'error',
        allowDuplicate: true,
      })
    }
    setEditorBusy(false)
    setEditor(null)
    /*
      The slug IS the address, so changing it moves the page the author is
      standing on. Claimed and replaced together: the listener has not
      delivered the renamed document yet, and without the claim the scope's
      rewrite would read the new slug as a collection that does not exist and
      bounce back to the first one. `replace`, because the old slug is not a
      place to return to — it no longer resolves.
    */
    if (slug !== selected.slug) {
      claimNavigation(slug)
      router.replace(collectionHref(slug))
    }
    enqueueSnackbar(`Collection saved — entries publish at /${slug}`, {
      variant: 'success',
      persist: false,
    })
  }, [
    editor,
    editorBusy,
    editorSlugOwner,
    selected,
    user,
    hostId,
    enqueueSnackbar,
    claimNavigation,
    router,
    collectionHref,
  ])

  /**
   * Delete collection (AGL-1324). "New collection" existed and no delete
   * affordance did anywhere, so a mis-created collection was permanent.
   *
   * Admin-only like the site delete — removing a collection removes the
   * /{slug} routes the site publishes, which is not a content edit.
   */
  /**
   * Entry pagination, where the page IS the query (AGL-2501).
   *
   * The window belongs to the SCOPE: the footer below and the Firestore read
   * behind it are one control, so `page` and `pageSize` are the query's own —
   * `useSortedPagedCollection`, opened at `TABLE_PAGE_SIZE_DEFAULT`, the
   * smallest option the console offers, by the rule that every paginated list
   * defaults to its minimum. Paging a slice of an array the provider already
   * read would leave this footer in charge of nothing: the rows past that read
   * would still be unreachable, and every one of them still billed.
   *
   * A different collection, sort or filter is a different list, and the hook
   * resets the page with it — page 3 of the last one means nothing here.
   */
  /*
    Deleting the last entry on the last page strands the reader past the end:
    an empty table under a footer that says there is nothing further. Step
    back one, and only once the read has SETTLED — an in-flight page is empty
    too, and clamping on it would walk the reader home while their page
    loads.
  */
  useEffect(() => {
    if (
      entryPage > 0 &&
      entries.length === 0 &&
      !entriesHasMore &&
      entriesStatus === 'success'
    ) {
      setEntryPage(entryPage - 1)
    }
  }, [
    entryPage,
    entries.length,
    entriesHasMore,
    entriesStatus,
    setEntryPage,
  ])

  const [deleteOpen, setDeleteOpen] = useState(false)
  const [deleteConfirm, setDeleteConfirm] = useState('')
  const [deleteBusy, setDeleteBusy] = useState(false)
  /**
   * What links to the collection's listing page (AGL-2806): the where-used
   * scan, started by the click that opens the dialog so both begin on the same
   * tick. Held as the promise and never awaited here — the dialog fills in the
   * answer when it lands.
   */
  const [deleteScan, setDeleteScan] = useState<Promise<
    ArtifactUsageScan | null
  > | null>(null)
  /**
   * The same rule the route enforces, run here for fast feedback — so the
   * dialog can NAME what still depends on the collection instead of arming a
   * button that 409s. The server owns the truth: `entries` is ONE PAGE of the
   * collection, so this understates a long one, while the route counts them
   * for real. It cannot understate the only thing the gate turns on — a
   * collection with any entries at all has them on its first UNFILTERED page,
   * which is why opening the dialog clears the table's filter.
   */
  const deleteDenial = selected
    ? Aglyn.collectionDeleteDenial({
        displayName: selected.displayName ?? '',
        entryCount: entries.length,
        bindings: Aglyn.collectionTemplateBindings(selected, screensById),
      })
    : null
  const handleDeleteCollection = useCallback(async () => {
    if (!selected || deleteBusy) return
    const name = selected.displayName ?? ''
    const deletedId = selected.$id
    setDeleteBusy(true)
    try {
      // RecursiveDelete is Admin-SDK-only and the rules deny a client delete of
      // a collection doc (AGL-947), so this goes through the shared erase route
      // — never a hand-rolled loop over `entries`.
      const response = await authorizedFetch(user, '/api/resources/erase', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          scope: 'hosts',
          scopeId: hostId,
          kind: 'collections',
          id: deletedId,
          // Re-checked server-side (AGL-954): this surface must never be able
          // to erase a catalog collection, however stale its list is.
          collectionKind: 'content',
        }),
      })
      const result = await response.json().catch(() => ({}))
      if (!response.ok) {
        throw new Error(result?.error ?? 'Collection delete failed')
      }
    } catch (error: any) {
      setDeleteBusy(false)
      return void enqueueSnackbar(error?.message ?? 'Collection delete failed', {
        variant: 'error',
        allowDuplicate: true,
      })
    }
    setDeleteBusy(false)
    setDeleteOpen(false)
    setDeleteConfirm('')
    /*
      Back to the bare `/content`, which the scope's rewrite then resolves to
      whatever collection is left — or leaves alone, on a site whose last
      collection this was, so the zero state can show. `replace` because the
      address just deleted must not be reachable with Back.
    */
    router.replace(contentHref)
    enqueueSnackbar(`Collection "${name}" deleted`, {
      variant: 'success',
      persist: false,
    })
    logActivity('Deleted collection', { type: 'content', id: deletedId, name })
  }, [
    selected,
    deleteBusy,
    user,
    hostId,
    enqueueSnackbar,
    logActivity,
    router,
    contentHref,
  ])

  /**
   * What KIND of article this collection publishes (AGL-2536).
   *
   * A plain client write, unlike `handleTemplateChange` above. That one goes
   * through the API because the three template fields DEMOTE a screen and so
   * move the plan's billable count (AGL-1390); this changes one string on the
   * collection and costs nothing, so there is no accounting to defend.
   */
  const handleSchemaTypeChange = useCallback(
    (collectionId: string) =>
      async (event: { target: { value: string } }) => {
        if (!collectionId) return
        const schemaType = Aglyn.normalizeContentSchemaType(event.target.value)
        try {
          await updateDoc(
            doc(firestore, 'hosts', hostId, 'collections', collectionId),
            { schemaType, updatedAt: Timestamp.now() },
          )
        } catch (error: any) {
          return void enqueueSnackbar(
            error?.message ?? 'Could not set the article type',
            { variant: 'error' },
          )
        }
        enqueueSnackbar(
          `Entries publish as ${schemaType}`,
          { variant: 'success', persist: false },
        )
      },
    [firestore, hostId, enqueueSnackbar],
  )

  /**
   * The collection's own entry fields (AGL-4292 follow-up). A plain client
   * write for the reason `handleSchemaTypeChange` is one: one field on the
   * collection, no billable count. An empty list removes the key.
   */
  const handleFieldsSave = useCallback(
    (collectionId: string) =>
      async (fields: Aglyn.CollectionFieldDefinition[]) => {
        if (!collectionId) return
        const normalized = Aglyn.normalizeCollectionFieldDefinitions(fields)
        try {
          await updateDoc(
            doc(firestore, 'hosts', hostId, 'collections', collectionId),
            {
              fields: normalized.length ? normalized : deleteField(),
              updatedAt: Timestamp.now(),
            },
          )
        } catch (error: any) {
          enqueueSnackbar(error?.message ?? 'Could not save the entry fields', {
            variant: 'error',
          })
          return
        }
        enqueueSnackbar('Entry fields saved', {
          variant: 'success',
          persist: false,
        })
      },
    [firestore, hostId, enqueueSnackbar],
  )

  /**
   * "List the collection, not its entries" (AGL-3247).
   *
   * A plain client write for the same reason `handleSchemaTypeChange` above
   * is one: it changes one field on the collection and moves no billable
   * count.
   *
   * `deleteField()` on the way OFF rather than `false`, matching the
   * site-level switch in `search-indexing-card.component.tsx`: "absent means
   * index" is the invariant `areCollectionEntriesIndexable` reads, and a
   * lingering `false` would make the document assert something it does not
   * need to.
   */
  const handleExcludeEntriesChange = useCallback(
    (collectionId: string) => async (excluded: boolean) => {
      if (!collectionId) return
      try {
        await updateDoc(
          doc(firestore, 'hosts', hostId, 'collections', collectionId),
          {
            excludeEntriesFromSearch: excluded || deleteField(),
            updatedAt: Timestamp.now(),
          },
        )
      } catch (error: any) {
        return void enqueueSnackbar(
          error?.message ?? 'Could not change how entries are listed',
          { variant: 'error' },
        )
      }
      enqueueSnackbar(
        excluded
          ? 'Entries hidden from search — the collection is still listed'
          : 'Entries offered to search engines again',
        { variant: excluded ? 'warning' : 'success', persist: false },
      )
    },
    [firestore, hostId, enqueueSnackbar],
  )

  /* ── authors (AGL-2486) ────────────────────────────────────────────── */

  /**
   * The screen every author page renders through (AGL-2518).
   *
   * A plain client write, unlike the collection template pointers above,
   * because this one carries no billing consequence to defend. Those three
   * fields DEMOTE a screen — it stops being billable, so the write had to move
   * server-side (AGL-1390). An author template stays a page of the site in
   * exactly the sense a collection's LIST template does (AGL-1387): the site
   * designed it and keeps paying for it; it simply serves at `/author/{slug}`
   * instead of at its own slug. A pointer with nothing to excuse is an
   * ordinary host field (AGL-1400).
   */
  const handleAuthorScreenChange = useCallback(
    async (value: string) => {
      try {
        await updateHostDocument(firestore, { user, hostId }, {
          authorScreenId: value || deleteField(),
          updatedAt: Timestamp.now(),
        })
      } catch (error: any) {
        return void enqueueSnackbar(
          error?.message ?? 'Could not set the author page template',
          { variant: 'error' },
        )
      }
      enqueueSnackbar(
        value
          ? 'Author pages render through the page you picked — it no longer serves ' +
              'at its own address'
          : 'Author pages render through the built-in themed page',
        { variant: 'success', persist: false },
      )
    },
    [firestore, hostId, user, enqueueSnackbar],
  )

  /**
   * The author being edited, or null. `sameAs` stays a NEWLINE-SEPARATED
   * string while editing (one profile per line reads better than a comma soup
   * of URLs) and is saved as `string[]`.
   */
  const [authorEditor, setAuthorEditor] = useState<{
    id: string | null
    type: string
    name: string
    slug: string
    url: string
    image: string
    jobTitle: string
    worksFor: string
    sameAs: string
    links: Aglyn.ContentAuthorLink[]
    bio: string
    seoDescription: string
    seoImage: string
    seoImageAlt: string
  } | null>(null)
  const [authorBusy, setAuthorBusy] = useState(false)
  /**
   * Which of the author's two pictures the media dialog is open for, or null.
   *
   * A target rather than a boolean because the record holds two, and they are
   * not interchangeable: the portrait is the face beside the byline, the
   * share card is the 1200×630 asset the author page is shared as. One flag
   * would write whichever the last pick happened to be aimed at.
   */
  const [authorPickerField, setAuthorPickerField] = useState<
    'image' | 'seoImage' | null
  >(null)

  /**
   * The address this author's page will actually have (AGL-2518) — shown
   * rather than described, because the field is slugified on save and a
   * helper that only SAYS so leaves the author to discover what happened to
   * their spaces and capitals after they publish.
   *
   * Falls back to the name, which is exactly what `contentAuthorSlug` does.
   */
  const authorSlugPreview = authorEditor
    ? Aglyn.contentAuthorPageUrl({
        author: {
          slug: Aglyn.urlSlugSegment(authorEditor.slug),
          name: authorEditor.name,
        },
      })
    : ''

  const openAuthor = useCallback((author?: Aglyn.ContentAuthorRecord) => {
    setAuthorEditor({
      id: author?.$id ?? null,
      // Stored as the numeric `HostEntityType`; held as a string here only
      // because a MUI Select value is one. `contentAuthorSchemaType` coerces on
      // the way back, which is the same helper that forgives the string form
      // the Setup → SEO → Entity form has always written.
      type: String(
        Aglyn.contentAuthorSchemaType(author?.type) === 'Person'
          ? Aglyn.HostEntityType.PERSON
          : Aglyn.HostEntityType.ORGANIZATION,
      ),
      name: author?.name ?? '',
      slug: author?.slug ?? '',
      url: author?.url ?? '',
      image: author?.image ?? '',
      jobTitle: author?.jobTitle ?? '',
      worksFor: author?.worksFor ?? '',
      sameAs: (author?.sameAs ?? []).join('\n'),
      // Rows, not text: each carries a platform or a picked icon, so there is
      // no line-per-URL form of them to edit (AGL-2516).
      links: Aglyn.normalizeContentAuthorLinks(author?.links),
      bio: author?.bio ?? '',
      seoDescription: author?.seoDescription ?? '',
      seoImage: author?.seoImage ?? '',
      seoImageAlt: author?.seoImageAlt ?? '',
    })
  }, [])

  const handleSaveAuthor = useCallback(async () => {
    if (!authorEditor || authorBusy) return
    const name = authorEditor.name.trim()
    if (!name) {
      return void enqueueSnackbar('An author needs a name', {
        variant: 'warning',
        persist: false,
      })
    }
    const isPerson = Number(authorEditor.type) === Aglyn.HostEntityType.PERSON
    const sameAs = authorEditor.sameAs
      .split(/[\n,]/)
      .map((item) => item.trim())
      .filter(Boolean)
      .slice(0, Aglyn.AUTHOR_SAME_AS_MAX)
    /**
     * The Person-only fields are dropped rather than stored when the author is
     * an Organization, and this is the branch rather than a cosmetic one:
     * `jobTitle` and `worksFor` are not defined on `schema.org/Organization`,
     * so carrying them would either publish invalid structured data or leave a
     * value that reappears the moment somebody flips the type back — a field
     * the editor cannot see and cannot clear.
     */
    const data = {
      type: isPerson
        ? Aglyn.HostEntityType.PERSON
        : Aglyn.HostEntityType.ORGANIZATION,
      name,
      // Slugified on the way out, because it is a PATH SEGMENT: a stored
      // `Chris Taylor` would build `/author/Chris Taylor` while every request
      // arrived slugified and matched nothing (AGL-2518). Blank derives it
      // from the name.
      slug: Aglyn.urlSlugSegment(authorEditor.slug),
      url: authorEditor.url.trim(),
      image: authorEditor.image.trim(),
      jobTitle: isPerson ? authorEditor.jobTitle.trim() : '',
      worksFor: isPerson ? authorEditor.worksFor.trim() : '',
      sameAs,
      // Normalized on the way out as well as the way in: the editor lets a row
      // exist while it is being filled, and a half-typed row is not something
      // to store (AGL-2516).
      links: Aglyn.normalizeContentAuthorLinks(authorEditor.links),
      bio: authorEditor.bio.trim(),
      seoDescription: authorEditor.seoDescription.trim(),
      seoImage: authorEditor.seoImage.trim(),
      // The alt describes the SHARE CARD, so it goes when the card does —
      // a description left behind would be published beside the portrait the
      // page falls back to, which is a different picture.
      seoImageAlt: authorEditor.seoImage.trim()
        ? authorEditor.seoImageAlt.trim()
        : '',
    }
    setAuthorBusy(true)
    try {
      if (authorEditor.id) {
        // Update stays client-direct: it creates no document, so it consumes
        // no slot under `AUTHORS_MAX_PER_HOST` — the `actions` split.
        await updateDoc(
          doc(firestore, 'hosts', hostId, 'authors', authorEditor.id),
          {
            ...data,
            // What the Authors table queries (AGL-3321), from the name and
            // type this write stores. The create's copy is stamped by the
            // route, which drops any key a client sends for it.
            ...Aglyn.contentAuthorQueryFields(data),
            updatedAt: Timestamp.now(),
          },
        )
      } else {
        /**
         * A NEW author is created by the server (AGL-2486), like an entry
         * (AGL-2266): `hosts/{hostId}/authors` is a client-creatable host
         * subcollection, and one with no cap is unbounded Firestore documents
         * mintable from the browser against a $0 subscription.
         */
        await createResource({ hostId, resource: 'author', data })
      }
    } catch (error: any) {
      setAuthorBusy(false)
      return void enqueueSnackbar(error?.message ?? 'Could not save the author', {
        variant: 'error',
      })
    }
    setAuthorBusy(false)
    setAuthorEditor(null)
    enqueueSnackbar(authorEditor.id ? 'Author saved' : 'Author created', {
      variant: 'success',
      persist: false,
    })
    // Updates only — the create rides /api/hosts/resources and is logged
    // there from a verified uid (AGL-118). See the same split on the entry
    // editor.
    if (authorEditor.id) {
      logActivity('Updated author', {
        type: 'content',
        id: authorEditor.id,
        name,
      })
    }
  }, [
    authorEditor,
    authorBusy,
    firestore,
    hostId,
    createResource,
    enqueueSnackbar,
    logActivity,
  ])

  const handleDeleteAuthor = useCallback(
    (author: Aglyn.ContentAuthorRecord) => async () => {
      const ok = await confirm({
        title: `Delete "${author.name}"?`,
        // Said plainly because it is the question an editor actually has.
        // Entries keep their byline: the resolved name is stored on the entry
        // beside the reference, and `resolveEntryAuthor` falls through a
        // dangling id to it and then to the site.
        description:
          'Entries published under this author keep their byline as plain ' +
          'text, but lose the link, portrait and profile links in their ' +
          'structured data. This cannot be undone.',
      })
        // `confirm` resolves with no value and REJECTS on cancel (AGL-3509).
        .then(() => true)
        .catch(() => false)
      if (!ok) return
      await deleteDoc(doc(firestore, 'hosts', hostId, 'authors', String(author.$id)))
      enqueueSnackbar('Author deleted', { variant: 'success', persist: false })
      logActivity('Deleted author', {
        type: 'content',
        id: String(author.$id),
        name: String(author.name),
      })
    },
    [confirm, firestore, hostId, enqueueSnackbar, logActivity],
  )

  /**
   * WHICH collection this tab is about (AGL-2486). `[collectionSlug]/layout.tsx`
   * paints the id from the server; this swaps it for the collection's name.
   */
  //
  // The SLUG, not the document id: the server painted the URL segment, and the
  // rename is a prefix match against exactly that string. Declaring the id
  // here matches nothing, and the tab silently keeps reading `legal` instead
  // of `Legal`.
  useDeclareDocumentSubject(
    selected ? collectionKey(selected) : undefined,
    selected?.displayName,
  )

  /** Opening a stored entry — a row click and the Edit row action. */
  const openEntry = useCallback(
    (entry: any) => router.push(entryHref(String(entry.$id))),
    [router, entryHref],
  )

  /*
    Five equal text links (EDIT · UNPUBLISH · SCHEDULE · VIEW · DELETE) put the
    one irreversible action a few pixels from the four routine ones. The
    console settled this in AGL-701: secondary and destructive row actions go
    in the overflow menu, which tints the destructive item and cannot be hit
    without opening it first.
  */
  const entryActions = useCallback(
    (entry: any): RowActionsMenuItem[] => {
      const published = entry.status === 'published'
      const actions: RowActionsMenuItem[] = [
        {
          key: 'edit',
          label: 'Edit',
          icon: <MdiIcon path={mdiPencilOutline.path} size={0.8} />,
          onClick: () => openEntry(entry),
        },
        {
          key: 'publish',
          label: published ? 'Unpublish' : 'Publish',
          icon: (
            <MdiIcon
              path={published ? mdiPublishOff.path : mdiPublish.path}
              size={0.8}
            />
          ),
          onClick: () => void togglePublish(entry),
        },
        {
          key: 'published-date',
          /*
            Named in the PAST TENSE, and the whole point of the wording.
            `publishedAt` (when it went out) and `publishAt` (when it is due
            to) are one letter apart, and a "Publish date…" sitting beside
            "Schedule…" would be read as the same feature by anybody who had
            not written both.
          */
          label: 'Edit published date…',
          icon: <MdiIcon path={mdiCalendarEdit.path} size={0.8} />,
          onClick: () => openPublishDate(entry),
        },
        {
          key: 'schedule',
          label: 'Schedule…',
          icon: <MdiIcon path={mdiCalendarClock.path} size={0.8} />,
          onClick: () => openScheduler(entry),
        },
      ]
      if (published && siteBase) {
        actions.push({
          key: 'view',
          label: 'View on site',
          icon: <MdiIcon path={mdiEyeOutline.path} size={0.8} />,
          href: `${siteBase}/${selected?.slug}/${entry.slug}`,
          external: true,
        })
      }
      actions.push({
        key: 'delete',
        label: 'Delete',
        destructive: true,
        icon: <MdiIcon path={mdiDeleteOutline.path} size={0.8} />,
        onClick: () => void deleteEntry(entry),
      })
      return actions
    },
    [
      openEntry,
      togglePublish,
      openPublishDate,
      openScheduler,
      deleteEntry,
      siteBase,
      selected?.slug,
    ],
  )

  /**
   * The entries table, in the grid every console list uses (AGL-2853).
   *
   * Four data columns sort, and the query does the sorting — see the scope's
   * window. A narrowed list sorts only by the orders its composites serve, so
   * each column offers the directions `entryView.sortingOrders` names NOW and
   * none at all when it names none (AGL-3321).
   *
   * Every filter is `ENTRY_LIST_FILTER_FIELDS`, made columns by
   * `listFilterGridColumns` below: Status, Category and Author as a choice
   * from the values the collection can hold, because each is matched by
   * equality on the stored value and a free-text box would invite a spelling
   * nothing stores. Category and Author are filters without a column — the
   * panel lists columns, hidden ones included, so they are added as
   * permanently hidden ones.
   */
  const entrySortingOrders = entryView.sortingOrders
  const entryColumns = useMemo<GridColDef[]>(
    () => [
      {
        field: 'title',
        headerName: 'Title',
        flex: 1,
        minWidth: 220,
        ...sortableAs(entrySortingOrders.title),
        renderCell: ({ row }: { row: any }) => (
          <Stack
            sx={{
              justifyContent: 'center',
              height: '100%',
              minWidth: 0,
              lineHeight: 1.25,
            }}
          >
            <Typography
              variant="body2"
              noWrap
              title={row.title}
              sx={{ fontWeight: 500, lineHeight: 1.25 }}
            >
              {row.title}
            </Typography>
            <Typography
              variant="caption"
              color="text.secondary"
              noWrap
              sx={{ lineHeight: 1.25 }}
            >
              {`/${selected?.slug}/${row.slug}`}
            </Typography>
          </Stack>
        ),
      },
      {
        field: 'status',
        headerName: 'Status',
        width: 130,
        ...sortableAs(entrySortingOrders.status),
        renderCell: ({ row }: { row: any }) => (
          /*
            Outlined, and the label is the status word alone. A filled chip
            carrying a full timestamp was the heaviest thing on a page of
            otherwise quiet rows, and it repeated identically down every one.
          */
          <Chip
            label={row.status ?? 'draft'}
            variant="outlined"
            color={
              row.status === 'published'
                ? 'success'
                : row.status === 'scheduled'
                  ? 'info'
                  : 'default'
            }
            size="small"
          />
        ),
      },
      {
        field: 'updatedAt',
        headerName: 'Updated',
        width: 130,
        // A date, so the Filters panel offers a date picker for it.
        type: 'date',
        valueGetter: (_value: any, row: any) =>
          row.updatedAt?.toDate?.() ?? null,
        ...sortableAs(entrySortingOrders.updatedAt),
        renderCell: ({ row }: { row: any }) => (
          <Box component="span" title={formatStampFull(row.updatedAt)}>
            {formatStampShort(row.updatedAt)}
          </Box>
        ),
      },
      {
        field: 'publishedAt',
        headerName: 'Published',
        width: 130,
        /*
          `type: 'date'` so the grid compares the instants rather than their
          string forms, and a `valueGetter` so what it compares is the stamp
          the cell below actually shows — see {@link entryPublishStamp}
          (AGL-3206). The column keeps the field name `publishedAt` for the
          grid's sort model; the server walk reads the stored copy of the same
          rule, `publishSortAt` (AGL-3323).
        */
        type: 'date',
        valueGetter: (_value: any, row: any) =>
          entryPublishStamp(row)?.toDate?.() ?? null,
        ...sortableAs(entrySortingOrders.publishedAt),
        renderCell: ({ row }: { row: any }) => {
          const stamp = entryPublishStamp(row)
          return (
            <Box component="span" title={formatStampFull(stamp)}>
              {!stamp ? (
                '—'
              ) : row.status !== 'scheduled' ? (
                formatStampShort(stamp)
              ) : (
                <Typography variant="body2" color="info.main" component="span">
                  {formatStampShort(stamp)}
                </Typography>
              )}
            </Box>
          )
        },
      },
      listActionsColumn(
        (row) => (
          <ListRowActions
            label={String(row.title ?? '')}
            items={entryActions(row)}
          />
        ),
        { width: 72 },
      ),
    ],
    [selected?.slug, entryActions, entrySortingOrders],
  )

  /*
    The site's authors, in the entries grid's grammar: the row opens the
    author, and editing or deleting it is in the row's menu.
  */
  // Entries is counted off the Entries tab's page, so it sorts the page.
  const authorPageSorts = useMemo(
    () => ({
      entries: (row: Aglyn.ContentAuthorRecord) =>
        entries.filter((entry: any) => entry.authorId === row.$id).length,
    }),
    [entries],
  )
  const authorColumns = useMemo<GridColDef[]>(
    () => [
      {
        field: 'name',
        headerName: 'Author',
        flex: 1,
        minWidth: 220,
        renderCell: ({ row }: { row: any }) => (
          <Stack
            direction="row"
            spacing={1}
            sx={{ alignItems: 'center', height: '100%', minWidth: 0 }}
          >
            <Avatar
              src={Aglyn.resolveMediaSrc(row.image, { hostId }) || undefined}
              sx={{ width: 28, height: 28 }}
            >
              {String(row.name ?? '?').slice(0, 1)}
            </Avatar>
            <Stack sx={{ minWidth: 0, lineHeight: 1.25 }}>
              <Typography variant="body2" noWrap>
                {row.name}
              </Typography>
              {row.jobTitle ? (
                <Typography variant="caption" color="text.secondary" noWrap>
                  {row.jobTitle}
                </Typography>
              ) : null}
            </Stack>
          </Stack>
        ),
      },
      {
        field: 'type',
        headerName: 'Type',
        width: 150,
        valueGetter: (_value, row: any) => Aglyn.contentAuthorSchemaType(row.type),
        renderCell: ({ value }) => <Chip size="small" label={value} />,
      },
      {
        field: 'entries',
        headerName: 'Entries',
        type: 'number',
        width: 110,
        /*
          Counted off the entries ON THE PAGE the Entries tab is showing — one
          page of one collection. A hint about where a byline is in use, not a
          site-wide total it cannot know without reading for it.
        */
        valueGetter: (_value, row: any) =>
          entries.filter((entry: any) => entry.authorId === row.$id).length,
      },
      listActionsColumn(
        (row) => (
          <ListRowActions
            label={String(row.name ?? '')}
            items={[
              {
                key: 'edit',
                label: 'Edit',
                icon: <MdiIcon path={mdiPencilOutline.path} size={0.8} />,
                onClick: () => openAuthor(row),
              },
              {
                key: 'delete',
                label: 'Delete',
                destructive: true,
                icon: <MdiIcon path={mdiDeleteOutline.path} size={0.8} />,
                onClick: () => void handleDeleteAuthor(row)(),
              },
            ]}
          />
        ),
        { width: 72 },
      ),
    ],
    [hostId, entries, openAuthor, handleDeleteAuthor],
  )

  /*
    The choices of the entry fields that are picked rather than typed. The
    categories are the collection's own, and the authors are every author the
    scope read for the byline picker — a bounded set, at most
    `AUTHORS_MAX_PER_HOST`.
  */
  const entryFilterOptions = useMemo<
    Record<string, readonly ListFilterOption[]>
  >(
    () => ({
      status: ENTRY_STATUS_OPTIONS,
      categoryId: categories.map((category) => ({
        value: category.id,
        label: category.name,
      })),
      authorId: authors.map((author) => ({
        value: String(author.$id),
        label: author.name,
      })),
    }),
    [categories, authors],
  )
  const entrySelectFields = useMemo(
    () => Object.keys(entryFilterOptions),
    [entryFilterOptions],
  )

  /*
    The grid's Filters panel and quick search, bound to the clauses and words
    the SCOPE holds — the query's inputs, which outlive the grid: opening an
    entry unmounts the table, and coming back must show what the rows are
    still narrowed by. Every clause stands beside the others, because every
    one is on the query (AGL-3321).
  */
  const entrySearchBinding = useMemo(
    () => ({ words: [...entrySearch], onChange: setEntrySearch }),
    [entrySearch, setEntrySearch],
  )
  const entryGridFilter = useListGridFilter({
    clauses: entryClauses,
    onChange: setEntryClauses,
    selectFields: entrySelectFields,
    search: entrySearchBinding,
  })
  const entryGridColumns = useMemo(
    () =>
      listFilterGridColumns(
        entryColumns,
        ENTRY_LIST_FILTER_FIELDS,
        entryFilterOptions,
        ENTRY_LIST_FILTER_HEADERS,
      ),
    [entryColumns, entryFilterOptions],
  )
  const entryNarrowed = entryClauses.length > 0 || entrySearch.length > 0
  const entryRefusals = useMemo(
    () =>
      listQueryRefusals(entryView.plan.refused, {
        fields: ENTRY_LIST_FILTER_FIELDS,
        headers: ENTRY_LIST_FILTER_HEADERS,
        options: entryFilterOptions,
      }),
    [entryView, entryFilterOptions],
  )

  /*
    The order the rows ARE in, which a narrowed list may have moved off the
    one the reader asked for — the notice above the table says so.
  */
  const entrySortModel = useMemo<GridSortModel>(
    () => [
      { field: entryView.columnSort.field, sort: entryView.columnSort.direction },
    ],
    [entryView],
  )

  return (
    <>
      <DashboardLayout
        breadcrumbItems={[
          {
            children: <HostDisplayNameComponent hostId={hostId} />,
            href: buildRoute(Route.HOST_DASHBOARD, { orgSlug, host }),
          },
          { children: 'Content', href: contentHref },
          ...(selected
            ? [
                {
                  children: selected.displayName ?? selected.$id,
                  href: collectionHref(collectionKey(selected)),
                },
              ]
            : []),
        ]}
        help={{ topic: 'content', anchor: '#content-collections--blog' }}
        header={{
          children: 'Content',
          icon: { path: mdiFileDocumentMultipleOutline.path },
        }}
        headerRight={
          <Button
            size="small"
            variant="contained"
            onClick={() => setNewCollectionOpen(true)}
          >
            {'New collection'}
          </Button>
        }
      >
        <Container gutterY maxWidth={CONTENT_MAX_WIDTH}>
          {/* Tabs, not a second route (AGL-2486): an author is managed
              ALONGSIDE the entries that reference it, and `HubTabs` is the
              strip the settings hub, the marketplace and every plugin console
              page already use — it owns the `?tab=` mirroring, the deep-linking
              and the small-screen collapse. */}
          <HubTabs
            navHeader="Content"
            /*
             * Mount the tab being read, and not the other (AGL-2501).
             *
             * `HubTabs` keeps every panel mounted unless told otherwise, so an
             * author browsing entries also subscribed the Authors list. Both
             * panels stay mounted once visited, so switching between them is
             * still instant — the deferral only covers the tab nobody opened.
             *
             * A route rather than a tab would make this structural, and this
             * pair is the case where a tab is right: an author is managed
             * ALONGSIDE the entries that reference it, and the collection and
             * entry already own the path segments here.
             */
            lazy
            tabs={[
              {
                id: ENTRIES_TAB_ID,
                label: 'Collections & Entries',
                content: (
                  <CardDisplay
                    header={'Collections & Entries'}
                    help={docsHelp('buildABlog', {
                      anchor: '#1-create-a-collection',
                    })}
                    contentGutterX
                    contentGutterY
                    contentBordered="all"
                  >
                    {collections.length === 0 ? (
                      /*
                        Deliberately not `EmptyState` — that component brings
                        its own `CardDisplay`, and this one already sits inside
                        one. The framing differs; the language (icon, h6 title,
                        capped secondary copy, one call to action) is the same
                        on purpose.
                      */
                      <Stack
                        spacing={1.5}
                        sx={{ alignItems: 'center', textAlign: 'center', py: 6 }}
                      >
                        <MdiIcon
                          path={mdiFileDocumentMultipleOutline.path}
                          color="primary"
                          fontSize="large"
                        />
                        <Typography variant="h6">
                          {'No collections yet'}
                        </Typography>
                        <Typography
                          variant="body2"
                          color="text.secondary"
                          sx={{ maxWidth: 440 }}
                        >
                          {'A collection is a set of pages that share a shape ' +
                            '— a blog, a news feed, a case-study library. ' +
                            'Create one and its entries publish at ' +
                            '/{collection} and /{collection}/{entry} on your ' +
                            'site.'}
                        </Typography>
                        <Button
                          variant="contained"
                          color="primary"
                          onClick={() => setNewCollectionOpen(true)}
                        >
                          {'New collection'}
                        </Button>
                      </Stack>
                    ) : (
                      <Stack spacing={2.5}>
                        {/*
                          Toolbar: which collection, and what to do with it. It
                          WRAPS rather than overflowing, and every control is
                          pinned to `TOOLBAR_CONTROL_HEIGHT`, so the row holds
                          its baseline at any width.
                        */}
                        <Stack
                          direction="row"
                          useFlexGap
                          sx={{
                            alignItems: 'center',
                            flexWrap: 'wrap',
                            gap: 1.5,
                          }}
                        >
                          <TextField
                            select
                            size="small"
                            label="Collection"
                            value={
                              selected ? collectionKey(selected) : ''
                            }
                            // A NAVIGATION control since AGL-2498, not a piece
                            // of component state: which collection is open is
                            // the page's address, so choosing one goes through
                            // the router and can be linked, bookmarked,
                            // reloaded and gone Back out of.
                            onChange={(event) =>
                              router.push(collectionHref(event.target.value))
                            }
                            sx={{
                              minWidth: 200,
                              maxWidth: 340,
                              flexGrow: 1,
                              '& .MuiInputBase-root': {
                                height: TOOLBAR_CONTROL_HEIGHT,
                              },
                            }}
                          >
                            {collections.map((item) => (
                              <MenuItem
                                key={item.$id}
                                value={collectionKey(item)}
                              >
                                {`${item.displayName} (/${item.slug})`}
                              </MenuItem>
                            ))}
                          </TextField>
                          {/* Pushes the actions to the trailing edge without
                              letting the select swallow the whole row. */}
                          <Box sx={{ flexGrow: 1 }} />
                          <Button
                            variant="outlined"
                            color="primary"
                            onClick={openCategories}
                            sx={{
                              height: TOOLBAR_CONTROL_HEIGHT,
                              flexShrink: 0,
                              whiteSpace: 'nowrap',
                            }}
                          >
                            {'Categories'}
                          </Button>
                          {/* The one primary action on this tab, and now the
                              only contained button in the row. */}
                          <Button
                            variant="contained"
                            color="primary"
                            onClick={() => router.push(entryHref('new'))}
                            sx={{
                              height: TOOLBAR_CONTROL_HEIGHT,
                              flexShrink: 0,
                              whiteSpace: 'nowrap',
                            }}
                          >
                            {'New entry'}
                          </Button>
                        </Stack>
                        {/*
                          Collection settings: the two template screens and the
                          collection's own deletion. Both are things you set up
                          once and then leave alone, so they sit behind a
                          disclosure instead of competing with `New entry` for
                          the toolbar.
                        */}
                        <Accordion
                          disableGutters
                          elevation={0}
                          sx={{
                            border: 1,
                            borderColor: 'divider',
                            borderRadius: 1,
                            '&::before': { display: 'none' },
                          }}
                        >
                          <AccordionSummary
                            expandIcon={
                              <MdiIcon path={mdiChevronDown.path} size={0.9} />
                            }
                          >
                            <Stack
                              direction="row"
                              spacing={1}
                              sx={{ alignItems: 'center' }}
                            >
                              <MdiIcon path={mdiCogOutline.path} size={0.8} />
                              <Typography variant="subtitle2">
                                {'Collection settings'}
                              </Typography>
                            </Stack>
                          </AccordionSummary>
                          <AccordionDetails>
                            <Stack spacing={3}>
                              {/*
                                Name and address, FIRST in the disclosure — the
                                two things about a collection an author is most
                                likely to want to change, and the two the
                                console never let them change at all
                                (AGL-2498). Editing is staged behind a button
                                rather than saved on blur: the slug is the
                                collection's public address, and a live route
                                must not move because a field lost focus.
                              */}
                              {selected ? (
                                <Stack spacing={1.5}>
                                  <Stack
                                    direction="row"
                                    useFlexGap
                                    sx={{
                                      alignItems: 'center',
                                      justifyContent: 'space-between',
                                      flexWrap: 'wrap',
                                      gap: 1,
                                    }}
                                  >
                                    <Typography variant="subtitle2">
                                      {'Name and address'}
                                    </Typography>
                                    {editor ? null : (
                                      <Button
                                        size="small"
                                        onClick={() =>
                                          setEditor({
                                            displayName:
                                              selected.displayName ?? '',
                                            slug: selected.slug ?? '',
                                          })
                                        }
                                      >
                                        {'Edit'}
                                      </Button>
                                    )}
                                  </Stack>
                                  {editor ? (
                                    <>
                                      <Box
                                        sx={{
                                          display: 'grid',
                                          gap: 2,
                                          gridTemplateColumns: {
                                            xs: '1fr',
                                            sm: '1fr 1fr',
                                          },
                                        }}
                                      >
                                        <TextField
                                          size="small"
                                          label="Name"
                                          value={editor.displayName}
                                          onChange={(event) =>
                                            setEditor((prev) =>
                                              prev
                                                ? {
                                                    ...prev,
                                                    displayName:
                                                      event.target.value,
                                                  }
                                                : prev,
                                            )
                                          }
                                          helperText="Shown in the console; not published"
                                        />
                                        <TextField
                                          size="small"
                                          label="Slug"
                                          value={editor.slug}
                                          onChange={(event) =>
                                            setEditor((prev) =>
                                              prev
                                                ? {
                                                    ...prev,
                                                    slug: event.target.value,
                                                  }
                                                : prev,
                                            )
                                          }
                                          error={editorSlugOwner !== null}
                                          helperText={
                                            editorSlugOwner !== null
                                              ? `Another collection already serves /${editorSlug}`
                                              : `Entries publish at /${editorSlug || '…'}/{entry}`
                                          }
                                        />
                                      </Box>
                                      {/*
                                        Said plainly, because it is the part
                                        an author cannot see: the slug is a
                                        LIVE address, and every entry beneath
                                        it moves with it.
                                      */}
                                      {editorSlug &&
                                      editorSlug !== selected.slug ? (
                                        <Alert severity="warning">
                                          {`Every entry in this collection moves from /${selected.slug}/… to /${editorSlug}/…. Links already pointing at the old address will 404.`}
                                        </Alert>
                                      ) : null}
                                      <Stack
                                        direction="row"
                                        spacing={1}
                                        useFlexGap
                                        sx={{ flexWrap: 'wrap' }}
                                      >
                                        <Button
                                          size="small"
                                          variant="contained"
                                          color="primary"
                                          disabled={
                                            editorBusy ||
                                            !editor.displayName.trim() ||
                                            !editorSlug ||
                                            editorSlugOwner !== null
                                          }
                                          onClick={() =>
                                            void handleSaveCollection()
                                          }
                                        >
                                          {editorBusy ? 'Saving…' : 'Save'}
                                        </Button>
                                        <Button
                                          size="small"
                                          disabled={editorBusy}
                                          onClick={() => setEditor(null)}
                                        >
                                          {'Cancel'}
                                        </Button>
                                      </Stack>
                                    </>
                                  ) : (
                                    <Typography
                                      variant="body2"
                                      color="text.secondary"
                                    >
                                      {`${selected.displayName} — entries publish at /${selected.slug}/{entry}`}
                                    </Typography>
                                  )}
                                </Stack>
                              ) : null}
                              <Divider />
                              <Stack spacing={1.5}>
                                <Stack
                                  direction="row"
                                  spacing={0.5}
                                  sx={{ alignItems: 'center' }}
                                >
                                  <Typography variant="subtitle2">
                                    {'Template pages'}
                                  </Typography>
                                  {/*
                                    The captions under these two selects used to
                                    read "drop a Collection Entries block" and
                                    "use {{entry.title}}, Entry Body" — true,
                                    but written for whoever built the feature.
                                    The detail is kept, in the console's own
                                    `HelpTip`; the helper text below each select
                                    now answers the question an editor actually
                                    has, which is which URL the screen serves.
                                  */}
                                  <HelpTip
                                    title="Template pages"
                                    href={docsHelp('buildABlog').href}
                                    excerpt={
                                      'Leave either on the built-in themed ' +
                                      `page and ${branding.productName} ` +
                                      'renders it for you. To design your own: ' +
                                      'the list page needs a Collection ' +
                                      'Entries block, and the entry page can ' +
                                      'use {{entry.title}}, Entry Body and the ' +
                                      'entry’s other fields.'
                                    }
                                  />
                                </Stack>
                                <Box
                                  sx={{
                                    display: 'grid',
                                    gap: 2,
                                    gridTemplateColumns: {
                                      xs: '1fr',
                                      sm: '1fr 1fr',
                                    },
                                  }}
                                >
                                  <TextField
                                    select
                                    size="small"
                                    label="List page"
                                    value={selected?.listScreenId ?? ''}
                                    onChange={handleTemplateChange(
                                      selected?.$id ?? '',
                                      'list',
                                    )}
                                    helperText={`Lists every entry at /${
                                      selected?.slug ?? '…'
                                    }`}
                                  >
                                    <MenuItem value="">
                                      {'Built-in themed list'}
                                    </MenuItem>
                                    {screenOptions.map((screen: any) => (
                                      <MenuItem
                                        key={screen.$id}
                                        value={screen.$id}
                                      >
                                        {screen.displayName ?? screen.$id}
                                      </MenuItem>
                                    ))}
                                  </TextField>
                                  <TextField
                                    select
                                    size="small"
                                    label="Entry page"
                                    value={
                                      selected?.entryScreenId ??
                                      selected?.templateScreenId ??
                                      ''
                                    }
                                    onChange={handleTemplateChange(
                                      selected?.$id ?? '',
                                      'entry',
                                    )}
                                    helperText={`Renders one entry under /${
                                      selected?.slug ?? '…'
                                    }`}
                                  >
                                    <MenuItem value="">
                                      {'Built-in themed article'}
                                    </MenuItem>
                                    {screenOptions.map((screen: any) => (
                                      <MenuItem
                                        key={screen.$id}
                                        value={screen.$id}
                                      >
                                        {screen.displayName ?? screen.$id}
                                      </MenuItem>
                                    ))}
                                  </TextField>
                                </Box>
                                {/* A template held or flagged by the page
                                    review (AGL-3374), where its collection is
                                    set up — the first place an owner looks
                                    when the entries stop showing it. */}
                                {[
                                  ...new Set(
                                    [
                                      selected?.listScreenId,
                                      selected?.entryScreenId ??
                                        selected?.templateScreenId,
                                    ].filter(
                                      (id): id is string =>
                                        typeof id === 'string' && Boolean(id),
                                    ),
                                  ),
                                ].map((templateId) => (
                                  <PageHoldBanner
                                    key={templateId}
                                    hostId={hostId}
                                    target={{ type: 'screen', id: templateId }}
                                  />
                                ))}
                                {/*
                                  What KIND of article this collection
                                  publishes (AGL-2536).

                                  Beside the template screens because it is the
                                  same class of decision — how this collection
                                  is rendered and described — and because it is
                                  a per-collection setting rather than a
                                  per-entry one. Nothing on the document could
                                  answer it before, so every entry on every
                                  site published as a bare `Article`.
                                */}
                                <TextField
                                  select
                                  size="small"
                                  label="Publishes as"
                                  value={
                                    Aglyn.normalizeContentSchemaType(
                                      selected?.schemaType,
                                    )
                                  }
                                  onChange={handleSchemaTypeChange(
                                    selected?.$id ?? '',
                                  )}
                                  helperText={
                                    'The schema.org type search engines read ' +
                                    'for every entry in this collection.'
                                  }
                                  sx={{ maxWidth: 420 }}
                                >
                                  {Aglyn.CONTENT_SCHEMA_TYPES.map((type) => (
                                    <MenuItem key={type.value} value={type.value}>
                                      <Stack spacing={0}>
                                        <span>{type.label}</span>
                                        <Typography
                                          variant="caption"
                                          color="text.secondary"
                                        >
                                          {type.description}
                                        </Typography>
                                      </Stack>
                                    </MenuItem>
                                  ))}
                                </TextField>
                                {/*
                                  "List the collection, not its entries"
                                  (AGL-3247).

                                  Beside `Publishes as` because it is the same
                                  class of decision — how this collection is
                                  described to search engines — and because it
                                  is the collection that answers it, not each
                                  entry.

                                  The helper text names the TRADE-OFF rather
                                  than the setting. This switch is blunt on
                                  purpose: it withholds every entry, including
                                  ones worth indexing, and an author who finds
                                  that out from a sitemap diff weeks later has
                                  been failed by this sentence.
                                */}
                                <FormControlLabel
                                  control={
                                    <Switch
                                      color="warning"
                                      checked={Boolean(
                                        selected?.excludeEntriesFromSearch,
                                      )}
                                      onChange={(event) =>
                                        void handleExcludeEntriesChange(
                                          selected?.$id ?? '',
                                        )(event.target.checked)
                                      }
                                    />
                                  }
                                  label={
                                    <Stack spacing={0}>
                                      <span>
                                        {'Keep entries out of search'}
                                      </span>
                                      <Typography
                                        variant="caption"
                                        color="text.secondary"
                                      >
                                        {`/${selected?.slug ?? '…'} and its ` +
                                          'categories stay in the sitemap; ' +
                                          'every entry under it is withheld ' +
                                          'and asks not to be indexed. For a ' +
                                          'changelog or a release feed, where ' +
                                          'the list is the page worth finding.'}
                                      </Typography>
                                    </Stack>
                                  }
                                  sx={{ alignItems: 'flex-start', mr: 0 }}
                                />
                                {/*
                                  The collection's own entry fields (AGL-4292
                                  follow-up). Here because the collection
                                  declares them; each entry fills them in.
                                */}
                                {selected ? (
                                  <CollectionFieldsEditor
                                    key={selected.$id}
                                    value={selected.fields}
                                    collectionSlug={selected.slug}
                                    onSave={handleFieldsSave(selected.$id)}
                                  />
                                ) : null}
                              </Stack>
                              {/*
                                AGL-1324 gave the collection shell a delete;
                                AGL-2486 gives it somewhere to live. It was
                                sitting next to `New entry` at the same size and
                                the same outlined weight, which is the one
                                arrangement guaranteed to make the destructive
                                action the easiest to hit by accident.
                              */}
                              {isSiteAdmin && selected ? (
                                <>
                                  <Divider />
                                  <Stack
                                    direction="row"
                                    useFlexGap
                                    sx={{
                                      alignItems: 'center',
                                      justifyContent: 'space-between',
                                      flexWrap: 'wrap',
                                      gap: 1.5,
                                    }}
                                  >
                                    <Stack
                                      spacing={0.25}
                                      sx={{ flexGrow: 1, minWidth: 220 }}
                                    >
                                      <Typography variant="subtitle2">
                                        {'Delete this collection'}
                                      </Typography>
                                      <Typography
                                        variant="caption"
                                        color="text.secondary"
                                      >
                                        {`Permanently removes ${selected.displayName}, its /${selected.slug} route and every entry in it.`}
                                      </Typography>
                                    </Stack>
                                    <Button
                                      size="small"
                                      variant="text"
                                      color="error"
                                      onClick={() => {
                                        setDeleteConfirm('')
                                        // The dialog's entry check reads the
                                        // table's first page, which only
                                        // speaks for the whole collection
                                        // while nothing narrows it.
                                        clearEntryFilters()
                                        // Started beside the open and never
                                        // awaited, so the dialog does not
                                        // wait on the scan (AGL-2806).
                                        setDeleteScan(
                                          fetchArtifactUsage({
                                            hostId,
                                            kind: 'collection',
                                            id: selected.$id,
                                            user,
                                          }),
                                        )
                                        setDeleteOpen(true)
                                      }}
                                      sx={{
                                        flexShrink: 0,
                                        whiteSpace: 'nowrap',
                                      }}
                                    >
                                      {'Delete collection'}
                                    </Button>
                                  </Stack>
                                </>
                              ) : null}
                            </Stack>
                          </AccordionDetails>
                        </Accordion>
                        {/* An empty FIRST page with no filter is an empty
                            collection. An empty later one is a page that has
                            been emptied underneath the reader, and the effect
                            above walks them back rather than telling them they
                            have never written anything. A FILTERED or searched
                            empty page keeps the table, because the table is
                            where the filter is cleared. */}
                        {entries.length === 0 &&
                        entryPage === 0 &&
                        !entryNarrowed &&
                        entriesStatus === 'success' ? (
                          <Stack
                            spacing={1.5}
                            sx={{
                              alignItems: 'center',
                              textAlign: 'center',
                              py: 5,
                            }}
                          >
                            <MdiIcon
                              path={mdiFileDocumentMultipleOutline.path}
                              color="primary"
                              fontSize="large"
                            />
                            <Typography variant="h6">
                              {'No entries yet'}
                            </Typography>
                            <Typography
                              variant="body2"
                              color="text.secondary"
                              sx={{ maxWidth: 420 }}
                            >
                              {`Entries you publish here appear at /${
                                selected?.slug ?? ''
                              } on your site.`}
                            </Typography>
                            <Button
                              variant="contained"
                              color="primary"
                              onClick={() => router.push(entryHref('new'))}
                            >
                              {'New entry'}
                            </Button>
                          </Stack>
                        ) : (
                          <Stack spacing={1}>
                            <ListFilterChips
                              fields={ENTRY_LIST_FILTER_FIELDS}
                              headers={ENTRY_LIST_FILTER_HEADERS}
                              clauses={entryGridFilter.clauses}
                              onChange={entryGridFilter.setClauses}
                              options={entryFilterOptions}
                            />
                            {/* What the query could not take, and an order
                                that moved: said, never applied to the rows
                                that happen to be loaded (AGL-3321). */}
                            <ListQueryNotices
                              refused={entryRefusals}
                              notices={entryView.notices}
                            />
                            {entriesStatus === 'error' ? (
                              <Alert severity="error">
                                {'These entries could not be loaded. Try ' +
                                  'another sort, or clear the filters.'}
                              </Alert>
                            ) : null}
                            <ListTable
                              rows={entries}
                              columns={entryGridColumns}
                              rowHeight={TABLE_ROW_HEIGHT}
                              onOpen={(id) => router.push(entryHref(id))}
                              loading={entriesStatus === 'loading'}
                              /*
                                The grid sorts, filters and searches NOTHING
                                itself: the query answers all three, over the
                                whole collection. A grid sorting the rows it
                                holds would reorder one page of ten, and a
                                grid filtering them would answer "no entries"
                                for a match on page four.
                              */
                              sortingMode="server"
                              sortModel={entrySortModel}
                              onSortModelChange={(model) =>
                                setEntrySort(entryListSortFromModel(model))
                              }
                              filterMode="server"
                              filterModel={entryGridFilter.filterModel}
                              onFilterModelChange={
                                entryGridFilter.onFilterModelChange
                              }
                              quickFilter
                              initialState={{
                                columns: {
                                  columnVisibilityModel: hiddenFilterVisibility(
                                    ENTRY_LIST_FILTER_FIELDS,
                                    ENTRY_VISIBLE_COLUMNS,
                                  ),
                                },
                              }}
                              // The empty grid only speaks of a filter when
                              // one is set: an unfiltered read that failed, or
                              // a page emptied underneath the reader, is not a
                              // filter matching nothing.
                              noRowsLabel={
                                entryNarrowed
                                  ? 'No entries match these filters'
                                  : 'No entries to show'
                              }
                              noRowsDescription={
                                entryNarrowed
                                  ? 'Clear the filters and the search to see every entry in this collection.'
                                  : undefined
                              }
                              // Paged by the footer below, so the grid must
                              // not also slice.
                              hideFooter
                            />
                          </Stack>
                        )}
                        {entries.length > 0 || entryPage > 0 ? (
                          <ListPagination
                            page={entryPage}
                            pageSize={entriesPerPage}
                            rowCount={entries.length}
                            hasMore={entriesHasMore}
                            onPageChange={setEntryPage}
                            onPageSizeChange={setEntriesPerPage}
                          />
                        ) : null}
                      </Stack>
                    )}
                  </CardDisplay>
                ),
              },
              {
                id: AUTHORS_TAB_ID,
                label: 'Authors',
                content: (
                  <CardDisplay
                    header={'Authors'}
                    help={docsHelp('buildABlog', {
                      anchor: '#authors',
                      excerpt:
                        'Publish entries under a pen name, a guest ' +
                        'contributor or the company — a Person or an ' +
                        'Organization, emitted as JSON-LD structured data.',
                    })}
                    contentGutterX
                    contentGutterY
                    contentBordered="all"
                  >
                    <Stack spacing={2}>
                      <Stack
                        direction="row"
                        spacing={2}
                        sx={{ alignItems: 'center' }}
                      >
                        <Typography
                          variant="body2"
                          color="text.secondary"
                          sx={{ flexGrow: 1 }}
                        >
                          {'Bylines your entries can be published under — they ' +
                            'need not match the account that wrote the post. ' +
                            'Each one becomes the Article’s schema.org author.'}
                        </Typography>
                        <Button
                          variant="contained"
                          color="primary"
                          onClick={() => openAuthor()}
                          sx={{
                            height: TOOLBAR_CONTROL_HEIGHT,
                            flexShrink: 0,
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {'New author'}
                        </Button>
                      </Stack>
                      {/*
                        The template for EVERY author page (AGL-2518), which
                        is why it sits above the roster rather than inside a
                        row: there is one author page shape per site, not one
                        per person. Letting each record name its own screen
                        would give a reader a masthead whose design changes as
                        they click between colleagues.
                      */}
                      <TextField
                        select
                        size="small"
                        label="Author page template"
                        value={hostDoc?.authorScreenId ?? ''}
                        onChange={(event) =>
                          void handleAuthorScreenChange(event.target.value)
                        }
                        helperText={
                          'Renders every author’s page at /author/…. Design ' +
                          'it with an Author Profile block and a Collection ' +
                          'Entries block; {{author.name}}, {{author.bio}} and ' +
                          '{{author.entryCountLabel}} resolve per author. The ' +
                          'page you pick stops serving at its own address.'
                        }
                        sx={{ maxWidth: 420 }}
                      >
                        <MenuItem value="">
                          {'Built-in themed author page'}
                        </MenuItem>
                        {screenOptions.map((screen: any) => (
                          <MenuItem key={screen.$id} value={screen.$id}>
                            {screen.displayName ?? screen.$id}
                          </MenuItem>
                        ))}
                      </TextField>
                      {authors.length === 0 ? (
                        <Typography variant="body2" color="text.secondary">
                          {'No authors yet. Entries fall back to a one-off ' +
                            'byline, or to the site’s publisher entity from ' +
                            'Setup → SEO.'}
                        </Typography>
                      ) : (
                        <AuthorsTable
                          hostId={hostId}
                          columns={authorColumns}
                          onOpen={openAuthor}
                          pageSorts={authorPageSorts}
                        />
                      )}
                    </Stack>
                  </CardDisplay>
                ),
              },
            ]}
          />
        </Container>
      </DashboardLayout>
      {/*
        CREATING IS A DRAWER (AGL-699/AGL-2498). Screens, layouts, components
        and templates all create through `CreateArtifactDrawer`; this was the
        last modal, and it asked for a name where the others ask for a name and
        the things that define the artifact.

        No Description: the collections route's content allowlist is
        `displayName` + `slug`, so one typed here would be dropped in silence.
      */}
      <CreateArtifactDrawer
        open={newCollectionOpen}
        onClose={() => {
          setNewCollectionOpen(false)
          setCreateError(null)
        }}
        title="New collection"
        onSubmit={handleCreateCollection}
        error={createError}
        includeDescription={false}
        extraFields={collectionCreateFields}
      />
      {/* Delete collection (AGL-1324): refuses while a template screen or an
          entry still depends on the collection, and names what links to its
          listing page before the author confirms (AGL-2806). */}
      <CollectionDeleteDialog
        open={deleteOpen}
        collection={selected}
        denial={deleteDenial}
        scan={deleteScan}
        confirmText={deleteConfirm}
        onConfirmTextChange={setDeleteConfirm}
        busy={deleteBusy}
        onClose={() => setDeleteOpen(false)}
        onConfirm={() => void handleDeleteCollection()}
      />
      {/* Author editor (AGL-2486). The Person/Organization Select is a real
          branch: the fields below it change with it, because `jobTitle` and
          `worksFor` are not defined on `schema.org/Organization` and a form
          that offers them for one is a form that invites invalid markup. */}
      <Dialog
        open={Boolean(authorEditor)}
        onClose={() => setAuthorEditor(null)}
        maxWidth="sm"
        fullWidth
      >
        <DialogTitle>
          {authorEditor?.id ? 'Edit author' : 'New author'}
        </DialogTitle>
        <DialogContent
          sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}
        >
          <TextField
            select
            label="Type"
            size="small"
            value={
              authorEditor?.type ?? String(Aglyn.HostEntityType.ORGANIZATION)
            }
            onChange={(event) =>
              setAuthorEditor((prev) =>
                prev ? { ...prev, type: event.target.value } : prev,
              )
            }
            helperText={
              'Person or Organization — they are different schema.org types ' +
              'with different fields, not a label.'
            }
          >
            <MenuItem value={String(Aglyn.HostEntityType.PERSON)}>
              {'Person'}
            </MenuItem>
            <MenuItem value={String(Aglyn.HostEntityType.ORGANIZATION)}>
              {'Organization'}
            </MenuItem>
          </TextField>
          <TextField
            label="Name"
            size="small"
            required
            value={authorEditor?.name ?? ''}
            onChange={(event) =>
              setAuthorEditor((prev) =>
                prev ? { ...prev, name: event.target.value } : prev,
              )
            }
            helperText="The byline, exactly as it should read"
          />
          <TextField
            label="Page address"
            size="small"
            value={authorEditor?.slug ?? ''}
            onChange={(event) =>
              setAuthorEditor((prev) =>
                prev ? { ...prev, slug: event.target.value } : prev,
              )
            }
            helperText={
              authorSlugPreview
                ? `Their page: ${authorSlugPreview}`
                : 'Their page on this site. Blank uses the name.'
            }
          />
          <TextField
            label="URL"
            size="small"
            value={authorEditor?.url ?? ''}
            onChange={(event) =>
              setAuthorEditor((prev) =>
                prev ? { ...prev, url: event.target.value } : prev,
              )
            }
            helperText="Their OWN site, if they have one — not their page here"
          />
          <Stack direction="row" spacing={2} sx={{ alignItems: 'flex-start' }}>
            <TextField
              label={
                Number(authorEditor?.type) === Aglyn.HostEntityType.PERSON
                  ? 'Portrait'
                  : 'Logo'
              }
              size="small"
              sx={{ flexGrow: 1 }}
              value={authorEditor?.image ?? ''}
              onChange={(event) =>
                setAuthorEditor((prev) =>
                  prev ? { ...prev, image: event.target.value } : prev,
                )
              }
              helperText={
                'Pick from the media library, or paste a URL — an external ' +
                `avatar is a legitimate answer. ${AVATAR_HINT}`
              }
            />
            <Button
              size="small"
              variant="outlined"
              sx={{ mt: 0.5 }}
              onClick={() => setAuthorPickerField('image')}
            >
              {'Choose…'}
            </Button>
          </Stack>
          {Number(authorEditor?.type) === Aglyn.HostEntityType.PERSON ? (
            <>
              <TextField
                label="Job title"
                size="small"
                value={authorEditor?.jobTitle ?? ''}
                onChange={(event) =>
                  setAuthorEditor((prev) =>
                    prev ? { ...prev, jobTitle: event.target.value } : prev,
                  )
                }
                helperText="schema.org/Person jobTitle, e.g. Staff Writer"
              />
              <TextField
                label="Works for"
                size="small"
                value={authorEditor?.worksFor ?? ''}
                onChange={(event) =>
                  setAuthorEditor((prev) =>
                    prev ? { ...prev, worksFor: event.target.value } : prev,
                  )
                }
                helperText="The organization they write for"
              />
            </>
          ) : null}
          {/*
            The links this author's card PRINTS (AGL-2516).

            Separate from `Profile links` below, and the split is the point:
            that field is `sameAs`, which exists for crawlers and renders
            nowhere. These are the rows a reader clicks, so each one has to say
            what it is before the click — which a known platform does with its
            own mark, and anything else does with a label the author writes.
          */}
          <Box>
            <Typography variant="subtitle2" sx={{ mb: 0.5 }}>
              {'Links'}
            </Typography>
            <Typography
              variant="caption"
              sx={{ color: 'text.secondary', display: 'block', mb: 1 }}
            >
              {'Shown on the author card. A known platform brings its own ' +
                'icon; anything else takes a label and an icon you pick. ' +
                `Up to ${Aglyn.AUTHOR_LINKS_MAX}.`}
            </Typography>
            <Stack spacing={1.5}>
              {(authorEditor?.links ?? []).map((link, index) => {
                const known = Aglyn.authorLinkPlatform(link.platform)
                const patch = (next: Partial<Aglyn.ContentAuthorLink>) =>
                  setAuthorEditor((prev) =>
                    prev
                      ? {
                          ...prev,
                          links: prev.links.map((row, i) =>
                            i === index ? { ...row, ...next } : row,
                          ),
                        }
                      : prev,
                  )
                return (
                  <Stack key={index} spacing={1}>
                    <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
                      <TextField
                        select
                        size="small"
                        label="Kind"
                        sx={{ minWidth: 148 }}
                        value={known?.id ?? ''}
                        onChange={(event) =>
                          // Switching to a platform DROPS the custom label and
                          // icon rather than keeping them hidden: the registry
                          // owns both for a known platform, and a value the
                          // editor stops showing is one nobody can clear.
                          patch(
                            event.target.value
                              ? {
                                  platform: event.target.value,
                                  label: '',
                                  icon: '',
                                  iconPath: '',
                                }
                              : { platform: '' },
                          )
                        }
                      >
                        <MenuItem value="">{'Custom link'}</MenuItem>
                        {Aglyn.AUTHOR_SOCIAL_PLATFORMS.map((platform) => (
                          <MenuItem key={platform.id} value={platform.id}>
                            {platform.label}
                          </MenuItem>
                        ))}
                      </TextField>
                      <TextField
                        size="small"
                        fullWidth
                        label="URL"
                        value={link.url ?? ''}
                        onChange={(event) => patch({ url: event.target.value })}
                        placeholder={
                          known?.id === 'email'
                            ? 'mailto:hello@example.com'
                            : 'https://…'
                        }
                      />
                      <IconButton
                        aria-label={`Remove ${Aglyn.authorLinkLabel(link)}`}
                        size="small"
                        onClick={() =>
                          setAuthorEditor((prev) =>
                            prev
                              ? {
                                  ...prev,
                                  links: prev.links.filter(
                                    (_, i) => i !== index,
                                  ),
                                }
                              : prev,
                          )
                        }
                      >
                        <MdiIcon path={mdiClose.path} size={0.8} />
                      </IconButton>
                    </Stack>
                    {known ? null : (
                      <Stack direction="row" spacing={1} sx={{ alignItems: 'flex-start' }}>
                        <TextField
                          size="small"
                          fullWidth
                          label="Label"
                          value={link.label ?? ''}
                          onChange={(event) =>
                            patch({ label: event.target.value })
                          }
                          helperText="What this link is called, e.g. Newsletter"
                        />
                        <IconSelectControl
                          value={link.icon ?? ''}
                          label="Icon"
                          // The id AND its path (AGL-1212): the catalog is
                          // loaded HERE and nowhere the card renders, so a
                          // renderer handed an id alone draws a help glyph.
                          onChange={(iconId) =>
                            patch({
                              icon: iconId,
                              iconPath: iconId ? getMdiIconPath(iconId) : '',
                            })
                          }
                        />
                      </Stack>
                    )}
                  </Stack>
                )
              })}
            </Stack>
            <Button
              size="small"
              sx={{ mt: 1 }}
              disabled={
                (authorEditor?.links?.length ?? 0) >= Aglyn.AUTHOR_LINKS_MAX
              }
              onClick={() =>
                setAuthorEditor((prev) =>
                  prev
                    ? { ...prev, links: [...prev.links, { url: '' }] }
                    : prev,
                )
              }
            >
              {'Add link'}
            </Button>
          </Box>
          <TextField
            label="Profile links"
            size="small"
            multiline
            minRows={2}
            value={authorEditor?.sameAs ?? ''}
            onChange={(event) =>
              setAuthorEditor((prev) =>
                prev ? { ...prev, sameAs: event.target.value } : prev,
              )
            }
            helperText={
              `One URL per line — emitted as schema.org sameAs, up to ` +
              `${Aglyn.AUTHOR_SAME_AS_MAX}.`
            }
          />
          <TextField
            label="Bio"
            size="small"
            multiline
            minRows={2}
            value={authorEditor?.bio ?? ''}
            onChange={(event) =>
              setAuthorEditor((prev) =>
                prev ? { ...prev, bio: event.target.value } : prev,
              )
            }
            helperText={
              'Shown beside the byline. Not structured data — a marketing ' +
              'sentence is not a schema.org description of a person.'
            }
          />
          {/*
            The two fields that describe the author's PAGE rather than the
            author — a search snippet and a share card. Both fall back to what
            the record already carries, so an author who ignores them keeps
            the page they have today: the bio as the description, the portrait
            as the picture.
          */}
          <TextField
            label="Search description"
            size="small"
            multiline
            minRows={2}
            value={authorEditor?.seoDescription ?? ''}
            onChange={(event) =>
              setAuthorEditor((prev) =>
                prev ? { ...prev, seoDescription: event.target.value } : prev,
              )
            }
            helperText={
              'The snippet under their page in search results. Blank uses ' +
              'the bio, which is often longer than a result shows.'
            }
          />
          <Stack direction="row" spacing={2} sx={{ alignItems: 'flex-start' }}>
            <TextField
              label="Share card"
              size="small"
              sx={{ flexGrow: 1 }}
              value={authorEditor?.seoImage ?? ''}
              onChange={(event) =>
                setAuthorEditor((prev) =>
                  prev ? { ...prev, seoImage: event.target.value } : prev,
                )
              }
              helperText={
                'The picture when their page is shared. Blank shares the ' +
                `portrait above as a small card. ${SOCIAL_IMAGE_HINT}`
              }
            />
            <Button
              size="small"
              variant="outlined"
              sx={{ mt: 0.5 }}
              onClick={() => setAuthorPickerField('seoImage')}
            >
              {'Choose…'}
            </Button>
          </Stack>
          {authorEditor?.seoImage?.trim() ? (
            <TextField
              label="Share card description"
              size="small"
              value={authorEditor?.seoImageAlt ?? ''}
              onChange={(event) =>
                setAuthorEditor((prev) =>
                  prev
                    ? {
                        ...prev,
                        seoImageAlt: event.target.value.slice(
                          0,
                          MEDIA_ALT_MAX_LENGTH,
                        ),
                      }
                    : prev,
                )
              }
              helperText="Read aloud by screen readers in a social preview"
            />
          ) : null}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setAuthorEditor(null)}>{'Cancel'}</Button>
          <Button
            variant="contained"
            disabled={authorBusy || !authorEditor?.name?.trim()}
            onClick={handleSaveAuthor}
          >
            {authorBusy ? 'Saving…' : 'Save'}
          </Button>
        </DialogActions>
      </Dialog>
      <MediaPickerDialog
        hostId={hostId}
        open={Boolean(authorPickerField)}
        onClose={() => setAuthorPickerField(null)}
        onPick={(media) => {
          // The author's pictures (AGL-2486), stored as a `media:` REFERENCE
          // rather than the object's current location — an AGL-1215 folder
          // move would 404 a raw URL permanently. The tenant resolves it to an
          // absolute URL for the JSON-LD with the same helper `og:image` uses.
          const src = Aglyn.mediaNodeSrc(media)
          const field = authorPickerField
          if (src && field) {
            setAuthorEditor((prev) =>
              prev
                ? {
                    ...prev,
                    [field]: src,
                    // A share card carries the chosen asset's own description
                    // through the ONE shared rule (AGL-1896): an alt somebody
                    // already wrote for this picture wins, and an asset with
                    // none leaves the box empty rather than inventing a
                    // sentence out of a file name. The portrait has no alt of
                    // its own to seed — it is emitted as the person, not as a
                    // card.
                    ...(field === 'seoImage'
                      ? {
                          seoImageAlt:
                            inheritedMediaAlt({
                              placementAlt: prev.seoImageAlt,
                              assetAlt: (media as { alt?: unknown }).alt,
                            }) ?? prev.seoImageAlt,
                        }
                      : {}),
                  }
                : prev,
            )
          }
          setAuthorPickerField(null)
        }}
      />
    </>
  )
}
CollectionEntriesPage.displayName = 'CollectionEntriesPage'

/**
 * The Authors tab's table (AGL-2486): its own paged query, with every clause
 * and the search word on it (AGL-3321).
 *
 * A component of its own so its read opens with the tab. `HubTabs` mounts a
 * panel only once it is visited, and a query held by the page would subscribe
 * for every reader of the entries list. The scope's whole read of the authors
 * is left alone: the byline picker and the entries table's Author filter
 * choose from all of them, and this table does not narrow that read — it
 * pages its own, so a filter answers for every author and not the ten on
 * screen.
 */
/** The page-sorted header, for its notice (AGL-3680). */
const AUTHOR_SORT_HEADERS = { entries: 'Entries' }

function AuthorsTable(props: {
  hostId: string
  columns: GridColDef[]
  onOpen: (author: Aglyn.ContentAuthorRecord) => void
  /** Columns that sort the loaded page (AGL-3680): field → value. */
  pageSorts?: Readonly<Record<string, (row: Aglyn.ContentAuthorRecord) => number | string | null>>
}) {
  const { hostId, columns, onOpen, pageSorts } = props
  const firestore = useFirestore()
  const selectFields = useMemo(() => Object.keys(AUTHOR_LIST_FILTER_OPTIONS), [])
  const gridFilter = useListGridFilter({ selectFields })
  /*
   * EVERY HEADER SORTS (AGL-3680): Author and Type order the QUERY (see
   * `AUTHOR_LIST_QUERY`); Entries sorts the page and says so.
   */
  const [askedSort, setAskedSort] = useState<ListQuerySort | null>(
    AUTHOR_LIST_QUERY.sorts[0],
  )
  const {
    rows,
    hasMore,
    page,
    setPage,
    pageSize,
    setPageSize,
    status,
    plan,
  } = useListQuery<any>({
    collection: collection(firestore, 'hosts', hostId, 'authors'),
    declaration: AUTHOR_LIST_QUERY,
    request: {
      clauses: gridFilter.clauses,
      search: gridFilter.searchWords,
      sort: askedSort,
    },
    deps: [firestore, hostId],
    idField: '$id',
  })
  // The row the editor opens is the record as the rest of the console reads
  // it, sanitized — the same shape the scope hands the byline picker.
  const authorRows = useMemo(
    () =>
      rows
        .map((row: any) => Aglyn.normalizeContentAuthor(row, row.$id))
        .filter((row): row is Aglyn.ContentAuthorRecord => Boolean(row)),
    [rows],
  )
  const columnSort = useListColumnSort<Aglyn.ContentAuthorRecord>({
    sorts: AUTHOR_LIST_QUERY.sorts,
    defaultSort: AUTHOR_LIST_QUERY.sorts[0],
    sort: askedSort,
    onSortChange: setAskedSort,
    orderBy: plan.orderBy,
    rows: authorRows,
    pageSorts,
    headers: AUTHOR_SORT_HEADERS,
  })
  const gridColumns = useMemo(
    () =>
      listFilterGridColumns(
        columns,
        AUTHOR_LIST_FILTER_FIELDS,
        AUTHOR_LIST_FILTER_OPTIONS,
        AUTHOR_LIST_FILTER_HEADERS,
      ),
    [columns],
  )
  const refused = useMemo(
    () =>
      listQueryRefusals(plan.refused, {
        fields: AUTHOR_LIST_FILTER_FIELDS,
        headers: AUTHOR_LIST_FILTER_HEADERS,
        options: AUTHOR_LIST_FILTER_OPTIONS,
      }),
    [plan],
  )
  const narrowed =
    gridFilter.clauses.length > 0 || gridFilter.searchWords.length > 0
  return (
    <Stack spacing={1}>
      <ListFilterChips
        fields={AUTHOR_LIST_FILTER_FIELDS}
        headers={AUTHOR_LIST_FILTER_HEADERS}
        clauses={gridFilter.clauses}
        onChange={gridFilter.setClauses}
        options={AUTHOR_LIST_FILTER_OPTIONS}
      />
      <ListQueryNotices refused={refused} notices={[...plan.notices, ...columnSort.notices]} />
      {status === 'error' ? (
        <Alert severity="error">
          {'These authors could not be loaded. Clear the filters and try again.'}
        </Alert>
      ) : null}
      <ListTable
        aria-label="Authors"
        rows={columnSort.rows}
        columnSort={columnSort}
        columns={gridColumns}
        rowHeight={TABLE_ROW_HEIGHT}
        onOpen={(_id, row) => onOpen(row)}
        loading={status === 'loading'}
        // The query answers the panel, the search and the Author and Type
        // headers over every author; Entries sorts the page, and says so.
        filterMode="server"
        filterModel={gridFilter.filterModel}
        onFilterModelChange={gridFilter.onFilterModelChange}
        quickFilter
        noRowsLabel={
          narrowed ? 'No authors match these filters' : 'No authors to show'
        }
        // Paged by the footer below, so the grid must not also slice.
        hideFooter
      />
      {rows.length > 0 || page > 0 ? (
        <ListPagination
          page={page}
          pageSize={pageSize}
          rowCount={rows.length}
          hasMore={hasMore}
          onPageChange={setPage}
          onPageSizeChange={setPageSize}
        />
      ) : null}
    </Stack>
  )
}

export default CollectionEntriesPage
