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

import { resolveSiteTheme } from '@aglyn/aglyn/app-utils/site-theme'
import type * as Aglyn from '@aglyn/aglyn'
import {
  canvas,
  CANVAS_ROOT_ELEMENT_ID,
  definitionToCanvasTree,
  encodeStoredNodes,
  ScreenLinkContext,
} from '@aglyn/aglyn'
import * as Besigner from '@aglyn/besigner'
import type { JsonEditorProps } from '@aglyn/shared-ui-json-editor'
import {
  BesignerConflictAlertComponent,
  BesignerDraftAlertComponent,
  recoverableRoomSessions,
  publishFailureMessage,
  useAddElementDrawerCallback,
  useBesignerDocument,
  useRenderedCanvasElements,
  withBesignerContext,
  type BesignerSaveBaseline,
  type WorkspaceEditorComponentProps,
  clearServerDraft,
  useClearCanvasCallback,
  useRepairDocumentCallback,
} from '@aglyn/besigner-ui'
import {
  ICON_VARIANT_MODIFY_ADD,
  ICON_VARIANT_MODIFY_SAVE,
} from '@aglyn/shared-data-enums'
import { AppLink, useLoading } from '@aglyn/shared-ui-jsx'
import { LOADING_OVERLAY_ELEMENT } from '@aglyn/shared-ui-jsx/const/prebuilt-components'
import { Timestamp } from '@aglyn/shared-util-timestamp'
import { useSnackbar } from '@aglyn/shared-ui-snackstack'
import {
  getGoogleFontsUrl,
  HostThemeDocumentContext,
} from '@aglyn/shared-ui-theme'
import {
  saveNodesGuarded,
  useComponent,
  useComponentVersion,
  useComponentVersionRef,
  useHostActivityLogger,
  useUser,
} from '@aglyn/tenant-feature-instance'
import { useHost } from '../../../../../../../../../../hooks/use-host'
import useDiscardChangesMenuItem from '@aglyn/shared-ui-jsx/hooks/use-discard-changes-menu-item'
import { Stack, Typography } from '@mui/material'
import ComponentPropsDialog from '../../../../../../../../../../components/component-props-dialog.component'
import PageHoldBanner from '../../../../../../../../../../components/page-holds/page-hold-banner.component'
import revalidateLivePages, {
  describeRevalidateShortfall,
} from '../../../../../../../../../../utils/revalidate-live-pages'
import resolveComponentDefinition, {
  isComponentDefinitionRefusal,
} from '../../../../../../../../../../utils/component-definition-write'
import { Bytes, collection, doc, limit, query } from 'firebase/firestore'
import {
  recordClientPublish,
  updateContentDoc,
} from '@aglyn/tenant-feature-instance/hooks/helpers/content-write-actor'
import { useFirestore } from '@aglyn/tenant-feature-instance'
import { observer } from 'mobx-react-lite'
import dynamic from 'next/dynamic'
import { useParams } from 'next/navigation'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
// Dynamic site-plugin activation (AGL-417): canvas components register
// via the org-gated loader; the page gates the canvas on readiness.
import { withSitePlugins } from '../../../../../../../../../../components/console-plugins-gate.component'
import BesignerFunctionsButton from '../../../../../../../../../../components/besigner-functions-button.component'
import BindingPickerProvider from '../../../../../../../../../../components/binding-picker-provider.component'
import { useBindingTokenLookups } from '../../../../../../../../../../hooks/use-host-binding-docs'
import InteractionsProvider from '../../../../../../../../../../components/interactions-provider.component'
import BesignerMediaPickerProvider from '../../../../../../../../../../components/besigner-media-picker-provider.component'
import BesignerAppBarComponent from '../../../../../../../../../../components/besigner-app-bar.component'
import BesignerDocumentSwitcherComponent from '../../../../../../../../../../components/besigner-document-switcher.component'
import BesignerVersionsComponent, {
  type BesignerVersionsActions,
} from '../../../../../../../../../../components/besigner-versions.component'
import EntityPickerProvider from '../../../../../../../../../../components/entity-picker-provider.component'
import LinkTargetSearchProvider from '../../../../../../../../../../components/link-target-search-provider.component'
import ReusableComponentsProvider from '../../../../../../../../../../components/reusable-components-provider.component'
import AuthenticatedLayout from '../../../../../../../../../../components/layouts/authenticated.layout'
import BesignerWordmark from '../../../../../../../../../../components/layouts/besigner-wordmark.component'
import MainLayout from '../../../../../../../../../../components/layouts/main.layout'
import '../../../../../../../../../../constants/app-setup'
import {
  buildRoute,
  Route,
} from '../../../../../../../../../../constants/route-links'
import useCollectionTemplates from '../../../../../../../../../../hooks/use-collection-templates'
import useOpenPreview from '../../../../../../../../../../hooks/use-open-preview'
import useScreenLinkRoutes, {
  screenLinkLabels,
} from '../../../../../../../../../../hooks/use-screen-link-routes'
import {
  useHostId,
  useHostSubdomain,
} from '../../../../../../../../../../components/host-id-provider'
import { useOrgSlug } from '../../../../../../../../../../hooks/use-org-scope'
import useFirestoreCollection from '../../../../../../../../../../hooks/use-firestore-collection'
import usePluginDrawerRegistration from '@aglyn/tenant-feature-instance/hooks/use-plugin-drawer-registration'
import usePresence from '../../../../../../../../../../hooks/use-presence'
import useCoEditing from '../../../../../../../../../../hooks/use-coediting'
import PresenceAvatars from '../../../../../../../../../../components/presence-avatars.component'
import CollaboratorOverlays from '../../../../../../../../../../components/collaborator-overlays.component'
import useHostRole from '../../../../../../../../../../hooks/use-host-role'
import useComponentEditorSurface from '../../../../../../../../../../hooks/use-component-editor-surface'
import useFormsPublishBlock from '../../../../../../../../../../hooks/use-forms-publish-block'
import { useEditorSession } from '../../../../../../../../../../hooks/use-editor-session'
import { useDeclareDocumentSubject } from '../../../../../../../../../../components/document-subject'

