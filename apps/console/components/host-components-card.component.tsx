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

import {
  AppLink,
  CardDisplay,
  MdiIcon,
  useConfirmationContext,
} from '@aglyn/shared-ui-jsx'
import { ListPagination } from '@aglyn/shared-ui-jsx/components/list-pagination.component'
import ListFilterChips from '@aglyn/shared-ui-jsx/components/list-filter-chips.component'
import {
  ListQueryNotices,
  listQueryRefusals,
} from '@aglyn/shared-ui-jsx/components/list-query-notices.component'
import { listFilterGridColumns } from '@aglyn/shared-ui-jsx/const/list-grid-filter'
import { useListGridFilter } from '@aglyn/shared-ui-jsx/hooks/use-list-grid-filter'
import { useListColumnSort } from '@aglyn/shared-ui-jsx/hooks/use-list-column-sort'
import type { ListQuerySort } from '@aglyn/shared-ui-jsx/const/list-query-plan'
import { useListQuery } from '@aglyn/tenant-feature-instance/hooks/use-list-query'
import { type GridColDef } from '@mui/x-data-grid'
import {
  mdiBookmarkOutline,
  mdiContentCopy,
  mdiEyeOutline,
  mdiPencilOutline,
  mdiStorefrontOutline,
  mdiTrashCanOutline,
  mdiVectorSquare,
} from '@aglyn/shared-data-mdi'
import { useSnackbar } from '@aglyn/shared-ui-snackstack'
import { Timestamp } from '@aglyn/shared-util-timestamp'
import {
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from '@mui/material'
import DocumentPresenceChips from './document-presence-chips.component'
import PageHoldChips from './page-holds/page-hold-chips.component'
import usePageHolds from './page-holds/use-page-holds'
import usePresenceSummary from '../hooks/use-presence-summary'
import * as Aglyn from '@aglyn/aglyn'
import { collection, doc, setDoc } from 'firebase/firestore'
import { updateContentDoc } from '@aglyn/tenant-feature-instance/hooks/helpers/content-write-actor'
import { ICON_VARIANT_SHOW_DETAIL } from '@aglyn/shared-data-enums'
import { useRouter } from 'next/navigation'
import ListTable, {
  ListRowActions,
  listActionsColumn,
} from '@aglyn/shared-ui-jsx/components/list-table.component'
import ArtifactDeleteConfirmDescription, {
  fetchArtifactUsage,
} from './artifacts/artifact-delete-confirm.component'
import { buildRoute, Route } from '../constants/route-links'
import { useOrgSlug } from '../hooks/use-org-scope'
import { useHostSubdomain } from './host-id-provider'
import { type ReactNode, useCallback, useEffect, useMemo, useState } from 'react'
import {
  DUPLICATE_MENU_LABEL,
  useDuplicateResource,
  useFirestore,
  useHostVersionApi,
  useUser,
  writeGuardedBySeed,
} from '@aglyn/tenant-feature-instance'
import {
  heldSaveLabel,
  isSeedChecking,
  seedCheckingText,
  useHeldSave,
  useSeedEdits,
} from '@aglyn/tenant-feature-instance/hooks/use-seed-edits'
import ComponentIconField from './component-icon-field.component'
import { docsHelp } from '../constants/docs-links'
import { TABLE_ROW_HEIGHT } from '../constants/shared'
import useCurrentOrg from '../hooks/use-current-org'
import { useLiveArtifactCount } from '@aglyn/tenant-feature-instance'
import { artifactRenameListKeys } from '@aglyn/aglyn/app-utils/artifact-list-keys'
import {
  COMPONENT_LIST_HEADERS,
  COMPONENT_LIST_QUERY,
  COMPONENT_LIST_SORTS,
} from '../utils/artifact-list-queries'
import PluginWidgetSlot, { useSlotWidgets } from './plugin-widget-slot.component'
import SaveAsTemplateDialog, {
  type SaveAsTemplateSource,
} from './templates/save-as-template-dialog.component'

/**
 * Where a component is used, as a small label beside its name (AGL-3287):
 * "Email" for a block placed in emails, "Page" for one placed on pages. The
 * two are offered in different places, so a row has to say which it is.
 */
export function ComponentKindChip({
  kind,
}: {
  kind: Aglyn.ReusableComponentKind
}) {
  const email = kind === Aglyn.REUSABLE_COMPONENT_KIND_EMAIL
  return (
    <Chip
      size="small"
      variant="outlined"
      color={email ? 'secondary' : 'default'}
      label={COMPONENT_KIND_LABELS[Aglyn.reusableComponentKindOf({ kind })]}
      sx={{ height: 20, fontSize: '0.6875rem' }}
    />
  )
}

/** How each kind reads, on its chip and in the Filters panel. */
const COMPONENT_KIND_LABELS: Readonly<Record<Aglyn.ReusableComponentKind, string>> = {
  site: 'Page',
  email: 'Email',
}

/*
 * What the components grid's Filters panel and quick search offer: every
 * clause on the query (AGL-3321) — see `COMPONENT_LIST_QUERY`. "Used in" is
 * the STORED kind, which every create writes and the list-keys backfill
 * stamped on the components that predate it (`site`, the kind they were
 * always read as).
 */
const COMPONENT_FILTER_OPTIONS = {
  kind: Aglyn.REUSABLE_COMPONENT_KINDS.map((kind) => ({
    value: kind,
    label: COMPONENT_KIND_LABELS[kind],
  })),
}
const COMPONENT_SELECT_FIELDS = Object.keys(COMPONENT_FILTER_OPTIONS)

/** The count and cap a components readout renders (AGL-2501). */
export interface ComponentQuotaReadout {
  ready: boolean
  used: number
  limit: number
}

export interface HostComponentsCardProps {
  hostId: string
  /**
   * Publishes the component count and cap so the PAGE can render the readout
   * beside its create button — the same wire the templates card uses, and for
   * the same reason: the card owns the listener the count comes from, so a
   * page that counted separately would be a second source for one fact.
   */
  onQuota?: (readout: ComponentQuotaReadout) => void
  /**
   * The empty state's way OUT (AGL-1152).
   *
   * The card owns the list and therefore the empty state, but the PAGE owns
   * the create drawer and the template gallery — so the buttons have to come
   * down rather than be rebuilt here, or the empty state would open a second
   * drawer that knows nothing about the page's quota check.
   *
   * Optional: a caller with no create affordance gets the illustration and the
   * sentence, which is what this list showed before.
   */
  onCreate?: () => void
  onBrowseTemplates?: () => void
  /** Other ways to start a component, from plugins, beside the create button. */
  emptyActions?: ReactNode
}

/**
 * Reusable-component management (user request 2026-07-07): rename/describe
 * and delete host component definitions. Deletion is a soft delete
 * (`deletedAt`), so already-published tenant pages keep grafting until
 * their next revalidate and nothing hard-breaks; the element drawer and
 * tenant compose both filter deleted definitions. Content editing lands
 * with the marketplace component editor.
 */
export function HostComponentsCard(props: HostComponentsCardProps) {
  const { hostId, onQuota, onCreate, onBrowseTemplates, emptyActions } = props
  const firestore = useFirestore()
  const createHostVersion = useHostVersionApi()
  const { enqueueSnackbar } = useSnackbar()
  // Duplicate (AGL-2936): the copy has the definition and a first version
  // of its own and no instances, so no screen changes.
  const duplicate = useDuplicateResource({
    hostId,
    onDuplicated: (_kind, copy) =>
      enqueueSnackbar(`Duplicated as “${copy.name}”`, {
        variant: 'success',
        persist: false,
      }),
  })
  const { confirm } = useConfirmationContext()
  const { org, orgId, ready: orgReady } = useCurrentOrg()
  /**
   * The list PAGES, over an ordered walk (AGL-2501).
   *
   * It was `limit(100)` with no `orderBy`, sorted by `displayName` in the
   * browser. That is the shape this repo has now hit eight times: Firestore
   * answers an unordered limit in document-id order and these ids are
   * generated, so the hundred rows were a pseudo-random sample of the
   * collection — arranged alphabetically, which is what made it invisible.
   * The list looked like the first hundred components by name; it was not,
   * and past a hundred a component could not be reached at all.
   *
   * `hostArtifactQuery` holds the ordering decision and the reason it is the
   * document id rather than `displayName` — briefly, `orderBy` matches only
   * documents that HAVE the field, and the resources route stores an
   * allow-list it never checks for presence. The walk it produces is total,
   * so every component is reachable by paging.
   *
   * The page is NOT re-sorted. Sorting a server-ordered window in the browser
   * is exactly what produced the old illusion.
   */
  /*
   * The rows the rename dialog is seeded from are unconfirmed by the server
   * (AGL-1358). The payload here is narrow — `nodes`, `versionId` and
   * `deletedAt` are not in it, and a plain `updateDoc` leaves them alone —
   * but `description` and `icon` are written on every save whether or not
   * the author opened them, and both are echoes of the seed. Against a
   * cached read, retyping the name restores that snapshot's description
   * and icon, which is the identity this component wears in every besigner
   * drawer and in its marketplace listing.
   */
  const gridFilter = useListGridFilter({ selectFields: COMPONENT_SELECT_FIELDS })
  // Every header sorts on the query (AGL-3680): `COMPONENT_LIST_SORTS`.
  const [askedSort, setAskedSort] = useState<ListQuerySort | null>(null)
  const componentList = useListQuery<any>({
    collection: hostId ? collection(firestore, 'hosts', hostId, 'components') : null,
    declaration: COMPONENT_LIST_QUERY,
    request: { clauses: gridFilter.clauses, search: gridFilter.searchWords, sort: askedSort },
    deps: [firestore, hostId],
    idField: '$id',
    /*
     * A predicate on a MUTABLE field — a name, a kind — can drop a document
     * out of the live target mid-session, and the SDK caches that as a
     * tombstone every other reader of the path is then served (AGL-827/929).
     * Confirmed against the server before it is believed.
     */
    confirmDisappearances: true,
  })
  const componentsNarrowed =
    gridFilter.clauses.length > 0 || gridFilter.searchWords.length > 0
  const componentRefusals = useMemo(
    () =>
      listQueryRefusals(componentList.plan.refused, {
        fields: COMPONENT_LIST_QUERY.fields,
        headers: COMPONENT_LIST_HEADERS,
        options: COMPONENT_FILTER_OPTIONS,
      }),
    [componentList.plan],
  )
  const {
    status: componentsStatus,
    fromCache: componentsFromCache,
    listen: componentsListen,
    hasMore,
  } = componentList
  /*
   * A deleted component is a TOMBSTONE, not a row: delete stamps `deletedAt`
   * and leaves the document so already-published tenant pages keep grafting
   * until their next revalidate.
   *
   * Dropped from the page it falls in because it has to be. Firestore cannot
   * ask for the ABSENCE of a field, and the two live shapes are not one value
   * — a component created through the resources route carries no
   * `deletedAt`, one installed from the marketplace carries an explicit
   * `null` — so `where('deletedAt', '==', null)` would return the marketplace
   * copies alone. It is the list's scope, not a filter: every clause and
   * search word is on the query (AGL-3321); a tombstone only spends a slot in
   * the page it falls in.
   */
  const components = useMemo(
    () => componentList.rows.filter((definition: any) => !definition.deletedAt),
    [componentList.rows],
  )
  const columnSort = useListColumnSort<any>({
    sorts: COMPONENT_LIST_SORTS,
    defaultSort: COMPONENT_LIST_SORTS[0],
    sort: askedSort,
    onSortChange: setAskedSort,
    orderBy: componentList.plan.orderBy,
    rows: components,
  })

  /**
   * The readout the page header renders (AGL-2501).
   *
   * The denominator is `componentsPerHost` (AGL-3615): Free 1, every paid
   * plan unlimited (`∞`, which is what layouts and screens already print on
   * those plans). It was the `reusableComponents` boolean, which printed
   * `0/0 components on your plan` on Free; a Free site now reads `0/1`, and
   * the number is the one `/api/hosts/resources` refuses at. An operator
   * needs to see it BEFORE clicking a create button the route will refuse.
   * `QuotaReadoutComponent` holds the `ready` rule that keeps a paying org
   * from being shown a free tier's cap while the org doc is still loading.
   */
  /*
   * The COUNT is a server aggregate, not the length of a page (AGL-1716).
   *
   * `components` is one page — ten rows — and it was being published as the
   * site's component count, so the readout in the page header would have read
   * `10/∞ components` on a site with two hundred of them the moment the list
   * started paging. The list and the count are different questions.
   */
  const liveComponentCount = useLiveArtifactCount(hostId, 'components')
  // Pending or refused, the page window stands in: a LOWER bound, and this
  // card's behaviour before the aggregate existed.
  const componentsUsed = liveComponentCount ?? components.length
  const componentsLimit = Aglyn.checkQuota(
    org as never,
    'componentsPerHost',
    componentsUsed,
  ).limit
  useEffect(() => {
    onQuota?.({
      ready: orgReady,
      used: componentsUsed,
      limit: componentsLimit,
    })
  }, [onQuota, orgReady, componentsUsed, componentsLimit])

  /**
   * The Edit component dialog: WHICH row is open, and what was typed in it,
   * kept as EDITS over that row as the list holds it now (AGL-4047).
   *
   * It used to copy the row into its own state on open, so the save carried
   * the cached name, description and icon for every field left alone, and a
   * server confirmation that changed them could not reach the dialog. Now a
   * field left alone follows the row, and Save is held while the list read is
   * the cache's, with the reason beside it.
   */
  const [opened, setOpened] = useState<any | null>(null)
  const editingId: string | null = opened?.$id ?? null
  // The row as the list holds it now; the row as it was opened when the list
  // has paged past it, so the dialog never blanks under the person typing.
  const editingRow = useMemo(
    () =>
      editingId
        ? (components.find((definition: any) => definition.$id === editingId) ??
          opened)
        : undefined,
    [components, editingId, opened],
  )
  const editingSeed = useMemo<{
    name: string
    description: string
    icon?: Aglyn.ReusableComponentIcon
  }>(
    () => ({
      name: editingRow?.displayName ?? '',
      description: editingRow?.description ?? '',
      icon: editingRow?.icon,
    }),
    [editingRow],
  )
  const editorForm = useSeedEdits(editingSeed)
  const editor = editingId ? { id: editingId, ...editorForm.values } : null
  const discardEditorForm = editorForm.discard
  const openEditor = useCallback(
    (definition: any) => {
      discardEditorForm()
      setOpened(definition)
    },
    [discardEditorForm],
  )
  const closeEditor = useCallback(() => {
    setOpened(null)
    discardEditorForm()
  }, [discardEditorForm])
  const componentsChecking = isSeedChecking({
    fromCache: componentsFromCache,
    unreadable: componentsStatus === 'error',
  })

  const { data: user } = useUser()
  const router = useRouter()
  const orgSlug = useOrgSlug()
  const host = useHostSubdomain()
  /*
   * Publishing a component (AGL-44) is the marketplace's, drawn through the
   * `hostArtifactPublish` zone (AGL-3080) like the layouts page's: this card
   * says it has a component, which site holds it and what it is called, and
   * the widget owns the route, the form and the publisher agreement box every
   * publish carries (AGL-3407, AGL-4105). The menu entry is left out when nothing draws
   * the zone, so a workspace without a marketplace is not offered a publish
   * that opens nothing.
   */
  const [publishTarget, setPublishTarget] =
    useState<Aglyn.ConsolePublishableArtifact | null>(null)
  const { widgets: publishWidgets } = useSlotWidgets([
    Aglyn.CONSOLE_WIDGET_SLOTS.hostArtifactPublish,
  ])
  const canPublish = publishWidgets.length > 0
  // Save as template (AGL-668) — same dialog as screens and layouts.
  const [saveTemplateFor, setSaveTemplateFor] =
    useState<SaveAsTemplateSource | null>(null)

  const handleSave = useCallback(async () => {
    if (!editor || !editor.name.trim()) return
    /**
     * Refuse a rename whose seed the server never confirmed (AGL-1358).
     *
     * The dialog only ever opens on a stored row, so there is no create path
     * here to exempt — `handleOpenInBesigner`'s new version document is a
     * different handler writing a fresh uid, and it is deliberately left
     * alone.
     *
     * The guard WRAPS the write — an early return is a shape you can keep
     * while losing the protection.
     */
    const verdict = await writeGuardedBySeed(
      {
        subject: 'component',
        unreadable: componentsStatus === 'error',
        fromCache: componentsFromCache,
        listen: componentsListen,
      },
      async () => {
        await updateContentDoc(
          doc(firestore, 'hosts', hostId, 'components', editor.id),
          {
            displayName: editor.name.trim(),
            // The keys the components list finds it by (AGL-3321).
            ...artifactRenameListKeys('components', editor.name.trim()),
            description: editor.description.trim(),
            // Only when the dialog was opened on a component that has one or
            // the picker set one — an untouched dialog must not write
            // `icon: {}` over a component whose icon was chosen on the
            // detail page.
            ...(editor.icon && { icon: editor.icon }),
            updatedAt: Timestamp.now(),
          },
        )
      },
    )
    // This handler had no report of its own — it has no try/catch either, so
    // a failed write left the dialog open and said nothing. A refusal that
    // did the same would be indistinguishable from a click that missed.
    if (!verdict.ok) {
      return void enqueueSnackbar(verdict.message, {
        variant: 'warning',
        persist: false,
      })
    }
    closeEditor()
    enqueueSnackbar('Component updated', { variant: 'success', persist: false })
  }, [
    editor,
    closeEditor,
    firestore,
    hostId,
    enqueueSnackbar,
    componentsStatus,
    componentsFromCache,
    componentsListen,
  ])

  /**
   * Open a component in its own besigner (AGL-680).
   *
   * Components that predate the standalone editor have no `versionId` —
   * they were only ever edited from inside a screen. Opening one creates
   * version 1 from whatever is published on the doc, so nothing needs
   * migrating up front and a component nobody opens stays untouched.
   */
  const [opening, setOpening] = useState<string | null>(null)
  const handleOpenInBesigner = useCallback(
    async (definition: any) => {
      if (opening) return
      setOpening(definition.$id)
      try {
        let versionId = definition.versionId as string | undefined
        if (!versionId) {
          versionId = Aglyn.createResourceUid()
          // Minting the first version rides /api/hosts/versions (AGL-1369):
          // rules deny the client create, and the route allows a resource's
          // FIRST version on every plan — which this always is, since the
          // component reached here with no `versionId` at all.
          await createHostVersion({
            hostId,
            kind: 'component',
            parentId: definition.$id,
            id: versionId,
            data: {
              componentId: definition.$id,
              hostId,
              displayName: 'Initial version',
              rootId: definition.rootId ?? null,
              // BOTH stored forms (AGL-1151). This list is a raw paged
              // query, so a promoted definition arrives as `Bytes` — seeding
              // a version with the wrapper would open an uneditable canvas.
              nodes: Aglyn.decodeStoredNodes(definition.nodes) ?? {},
            },
          })
          await updateContentDoc(
            doc(firestore, 'hosts', hostId, 'components', definition.$id),
            { versionId, updatedAt: Timestamp.now() },
          )
        }
        router.push(
          buildRoute(Route.COMPONENT_BESIGNER, {
            orgSlug,
            host,
            componentId: definition.$id,
            versionId,
          }),
        )
      } catch (error) {
        enqueueSnackbar(
          error instanceof Error ? error.message : 'Could not open the component',
          { variant: 'error', allowDuplicate: true },
        )
      } finally {
        setOpening(null)
      }
    },
    [
      opening,
      firestore,
      hostId,
      orgSlug,
      host,
      router,
      enqueueSnackbar,
      createHostVersion,
    ],
  )

  const handleDelete = useCallback(
    (definition: any) => async () => {
      /*
        The scan STARTS here and the dialog opens in the same tick (AGL-703).
        Awaiting it first would hold a destructive dialog closed for the length
        of a multi-collection read, which reads as a dead button — the failure
        AGL-1461 fixed on the media side.
      */
      const scan = (async () =>
        fetchArtifactUsage({
          hostId,
          kind: 'component',
          id: definition.$id,
          user,
        }))()
      const confirmed = await confirm({
        title: 'Delete this component?',
        description: (
          <ArtifactDeleteConfirmDescription
            kind="component"
            name={definition.displayName ?? definition.$id}
            scan={scan}
          />
        ),
        confirmationText: 'Delete',
        confirmationButtonProps: { color: 'error' },
      })
        .then(() => true)
        .catch(() => false)
      if (!confirmed) return
      await updateContentDoc(
        doc(firestore, 'hosts', hostId, 'components', definition.$id),
        { deletedAt: Timestamp.now() },
      )
      enqueueSnackbar('Component deleted', {
        variant: 'success',
        persist: false,
      })
    },
    [confirm, firestore, hostId, enqueueSnackbar, user],
  )

  // Same column/action shape the layouts and screens lists use (AGL-693),
  // so the four artifact listings read as one product rather than three.
  /**
   * Who is already in each component, beside its name (AGL-2486).
   *
   * ONE request for the whole list. The RTDB rules admit a client to exactly
   * one room at a time, so a chip per row would mean a subscription per row —
   * and the presence tree is sparse enough (2 occupied rooms against a largest
   * host of 69 documents) that ~97% of them would report an empty room.
   *
   * Rolled up across VERSIONS, because a row names a document and not a
   * version. The chip's own copy carries that caveat so the count cannot be
   * read as "already in the one you are about to open".
   */
  const { peopleIn } = usePresenceSummary(hostId)
  // A page rendering this component is held or flagged (AGL-3374).
  const { holds: pageHolds } = usePageHolds(hostId)

  const columns: GridColDef[] = [
    {
      field: 'displayName',
      headerName: 'Display name',
      minWidth: 220,
      type: 'string',
      renderCell: ({ id, value }: any) => (
        <Stack direction="row" sx={{ alignItems: 'center', gap: 0.5 }}>
          <AppLink
            href={buildRoute(Route.COMPONENT_DETAILS, {
              orgSlug,
              host,
              componentId: id as string,
            })}
          >
            {value || (id as string)}
          </AppLink>
          <PageHoldChips holds={pageHolds} target={{ type: 'component', id: id as string }} />
          <DocumentPresenceChips people={peopleIn('component', id as string)} />
        </Stack>
      ),
    },
    {
      // Where it is used (AGL-3287): the one list holds both kinds, and each
      // is offered in only one place — pages, or emails.
      field: 'kind',
      headerName: 'Used in',
      width: 110,
      valueGetter: (_value: any, row: any) => Aglyn.reusableComponentKindOf(row),
      renderCell: ({ value }: any) => <ComponentKindChip kind={value} />,
    },
    { field: '$id', headerName: 'ID', type: 'string', minWidth: 150 },
    {
      field: 'description',
      headerName: 'Description',
      flex: 1,
      minWidth: 240,
      type: 'string',
      // Blank reads as a rendering gap; '--' reads as "nothing here",
      // which is what the screens list has always shown.
      valueFormatter: (value: any) => value || '--',
    },
    {
      field: 'updatedAt',
      headerName: 'Updated',
      flex: 1,
      minWidth: 170,
      type: 'date',
      // MUI X v9 passes the value positionally. The old v6 object form
      // (`({ value })`) silently destructures undefined off a Date and every
      // row renders '--', which is what these columns were doing.
      valueGetter: (value: any) => value?.toDate?.() ?? null,
      valueFormatter: (value: any) => value?.toLocaleString?.() || '--',
    },
    {
      field: 'createdAt',
      headerName: 'Created',
      flex: 1,
      minWidth: 170,
      type: 'date',
      // MUI X v9 passes the value positionally. The old v6 object form
      // (`({ value })`) silently destructures undefined off a Date and every
      // row renders '--', which is what these columns were doing.
      valueGetter: (value: any) => value?.toDate?.() ?? null,
      valueFormatter: (value: any) => value?.toLocaleString?.() || '--',
    },
    /*
      ONE quick action, then the overflow (AGL-2501). This list had five inline
      icons — besigner, rename, and three behind MUI's own `showInMenu` — which
      is the arrangement the other three lists each varied in their own way.
      Everything except Preview now lives in the menu.
    */
    listActionsColumn((row: any) => {
      const definition = { ...row, $id: row.$id as string }
      const versionId = definition.versionId as string | undefined
      return (
        <ListRowActions
          label={definition.displayName ?? definition.$id}
          quick={{
            icon: mdiEyeOutline.path,
            label: 'Preview',
            newTab: true,
            // A component with no version has never been opened in the
            // besigner, so there is no snapshot to render. Disabled and
            // saying so, rather than a link to an empty preview.
            ...(versionId
              ? {
                  to: buildRoute(Route.COMPONENT_PREVIEW, {
                    orgSlug,
                    host,
                    componentId: definition.$id,
                    versionId,
                  }),
                }
              : {
                  unavailableReason:
                    'Nothing to preview yet — open it in the besigner once.',
                }),
          }}
          items={[
            {
              key: 'details',
              label: 'View details',
              icon: <MdiIcon path={ICON_VARIANT_SHOW_DETAIL.path} size={0.8} />,
              href: buildRoute(Route.COMPONENT_DETAILS, {
                orgSlug,
                host,
                componentId: definition.$id,
              }),
            },
            {
              key: 'besigner',
              label: 'Edit in besigner',
              icon: <MdiIcon path={mdiVectorSquare.path} size={0.8} />,
              disabled: opening === definition.$id,
              /*
                A LINK only once the component has a version. A component that
                predates the standalone editor has none, and opening it mints
                the first one before it can navigate — that is a write, so it
                stays a handler. Everything else on this list is an address,
                and an address should behave like one.
              */
              ...(versionId
                ? {
                    href: buildRoute(Route.COMPONENT_BESIGNER, {
                      orgSlug,
                      host,
                      componentId: definition.$id,
                      versionId,
                    }),
                  }
                : { onClick: () => void handleOpenInBesigner(definition) }),
            },
            {
              key: 'rename',
              label: 'Rename',
              icon: <MdiIcon path={mdiPencilOutline.path} size={0.8} />,
              onClick: () => openEditor(definition),
            },
            {
              key: 'duplicate',
              label: DUPLICATE_MENU_LABEL,
              icon: <MdiIcon path={mdiContentCopy.path} size={0.8} />,
              onClick: () =>
                duplicate.request('component', {
                  id: definition.$id,
                  name: definition.displayName ?? '',
                }),
            },
            {
              key: 'save-template',
              label: 'Save as template',
              icon: <MdiIcon path={mdiBookmarkOutline.path} size={0.8} />,
              onClick: () =>
                setSaveTemplateFor({
                  kind: 'component',
                  displayName: definition.displayName ?? '',
                  // Unlike screens and layouts, a component definition holds
                  // its own nodes — there is no version doc to fetch. Decoded
                  // for the same reason the screen and layout loaders decode
                  // theirs (AGL-1151): what this returns is posted as the new
                  // template's tree, so an undecoded one saves a template
                  // whose whole content is a byte array.
                  loadNodes: async () => {
                    const nodes = Aglyn.decodeStoredNodes(definition.nodes)
                    // The published properties travel with the published
                    // tree that binds to them (AGL-2932), and an email
                    // block's kind with both (AGL-3287), so the component
                    // made from the template is offered where this one is.
                    return nodes
                      ? {
                          nodes,
                          rootId: definition.rootId,
                          props: definition.props,
                          componentKind:
                            Aglyn.reusableComponentKindOf(definition),
                        }
                      : null
                  },
                }),
            },
            ...(canPublish
              ? [
                  {
                    key: 'publish',
                    label: 'Publish to marketplace',
                    icon: (
                      <MdiIcon path={mdiStorefrontOutline.path} size={0.8} />
                    ),
                    onClick: () =>
                      setPublishTarget({
                        kind: 'component',
                        hostId,
                        orgId: orgId ?? null,
                        artifactId: definition.$id,
                        displayName: definition.displayName ?? '',
                        description: definition.description ?? '',
                      }),
                  },
                ]
              : []),
            {
              key: 'delete',
              label: 'Delete',
              destructive: true,
              icon: <MdiIcon path={mdiTrashCanOutline.path} size={0.8} />,
              onClick: handleDelete(definition),
            },
          ]}
        />
      )
    }),
  ]

  // No card header: the page header already says "Reusable Components",
  // and screens/layouts do not repeat it either (AGL-693).
  // A press while Save is held is kept, and saves once confirmed (AGL-4047).
  const componentHeld = useHeldSave(handleSave, {
    checking: componentsChecking,
    subject: 'component',
    onRefused: (message) => enqueueSnackbar(message, { variant: 'warning', persist: false }),
  })

  return (
    <CardDisplay>
      {duplicate.dialog}
      <ListFilterChips
        fields={COMPONENT_LIST_QUERY.fields}
        headers={COMPONENT_LIST_HEADERS}
        clauses={gridFilter.clauses}
        onChange={gridFilter.setClauses}
        options={COMPONENT_FILTER_OPTIONS}
      />
      <ListQueryNotices
        refused={componentRefusals}
        notices={[...componentList.plan.notices, ...columnSort.notices]}
      />
      <ListTable
        aria-label="Reusable components"
        rowHeight={TABLE_ROW_HEIGHT}
        columns={listFilterGridColumns(
          columns,
          COMPONENT_LIST_QUERY.fields,
          COMPONENT_FILTER_OPTIONS,
          COMPONENT_LIST_HEADERS,
        )}
        // A filtered-to-nothing list says so; the empty state and its way
        // out are for a site that has no components at all.
        {...(componentsNarrowed
          ? {
              noRowsLabel: hasMore
                ? 'No components match on this page — the next one has more'
                : 'No components match these filters',
            }
          : {
              noRowsLabel: 'No reusable components yet',
              noRowsDescription:
                'A reusable component is a block you build once and drop onto any page — a hero, a pricing table, a footer. Create one, or save one from the Besigner.',
              noRowsAction:
                onCreate || onBrowseTemplates || emptyActions ? (
                  <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
                    {emptyActions}
                    {onCreate ? (
                      <Button variant="contained" onClick={onCreate}>
                        {'Create your first component'}
                      </Button>
                    ) : null}
                    {onBrowseTemplates ? (
                      <Button variant="outlined" onClick={onBrowseTemplates}>
                        {'Browse templates'}
                      </Button>
                    ) : null}
                  </Stack>
                ) : null,
            })}
        rows={columnSort.rows}
        columnSort={columnSort}
        // The whole row opens the detail page (AGL-2501); the action cluster
        // stops propagation so a menu click never navigates underneath it.
        onOpen={(id) =>
          router.push(
            buildRoute(Route.COMPONENT_DETAILS, {
              orgSlug,
              host,
              componentId: id,
            }),
          )
        }
        // Screens, layouts and templates all hand the table their load state;
        // this one did not, so the four lists that render the SAME table
        // disagreed about whether a fetch is worth mentioning — components
        // showed an empty table until the rows arrived, which reads as "you
        // have none" rather than "these are on their way" (AGL-2501).
        loading={componentsStatus === 'loading'}
        // Paged by the footer below, so the grid must not also slice.
        hideFooter
        // The panel, the search and the header sorts are the grid's; the
        // QUERY answers them (AGL-3321, AGL-3680), so the grid filters and
        // sorts nothing itself.
        filterMode="server"
        filterModel={gridFilter.filterModel}
        onFilterModelChange={gridFilter.onFilterModelChange}
        quickFilter
      />
      <ListPagination
        page={componentList.page}
        pageSize={componentList.pageSize}
        rowCount={components.length}
        hasMore={hasMore}
        onPageChange={componentList.setPage}
        onPageSizeChange={componentList.setPageSize}
      />
      <Dialog
        open={Boolean(editor)}
        onClose={closeEditor}
        maxWidth="xs"
        fullWidth
      >
        <DialogTitle>{'Edit component'}</DialogTitle>
        <DialogContent
          sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}
        >
          <TextField
            label="Name"
            value={editor?.name ?? ''}
            onChange={(event) => editorForm.edit({ name: event.target.value })}
            size="small"
            autoFocus
            sx={{ mt: 1 }}
          />
          <TextField
            label="Description"
            value={editor?.description ?? ''}
            onChange={(event) =>
              editorForm.edit({ description: event.target.value })
            }
            size="small"
            multiline
            minRows={2}
          />
          <ComponentIconField
            value={editor?.icon}
            onChange={(icon) => editorForm.edit({ icon })}
            helperText="Marks every instance of this component in the besigner"
          />
        </DialogContent>
        <DialogActions>
          {editorForm.dirty && componentsChecking ? (
            <Typography
              variant="body2"
              color="text.secondary"
              role="status"
              sx={{ mr: 'auto', pl: 1 }}
            >
              {seedCheckingText('component')}
            </Typography>
          ) : null}
          <Button onClick={closeEditor}>{'Cancel'}</Button>
          <Button
            variant="contained"
            color="primary"
            disabled={!editor?.name.trim() || componentHeld.saving}
            onClick={componentHeld.press}
          >
            {heldSaveLabel(componentHeld, 'Save')}
          </Button>
        </DialogActions>
      </Dialog>
      <PluginWidgetSlot
        slot={Aglyn.CONSOLE_WIDGET_SLOTS.hostArtifactPublish}
        artifact={publishTarget}
        onClose={() => setPublishTarget(null)}
      />
      <SaveAsTemplateDialog
        hostId={hostId}
        source={saveTemplateFor}
        onClose={() => setSaveTemplateFor(null)}
      />
    </CardDisplay>
  )
}
HostComponentsCard.displayName = 'HostComponentsCard'

export default HostComponentsCard