const WorkspaceEditorComponent = dynamic<WorkspaceEditorComponentProps>(
  () =>
    import('@aglyn/besigner-ui').then((mod) => mod.WorkspaceEditorComponent),
  { ssr: false, loading: () => LOADING_OVERLAY_ELEMENT },
)
const ViewportRootComponent = dynamic<WorkspaceEditorComponentProps>(
  () => import('@aglyn/besigner-ui').then((mod) => mod.ViewportRootComponent),
  { ssr: false, loading: () => LOADING_OVERLAY_ELEMENT },
)
const ViewportCanvasComponent = dynamic<WorkspaceEditorComponentProps>(
  () => import('@aglyn/besigner-ui').then((mod) => mod.ViewportCanvasComponent),
  { ssr: false, loading: () => LOADING_OVERLAY_ELEMENT },
)
const JsonEditor = dynamic<JsonEditorProps>(
  () => import('@aglyn/shared-ui-json-editor').then((mod) => mod.JsonEditor),
  { ssr: false, loading: () => LOADING_OVERLAY_ELEMENT },
)

function ComponentBesignerPage(props) {
  const params = useParams<{
    hostId: string
    componentId: string
    versionId: string
  }>()
  const hostId = useHostId()
  const componentId = params?.componentId as string
  const versionId = params?.versionId as string
  const { enqueueSnackbar } = useSnackbar()
  const orgSlug = useOrgSlug()
  const host = useHostSubdomain()
  const { queueLoading } = useLoading()
  const logActivity = useHostActivityLogger(hostId)
  // The `author` host role edits content and may NOT publish it (AGL-2334).
  // Disabled with a reason rather than hidden, so the console says no instead
  // of the rules answering with a bare `permission-denied`.
  const { canPublish, loaded: hostRoleLoaded } = useHostRole(hostId)
  const publishBlock = hostRoleLoaded
    ? 'Your role on this site can edit content but not publish it'
    : 'Checking your access…'
  // Installed plugins as drawer entries and as the element panel's plugin
  // picker (AGL-1030). Registered on the screen editor since AGL-190 but
  // nowhere else, so a plugin could not be placed in a reusable component or a
  // layout at all, and the picker there had no installs to offer.
  usePluginDrawerRegistration(hostId)
  const handleAddElementClick = useAddElementDrawerCallback()
  const listUrl = buildRoute(Route.HOST_COMPONENTS, { orgSlug, host })
  const { doc: hostResult } = useHost({ hostId })
  const { doc: componentResult } = useComponent({ hostId, componentId })
  // Where this component is placed decides how its editor opens (AGL-3287):
  // an email block edits in the email view, with the email plugin's blocks
  // registered, and the canvas waits until both are known.
  const surface = useComponentEditorSurface(
    componentResult?.data,
    componentResult?.status !== 'loading',
  )
  const isEmailBlock = surface.kind === 'email'
  // The browser tab names THIS document, not just its site (AGL-2486).
  // The server put the id in the title; this swaps in the loaded name.
  useDeclareDocumentSubject(componentId, componentResult?.data?.displayName)
  const { data: user } = useUser()
  const publishedVersionId = componentResult?.data?.versionId
  /**
   * Did the last save actually LAND? (AGL-1152)
   *
   * `handleSave` resolves `void` whether it wrote or refused — a size guard, a
   * concurrent edit, or nothing-to-save all return early — and `saveAvailable`
   * is React state that is still stale in the same tick. `onSaved` fires only
   * on a real write, so this is the one signal `Save & publish` can trust
   * before promoting. Promoting after a refused save would push the canvas
   * live without it having been stored.
   */
  const savedLandedRef = useRef(false)
  /**
   * Was the last save REFUSED, as opposed to having nothing to do? (AGL-2877)
   *
   * `savedLandedRef` staying false cannot tell the two apart, and they need
   * opposite handling: nothing-to-save promotes, a refusal must not. Nor can
   * `remoteChanged`, which is React state and still false in this tick for a
   * conflict the save itself discovered — without this, a stale-baseline
   * refusal is followed by writing this canvas onto the definition every page
   * renders.
   */
  const saveRefusedRef = useRef(false)

  /**
   * Has this version been SAVED since it was last promoted? (AGL-1152)
   *
   * `publishedVersionId === versionId` only says the parent was promoted from
   * this version at some point — a later save writes the VERSION document and
   * leaves the PARENT, which is what the tenant actually renders, behind. So
   * the pointer alone cannot answer "is the live site current". This can, for
   * the session that did the saving, which is the author who needs the answer.
   *
   * Starts false: on arrival the parent holds whatever the last publish left,
   * and nothing in this session has moved past it.
   */
  const [savedSincePublish, setSavedSincePublish] = useState(false)
  // Id-based screen links: a component can contain a link, so the canvas needs the routing map to resolve hrefs and the
  // Attributes panel needs screen names for the screen-select field.
  const firestore = useFirestore()
  /**
   * Only the LIVE version has a draft (AGL-1152).
   *
   * A component's test is NOT `publishedVersionId === versionId` alone, for
   * the same reason the save button's is not: that says the parent was
   * promoted from this version once, not that it still matches. A save writes
   * the version and leaves the parent — which is what the tenant renders —
   * behind. `savedSincePublish` is the other half, and both are needed here.
   */
  const editingLiveVersion = Boolean(
    versionId && versionId === publishedVersionId,
  )
  // The versions panel's own actions, for the editor session below.
  const versionsActions = useRef<BesignerVersionsActions>(null)
  // The open component as an editor session (AGL-2906) — see the screen
  // editor: the selection and the live pointer read when asked, and New
  // version's own flow.
  useEditorSession({
    documentKind: 'component',
    documentId: componentId,
    versionId,
    live: editingLiveVersion,
    selectedNodeId: () => Besigner.focus.getLastSelected()?.$id ?? null,
    versionsActions,
  })
  const [draftPending, setDraftPending] = useState(false)
  const { data: screenDocs } = useFirestoreCollection<any>(
    () => query(collection(firestore, 'hosts', hostId, 'screens'), limit(200)),
    [firestore, hostId],
    { idField: '$id' },
  )
  // What the SITE serves, not what publishing wrote (AGL-1998): a picker that
  // offers a path the tenant router 404s hands the author a dead anchor, and
  // it offered nothing at all for a collection's list template.
  const collectionTemplates = useCollectionTemplates(hostId)
  const linkableRoutes = useScreenLinkRoutes({
    templates: collectionTemplates,
    routingMap: hostResult?.data?.screens as Record<string, string> | undefined,
    screens: screenDocs,
  })
  const screenLinks = useMemo(
    () => ({
      screens: linkableRoutes,
      labels: screenLinkLabels(screenDocs, {
        listingTargets: collectionTemplates.listingTargets,
      }),
      suppressNavigation: true,
      // Static canvas: interactions inert, menus/drawers show editor affordance (AGL-830).
      editorInert: true,
    }),
    [linkableRoutes, screenDocs, collectionTemplates.listingTargets],
  )
  const { doc: result, setDoc: updateComponentVersion } = useComponentVersion({
    hostId,
    componentId,
    versionId,
  })
  const componentVersionRef = useComponentVersionRef({
    hostId,
    componentId,
    versionId,
  })
  const {
    data,
    status,
    error,
    hasPendingWrites,
    fromCache: versionFromCache,
  } = result
  const nodes = data?.nodes

  // A page component sets NO view: it edits like screen content. The LAYOUT
  // view is what exposes the LayoutSlot outlet in the element drawer, and a
  // slot inside a reusable component would have nowhere to graft (AGL-680).
  // An email block edits in the EMAIL view (AGL-3287) — see `surface` above.

  // The canvas is a singleton shared by every editing session; without a
  // reset on leave, client-side navigation to a screen or another layout
  // keeps (and could save) this document's nodes.
  useEffect(() => {
    return () => {
      canvas.reset()
      Besigner.focus.clearFocusStatus()
    }
  }, [hostId, componentId, versionId])

  useEffect(() => {
    if (status === 'loading') {
      return queueLoading()
    }
  }, [status])

  // Conditional write (AGL-1301): the transaction re-checks the baseline
  // against what Firestore actually holds, so a save racing another writer's
  // commit aborts server-side instead of clobbering it.
  const saveComponentVersion = useCallback(
    async (
      nextNodes: Record<string, unknown>,
      baseline?: BesignerSaveBaseline,
    ) => {
      await saveNodesGuarded(
        componentVersionRef,
        {
          nodes:
            nextNodes as unknown as Aglyn.AglynHostComponentVersion['nodes'],
        },
        baseline,
      )
    },
    [componentVersionRef],
  )

  // Who else is in this document (AGL-675) and live co-editing (AGL-677) —
  // adopted from the screen editor (AGL-1301).
  const selectedNodeId = Besigner.focus.getLastSelected()?.$id
  const clearMirrorRef = useRef<(() => void) | undefined>(undefined)
  const { elements: canvasElements } = useRenderedCanvasElements()
  const getCanvasRoot = useCallback(
    () => canvasElements.current?.[CANVAS_ROOT_ELEMENT_ID]?.node,
    [canvasElements],
  )
  const presence = usePresence({
    hostId,
    docType: 'component',
    docId: componentId,
    versionId,
    selectedNodeId,
    broadcastCursor: true,
    getCanvasRoot,
  })

  // Canvas lifecycle, first load, concurrent-write detection (AGL-674) and
  // the size-guarded save (AGL-678) are shared by every besigner editor
  // (AGL-746). What stays here is what is actually about a component.
  // Document maintenance (AGL-2554 / AGL-2555). Both sit on Edit beside
  // Raw JSON, which is the escape hatch they exist to make unnecessary:
  // an unrenderable node cannot be selected, so neither Delete Element nor
  // Add Element can reach one.
  const clearCanvas = useClearCanvasCallback('component')
  const repairDocument = useRepairDocumentCallback('component')
  const {
    discardChanges,
    canDiscard,
    saveAvailable,
    remoteChanged,
    draft,
    handleSave,
    saveWorkingDraft,
    workingDraftSaved,
    refuseOverUnopenedDraft,
    saveBlockedReason,
    markOwnWrite,
    jsonOpen,
    openJsonEditor,
    closeJsonEditor,
    handleJsonSave,
    hasError,
    notFound,
    awaitingServer,
  } = useBesignerDocument({
    nodes,
    // Every save converts a typed `{{name}}` to its id token (AGL-3481).
    bindingLookups: useBindingTokenLookups(hostId),
    updatedAt: (data as { updatedAt?: unknown } | undefined)?.updatedAt,
    pendingWrites: hasPendingWrites,
    // A cached empty answer is not "not found" until the server agrees (AGL-4002).
    fromCache: versionFromCache,
    status,
    error,
    save: saveComponentVersion,
    noun: 'component',
    // Undefined for a page component; EMAIL for an email block, so the
    // drawer offers what an email's does (AGL-3287).
    viewType: surface.viewType,
    documentKey: `${hostId}:${componentId}:${versionId}`,
    draft: {
      scope: hostId,
      kind: 'component',
      docId: componentId,
      versionId,
    },
    // The SHARED working draft, live version only.
    firestore: editingLiveVersion ? firestore : undefined,
    // The crash-recovery prompt is withheld while anyone else is in this
    // room (AGL-2486): the mirror already has the unsaved work, so there is
    // nothing to recover and both of its buttons could only take something
    // away. Presence, not the mirror alone, because a colleague who has the
    // document open but has not typed since we joined publishes nothing.
    roomSessions: recoverableRoomSessions(
      presence.status,
      presence.entries.length,
    ),
    notify: enqueueSnackbar,
    // Tell the author what happens next — and for a component that is
    // "publish", never "wait" (AGL-2486). This message used to promise that
    // editing the LIVE version had already started refreshing live pages,
    // which is not something a save can do: `getComponents` renders the
    // PARENT doc and a save writes the version doc. The author's whole
    // question after saving is "why has my change not appeared", and the
    // honest answer is the one action that makes it appear. Unconditional
    // because it is true of every component save, on the published version
    // or a draft one.
    // Suppressed on the live version: `handleSaveToSites` owns the message
    // there, and it can only be written once the promote has resolved —
    // "saved" followed by "published" is two toasts for one action. An email
    // block's names the emails it updates, never pages (AGL-3287).
    savedMessage:
      publishedVersionId === versionId
        ? undefined
        : isEmailBlock
          ? 'Block saved to this version. Publish it to update the emails that use it.'
          : 'Component saved to this version. Publish it to update the live pages.',
    queueLoading,
    // The refusal half of `onSaved`: together they let `handleSaveAndPublish`
    // tell a document that needs no save from one that could not be saved.
    onSaveRefused: () => {
      saveRefusedRef.current = true
    },
    // A definition's root is the promoted node, not the canvas root, so it
    // has to be wrapped or the canvas has no root and renders nothing
    // (AGL-680).
    toCanvasNodes: (storedNodes) =>
      definitionToCanvasTree({
        rootId: data?.rootId,
        nodes: storedNodes as Record<string, unknown>,
      }) as Aglyn.ProcessableNodes,
    onSaved: () => {
      // Records that the write LANDED (AGL-1152). `handleSave` resolves
      // `void` whether it wrote or refused — a size guard, a concurrent edit,
      // or nothing to save all return early — and `saveAvailable` is React
      // state that is still stale in the same tick. Promoting after a refused
      // save would push the canvas live without it having been stored, which
      // is the one outcome worse than not promoting at all.
      savedLandedRef.current = true
      // The version moved; the parent did not. Until a publish the live site
      // is behind, and the button should say so rather than "Up to date".
      setSavedSincePublish(true)
      // A save makes Firestore authoritative again, so the live mirror of
      // unsaved work has to go — otherwise the next person to join replays
      // edits that are already in the document (AGL-677).
      clearMirrorRef.current?.()
      // NO REVALIDATION HERE, DELIBERATELY (AGL-2486).
      //
      // This used to drop the cached HTML of every screen using the component
      // whenever the PUBLISHED version was saved, on the reasoning that a
      // save on the live version edits what live screens render. That is true
      // of a SCREEN — the tenant reads `screens/{id}/versions/{versionId}` —
      // and false of a component: `getComponents` reads the parent doc
      // `components/{id}`, and a save writes the version doc. So the drop was
      // real, correctly scoped and completely pointless: every dependent page
      // regenerated from a parent document the save had not touched, byte for
      // byte what it served before. What the author saw was their edit not
      // appearing, ten minutes later, with the editor claiming live pages
      // were refreshing.
      //
      // Its cost was not nothing. Firing it meant a full-site node-tree scan
      // (up to `SCAN_LIMIT` screens + layouts + components, WITH version
      // bodies) plus a cache drop per dependent path, on every save of a live
      // component — the most frequent event in the editor. The fan-out now
      // rides `handleSaveAndPublish` instead: once per deliberate publish, on the
      // one write that actually moves the bytes.
      return logActivity('Saved the component', {
        type: 'component',
        id: componentId,
        name: componentResult?.data?.displayName,
      })
    },
  })

  // Live co-editing (AGL-677). Rides the presence session's authenticated
  // RTDB app rather than brokering a second token.
  const coediting = useCoEditing({
    session: presence.session,
    docType: 'component',
    docId: componentId,
    versionId,
    storedStamp: (data as { updatedAt?: unknown } | undefined)?.updatedAt,
    loaded: canvas.didSetInitial,
  })
  clearMirrorRef.current = coediting.clearMirror

  /**
   * Publish (AGL-679): copy this version's tree onto the component doc.
   *
   * The parent doc IS the published copy — `getComponents` reads it for
   * every component in a single query on each tenant render, which is why
   * nodes were never moved into version docs. So publishing is a copy, and
   * until it happens the live site keeps rendering the previous tree.
   */
  const [publishing, setPublishing] = useState(false)
  // Declared props (AGL-1247) are document metadata, not canvas nodes, so
  // they save straight to the version doc rather than riding the node save.
  const [propsDialogOpen, setPropsDialogOpen] = useState(false)
  const declaredProps = (
    data as { props?: Aglyn.ReusableComponentProp[] } | undefined
  )?.props
  const handleSaveDeclaredProps = useCallback(
    async (nextProps: Aglyn.ReusableComponentProp[]) => {
      const save = updateComponentVersion as unknown as (
        value: Partial<Aglyn.AglynHostComponentVersion>,
        options?: Parameters<typeof updateComponentVersion>[1],
      ) => Promise<void>
      // This bumps the version doc's `updatedAt` just like a node save, so
      // the conflict guard has to be told it was us — otherwise declaring a
      // property accuses the author of being a second editor and pauses
      // saving until they reload (AGL-674).
      markOwnWrite()
      await save({ props: nextProps }, { merge: true })
      enqueueSnackbar(
        isEmailBlock
          ? 'Properties saved. Publish to make them available in your emails.'
          : 'Properties saved. Publish to make them available on live pages.',
        { variant: 'success', persist: false },
      )
    },
    [updateComponentVersion, markOwnWrite, enqueueSnackbar, isEmailBlock],
  )
  /**
   * Promote the canvas onto the parent document — the thing the tenant renders.
   *
   * SPLIT FROM ITS GUARD (AGL-1152) so a save can reuse it. The guard below
   * refuses while `saveAvailable`, which is right for a deliberate Publish and
   * wrong for the save that has just finished: `saveAvailable` is React state
   * and is still true in the same tick, so a save chaining into the guarded
   * function would always refuse itself.
   */
  const { refuse: refuseFormsOff } = useFormsPublishBlock()
  const promoteToSites = useCallback(async () => {
    // A component carrying a form does not go live on a site that switched
    // Forms off (AGL-3029): every page placing it would draw an empty space.
    if (refuseFormsOff(canvas.toJSON().nodes)) return
    setPublishing(true)
    try {
      // The same resolution the Versions dialog's Publish runs (AGL-2878):
      // the synthetic canvas root unwrapped, because the tenant grafts from
      // `rootId` and a published wrapper would put an always-empty container
      // inside every instance (AGL-680). Declared props publish with the tree
      // (AGL-1247), for the same reason `rootId` does: the tenant reads the
      // parent doc, so props left behind on the version would graft every
      // `{{prop.*}}` token unresolved on the live site.
      const definition = resolveComponentDefinition({
        nodes: canvas.toJSON().nodes,
        rootId: componentResult?.data?.rootId,
        props: (data as { props?: Aglyn.ReusableComponentProp[] })?.props,
      })
      if (isComponentDefinitionRefusal(definition)) {
        return enqueueSnackbar(definition.refusal, {
          variant: 'warning',
          allowDuplicate: true,
        })
      }
      await updateContentDoc(
        doc(firestore, 'hosts', hostId, 'components', componentId),
        {
          // Compressed at rest (AGL-1151), like the version this promotes
          // from. A definition is grafted into every page that places it, so
          // it is copied far more often than it is written — and it was the
          // one document in the family still stored as a plain map, at about
          // 1.4x the bytes against the same 1 MiB ceiling.
          nodes: Bytes.fromUint8Array(encodeStoredNodes(definition.nodes)!),
          ...(definition.rootId ? { rootId: definition.rootId } : {}),
          props: definition.props,
          versionId,
          updatedAt: Timestamp.now(),
        },
      )
      await recordClientPublish({
        parent: doc(firestore, 'hosts', hostId, 'components', componentId),
        version: doc(firestore, 'hosts', hostId, 'components', componentId, 'versions', versionId),
      })
      setSavedSincePublish(false)
      enqueueSnackbar(
        isEmailBlock
          ? // No page places an email block; the emails that do use the
            // published version from their next send (AGL-3287).
            'Published. Every email using this block sends the new version ' +
              'from now on — you do not need to change them.'
          : 'Published. Every page using this component is refreshing now — ' +
              'you do not need to republish them.',
        { variant: 'success', persist: false },
      )
      // THIS is the write that changes what a visitor sees, so this is where
      // the cache drop belongs (AGL-2486). The comment that stood here said
      // there was no on-demand revalidation hook and propagation was a cache
      // window; AGL-1161 built that hook, and every caller wired it up except
      // this one — the component editor's own Publish button. So the path
      // that moved the bytes waited out the full window while the path that
      // moved nothing dropped caches on every save.
      //
      // BOUNDED AND OUT OF BAND. Not awaited, and fired AFTER the snackbar:
      // the publish has already succeeded, a cache hint that fails must never
      // make it look failed, and the 60s window is still underneath as the
      // backstop. The console route caps its dependent scan and the tenant
      // caps the paths it will take, so a component on 500 screens costs one
      // bounded scan and one capped request — never 500 round trips, and
      // never inside the write. `describeRevalidateShortfall` is what says so
      // out loud when either cap bites, instead of reporting an unqualified
      // success over pages that did not change (AGL-1239).
      void revalidateLivePages({ user, hostId, componentId }).then((result) => {
        const shortfall = describeRevalidateShortfall(result)
        if (shortfall) {
          enqueueSnackbar(shortfall, { variant: 'warning', persist: false })
        }
      })
    } catch (error) {
      // A publish that throws must never read like a success (AGL-1334).
      // `persist` because this is the one action that moves work onto live
      // pages: an auto-dismissed toast is how an author walks away believing
      // the component shipped while every instance renders the old markup.
      enqueueSnackbar(publishFailureMessage(error), {
        variant: 'error',
        allowDuplicate: true,
        persist: true,
      })
    } finally {
      setPublishing(false)
    }
  }, [
    firestore,
    hostId,
    componentId,
    versionId,
    componentResult?.data?.rootId,
    data,
    enqueueSnackbar,
    isEmailBlock,
    refuseFormsOff,
    // The revalidate route authenticates with the caller's ID token, so the
    // signed-in user is a real input to publishing now (AGL-2486).
    user,
  ])

  /**
   * SAVE, THEN MAKE IT LIVE — one action (AGL-1152).
   *
   * The editor's Save writes the VERSION document, and the tenant renders the
   * PARENT: `getComponents` reads every component's tree in one query rather
   * than a version subdoc per component, which is what keeps composing a page
   * to a single read. So a component save has never changed the live site, and
   * an author who saved and watched nothing happen had done nothing wrong.
   *
   * That asymmetry is real and worth keeping — it is a read optimisation on
   * the hottest path — so the fix is to maintain the parent copy from the
   * WRITE side rather than to make every render pay for it.
   *
   * Promotes ONLY if the save actually landed. `handleSave` resolves `void`
   * either way, so `savedLandedRef` is the signal; pushing the canvas live
   * after a refused save is the one outcome worse than not pushing at all.
   */
  /**
   * Saves the working draft rather than the component the sites are serving.
   * A component republish pushes into every page that uses it, so the gap
   * between "saved" and "published" is widest here — which is exactly the gap
   * a draft is for.
   */
  const handleSaveDraft = useCallback(async () => {
    // A saved draft on offer is replaced by the next draft save (AGL-2874).
    if (refuseOverUnopenedDraft('save')) return
    const wrote = await saveWorkingDraft({
      uid: user?.uid,
      email: user?.email,
    })
    if (wrote === 'failed') {
      enqueueSnackbar('Could not save the draft — your work is still here.', {
        variant: 'error',
        persist: false,
      })
      return
    }
    // Nothing new to store, and saying so is the point (AGL-1483). The
    // control stays clickable on purpose — a disabled Save is a dead control
    // the one time it matters (AGL-1262) — so the answer has to come from
    // the click, and "Draft saved" four times over an untouched document is
    // how a reader stops believing the message.
    if (wrote === 'unchanged') {
      enqueueSnackbar('Already saved — nothing new to save.', {
        variant: 'info',
        persist: false,
      })
      return
    }
    clearMirrorRef.current?.()
    setDraftPending(true)
    enqueueSnackbar('Draft saved — the live sites are unchanged.', {
      variant: 'success',
      persist: false,
    })
  }, [refuseOverUnopenedDraft, saveWorkingDraft, user, enqueueSnackbar])

  /**
   * SAVE DRAFT — one action, wherever it is reached from (AGL-2868).
   *
   * The toolbar and File ▸ Save draft both call this. On the version the
   * sites are serving it writes the shared working draft; on any other
   * version it writes that version, which is already somewhere to work
   * without touching the live sites. Two controls under one name must never
   * write two different documents — whichever one an author checks afterwards
   * has to be the one the other control wrote.
   */
  const saveDraft = editingLiveVersion ? handleSaveDraft : handleSave

  /**
   * Do the live sites already match this version?
   *
   * A component is live only once its tree has been promoted onto the PARENT
   * document — the pointer alone is not enough, which is the asymmetry with
   * screens. An unpublished draft makes the sites out of date just as surely
   * as an unpromoted save does.
   *
   * Hoisted out of the button's props (AGL-1483) because the HANDLER needs
   * the same answer: it is the difference between "nothing to publish" and
   * "saved, but the live site is still behind".
   */
  const livePublished =
    publishedVersionId === versionId &&
    !savedSincePublish &&
    !draftPending &&
    !draft.available

  const handleSaveAndPublish = useCallback(async () => {
    if (publishing) return
    // Publishing a canvas that never took in the saved draft on offer would
    // push the stored tree live and then clear the draft as published
    // (AGL-2874).
    if (refuseOverUnopenedDraft('publish')) return
    savedLandedRef.current = false
    saveRefusedRef.current = false
    await handleSave()
    // A REFUSED save stops here, before anything is promoted, revalidated or
    // cleared (AGL-2877). The refusal has already said why.
    if (saveRefusedRef.current) return
    /**
     * A save that did not write is not a reason to stop (AGL-1483).
     *
     * It used to be: the guard returned unless the write landed, so a version
     * that was already saved but not yet promoted could not be published at
     * all — the button said Publish and silently did nothing, which is the
     * state the split label exists to name.
     *
     * Two different "did not write" cases, and only one of them should stop
     * here. A REFUSAL — a size guard, a concurrent edit — has already told
     * the author why, and promoting past it would push a canvas the document
     * does not hold. NOTHING TO SAVE is not a refusal: the document already
     * has the tree, so the promote is exactly the step that is left.
     * `livePublished` is what tells them apart, and it is also what makes a
     * second click on an up-to-date document say so instead of republishing.
     */
    if (!savedLandedRef.current) {
      if (livePublished) {
        /*
          Nothing to promote, but that is not the same as nothing to do
          (AGL-2540).

          `livePublished` is a fact about the POINTER. "The live sites match"
          is a claim about the CACHE, and this path used to make it without
          checking. The two come apart whenever the version document's content
          moved while the pointer stood still — a direct Firestore write, an
          import, or an earlier publish whose revalidate the tenant refused.

          `promoteToSites` is what normally carries this call; on this branch
          there is no promotion to carry it, so it is made directly. Best
          effort, exactly as it is there.
        */
        void revalidateLivePages({ user, hostId, componentId }).then(
          (result) => {
            const shortfall = describeRevalidateShortfall(result)
            if (shortfall) {
              enqueueSnackbar(shortfall, { variant: 'warning', persist: false })
            }
          },
        )
        return enqueueSnackbar(
          'Already published — refreshing the live sites to match.',
          { variant: 'info', persist: false },
        )
      }
      if (remoteChanged) return
    }
    await promoteToSites()
    // Only a draft this canvas took in is published by this; one withheld
    // from a shared room and never opened is still somebody's unpublished
    // work (AGL-2874).
    if (!draft.sharedDraftUnopened) {
      void clearServerDraft(firestore, {
        scope: hostId,
        kind: 'component',
        docId: componentId,
        versionId,
      })
    }
    setDraftPending(false)
  }, [
    publishing,
    refuseOverUnopenedDraft,
    handleSave,
    promoteToSites,
    livePublished,
    remoteChanged,
    enqueueSnackbar,
    firestore,
    draft.sharedDraftUnopened,
    user,
    hostId,
    componentId,
    versionId,
  ])

  // The site's theme with this site's overrides resolved over it
  // (AGL-1021). The editor must render exactly what the tenant will.
  const hostTheme = useMemo(
    () => resolveSiteTheme(hostResult?.data),
    [hostResult?.data],
  )

  // Draft preview (AGL-1203): a reusable component renders on its own, so the
  // canvas snapshot is the whole story — no layout chain to compose.
  const handlePreview = useOpenPreview({
    ids: hostId
      ? {
          hostId,
          kind: 'component',
          docId: componentId,
          versionId,
        }
      : null,
    href: buildRoute(Route.COMPONENT_PREVIEW, {
      orgSlug,
      host,
      componentId,
      versionId,
    }),
    hostTheme,
  })
  const hostFontsHref = useMemo(
    () => getGoogleFontsUrl(hostTheme?.fonts),
    [hostTheme?.fonts],
  )

  useEffect(() => {
    if (hasError) {
      enqueueSnackbar(`Error: ${error?.message}`, {
        variant: 'error',
        allowDuplicate: true,
      })
    } else if (notFound) {
      enqueueSnackbar('404: Layout not found', {
        variant: 'error',
        allowDuplicate: true,
      })
    }
  }, [enqueueSnackbar, hasError, error, notFound])

  // File ▸ Discard changes… (AGL-3723): back to the stored document, drafts dropped.
  const discardMenuItem = useDiscardChangesMenuItem({
    noun: 'component',
    live: editingLiveVersion,
    canDiscard: canDiscard || draftPending,
    discardChanges,
    onDiscarded: useCallback(() => {
      clearMirrorRef.current?.()
      setDraftPending(false)
    }, []),
  })

  return (
    <HostThemeDocumentContext.Provider value={hostTheme}>
      <ScreenLinkContext.Provider value={screenLinks}>
        {/* Entries as link targets (AGL-3119): the link pickers below search
            this host's collections as the author types, rather than reading
            every entry into a dropdown. */}
        <LinkTargetSearchProvider
          hostId={hostId}
          collections={collectionTemplates.listingTargets}
        >
        <EntityPickerProvider hostId={hostId}>
          <ReusableComponentsProvider hostId={hostId}>
            <BindingPickerProvider hostId={hostId}>
              {/* An email runs no script (AGL-587), so an email block has no
                  interactions to offer — as in an email's own editor. */}
              <InteractionsProvider hostId={hostId} disabled={isEmailBlock}>
                <BesignerMediaPickerProvider hostId={hostId}>
                  {hostFontsHref ? (
                    <>
                      <link
                        key="host-fonts-preconnect"
                        rel="preconnect"
                        href="https://fonts.gstatic.com"
                        crossOrigin="anonymous"
                      />
                      <link
                        key="host-fonts"
                        rel="stylesheet"
                        href={hostFontsHref}
                      />
                    </>
                  ) : null}
                  <MainLayout
                    enableAppBarElevation
                    besigner
                    wordmark={<BesignerWordmark />}
                    centerPrefix={
                      <BesignerDocumentSwitcherComponent
                        hostId={hostId}
                        current={{ kind: 'component', id: componentId }}
                      />
                    }
                    actionsPrefix={
                      <>
                        <BesignerFunctionsButton hostId={hostId} />
                        <BesignerVersionsComponent
                          hostId={hostId}
                          parent={{ kind: 'component', id: componentId }}
                          versionId={versionId}
                          publishedVersionId={publishedVersionId}
                          actionsRef={versionsActions}
                        />
                      </>
                    }
                    backButton={
                      {
                        component: AppLink,
                        componentVariant: 'naked',
                        href: listUrl,
                      } as any
                    }
                    centerNavigationItems={[
                      {
                        id: 'center-nav-file',
                        children: 'File',
                        items: [
                          {
                            // Named for the action, never for the canvas's
                            // state: an entry reading "Up to Date" is not one
                            // anybody recognizes as the way to save. A click
                            // with nothing to store still answers.
                            id: 'center-nav-file-save',
                            icon: { path: ICON_VARIANT_MODIFY_SAVE.path },
                            children: 'Save draft',
                            onClick: saveDraft,
                          },
                          {
                            /*
                  `Publish again` IS GONE (AGL-1152). It was the second half of
                  an action that reads as one, it sat in a menu an author had to
                  go looking for, and on the live version its name described
                  doing something twice for a change that had never gone out
                  once. `Save & publish` replaces it AND `Publish to sites`:
                  saving a draft version and promoting it are the same two
                  writes in the same order, whichever version you are on.
                */
                            id: 'center-nav-file-save-publish',
                            disabled: publishing || !canPublish,
                            children: 'Save & publish',
                            // A disabled menu item with no reason reads as a bug. The
                            // secondary line says which of the reasons it is.
                            ...(canPublish
                              ? {}
                              : {
                                  ListItemTextProps: {
                                    secondary: publishBlock,
                                  },
                                }),
                            onClick: handleSaveAndPublish,
                          },
                          {
                            // Declared props (AGL-1247): what this component lets each
                            // page vary. Sits with Save/Publish because it is part of
                            // the component's contract, not of the selected element.
                            id: 'center-nav-file-properties',
                            children: 'Properties…',
                            onClick: () => setPropsDialogOpen(true),
                            ListItemTextProps: { inset: true },
                          },
                          discardMenuItem,
                          {
                            id: 'center-nav-file-close',
                            children: 'Close',
                            href: listUrl,
                            component: AppLink,
                            componentVariant: 'naked',
                            ListItemTextProps: { inset: true },
                          },
                        ],
                      },
                      {
                        id: 'center-nav-edit',
                        children: 'Edit',
                        items: [
                          {
                            id: 'center-nav-edit-undo',
                            children: 'Undo',
                            onClick: () => canvas.undo(),
                            disabled: !canvas.canUndo,
                            ListItemTextProps: { inset: true },
                          },
                          {
                            id: 'center-nav-edit-redo',
                            children: 'Redo',
                            onClick: () => canvas.redo(),
                            disabled: !canvas.canRedo,
                            ListItemTextProps: { inset: true },
                          },
                          {
                            type: 'divider',
                          },
                          {
                            id: 'center-nav-edit-rawjson',
                            children: 'Raw JSON',
                            onClick: () => openJsonEditor(),
                            ListItemTextProps: { inset: true },
                          },
                          {
                            type: 'divider',
                          },
                          {
                            id: 'center-nav-edit-repair',
                            children: 'Repair component',
                            onClick: () => repairDocument(),
                            ListItemTextProps: { inset: true },
                          },
                          {
                            id: 'center-nav-edit-clear',
                            children: 'Clear canvas',
                            onClick: () => clearCanvas(),
                            ListItemTextProps: { inset: true },
                          },
                        ],
                      },
                      {
                        id: 'center-nav-insert',
                        children: 'Insert',
                        items: [
                          {
                            id: 'center-nav-insert-element',
                            icon: {
                              path: ICON_VARIANT_MODIFY_ADD.path,
                            },
                            children: 'New Element',
                            // Capture the current selection as the insert target when
                            // the picker opens. Passing the callback directly handed the
                            // menu click event in as `parent`, which both detached the
                            // created node from the tree and broke placement-constraint
                            // validation (AGL-537).
                            onClick: () =>
                              handleAddElementClick(
                                Besigner.focus.getLastSelected(),
                              ),
                          },
                        ],
                      },
                    ]}
                  >
                    {/* `hasError`, not the raw `error` — see the screens besigner
            (AGL-1066). */}
                    {hasError || notFound ? (
                      <Stack
                        sx={{
                          alignItems: 'center',
                          justifyContent: 'center',
                        }}
                      >
                        <Typography>{'Not found'}</Typography>
                      </Stack>
                    ) : status === 'loading' || awaitingServer || !surface.ready ? (
                      // The canvas waits for the component's kind too
                      // (AGL-3287): an email block drawn before the email
                      // blocks registered would be a tree of unknown elements.
                      LOADING_OVERLAY_ELEMENT
                    ) : (
                      <>
                        <CollaboratorOverlays entries={presence.entries} />
                        <BesignerAppBarComponent
                          onPreview={handlePreview}
                          detailsUrl={listUrl}
                          presence={<PresenceAvatars presence={presence} />}
                          onSave={saveDraft}
                          onSaveAndPublish={handleSaveAndPublish}
                          // A component is live only once its tree has been promoted onto
                          // the PARENT document — the pointer alone is not enough, which
                          // is the asymmetry with screens this whole change is about.
                          livePublished={livePublished}
                          publishBlockedReason={
                            canPublish ? undefined : publishBlock
                          }
                          saveBlockedReason={saveBlockedReason}
                          saveAvailable={saveAvailable}
                          // Save draft writes the draft document, not
                          // this version, so the canvas never reads
                          // clean while a draft is waiting — this is
                          // what still lets the button say Publish
                          // (AGL-3271).
                          draftSaved={workingDraftSaved}
                          // An email block updates emails, not the live site.
                          publishTarget={isEmailBlock ? 'email' : 'site'}
                        />
                        <BesignerDraftAlertComponent
                          draft={draft}
                          noun="component"
                          remoteChanged={remoteChanged}
                        />
                        {/* Shown as soon as their save lands, not on Save — finding out
                after twenty more minutes of editing is the bad version of
                this (AGL-674). */}
                        {remoteChanged && !draft.available ? (
                          <BesignerConflictAlertComponent noun="component" />
                        ) : null}
                        {/* A page that renders this component is held or flagged
                            (AGL-3374): the content to fix may be here. */}
                        <PageHoldBanner
                          hostId={hostId}
                          target={{ type: 'component', id: componentId }}
                          sx={{ position: 'relative', zIndex: 'appBar' }}
                        />
                        <WorkspaceEditorComponent>
                          <ViewportRootComponent>
                            <ViewportCanvasComponent />
                          </ViewportRootComponent>
                        </WorkspaceEditorComponent>
                      </>
                    )}
                  </MainLayout>
                  {Boolean(canvas.rootNode && jsonOpen) && (
                    <JsonEditor
                      open={Boolean(canvas.rootNode && jsonOpen)}
                      onClose={closeJsonEditor}
                      onSave={handleJsonSave}
                      defaultValue={canvas.nestedNodes as any}
                    />
                  )}
                  <ComponentPropsDialog
                    open={propsDialogOpen}
                    value={declaredProps}
                    onClose={() => setPropsDialogOpen(false)}
                    onSave={handleSaveDeclaredProps}
                    emailBlock={isEmailBlock}
                  />
                </BesignerMediaPickerProvider>
              </InteractionsProvider>
            </BindingPickerProvider>
          </ReusableComponentsProvider>
        </EntityPickerProvider>
        </LinkTargetSearchProvider>
      </ScreenLinkContext.Provider>
    </HostThemeDocumentContext.Provider>
  )
}

ComponentBesignerPage.displayName = 'Page:LayoutBesigner'

export default withSitePlugins(
  withBesignerContext(observer(ComponentBesignerPage)),
)
