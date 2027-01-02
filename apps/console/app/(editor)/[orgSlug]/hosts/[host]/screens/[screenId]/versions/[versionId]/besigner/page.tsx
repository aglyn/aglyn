/**
 * @license
 * Copyright 2024 Aglyn LLC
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
  isFirstPublishedRoute,
  trackEvent,
} from '@aglyn/aglyn/app-utils/analytics-events'
import { resolveSiteTheme } from '@aglyn/aglyn/app-utils/site-theme'
import {
  SCREEN_SEO_TEXT_FIELDS,
  screenSeoStageKey,
  type ScreenSeoTextField,
} from '@aglyn/aglyn/app-utils/screen-seo-fields'
import type * as Aglyn from '@aglyn/aglyn'
import {
  buildScreenRouteEntries,
  canvas,
  CANVAS_ROOT_ELEMENT_ID,
  composeLayoutChainWithProps,
  composeScreenRoutePath,
  decodeStoredNodes,
  extractLayoutStyleOverrides,
  blockingRouteOwner,
  HostViewType,
  injectLayoutStyleOverrides,
  isScreenGroup,
  layoutPropValuesFor,
  liveScreenDescendants,
  MAX_LAYOUT_CHAIN_DEPTH,
  normalizeScreenSlug,
  ownScreenSlugFromRoutePath,
  reservedScreenRouteMessage,
  replaceUnderMerge,
  reservedScreenRouteSegment,
  screenClaimsToBeAPage,
  SCREEN_SLUG_PATH_SEPARATOR_MESSAGE,
  ScreenLinkContext,
  screenRoutePathToUrl,
  screenSlugHasPathSeparator,
  toScreenRouteNode,
  wouldCreateScreenCycle,
} from '@aglyn/aglyn'
import * as Besigner from '@aglyn/besigner'
import type { JsonEditorProps } from '@aglyn/shared-ui-json-editor'
import {
  BesignerInspectorExtrasContext,
  type BesignerInspected,
  besignerDocsUrl,
  BesignerConflictAlertComponent,
  BesignerDraftAlertComponent,
  describeComponentPropagation,
  recoverableRoomSessions,
  LayoutChromeContext,
  LayoutStylePickerButton,
  layoutStyleSelection,
  PropertiesDialogComponent,
  useCanvasLayoutStyleOverrides,
  useAddElementDrawerCallback,
  useBesignerDocument,
  useBesignerOpenDraftParam,
  useComponentPropagationNotice,
  useRenderedCanvasElements,
  useLayoutChromeCanvas,
  withBesignerContext,
  type BesignerSaveBaseline,
  type ComponentPropagationChange,
  type WorkspaceEditorComponentProps,
  clearServerDraft,
  useClearCanvasCallback,
  useRepairDocumentCallback,
} from '@aglyn/besigner-ui'
// Import '@aglyn/foundation-feature-singleton'
import {
  HAS_BROWSER,
  ICON_VARIANT_APP_SETTINGS,
  ICON_VARIANT_MODIFY_ADD,
  ICON_VARIANT_MODIFY_SAVE,
  ICON_VARIANT_SYMBOL_CONFIRMED,
} from '@aglyn/shared-data-enums'
import { AppLink, HelpTip, useLoading } from '@aglyn/shared-ui-jsx'
import { LOADING_OVERLAY_ELEMENT } from '@aglyn/shared-ui-jsx/const/prebuilt-components'
import { useSnackbar } from '@aglyn/shared-ui-snackstack'
import { Timestamp } from '@aglyn/shared-util-timestamp'
import {
  getGoogleFontsUrl,
  HostThemeDocumentContext,
} from '@aglyn/shared-ui-theme'
import {
  saveNodesGuarded,
  useHostActivityLogger,
  useLayout,
  useLayoutVersion,
  useScreen,
  useScreenVersion,
  useScreenVersionRef,
  writeGuardedBySeed,
  useUser,
} from '@aglyn/tenant-feature-instance'
import { recordClientPublish } from '@aglyn/tenant-feature-instance/hooks/helpers/content-write-actor'
import {
  isSeedChecking,
  seedCheckingText,
} from '@aglyn/tenant-feature-instance/hooks/use-seed-edits'
import { useHost } from '../../../../../../../../../../hooks/use-host'
import { teamOnlyLivePageClick } from '../../../../../../../../../../utils/open-live-page'
import useDiscardChangesMenuItem from '@aglyn/shared-ui-jsx/hooks/use-discard-changes-menu-item'
import {
  Alert,
  Button,
  MenuItem,
  Stack,
  TextField,
  Tooltip,
  Typography,
  useMediaQuery,
  useTheme,
} from '@mui/material'
import {
  collection,
  deleteField,
  doc,
  getDoc,
  limit,
  query,
} from 'firebase/firestore'
import { useFirestore } from '@aglyn/tenant-feature-instance'
import { observer } from 'mobx-react-lite'
import dynamic from 'next/dynamic'
import { useParams } from 'next/navigation'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
// Dynamic site-plugin activation (AGL-417): canvas components register
// via the org-gated loader; the page gates the canvas on readiness.
import { withSitePlugins } from '../../../../../../../../../../components/console-plugins-gate.component'
import PageHoldBanner from '../../../../../../../../../../components/page-holds/page-hold-banner.component'
import BesignerFunctionsButton from '../../../../../../../../../../components/besigner-functions-button.component'
import PluginWidgetSlot from '../../../../../../../../../../components/plugin-widget-slot.component'
import BesignerPageRecordProvider from '../../../../../../../../../../components/besigner-page-record-provider.component'
import BindingPickerProvider from '../../../../../../../../../../components/binding-picker-provider.component'
import { useBindingTokenLookups } from '../../../../../../../../../../hooks/use-host-binding-docs'
import InteractionsProvider from '../../../../../../../../../../components/interactions-provider.component'
import usePluginDrawerRegistration from '@aglyn/tenant-feature-instance/hooks/use-plugin-drawer-registration'
import BesignerMediaPickerProvider from '../../../../../../../../../../components/besigner-media-picker-provider.component'
import ScreenSeoDraftFields, {
  createScreenSeoDraftStore,
  screenSeoDraftEdits,
} from '../../../../../../../../../../components/screen-seo-draft-fields.component'
import ScreenLayoutProperties, {
  useLayoutChainProperties,
} from '../../../../../../../../../../components/screen-layout-properties.component'
import BesignerAppBarComponent from '../../../../../../../../../../components/besigner-app-bar.component'
import BesignerDocumentSwitcherComponent from '../../../../../../../../../../components/besigner-document-switcher.component'
import BesignerVersionsComponent, {
  type BesignerVersionsActions,
} from '../../../../../../../../../../components/besigner-versions.component'
import EntityPickerProvider from '../../../../../../../../../../components/entity-picker-provider.component'
import LinkTargetSearchProvider from '../../../../../../../../../../components/link-target-search-provider.component'
import revalidateLivePages, {
  describeRevalidateShortfall,
} from '../../../../../../../../../../utils/revalidate-live-pages'
import ReusableComponentsProvider from '../../../../../../../../../../components/reusable-components-provider.component'
import AuthenticatedLayout from '../../../../../../../../../../components/layouts/authenticated.layout'
import BesignerWordmark from '../../../../../../../../../../components/layouts/besigner-wordmark.component'
import MainLayout from '../../../../../../../../../../components/layouts/main.layout'
import '../../../../../../../../../../constants/app-setup'
import {
  previewWindowName,
  writePreviewState,
} from '../../../../../../../../../../constants/preview-state'
import {
  buildRoute,
  Route,
} from '../../../../../../../../../../constants/route-links'
import {
  useHostId,
  useHostSubdomain,
} from '../../../../../../../../../../components/host-id-provider'
import { useOrgSlug } from '../../../../../../../../../../hooks/use-org-scope'
import useCurrentOrg from '../../../../../../../../../../hooks/use-current-org'
import {
  publishScreenRoute,
  syncScreenRouteEntries,
  unpublishScreenRoute,
} from '../../../../../../../../../../constants/screen-publishing'
import { liveDescendantsToastClause } from '../../../../../../../../../../components/live-descendants-note.component'
import { announceLiveScreenChange } from '../../../../../../../../../../constants/screen-live-announce'
import { buildScreenSeoUpdate } from '../../../../../../../../../../constants/screen-seo'
import { resolveScreenLiveUrl } from '../../../../../../../../../../constants/tenant-links'
import {
  collectionTemplatePublishMessage,
  collectionTemplateRoutesSummary,
} from '../../../../../../../../../../constants/collection-templates'
import useCollectionTemplates from '../../../../../../../../../../hooks/use-collection-templates'
import useScreenLinkRoutes, {
  screenLinkLabels,
} from '../../../../../../../../../../hooks/use-screen-link-routes'
import useFirestoreCollection from '../../../../../../../../../../hooks/use-firestore-collection'
import useHostComponentDefinitions from '@aglyn/tenant-feature-instance/hooks/use-host-component-definitions'
import usePresence from '../../../../../../../../../../hooks/use-presence'
import useCoEditing from '../../../../../../../../../../hooks/use-coediting'
import PresenceAvatars from '../../../../../../../../../../components/presence-avatars.component'
import CollaboratorOverlays from '../../../../../../../../../../components/collaborator-overlays.component'
import useHostRole from '../../../../../../../../../../hooks/use-host-role'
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

/**
 * What Save & publish says when the save went through but the page has no
 * route, so nothing on the live site serves it (AGL-4240). It used to say
 * "Saved and published" here, over a page that answered 404.
 */
const NOT_LIVE_YET_MESSAGE =
  'Saved. This page is not on the live site yet: it has no published address.'

function BesignerPage(props) {
  const params = useParams<{
    host: string
    screenId: string
    versionId: string
  }>()
  const hostId = useHostId()
  const { orgId } = useCurrentOrg()
  const screenId = params?.screenId as string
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
  const { refuse: refuseFormsOff } = useFormsPublishBlock()
  const publishBlock = hostRoleLoaded
    ? 'Your role on this site can edit content but not publish it'
    : 'Checking your access…'
  // Who else is in this document (AGL-675). Fails quiet — an editor that
  // will not open because nobody could be listed is far worse than an
  // empty avatar stack.
  // Selection rides presence so collaborators can see what you have picked;
  // `Besigner.focus` is a mobx store and this page is an observer, so this
  // re-renders (and re-broadcasts) as the selection moves.
  const selectedNodeId = Besigner.focus.getLastSelected()?.$id
  const clearMirrorRef = useRef<(() => void) | undefined>(undefined)
  /**
   * True while Save & publish runs its save step. That save is half of one
   * action, so it says nothing of its own: the publish step that follows
   * drops the live pages' cache and reports the outcome once. Left to speak,
   * one click stacked a "Page saved" toast and its own cache warning under
   * the publish's "Saved and published" and that warning (four toasts for
   * one press, five with a draft save before it).
   */
  const publishingRef = useRef(false)
  // The canvas element registry is how presence anchors a cursor and the
  // overlays anchor a selection box — the canvas renders into shadow roots,
  // so nothing here can be found with a document query.
  const { elements: canvasElements } = useRenderedCanvasElements()
  const getCanvasRoot = useCallback(
    () => canvasElements.current?.[CANVAS_ROOT_ELEMENT_ID]?.node,
    [canvasElements],
  )
  const presence = usePresence({
    hostId,
    docType: 'screen',
    docId: screenId,
    versionId,
    selectedNodeId,
    broadcastCursor: true,
    getCanvasRoot,
  })
  const [screenDialog, setScreenDialog] = useState(false)
  /**
   * Screen SEO fields (SEO Toolkit) and the staged social image (AGL-1337);
   * null = untouched, falls back to the doc. Held in a store rather than
   * page state so a keystroke redraws the SEO fields and not the whole
   * editor: see `ScreenSeoDraftStore`.
   */
  const [seoDrafts] = useState(createScreenSeoDraftStore)
  // Screen password protection (AGL-87); null = untouched.
  const [protectPassword, setProtectPassword] = useState<string | null>(null)
  const handleAddElementClick = useAddElementDrawerCallback()
  // File ▸ New version drives the versions panel's own create flow (AGL-1218)
  // rather than re-implementing the entitlement gate and the save-first rule.
  const versionsActions = useRef<BesignerVersionsActions>(null)
  // One section for the Attributes panel's plugin zone (AGL-2940), drawn for
  // the selected element (AGL-2984), so the context's consumers re-render with
  // the site rather than with this page. `editable` (AGL-2908) is the panel's
  // own rule for whether this editor may change the element in place, which a
  // widget has no other way to ask.
  const inspectorExtras = useCallback(
    (inspected: BesignerInspected) => (
      <PluginWidgetSlot
        slot="besignerInspector"
        hostId={hostId}
        orgId={orgId}
        node={inspected.node}
        editable={inspected.editable}
      />
    ),
    [hostId, orgId],
  )
  // Installed plugins appear as named drawer entries (AGL-190).
  usePluginDrawerRegistration(hostId)
  const detailUrl = buildRoute(Route.SCREEN_DETAILS, {
    orgSlug,
    host: host as string,
    screenId: screenId as string,
    versionId: versionId as string,
  })
  const { data: user } = useUser()
  const { doc: hostResult } = useHost({ hostId: hostId as string })
  // The live routing map, and this screen's address in it. Read up here,
  // above the Screen Properties handlers that name them: a `useCallback`
  // dependency array is evaluated during render, so a `const` declared
  // further down is read in its temporal dead zone and throws on the way in.
  const routingMap = hostResult?.data?.screens as
    Record<string, string> | undefined
  // The site's placeholder home page (AGL-3408), which `first_publish` does
  // not count as a route.
  const defaultHomeScreenId = hostResult?.data?.defaultHomeScreenId
  const publishedPath = routingMap?.[screenId]
  const { doc: screenResult, setDoc: updateScreenDoc } = useScreen({
    hostId,
    screenId,
  })
  // The browser tab names THIS document, not just its site (AGL-2486).
  // The server put the id in the title; this swaps in the loaded name.
  useDeclareDocumentSubject(screenId, screenResult?.data?.displayName)
  const firestore = useFirestore()
  // Who published, on the page and on this version (see `content-write-stamp`).
  const recordPublish = useCallback(
    () =>
      recordClientPublish({
        parent: doc(firestore, 'hosts', hostId, 'screens', screenId),
        version: doc(firestore, 'hosts', hostId, 'screens', screenId, 'versions', versionId),
      }),
    [firestore, hostId, screenId, versionId],
  )
  // An AI change's link opens on its draft (AGL-4116).
  const openSharedDraft = useBesignerOpenDraftParam()
  const { doc: result, setDoc: updateVersionDoc } = useScreenVersion({
    hostId: hostId as string,
    screenId: screenId as string,
    versionId: versionId as string,
  })
  /**
   * The layout binding is per-VERSION with a screen-document fallback:
   * key-present on the version wins (a `null` there means explicitly no
   * layout), an absent key inherits the screen's binding. This is what lets
   * a scheduled version bring its own chrome live at publish time without
   * reframing the version the site is currently serving — the tenant
   * runtime (`composeScreenNodes`) resolves the same way.
   */
  const versionLayoutBound = Boolean(
    result?.data && 'layoutId' in result.data,
  )
  const layoutId = versionLayoutBound
    ? ((result?.data as { layoutId?: string | null })?.layoutId ?? undefined)
    : screenResult?.data?.layoutId
  /**
   * Is the version being edited the one the site is SERVING?
   *
   * Only the live version offers a draft, and this flag is that gate. A
   * non-live version is ALREADY a place to work without touching the live
   * site — that is what versions are for — so a draft there is a second answer
   * to a question that already has one, a distinction with nothing behind it.
   * On the live version there is no other way to work without publishing,
   * which is exactly why the draft belongs here and only here.
   */
  const editingLiveVersion = Boolean(
    versionId && versionId === screenResult?.data?.versionId,
  )
  /**
   * The open screen as an editor session (AGL-2906): a plugin in a shell zone
   * reads the selection and the live pointer, starts File ▸ New version's own
   * flow, and stages the SEO text fields into Screen Properties — unsaved,
   * and stored only by Save SEO. The record type is what keeps a field added
   * to `SCREEN_SEO_TEXT_FIELDS` from shipping without a setter.
   */
  const seoFieldSetters = useMemo(() => {
    const setters: Record<ScreenSeoTextField, (value: string) => void> = {
      title: (value) => seoDrafts.set('title', value),
      description: (value) => seoDrafts.set('description', value),
    }
    return Object.fromEntries(
      SCREEN_SEO_TEXT_FIELDS.map((field) => [screenSeoStageKey(field), setters[field]]),
    )
  }, [seoDrafts])
  useEditorSession({
    documentKind: 'screen',
    documentId: screenId,
    versionId,
    // Served, not merely pointed at: the pointer version of a screen the
    // site routes. An unrouted screen's version reaches no visitor.
    live: editingLiveVersion && Boolean(publishedPath),
    selectedNodeId: () => Besigner.focus.getLastSelected()?.$id ?? null,
    versionsActions,
    fields: seoFieldSetters,
    revealFields: () => setScreenDialog(true),
  })
  const { doc: layoutResult } = useLayout({
    hostId,
    layoutId: layoutId ?? '-no-layout-',
  })
  const layoutVersionId = layoutResult?.data?.versionId
  const { doc: layoutVersionResult } = useLayoutVersion({
    hostId,
    layoutId: layoutId ?? '-no-layout-',
    versionId: layoutVersionId ?? '-no-version-',
  })
  // Layout chrome renders the host's reusable components for real (AGL-1217)
  // — the same graft the tenant runtime and Preview (AGL-1211) run. Held back
  // until the definitions settle: building the chrome canvas without them
  // paints the dashed "SITE NAV" placeholder and swaps it for the nav a beat
  // later, and the canvas is rebuilt wholesale per node map anyway.
  const { definitions: componentDefinitions, docs: componentDocs } =
    useHostComponentDefinitions(hostId)
  // The layout's properties, with this version's values for them (AGL-2893)
  // — the chrome draws what this screen will publish with.
  //
  // …and with this page's restyling of the layout's elements (AGL-3286), read
  // live off the canvas root so the chrome follows the Styles panel as it is
  // edited, before anything is saved.
  const layoutStyleOverridesLive = useCanvasLayoutStyleOverrides(layoutId)
  const layoutChromeProps = useMemo(
    () => ({
      props: (
        layoutVersionResult?.data as Aglyn.AglynLayoutVersion | undefined
      )?.props,
      values: layoutPropValuesFor(
        (result?.data as Aglyn.AglynScreenVersion | undefined)
          ?.layoutPropValues,
        layoutId,
      ),
      styleOverrides: layoutStyleOverridesLive,
    }),
    [layoutVersionResult?.data, result?.data, layoutId, layoutStyleOverridesLive],
  )
  // The layout-element target belongs to this screen and this layout; it
  // must not outlive either (AGL-3286).
  useEffect(() => () => layoutStyleSelection.clear(), [layoutId])
  const chromeCanvas = useLayoutChromeCanvas(
    layoutId && componentDefinitions
      ? layoutVersionResult?.data?.nodes
      : undefined,
    componentDefinitions,
    layoutChromeProps,
  )
  const screenVersionRef = useScreenVersionRef({
    hostId: hostId as string,
    screenId: screenId as string,
    versionId: versionId as string,
  })
  const {
    data,
    status,
    error,
    hasPendingWrites,
    fromCache: versionFromCache,
  } = result
  // The page's layout style overrides (AGL-3286) are stored on the version
  // beside `nodes`, and ride on the canvas root while the editor is open — so
  // an edit to one is an undoable, draft-carried change like any other.
  // `saveScreenVersion` lifts them back out before anything is stored.
  const storedLayoutStyleOverrides = (
    data as Aglyn.AglynScreenVersion | undefined
  )?.layoutStyleOverrides
  const nodes = useMemo(
    () => injectLayoutStyleOverrides(data?.nodes, storedLayoutStyleOverrides),
    [data?.nodes, storedLayoutStyleOverrides],
  )
  const storedLayoutStyleOverridesRef = useRef(storedLayoutStyleOverrides)
  storedLayoutStyleOverridesRef.current = storedLayoutStyleOverrides

  // Say so when a component on this page changed under the author
  // (AGL-1898 phase 2). The re-graft itself already happened — the
  // definitions listener above is the whole transport — but a component
  // edit is usually too small to notice, so without a word the author
  // cannot tell a working propagation from one they have not published
  // yet. No extra reads: this is derived from the snapshot stream the
  // canvas already consumes.
  //
  // The LAYOUT's nodes are watched alongside the screen's because the
  // component an author goes off to edit is most often the site nav, which
  // lives in the layout chrome rather than on the screen.
  const componentNames = useMemo(
    () =>
      Object.fromEntries(
        (componentDocs ?? []).map((definition) => [
          definition.$id,
          definition.displayName,
        ]),
      ),
    [componentDocs],
  )
  const handleComponentPropagation = useCallback(
    (changes: ComponentPropagationChange[]) =>
      void enqueueSnackbar(describeComponentPropagation(changes), {
        variant: 'info',
        persist: false,
      }),
    [enqueueSnackbar],
  )
  useComponentPropagationNotice({
    documents: [
      nodes as Record<string, unknown> | undefined,
      layoutVersionResult?.data?.nodes as Record<string, unknown> | undefined,
    ],
    definitions: componentDefinitions,
    names: componentNames,
    onPropagated: handleComponentPropagation,
  })

  const screenKind = screenResult?.data?.kind
  /**
   * An email screen has NO site publish, so the draft/promote split protects
   * nothing on it. Campaign sends and the composer's preview read
   * `screens/{id}.versionId` and render THAT version — there is no routed
   * page, no slug and no live-site state a draft could shield. A save that
   * stops short of promoting the pointer is a save the send path never sees,
   * silently, which is exactly the trap the split exists to prevent on a
   * routed screen. So for `kind: 'email'` the save control collapses to one
   * action that saves and promotes together.
   */
  const isEmailScreen = screenKind === 'email'

  // Conditional write (AGL-1301): the transaction re-checks the baseline
  // against what Firestore actually holds, so a save racing another writer's
  // commit aborts server-side instead of clobbering it — the listener-based
  // AGL-674 guard alone cannot see a write whose snapshot has not arrived.
  const saveScreenVersion = useCallback(
    async (
      nextNodes: Record<string, unknown>,
      baseline?: BesignerSaveBaseline,
    ) => {
      // The layout style overrides leave the node map here (AGL-3286): the
      // stored `nodes` never carries them, and the baseline is compared with
      // what IS stored, so it sheds them too.
      const { nodes: storedNodes, layoutStyleOverrides } =
        extractLayoutStyleOverrides(nextNodes)
      const overridesWrite = replaceUnderMerge(
        storedLayoutStyleOverridesRef.current,
        layoutStyleOverrides,
        deleteField,
      )
      await saveNodesGuarded(
        screenVersionRef,
        {
          nodes: storedNodes as unknown as Aglyn.AglynScreenVersion['nodes'],
          ...(overridesWrite === undefined
            ? {}
            : { layoutStyleOverrides: overridesWrite as any }),
        },
        baseline && {
          ...baseline,
          baseNodes: baseline.baseNodes
            ? (extractLayoutStyleOverrides(
                baseline.baseNodes as Record<string, any>,
              ).nodes as typeof baseline.baseNodes)
            : baseline.baseNodes,
        },
      )
    },
    [screenVersionRef],
  )

  // Canvas lifecycle, first load, concurrent-write detection (AGL-674) and
  // the size-guarded save (AGL-678) are shared by every besigner editor
  // (AGL-746). What stays in this route is what is actually about a screen
  // belonging to a host — SEO, password protection, publishing, layout
  // chrome and the live URL.
  // Document maintenance (AGL-2554 / AGL-2555). Both sit on Edit beside
  // Raw JSON, which is the escape hatch they exist to make unnecessary:
  // an unrenderable node cannot be selected, so neither Delete Element nor
  // Add Element can reach one.
  const clearCanvas = useClearCanvasCallback('page')
  const repairDocument = useRepairDocumentCallback('page')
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
    save: saveScreenVersion,
    noun: 'page',
    // Email documents (kind 'email', AGL-395) restrict the component drawer
    // to the email plugin's email-safe blocks.
    viewType:
      screenKind === 'email'
        ? HostViewType.EMAIL
        : HostViewType.SCREEN,
    documentKey: `${hostId}:${screenId}:${versionId}`,
    draft: {
      scope: hostId,
      kind: 'screen',
      docId: screenId,
      versionId,
    },
    // Turns on the SHARED working draft beside the local crash net: it is what
    // `handleSaveDraft` writes, and what the restore prompt now prefers.
    // Undefined off the live version, so that editor keeps the local crash net
    // alone and never offers a draft that should not exist there.
    // An email screen's save IS the promote, so a working draft would be a
    // second copy of state the send path never reads — it stays off there.
    firestore: (editingLiveVersion || openSharedDraft) && !isEmailScreen ? firestore : undefined,
    // The crash-recovery prompt is withheld while anyone else is in this
    // room (AGL-2486): the mirror already has the unsaved work, so there is
    // nothing to recover and both of its buttons could only take something
    // away. Presence, not the mirror alone, because a colleague who has the
    // document open but has not typed since we joined publishes nothing.
    roomSessions: recoverableRoomSessions(
      presence.status,
      presence.entries.length,
    ),
    // An AI change's link opens over the author's own other tabs (AGL-4116).
    roomPeople: recoverableRoomSessions(
      presence.status,
      presence.entries.filter((entry) => !entry.isSelf).length,
    ),
    openSharedDraft,
    // A save inside Save & publish keeps its refusals (they stop the publish
    // and say why) and drops its success, which the publish reports.
    notify: (message, options) =>
      publishingRef.current && options?.variant === 'success'
        ? undefined
        : enqueueSnackbar(message, options),
    // Tell the author what happens next when they are editing the LIVE
    // version. Without it the only feedback is "saved", the live page keeps
    // serving cached HTML for a moment, and the rational response is to save
    // again — which is the loop this message and the revalidate call above
    // exist to end together. A draft save says nothing about the live site,
    // because it does not touch it.
    savedMessage:
      versionId && versionId === screenResult?.data?.versionId
        ? isEmailScreen
          ? // The email publish toast below says what a save means for an
            // email screen; "your live page" would name a page that does
            // not exist.
            undefined
          : 'Page saved — your live page is refreshing now'
        : undefined,
    queueLoading,
    // The refusal half of `onSaved` — the two together are what let
    // `handleSaveAndPublish` tell a document that needs no save from one that
    // could not be saved.
    onSaveRefused: () => {
      saveRefusedRef.current = true
    },
    onSaved: () => {
      // Records that the write LANDED (AGL-1152), for `Save & publish`.
      // `handleSave` resolves `void` whether it wrote or refused — a size
      // guard, a concurrent edit, or nothing-to-save all return early — and
      // `saveAvailable` is React state that is still stale in the same tick.
      // Making a version live after a refused save would publish bytes that
      // were never stored.
      savedLandedRef.current = true
      // A save makes Firestore authoritative again, so the live mirror of
      // unsaved work has to go — otherwise the next person to join replays
      // edits that are already in the document. Via a ref because the
      // co-editing engine is created below this hook: it needs the stamp
      // this hook resolves.
      clearMirrorRef.current?.()
      // Editing the PUBLISHED version edits the live site, so the live page's
      // cached HTML is stale the moment this returns (AGL-1150 wired this to
      // publish only). Without it the author saves, refreshes, sees the old
      // page, and saves again — which is the loop this exists to end, and the
      // reason "did my change go out?" was never answerable from the editor.
      // Editing a DRAFT version changes nothing live, so it drops nothing.
      if (
        versionId &&
        versionId === screenResult?.data?.versionId &&
        !publishingRef.current
      ) {
        // Best effort and deliberately not awaited: the save has already
        // succeeded, and a cache hint that fails must never make a successful
        // save look failed. The revalidate window remains the backstop.
        // Reported, not discarded (AGL-1483). `revalidated: 0` reads the same
        // for "nothing was routed here, so there was nothing to drop" as it
        // does for "the tenant refused the call", and only the second leaves
        // the live page stale for the rest of its window. Discarding the
        // result is how a publish came to report itself complete over a page
        // that kept serving the old HTML. A shortfall leads with "Saved.", not
        // "Published.": this is a save, and an author, who cannot publish, may
        // make it.
        void revalidateLivePages({ user, hostId, screenId }).then((result) => {
          const shortfall = describeRevalidateShortfall(result, 'Saved.')
          if (shortfall) {
            enqueueSnackbar(shortfall, { variant: 'warning', persist: false })
          }
        })
      }
      return logActivity('Saved the screen', {
        type: 'screen',
        id: screenId,
        name: screenResult?.data?.displayName,
        versionId,
      })
    },
  })

  // Live co-editing (AGL-677). Rides the presence session's authenticated
  // RTDB app rather than brokering a second token.
  const coediting = useCoEditing({
    session: presence.session,
    docType: 'screen',
    docId: screenId,
    versionId,
    storedStamp: (data as { updatedAt?: unknown } | undefined)?.updatedAt,
    loaded: canvas.didSetInitial,
  })
  clearMirrorRef.current = coediting.clearMirror

  // Publishing a collection's list/entry template is what makes the compose
  // pipeline use it, but the template is not a page of the site (AGL-1267):
  // its routing-map slug 404s, so nothing here may name it (AGL-1269).
  const collectionTemplates = useCollectionTemplates(hostId)
  const { templateScreenIds, routesByScreenId } = collectionTemplates
  // AGL-1271: a template's live URL is decided by the collection that
  // renders it, not its own (dropped) routing-map entry.
  const { url: liveUrl, unavailableReason: liveUnavailableReason } = useMemo(
    () =>
      resolveScreenLiveUrl(hostResult?.data, screenId, {
        isTemplate: templateScreenIds.has(screenId),
        routes: routesByScreenId.get(screenId),
      }),
    [hostResult?.data, screenId, templateScreenIds, routesByScreenId],
  )
  // The site's theme with this site's overrides resolved over it
  // (AGL-1021). The editor must render exactly what the tenant will.
  const hostTheme = useMemo(
    () => resolveSiteTheme(hostResult?.data),
    [hostResult?.data],
  )
  const hostFontsHref = useMemo(
    () => getGoogleFontsUrl(hostTheme?.fonts),
    [hostTheme?.fonts],
  )
  const { data: layoutOptions } = useFirestoreCollection<any>(
    () => query(collection(firestore, 'hosts', hostId, 'layouts'), limit(50)),
    [firestore, hostId],
    { idField: '$id' },
  )
  // The layouts this screen renders inside that declare properties
  // (AGL-2893), for Screen Properties; the outer ones are read only while
  // the dialog is open.
  const layoutPropertyLinks = useLayoutChainProperties({
    firestore,
    hostId: hostId as string,
    layoutId,
    layout: layoutResult?.data,
    layoutVersion: layoutVersionResult?.data as
      | Aglyn.AglynLayoutVersion
      | undefined,
    enabled: screenDialog,
  })
  const layoutEditHref = layoutVersionId
    ? buildRoute(Route.LAYOUT_BESIGNER, {
        orgSlug,
        host,
        layoutId,
        versionId: layoutVersionId,
      })
    : undefined
  const layoutName = layoutResult?.data?.displayName
  const chromeContextValue = useMemo(
    () => ({
      chromeCanvas,
      // What a click on one of the layout's elements on the canvas offers
      // (see LayoutPartMenu): its name, and its own editor in a new tab.
      layout: layoutId
        ? { id: layoutId, name: layoutName, editHref: layoutEditHref }
        : undefined,
    }),
    [chromeCanvas, layoutId, layoutName, layoutEditHref],
  )
  // Below `md` the editor is a phone or a narrow tablet, where every line the
  // banners take is a line of canvas gone.
  // `useTheme` rather than a theme callback, as the workspace does: it falls
  // back to MUI's default theme where no provider is mounted.
  const theme = useTheme()
  const compact = useMediaQuery(theme.breakpoints.down('md'), {
    noSsr: true,
  })

  const handleProtectionSave = useCallback(async () => {
    if (protectPassword == null) return
    const value = protectPassword.trim()
    let update: Record<string, unknown>
    if (!value) {
      update = { protection: deleteField() as any }
    } else {
      const digest = await crypto.subtle.digest(
        'SHA-256',
        new TextEncoder().encode(value),
      )
      const passwordHash = Array.from(new Uint8Array(digest))
        .map((byte) => byte.toString(16).padStart(2, '0'))
        .join('')
      update = { protection: { passwordHash } }
    }
    await updateScreenDoc(update as any)
      .then(() => {
        enqueueSnackbar(
          value ? 'Password protection enabled' : 'Password protection removed',
          { variant: 'success', persist: false },
        )
        setProtectPassword(null)
        // The tenant decides whether to withhold a page's content when it
        // RENDERS the page, from its cached copy of this document, and the
        // unlock route checks a password against that same copy. Undropped,
        // a page protected just now goes on serving its content publicly —
        // and a changed password goes on accepting the old one — until the
        // caches lapse.
        announceLiveScreenChange({
          user,
          hostId,
          screenId,
          livePath: publishedPath,
          notify: enqueueSnackbar,
        })
      })
      .catch((e) => {
        enqueueSnackbar(`Error: ${JSON.stringify(e)}`, {
          variant: 'error',
          allowDuplicate: true,
        })
      })
  }, [
    protectPassword,
    updateScreenDoc,
    enqueueSnackbar,
    user,
    hostId,
    screenId,
    publishedPath,
  ])

  const handleSeoSave = useCallback(async () => {
    /**
     * Shared with the screen detail page's SEO card (AGL-1437).
     *
     * This panel used to build the map itself and DEFAULT the social-image
     * triple — `image: existing.image ?? ''` with `0`/`0` dimensions — so
     * saving a description on a screen with no social image added three keys
     * the document never had. `/careers` stored exactly `{ description,
     * title }`; a save here made it five, and an `image: ''` beside `0`×`0`
     * makes a screen look like it has an authored social card to every reader
     * that checks presence rather than truthiness.
     */
    const seo = buildScreenSeoUpdate(
      (screenResult?.data as any)?.seo,
      screenSeoDraftEdits(seoDrafts.get()),
    )
    /**
     * Refuse a save whose seed the server never confirmed (AGL-1358).
     *
     * This handler was the twin AGL-1358's sweep of ~126 call sites missed.
     * Carrying `existing` forward is what makes it that shape: it is
     * `screenResult.data.seo` off the screen LISTENER, and `updateDoc`
     * REPLACES a nested map, so a cached seed reinstates that snapshot's
     * title, description and social image while the author believes they
     * edited one field — including writing a stale `image` over a newer one
     * this tab never displayed.
     *
     * The guard WRAPS the write; an early return is a shape you can keep
     * while losing the protection.
     */
    const verdict = await writeGuardedBySeed(
      {
        subject: 'SEO settings',
        unreadable: screenResult?.status === 'error',
        fromCache: screenResult?.fromCache,
        listen: screenResult?.listen,
      },
      async () => {
        // An emptied map is removed rather than stored blank — an empty `seo`
        // reads back as an authored-but-blank record.
        await updateScreenDoc({ seo: seo ?? (deleteField() as any) } as any)
          .then(() => {
            enqueueSnackbar('SEO saved', { variant: 'success', persist: false })
            seoDrafts.reset()
            // The live page's head is rendered from the screen document, and
            // both the page and the document are cached on the tenant — so
            // on a published screen the old title and description stay in
            // the served HTML until this drops them.
            announceLiveScreenChange({
              user,
              hostId,
              screenId,
              livePath: publishedPath,
              notify: enqueueSnackbar,
            })
          })
          .catch((e) => {
            enqueueSnackbar(`Error: ${JSON.stringify(e)}`, {
              variant: 'error',
              allowDuplicate: true,
            })
          })
      },
    )
    // A refusal leaves the staged title, description and image where they
    // are, with Save SEO still live.
    if (!verdict.ok) {
      enqueueSnackbar(verdict.message, { variant: 'warning', persist: false })
    }
  }, [
    updateScreenDoc,
    screenResult,
    seoDrafts,
    enqueueSnackbar,
    user,
    hostId,
    screenId,
    publishedPath,
  ])

  const handleLayoutChange = useCallback(
    async (event) => {
      const value = event.target.value as string
      /**
       * Written to the VERSION, never the screen: the screen-level binding
       * is the inherited default for versions that carry no key of their
       * own, and writing it from here would reframe the live version while
       * editing a scheduled one. "Inherit" deletes the version's key;
       * "None" stores an explicit `null` so a version can opt out of a
       * layout its screen still binds.
       */
      const update =
        value === '__inherit__'
          ? { layoutId: deleteField() as any }
          : { layoutId: value === '__none__' ? null : value }
      await updateVersionDoc(update as any)
        .then(() => {
          enqueueSnackbar(
            value === '__inherit__'
              ? 'Layout inherited from page'
              : value === '__none__'
                ? 'Layout removed for this version'
                : 'Layout assigned to this version',
            {
              variant: 'success',
              persist: false,
            },
          )
          // The tenant composes the live page's chrome from the binding on
          // the version it serves. On that version this reframes the live
          // page; on any other it changes nothing a visitor can see, so
          // there is nothing to drop.
          announceLiveScreenChange({
            user,
            hostId,
            screenId,
            livePath: editingLiveVersion ? publishedPath : undefined,
            notify: enqueueSnackbar,
          })
        })
        .catch((e) => {
          enqueueSnackbar(`Error: ${JSON.stringify(e)}`, {
            variant: 'error',
            allowDuplicate: true,
          })
        })
    },
    [
      updateVersionDoc,
      enqueueSnackbar,
      editingLiveVersion,
      user,
      hostId,
      screenId,
      publishedPath,
    ],
  )

  /**
   * This version's values for one layout's properties (AGL-2893), written
   * beside the layout binding, keyed by layout so a value never reaches a
   * property of the same name on a layout bound later. An empty set removes
   * the key: every property of that layout goes back to its default.
   */
  const handleLayoutValuesSave = useCallback(
    async (targetLayoutId: string, values: Record<string, unknown>) => {
      const path = `layoutPropValues.${targetLayoutId}`
      try {
        await updateVersionDoc({
          [path]: Object.keys(values).length ? values : deleteField(),
        } as any)
        if (versionId && versionId === screenResult?.data?.versionId) {
          // The live version: the published page renders the new values from
          // the next request, so drop what is cached. A save, so a shortfall
          // leads with "Saved.", as every Screen Properties save's does.
          void revalidateLivePages({ user, hostId, screenId }).then((outcome) => {
            const shortfall = describeRevalidateShortfall(outcome, 'Saved.')
            if (shortfall) {
              enqueueSnackbar(shortfall, { variant: 'warning', persist: false })
            }
          })
        }
        enqueueSnackbar('Layout values saved to this version', {
          variant: 'success',
          persist: false,
        })
      } catch (error) {
        enqueueSnackbar(`Error: ${JSON.stringify(error)}`, {
          variant: 'error',
          allowDuplicate: true,
        })
      }
    },
    [
      updateVersionDoc,
      versionId,
      screenResult?.data?.versionId,
      user,
      hostId,
      screenId,
      enqueueSnackbar,
    ],
  )

  // Publishing: the tenant site only serves paths present in the host's
  // `screens` routing map. The routed path composes ancestor slugs (parent
  // `company` + own `about` → /company/about), so slug and parent changes
  // must rewrite this screen's entry AND every descendant's.
  const { data: screenDocs } = useFirestoreCollection<any>(
    () => query(collection(firestore, 'hosts', hostId, 'screens'), limit(200)),
    [firestore, hostId],
    { idField: '$id' },
  )
  const screensById = useMemo(() => {
    const map: Record<
      string,
      Aglyn.ScreenRouteNode & { displayName?: string }
    > = {}
    for (const screen of screenDocs ?? []) {
      // `toScreenRouteNode` carries the kind, so a page GROUP above this
      // screen composes as nothing rather than as an unpublished page that
      // refuses the path (AGL-3463).
      map[screen.$id] = {
        ...toScreenRouteNode(screen),
        displayName: screen.displayName,
      }
    }
    return map
  }, [screenDocs])

  const isCollectionTemplate = templateScreenIds.has(screenId)
  const templateRoutes = collectionTemplateRoutesSummary(
    routesByScreenId.get(screenId),
  )

  const parentId = screenResult?.data?.parentId
  const [slugInput, setSlugInput] = useState<string | null>(null)
  // The field holds ONE segment, so a screen with no stored slug falls back to
  // its own segment of the routing path, not the whole composed path
  // (AGL-2572). Seeding `alternatives/webflow` here fed a `/` to
  // `normalizeScreenSlug`, which deletes it, and Publish then stored the glued
  // `alternativeswebflow` as the screen's own slug.
  const slugValue =
    slugInput ??
    screenResult?.data?.slug ??
    ownScreenSlugFromRoutePath(publishedPath) ??
    ''
  // A `/` the author typed INSIDE the value (AGL-2572). The field holds one
  // segment and `normalizeScreenSlug` reaches one by deleting the separator,
  // so `alternatives/webflow` would be stored as `alternativeswebflow`. Read
  // off the RAW value, before normalizing, because after it there is nothing
  // left to notice.
  const slugPathSeparator = screenSlugHasPathSeparator(slugValue)
  const normalizedSlug = normalizeScreenSlug(slugValue)
  // Candidate map with the pending slug applied, so the composed path and
  // conflict check reflect what Publish would write.
  const candidateById = useMemo(
    () => ({
      ...screensById,
      [screenId]: {
        ...screensById[screenId],
        slug: normalizedSlug,
        parentId,
      },
    }),
    [screensById, screenId, normalizedSlug, parentId],
  )
  const composedPath = normalizedSlug
    ? composeScreenRoutePath(screenId, candidateById)
    : undefined
  const slugOwner = composedPath
    ? blockingRouteOwner(routingMap, composedPath, defaultHomeScreenId)
    : undefined
  const slugConflict = Boolean(slugOwner && slugOwner !== screenId)
  const unpublishedAncestor = Boolean(normalizedSlug && !composedPath)
  // An address the published site cannot answer, whatever the routing map says
  // (AGL-2076). Read off the COMPOSED path so a `search` nested under a parent
  // — `docs/search`, which serves fine — is not refused with it.
  const reservedSegment = reservedScreenRouteSegment(
    composedPath ?? normalizedSlug,
  )

  // Routing entries for this screen plus its descendants under a candidate
  // screens map. Paths only: a page whose chain stops composing keeps the
  // route it has, and only `unpublishScreenRoute` takes a page off the site
  // (AGL-3463). `publish: false` restricts the write to entries that already
  // exist, for a caller that is only MOVING a screen (AGL-2571).
  const buildRouteEntries = useCallback(
    (
      byId: Record<string, Aglyn.ScreenRouteNode | undefined>,
      options?: Pick<Aglyn.BuildScreenRouteEntriesOptions, 'publish'>,
    ) =>
      buildScreenRouteEntries(screenId, byId, routingMap, {
        ...options,
        currentById: screensById,
      }),
    [screenId, routingMap, screensById],
  )
  /**
   * How many pages under this one keep serving when it is unpublished
   * (AGL-3463). The unpublish here has no confirmation, so the toast says it.
   */
  const liveDescendantCount = useMemo(
    () => liveScreenDescendants(screenId, screensById, routingMap).length,
    [screenId, screensById, routingMap],
  )
  /**
   * What the Parent page picker offers: pages and page GROUPS (AGL-3463),
   * never a screen that is not a page — an email, an error screen, an entry
   * template or a deleted screen has no address to nest under, and choosing
   * one would leave this page with a chain that composes nothing. The
   * current parent stays on the list whatever it is, so the field never
   * shows a value it cannot name.
   */
  const parentOptions = useMemo(
    () =>
      (screenDocs ?? []).filter(
        (screen: any) =>
          screen.$id === parentId ||
          (screen.$id !== screenId &&
            !screen.deletedAt &&
            (isScreenGroup(screen) || screenClaimsToBeAPage(screen)) &&
            !wouldCreateScreenCycle(screenId, screen.$id, screensById)),
      ),
    [screenDocs, parentId, screenId, screensById],
  )

  /** Did the last save actually land? See `onSaved`. */
  const savedLandedRef = useRef(false)
  /**
   * Was the last save REFUSED, as opposed to merely having nothing to do?
   *
   * `savedLandedRef` staying false answers "did the document change", which is
   * the wrong question for `Save & publish`: it is equally false for a size
   * guard that stored nothing and for an already-saved document that needs no
   * store. Promoting the version pointer is right in the second case and wrong
   * in the first, so the refusal is tracked separately rather than inferred.
   */
  const saveRefusedRef = useRef(false)
  /**
   * A draft has been saved and NOT yet published.
   *
   * The app bar's three states describe the LIVE SITE, not the canvas, and the
   * version pointer alone cannot tell them apart: on the version a screen is
   * serving, `versionId === screens/{id}.versionId` holds by definition, so the
   * pointer reports "Up to date" even while an unpublished draft sits beside
   * it. The draft is precisely what makes the live site out of date, so the app
   * bar reads this flag as well as the pointer.
   */
  const [draftPending, setDraftPending] = useState(false)

  /**
   * SAVE THE WORKING DRAFT (AGL-1152).
   *
   * The draft is written to its own document beside the version, and the tenant
   * never reads it. It cannot be written to the version document instead: on
   * the version a screen is SERVING, the document an author edits IS the live
   * one, so any write to it is a publish. There is no way to save that document
   * without publishing it, whatever the menu item is labeled.
   *
   * The mirror is cleared for the same reason a real save clears it: Firestore
   * is authoritative again, and replaying in-flight keystrokes over a draft
   * that already contains them would re-apply them.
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
    enqueueSnackbar('Draft saved — the live site is unchanged.', {
      variant: 'success',
      persist: false,
    })
  }, [refuseOverUnopenedDraft, saveWorkingDraft, user, enqueueSnackbar])

  /**
   * SAVE, THEN MAKE THIS VERSION THE LIVE ONE (AGL-1152).
   *
   * A screen's tree lives on its VERSION document and the tenant reads
   * `screens/{id}/versions/{versionId}`, so saving the version an author is on
   * is only live if that version is the one `screens/{id}.versionId` points
   * at. Saving a draft version changes nothing a visitor can see — which is
   * the whole point of a draft, and also why an author working in one needs a
   * way to say "this one, now" without leaving the editor.
   *
   * Already on the published version, this is a save plus a cache drop, which
   * `onSaved` was already doing — so the action is the same shape either way
   * and the author does not have to know which case they are in.
   */
  /**
   * Does the live site already match this version? Hoisted out of the
   * button's props (AGL-1483) because the HANDLER needs the same answer — it
   * is the difference between "nothing to publish" and "saved, but the live
   * site is still behind". A draft found on OPEN counts too, not just one
   * saved in this session, or reopening the tab reports the site as up to
   * date while yesterday's draft is still waiting.
   */
  const livePublished =
    screenResult?.data?.versionId === versionId &&
    !draftPending &&
    !draft.available

  /**
   * The save-and-promote step, shared by Save & publish and by the app-bar
   * Publish (AGL-4209).
   *
   * The app-bar Publish used to write only the route and the pointer. On a
   * page whose version is already the pointer, which is every new page, the
   * canvas's edits live in the working draft, so that Publish put the stored
   * version live (empty, for a new page) under a green "Published at".
   * Running this same step first is what makes Publish publish what the
   * author sees.
   *
   * `announce` is off when another action reports the outcome: the step then
   * keeps its refusals (they say why the publish stopped) and drops its
   * success, the same contract `publishingRef` gives the save inside it. The
   * answer tells the caller whether it may go on.
   */
  const saveAndPromote = useCallback(async ({
    announce,
  }: {
    announce: boolean
  }): Promise<'published' | 'unchanged' | 'refused'> => {
    // Publishing a canvas that never took in the saved draft on offer would
    // push the stored page live and then clear the draft as published
    // (AGL-2874).
    if (refuseOverUnopenedDraft('publish')) return 'refused'
    // A page carrying a form does not go live on a site that switched Forms
    // off (AGL-3029): it would draw an empty space where the author sees one.
    if (refuseFormsOff(canvas.toJSON().nodes)) return 'refused'
    savedLandedRef.current = false
    saveRefusedRef.current = false
    publishingRef.current = true
    try {
      await handleSave()
    } finally {
      publishingRef.current = false
    }
    /**
     * A REFUSED save stops here, before anything promotes it.
     *
     * `remoteChanged` alone cannot carry this: it is React state, so it is
     * still stale in this tick for a conflict the save itself discovered, and
     * it says nothing at all about the size guard or a thrown write. Past an
     * unstopped refusal every following step makes the failure worse — the
     * pointer promotes a version whose document never received the edit, the
     * recovery draft holding the only copy of that work is cleared, and a
     * green "Saved and published" lands on top of the error toast that just
     * explained the write did not happen.
     *
     * The refusal has already told the author why, so this only has to stop.
     */
    if (saveRefusedRef.current) return 'refused'
    /**
     * A save that did not write is not a reason to stop (AGL-1483).
     *
     * It used to be: the guard returned unless the write landed, so a version
     * that was already saved but not yet promoted could not be published at
     * all — the button said Publish and silently did nothing, which is the
     * state the split label exists to name.
     *
     * Two different "did not write" cases, and only one should stop here. A
     * REFUSAL — a size guard, a concurrent edit — has already told the author
     * why, and promoting past it would push a canvas the document does not
     * hold. NOTHING TO SAVE is not a refusal: the document already has the
     * tree, so the promote is exactly the step left. `livePublished` tells
     * them apart, and is also what makes a second click on an up-to-date
     * document say so instead of republishing.
     */
    if (!savedLandedRef.current) {
      if (livePublished) {
        /*
          Nothing to promote, but that is not the same as nothing to do
          (AGL-2540).

          `livePublished` is a fact about the POINTER. "The live site matches"
          is a claim about the CACHE, and this path used to make it without
          checking. The two come apart whenever the version document's content
          moved while the pointer stood still — a direct Firestore write, an
          import, or an earlier publish whose revalidate the tenant refused.
          The author then sees the right tree, clicks the button whose whole
          meaning is "make the live site match", and is told it already does
          while the tenant serves stale HTML for the rest of its window.

          Dropping the cache is the one thing this click can still deliver, so
          do it. Best effort like the success path: a failed hint must never
          make a completed publish look failed.
        */
        // Said only when this click is the publish. Inside the app-bar
        // Publish there is nothing of the page's own to refresh: the route
        // is what that click is about to make live (AGL-4209).
        if (!announce) return 'unchanged'
        // A page with no route is not on the live site at all, so neither
        // "already published" nor a cache drop is true of it (AGL-4240).
        // Reached by a role that cannot publish: one that can goes through
        // the first publish in `handleSaveAndPublish` instead.
        if (!isEmailScreen && !publishedPath) {
          enqueueSnackbar(NOT_LIVE_YET_MESSAGE, {
            variant: 'info',
            persist: false,
          })
          return 'unchanged'
        }
        if (!isEmailScreen) {
          void revalidateLivePages({ user, hostId, screenId }).then(
            (result) => {
              const shortfall = describeRevalidateShortfall(result)
              if (shortfall) {
                enqueueSnackbar(shortfall, {
                  variant: 'warning',
                  persist: false,
                })
              }
            },
          )
        }
        enqueueSnackbar(
          'Already published — refreshing the live pages to match.',
          { variant: 'info', persist: false },
        )
        return 'unchanged'
      }
      if (remoteChanged) return 'refused'
    }
    const livePointer = screenResult?.data?.versionId
    /*
     * THE PLACEHOLDER HOME PAGE BECOMES THEIR HOME PAGE (AGL-3478).
     *
     * A new site is born with a Home page the platform routed at `/`, and
     * the host names it in `defaultHomeScreenId` so a starter may take the
     * root back from it. Editing it and pressing this button is the obvious
     * way to make a site's home page, and from here on it is the owner's: a
     * starter must not unpublish it, the guided start must stop reading the
     * site as blank, and `first_publish` counts this publish. So the
     * placeholder publishes through the route seam, which moves the pointer,
     * restamps the route and clears the marker in one write.
     *
     * Reached only past the "Already published" return above, so a click
     * that changes nothing changes nothing here either. An author cannot
     * clear the marker (the rules hold it to the publishing roles), and is
     * left on the pointer write alone.
     */
    const publishesPlaceholder =
      canPublish &&
      !isEmailScreen &&
      Boolean(publishedPath) &&
      screenId === defaultHomeScreenId
    if (livePointer !== versionId || publishesPlaceholder) {
      // The pointer write is the publish. Unhandled, a rejection here skips
      // the success toast without ever raising one of its own, so the author
      // is told nothing at all — the same silence as a green toast over a
      // failed publish, minus even the wrong message.
      try {
        if (publishesPlaceholder) {
          await publishScreenRoute(
            firestore,
            { hostId, screenId, versionId, user },
            screenResult?.data?.slug ?? publishedPath,
            publishedPath,
          )
        } else {
          await updateScreenDoc({ versionId } as any)
        }
      } catch (error) {
        enqueueSnackbar(
          `Saved, but publishing failed: ${
            (error as Error | undefined)?.message ?? 'unknown error'
          }`,
          { variant: 'error', persist: false },
        )
        return 'refused'
      }
    }
    await recordPublish()
    // Not awaited: the writes above have already succeeded, and a cache hint
    // that fails must never make a completed publish look failed.
    // Reported, not discarded (AGL-1483). `revalidated: 0` reads the same
    // for "nothing was routed here, so there was nothing to drop" as it
    // does for "the tenant refused the call", and only the second leaves
    // the live page stale for the rest of its window. Discarding the
    // result is how a publish came to report itself complete over a page
    // that kept serving the old HTML.
    // An email screen routes no live pages, so there is no cached HTML to
    // drop — the promoted version is read fresh by every campaign render.
    // Nor does a page whose route a first publish is about to write
    // (AGL-4209): nothing is cached under an address that does not exist
    // yet, and the drop, racing the route write, reported a refusal over a
    // publish that had worked.
    if (!isEmailScreen && announce && publishedPath) {
      void revalidateLivePages({ user, hostId, screenId }).then((result) => {
        const shortfall = describeRevalidateShortfall(result)
        if (shortfall) {
          enqueueSnackbar(shortfall, { variant: 'warning', persist: false })
        }
      })
    }
    // The draft has been published, so it must stop being offered — otherwise
    // the next open invites the author to restore the state they just moved
    // past. Best effort, like the cache drop above. Not a draft withheld from
    // a shared room and never opened: this publish did not contain it
    // (AGL-2874).
    if (!draft.sharedDraftUnopened) {
      void clearServerDraft(firestore, {
        scope: hostId,
        kind: 'screen',
        docId: screenId,
        versionId,
      })
    }
    setDraftPending(false)
    // The site's activity log records the publish, not only the save before
    // it (AGL-3959): a Site Care request links the publish that shipped its
    // change by the row whose action starts "Published", and without this
    // row a change made and published here linked nothing. Best effort, like
    // the cache drop above. An email screen publishes no site page.
    if (!isEmailScreen) {
      void logActivity('Published the screen', {
        type: 'screen',
        id: screenId,
        name: screenResult?.data?.displayName,
        versionId,
      })
    }
    if (announce) {
      enqueueSnackbar(
        isEmailScreen
          ? // The version pointer is what `loadEmailTemplate` and the
            // composer's preview read, so this names the readers a save
            // actually reaches — there is no live site to speak of.
            'Saved — campaigns and previews use this version now.'
          : // No route, no live page (AGL-4240): the version is saved and
            // promoted, and the page still has no address to serve it at.
            !publishedPath
            ? NOT_LIVE_YET_MESSAGE
            : livePointer === versionId
            ? 'Saved and published — the live pages are refreshing now.'
            : 'Published this version — it is now what the live site serves.',
        { variant: 'success', persist: false },
      )
    }
    return 'published'
  }, [
    recordPublish,
    refuseOverUnopenedDraft,
    refuseFormsOff,
    handleSave,
    isEmailScreen,
    livePublished,
    remoteChanged,
    screenResult?.data?.versionId,
    screenResult?.data?.slug,
    versionId,
    updateScreenDoc,
    draft.sharedDraftUnopened,
    canPublish,
    publishedPath,
    defaultHomeScreenId,
    firestore,
    user,
    hostId,
    screenId,
    screenResult?.data?.displayName,
    logActivity,
    enqueueSnackbar,
  ])

  /**
   * Does the canvas hold work the stored version does not (AGL-4209)?
   * `saveAvailable` stays true on the live version until the VERSION has the
   * tree, so it covers both unsaved edits and a saved working draft; the
   * other two are a draft saved earlier in this session and one on offer
   * from an earlier one. Any of these is what an author pressing Publish
   * means to publish.
   */
  const canvasAheadOfVersion = saveAvailable || draftPending || draft.available

  /**
   * Before a page's route goes live for the first time, put what the canvas
   * shows into the version the route will serve (AGL-4209). `false` means the
   * save or the promote refused, which has already said why, and the route
   * must not go live over a version that did not take the edit.
   */
  const carryCanvasIntoPublish = useCallback(async () => {
    if (!canvasAheadOfVersion) return true
    return (await saveAndPromote({ announce: false })) !== 'refused'
  }, [canvasAheadOfVersion, saveAndPromote])

  const handlePublish = useCallback(async () => {
    if (
      slugConflict ||
      unpublishedAncestor ||
      reservedSegment ||
      slugPathSeparator
    ) {
      // The button beside the field is disabled in all four states, so this is
      // a belt-and-braces bail rather than the refusal an author reads — the
      // wording lives on the field's own helper line.
      return
    }
    // A first publish from Page Properties puts the canvas live with the route
    // (AGL-4209), as the app-bar Publish does. Only on the version the page
    // serves: this path does not move the pointer, so from another version
    // it publishes the live one, and carrying would quietly promote this one.
    // A rename of a page that is already live is not a publish of its canvas.
    if (
      normalizedSlug &&
      composedPath &&
      !publishedPath &&
      editingLiveVersion &&
      !(await carryCanvasIntoPublish())
    ) {
      return
    }
    // Captured BEFORE the writes below (AGL-1588). `routingMap` is a live
    // subscription with latency compensation, so by the time the write chain
    // resolves the snapshot has already grown the entry being added — reading
    // it down there would answer `false` for a genuine first publish. The
    // stale closure happens to preserve the old value today; that is an
    // accident of `useCallback` identity, not something to depend on.
    const firstPublish = isFirstPublishedRoute(
      routingMap,
      defaultHomeScreenId,
    )
    const action =
      normalizedSlug && composedPath
        ? // `publishedAt` rides the same write the routing entry does
          // (AGL-2571). It is what the screens list and the screen details
          // page call "published", and only `publishScreenRoute` — a
          // different publish path, which this handler does not use — was
          // stamping it, so the two surfaces disagreed by construction.
          updateScreenDoc({
            slug: normalizedSlug,
            publishedAt: Timestamp.now(),
          } as any)
            .then(() => recordPublish())
            .then(() =>
              syncScreenRouteEntries(
                firestore,
                hostId,
                buildRouteEntries(candidateById),
                { user },
                // This screen is what the button publishes — so a placeholder
                // home page published here is the owner's from now on
                // (AGL-3478). Its subtree is only re-addressed.
                { published: screenId },
              ),
            )
            .then(() => {
              // Only when the screen was not already live (AGL-1561): this
              // same handler re-syncs the routing map when someone merely
              // RENAMES the path of an already-published screen, and a rename
              // is not an activation.
              if (!publishedPath) {
                trackEvent('site_published', { first_publish: firstPublish })
              }
              setSlugInput(null)
              enqueueSnackbar(
                collectionTemplatePublishMessage(
                  routesByScreenId.get(screenId),
                  { isTemplateScreen: isCollectionTemplate },
                ) ?? `Published at ${screenRoutePathToUrl(composedPath)}`,
                { variant: 'success', persist: false },
              )
            })
        : // Clearing the slug and pressing Unpublish takes THIS page off the
          // site and nothing else (AGL-3463): its own entry, its slug and its
          // published date go in one write, and pages nested under it keep
          // the addresses they have.
          unpublishScreenRoute(
            firestore,
            { hostId, screenId, user },
            { clearSlug: true },
          ).then(() => {
            setSlugInput(null)
            enqueueSnackbar(
              `Page unpublished${liveDescendantsToastClause(liveDescendantCount)}`,
              { variant: 'success', persist: false },
            )
          })
    await action.catch((e) => {
      enqueueSnackbar(`Error: ${JSON.stringify(e)}`, {
        variant: 'error',
        allowDuplicate: true,
      })
    })
  }, [
    recordPublish,
    slugConflict,
    unpublishedAncestor,
    reservedSegment,
    slugPathSeparator,
    normalizedSlug,
    composedPath,
    candidateById,
    buildRouteEntries,
    updateScreenDoc,
    firestore,
    hostId,
    screenId,
    enqueueSnackbar,
    isCollectionTemplate,
    publishedPath,
    routesByScreenId,
    user,
    liveDescendantCount,
    editingLiveVersion,
    carryCanvasIntoPublish,
  ])

  // One-click publish from the app bar (AGL-452). Publish points the live
  // site at the version being edited AND registers the routing entry;
  // Unpublish removes the routing entry but keeps the slug on the doc so
  // re-publishing is one click. The Properties dialog remains the place to
  // change the path itself.
  const handleTogglePublish = useCallback(async () => {
    try {
      if (publishedPath) {
        // This page's entry and nothing else (AGL-3463): pages nested under
        // it keep serving at their own addresses. The slug stays, so
        // re-publishing is one click; the published date goes in the same
        // write, or an unpublished screen reads as live everywhere the
        // console shows that date (AGL-2571).
        await unpublishScreenRoute(firestore, { hostId, screenId, user })
        enqueueSnackbar(
          `Page unpublished${liveDescendantsToastClause(liveDescendantCount)}`,
          { variant: 'success', persist: false },
        )
        return
      }
      if (!normalizedSlug) {
        setScreenDialog(true)
        enqueueSnackbar('Set the page path to publish it', {
          variant: 'info',
          persist: false,
        })
        return
      }
      if (
        slugConflict ||
        unpublishedAncestor ||
        reservedSegment ||
        slugPathSeparator
      ) {
        enqueueSnackbar(
          slugConflict
            ? 'Another page is already published at this path'
            : reservedSegment
              ? reservedScreenRouteMessage(reservedSegment)
              : slugPathSeparator
                ? SCREEN_SLUG_PATH_SEPARATOR_MESSAGE
                : 'Publish the parent page first',
          { variant: 'warning', persist: false },
        )
        return
      }
      // What the canvas shows goes into the version first (AGL-4209). This
      // button used to write only the route and the pointer, so a new page
      // with edits in its working draft went live as its stored, empty
      // version under a green "Published at". A refusal has said why, and the
      // route stays off.
      if (!(await carryCanvasIntoPublish())) return
      // Read before the two writes below, for the reason given in
      // `handlePublish`: the live routing map grows this entry as soon as the
      // sync lands (AGL-1588).
      const firstPublish = isFirstPublishedRoute(
        routingMap,
        defaultHomeScreenId,
      )
      await updateScreenDoc({
        slug: normalizedSlug,
        versionId,
        // See `handlePublish` — the published date belongs to the same write
        // as the routing entry (AGL-2571).
        publishedAt: Timestamp.now(),
      } as any)
      await recordPublish()
      await syncScreenRouteEntries(
        firestore,
        hostId,
        buildRouteEntries(candidateById),
        { user },
        // See `handlePublish`: a placeholder home page published here is the
        // owner's from now on (AGL-3478).
        { published: screenId },
      )
      // The one-click publish (AGL-452) reaches the routing map through
      // `syncScreenRouteEntries` rather than `publishScreenRoute`, so it does
      // not inherit that function's activation event (AGL-1561) — and it is
      // the publish button people actually use. Counted here explicitly.
      // The unpublish branch above returns before this point, and the two
      // guard clauses bail without writing, so only a route actually going
      // live is counted.
      trackEvent('site_published', { first_publish: firstPublish })
      enqueueSnackbar(
        collectionTemplatePublishMessage(routesByScreenId.get(screenId), {
          isTemplateScreen: isCollectionTemplate,
        }) ??
          `Published at ${screenRoutePathToUrl(composedPath as string)}`,
        { variant: 'success', persist: false },
      )
    } catch (e) {
      enqueueSnackbar(`Error: ${JSON.stringify(e)}`, {
        variant: 'error',
        allowDuplicate: true,
      })
    }
  }, [
    recordPublish,
    publishedPath,
    normalizedSlug,
    slugConflict,
    unpublishedAncestor,
    reservedSegment,
    slugPathSeparator,
    composedPath,
    candidateById,
    buildRouteEntries,
    updateScreenDoc,
    firestore,
    hostId,
    screenId,
    versionId,
    enqueueSnackbar,
    isCollectionTemplate,
    routesByScreenId,
    user,
    liveDescendantCount,
    carryCanvasIntoPublish,
  ])

  /**
   * SAVE & PUBLISH ON A PAGE THAT WAS NEVER PUBLISHED (AGL-4240).
   *
   * Creating a page stores its slug and registers no route (AGL-3021), so a
   * new page has no address until something writes its routing-map entry.
   * `saveAndPromote` writes the version and the pointer, never the route:
   * on its own it said "Saved and published" over a page that answered 404,
   * while the header Publish on the same page worked.
   *
   * So a page with no route publishes through the header Publish's own
   * handler: it carries the canvas into the version, writes the slug, the
   * published date and the route, and says "Published at /…". With no slug
   * it opens Page Properties and asks for one. A role that cannot publish
   * stays on the save-and-promote, which says the page is not live yet. An
   * email screen has no route to write.
   */
  const handleSaveAndPublish = useCallback(async () => {
    if (!isEmailScreen && !publishedPath && canPublish) {
      await handleTogglePublish()
      return
    }
    await saveAndPromote({ announce: true })
  }, [
    isEmailScreen,
    publishedPath,
    canPublish,
    handleTogglePublish,
    saveAndPromote,
  ])

  /** Is there a typed slug the screen document has not been told about? */
  const slugEdited =
    slugInput !== null && normalizedSlug !== screenResult?.data?.slug

  /**
   * COMMIT THE SLUG FIELD (AGL-2570).
   *
   * The Properties dialog holds two controls with two different commit
   * rules: Parent screen writes on change, while the Slug field wrote only
   * when the small Publish button beside it was pressed. `Done` saved the
   * CANVAS — a different document entirely — and closed over the typed slug
   * without a word, so a slug change made here was reported as saved
   * ("Already saved", from the canvas) and was not.
   *
   * So `Done` commits the field. What it will NOT do is change whether the
   * screen is on the live site, in either direction:
   *
   *  - already routed → the slug is stored and the routing map follows it,
   *    which is a RENAME of a live path and exactly what the dialog's own
   *    "Served at …" line has been promising.
   *  - not routed → the slug is stored and nothing is published. Publishing
   *    stays the Publish button's job, which is the whole of AGL-2571.
   *  - field cleared → refused. Emptying the field means unpublish, and
   *    `Done` is not the control for taking a page off the internet.
   *
   * Answers `false` when the dialog must stay open, i.e. the edit could not
   * be committed and closing would discard it all over again.
   */
  const commitSlugEdit = useCallback(async (): Promise<boolean> => {
    if (!slugEdited) {
      // Typed and typed back: drop the local value so the field re-reads the
      // document rather than holding a copy that can drift from it.
      setSlugInput(null)
      return true
    }
    if (
      slugConflict ||
      unpublishedAncestor ||
      reservedSegment ||
      slugPathSeparator
    ) {
      enqueueSnackbar(
        slugConflict
          ? 'Another page is already published at this path'
          : reservedSegment
            ? reservedScreenRouteMessage(reservedSegment)
            : slugPathSeparator
              ? SCREEN_SLUG_PATH_SEPARATOR_MESSAGE
              : 'Publish the parent page first',
        { variant: 'warning', persist: false },
      )
      return false
    }
    if (!normalizedSlug) {
      enqueueSnackbar(
        'Clearing the slug takes the page off your site — press Unpublish ' +
          'to do that',
        { variant: 'warning', persist: false },
      )
      return false
    }
    try {
      await updateScreenDoc({ slug: normalizedSlug } as any)
      // A live screen keeps serving, at its new address. `publishedAt` is
      // deliberately untouched: it records when the route went live, and a
      // rename is not a new publication.
      if (publishedPath) {
        await syncScreenRouteEntries(
          firestore,
          hostId,
          buildRouteEntries(candidateById, { publish: false }),
          { user },
        )
      }
      setSlugInput(null)
      enqueueSnackbar(
        publishedPath && composedPath
          ? `Now served at ${screenRoutePathToUrl(composedPath)}`
          : 'Slug saved — press Publish to put this page on your site',
        { variant: 'success', persist: false },
      )
      return true
    } catch (e) {
      enqueueSnackbar(`Error: ${JSON.stringify(e)}`, {
        variant: 'error',
        allowDuplicate: true,
      })
      return false
    }
  }, [
    slugEdited,
    slugConflict,
    unpublishedAncestor,
    reservedSegment,
    slugPathSeparator,
    normalizedSlug,
    composedPath,
    publishedPath,
    candidateById,
    buildRouteEntries,
    updateScreenDoc,
    firestore,
    hostId,
    enqueueSnackbar,
    user,
  ])

  const handleParentChange = useCallback(
    async (event) => {
      const value = event.target.value as string
      const nextParentId = value === '__none__' ? undefined : value
      if (wouldCreateScreenCycle(screenId, nextParentId, screensById)) {
        return enqueueSnackbar(
          "A page can't be nested inside itself or its own children",
          { variant: 'warning', persist: false },
        )
      }
      const nextById = {
        ...screensById,
        [screenId]: { ...screensById[screenId], parentId: nextParentId },
      }
      const nextSelfPath = composeScreenRoutePath(screenId, nextById)
      const owner = nextSelfPath
        ? blockingRouteOwner(routingMap, nextSelfPath, defaultHomeScreenId)
        : undefined
      if (owner && owner !== screenId) {
        return enqueueSnackbar(
          `Another page is already published at ${screenRoutePathToUrl(nextSelfPath as string)}`,
          { variant: 'warning', persist: false },
        )
      }
      await updateScreenDoc({
        parentId: nextParentId ?? (deleteField() as any),
      } as any)
        .then(() =>
          syncScreenRouteEntries(
            firestore,
            hostId,
            // A MOVE, not a publish (AGL-2571): live paths are rewritten to
            // follow the new parent, and a screen nobody has published stays
            // out of the routing map. Without this, assigning a parent to an
            // unpublished screen that merely carried a slug put it on the live
            // site — and the toolbar, which reads that map, then offered
            // `Unpublish` and a `Live` link for a page that 404s.
            buildRouteEntries(nextById, { publish: false }),
            { user },
          ),
        )
        .then(() => {
          const verb = nextParentId ? 'Parent page assigned' : 'Parent page removed'
          enqueueSnackbar(
            // A live page whose new chain composes no address keeps the one
            // it has (AGL-3463) — say so, or the move reads as an unpublish.
            publishedPath && !nextSelfPath
              ? `${verb} — still served at ${screenRoutePathToUrl(publishedPath)}` +
                  ', its address until you publish it again'
              : publishedPath && nextSelfPath && nextSelfPath !== publishedPath
                ? `${verb} — now served at ${screenRoutePathToUrl(nextSelfPath)}`
                : verb,
            { variant: 'success', persist: false },
          )
        })
        .catch((e) => {
          enqueueSnackbar(`Error: ${JSON.stringify(e)}`, {
            variant: 'error',
            allowDuplicate: true,
          })
        })
    },
    [
      screenId,
      screensById,
      routingMap,
      publishedPath,
      defaultHomeScreenId,
      buildRouteEntries,
      updateScreenDoc,
      firestore,
      hostId,
      enqueueSnackbar,
      user,
    ],
  )

  const handlePreview = useCallback(async () => {
    const ids = {
      hostId: hostId as string,
      kind: 'screen' as const,
      docId: screenId,
      versionId,
    }
    /**
     * Preview what the site will render: the draft screen composed through
     * its whole layout CHAIN, since a layout may itself render inside
     * another (AGL-703).
     *
     * Fetched here rather than through hooks because the chain's length is
     * only known by walking it, and a hook count cannot vary. The already
     * subscribed layout supplies the first link, so the common case (no
     * nesting) makes no extra read at all.
     */
    const chain: Aglyn.LayoutChainEntry[] = []
    if (layoutId) {
      chain.push({
        layoutId: String(layoutId),
        nodes: layoutVersionResult?.data?.nodes as any,
        // The layout's properties (AGL-2893), applied with this version's
        // values below, exactly as the published page applies them.
        props: (layoutVersionResult?.data as Aglyn.AglynLayoutVersion | undefined)
          ?.props,
      })
      const seen = new Set<string>([String(layoutId)])
      let parentId = layoutResult?.data?.layoutId
      while (
        parentId &&
        !seen.has(String(parentId)) &&
        chain.length < MAX_LAYOUT_CHAIN_DEPTH
      ) {
        seen.add(String(parentId))
        try {
          const layoutSnapshot = await getDoc(
            doc(
              firestore,
              'hosts',
              hostId as string,
              'layouts',
              String(parentId),
            ),
          )
          const parentVersionId = layoutSnapshot.get('versionId')
          if (!parentVersionId) break
          const versionSnapshot = await getDoc(
            doc(
              firestore,
              'hosts',
              hostId as string,
              'layouts',
              String(parentId),
              'versions',
              String(parentVersionId),
            ),
          )
          // Decoded (AGL-1397). The immediate layout above arrives through
          // `useLayoutVersion`'s converter and is already a node map; this
          // raw `getDoc` walks the GRANDPARENT chain with no converter, so
          // every ancestor came back as a `Bytes` and composed to nothing —
          // preview silently lost the outer chrome.
          chain.push({
            layoutId: String(parentId),
            nodes: decodeStoredNodes(versionSnapshot.get('nodes')),
            props: versionSnapshot.get('props'),
          })
          parentId = layoutSnapshot.get('layoutId')
        } catch (error) {
          // A preview is worth showing without the outer chrome; it is not
          // worth failing over.
          console.error(error)
          break
        }
      }
    }
    // The page's layout style overrides as the canvas holds them now, saved
    // or not — Preview shows what the author is looking at (AGL-3286).
    const previewScreen = extractLayoutStyleOverrides(
      canvas.toJSON().nodes as Record<string, any>,
    )
    const composed = composeLayoutChainWithProps(
      chain as any,
      previewScreen.nodes as any,
      (result?.data as Aglyn.AglynScreenVersion | undefined)?.layoutPropValues,
      previewScreen.layoutStyleOverrides,
    )
    writePreviewState(ids, composed as any, hostTheme)
    window.open(
      buildRoute(Route.SCREEN_PREVIEW, { orgSlug, host, screenId, versionId }),
      previewWindowName(ids),
    )
  }, [
    hostId,
    screenId,
    versionId,
    layoutId,
    layoutResult?.data?.layoutId,
    layoutVersionResult?.data,
    result?.data,
    firestore,
    hostTheme,
    orgSlug,
    host,
  ])

  // Id-based screen links: the canvas resolves hrefs from the live routing
  // map (rendered, never navigable in the editor), and the Attributes panel
  // uses the same context to list screens in the screen-select field.
  // What the SITE serves, not what publishing wrote (AGL-1998): a picker that
  // offers a path the tenant router 404s hands the author a dead anchor.
  const linkableRoutes = useScreenLinkRoutes({
    templates: collectionTemplates,
    routingMap,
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

  useEffect(() => {
    if (hasError) {
      enqueueSnackbar(`Error: ${error?.message}`, {
        variant: 'error',
        allowDuplicate: true,
      })
    } else if (notFound) {
      enqueueSnackbar('404: Page not found', {
        variant: 'error',
        allowDuplicate: true,
      })
    }
  }, [enqueueSnackbar, hasError, error, notFound])

  // File ▸ Discard changes… (AGL-3723): back to the stored document, drafts dropped.
  const discardMenuItem = useDiscardChangesMenuItem({
    noun: 'page',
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
              <BesignerDraftAlertComponent
                draft={draft}
                noun="page"
                remoteChanged={remoteChanged}
              />
              {/* Email documents run no client JS (AGL-587): disable interaction
        capabilities so the attributes panel never offers the section. */}
              <InteractionsProvider
                hostId={hostId}
                screenId={screenId}
                disabled={screenKind === 'email'}
              >
                <BesignerMediaPickerProvider hostId={hostId}>
                {/* A record template draws for one of its records (AGL-3475). */}
                <BesignerPageRecordProvider hostId={hostId} screenId={screenId}>
                {/* The Attributes panel's plugin section (AGL-2940): the
                    designer draws whatever this context carries under the
                    selected element's fields, and this is the one place
                    that knows what a plugin widget is. */}
                <BesignerInspectorExtrasContext.Provider value={inspectorExtras}>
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
                        current={{ kind: 'screen', id: screenId }}
                      />
                    }
                    // appBarSuffix={'Besigner'}
                    actionsPrefix={
                      <>
                        <Tooltip
                          title={
                            !canPublish
                              ? publishBlock
                              : publishedPath && isCollectionTemplate
                                ? templateRoutes
                                  ? `Live — this template renders ${templateRoutes}`
                                  : 'Live as a collection template — no path of its own'
                                : publishedPath
                                  ? `Live at ${screenRoutePathToUrl(publishedPath)}`
                                  : 'Publish this version to your site'
                          }
                        >
                          <span>
                            <Button
                              size="small"
                              variant={publishedPath ? 'outlined' : 'contained'}
                              color="primary"
                              disabled={!canPublish}
                              onClick={handleTogglePublish}
                              sx={{
                                mr: 1,
                                whiteSpace: 'nowrap',
                                flexShrink: 0,
                              }}
                            >
                              {publishedPath ? 'Unpublish' : 'Publish'}
                            </Button>
                          </span>
                        </Tooltip>
                        <BesignerFunctionsButton hostId={hostId} />
                        <BesignerVersionsComponent
                          hostId={hostId}
                          parent={{ kind: 'screen', id: screenId }}
                          versionId={versionId}
                          publishedVersionId={screenResult?.data?.versionId}
                          actionsRef={versionsActions}
                        />
                      </>
                    }
                    backButton={
                      {
                        component: AppLink,
                        componentVariant: 'naked',
                        href: detailUrl,
                      } as any
                    }
                    centerNavigationItems={[
                      // {
                      //   id: 'center-nav-site-picker',
                      //   children: ,
                      // },
                      {
                        id: 'center-nav-file',
                        children: 'File',
                        // Href: '/besigner',
                        items: [
                          {
                            id: 'center-nav-file-save',
                            icon: saveAvailable
                              ? { path: ICON_VARIANT_MODIFY_SAVE.path }
                              : { path: ICON_VARIANT_SYMBOL_CONFIRMED.path },
                            children: saveAvailable ? 'Save' : 'Up to Date',
                            // The menu's Save means the same thing the
                            // toolbar's does: on an email screen that is
                            // save-and-promote, everywhere else the plain
                            // version save.
                            onClick: isEmailScreen
                              ? handleSaveAndPublish
                              : handleSave,
                          },
                          discardMenuItem,
                          {
                            id: 'center-nav-file-close',
                            children: 'Close',
                            href: detailUrl,
                            component: AppLink,
                            componentVariant: 'naked',
                            ListItemTextProps: { inset: true },
                          },
                          {
                            type: 'divider',
                          },
                          {
                            id: 'center-nav-file-new-version',
                            children: 'New version',
                            // Deferred to the versions panel (AGL-1218): it owns the
                            // `versioning` entitlement check, the refusal to snapshot a
                            // dirty canvas, and the name dialog. Read at click time, so
                            // the mount order of the app bar does not matter.
                            onClick: () =>
                              versionsActions.current?.createVersion(),
                            ListItemTextProps: { inset: true },
                          },
                          {
                            type: 'divider',
                          },
                          {
                            id: 'center-nav-edit-properties',
                            icon: {
                              path: ICON_VARIANT_APP_SETTINGS.path,
                            },
                            children: 'Page Properties',
                            onClick: () => setScreenDialog(true),
                          },
                        ],
                      },
                      {
                        id: 'center-nav-edit',
                        children: 'Edit',
                        // Href: '/besigner',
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
                            children: 'Repair page',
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
                        // Href: '/besigner',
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
                    {/* `hasError`, not the raw `error` (AGL-1066): a refused read that
            still has the screen cached must keep rendering the canvas rather
            than replace an author's open document with "Not found". */}
                    {hasError || notFound ? (
                      <Stack
                        sx={{
                          alignItems: 'center',
                          justifyContent: 'center',
                        }}
                      >
                        <Typography>{'Not found'}</Typography>
                      </Stack>
                    ) : status === 'loading' || awaitingServer ? (
                      LOADING_OVERLAY_ELEMENT
                    ) : (
                      <>
                        <CollaboratorOverlays entries={presence.entries} />
                        <BesignerAppBarComponent
                          detailsUrl={detailUrl}
                          presence={<PresenceAvatars presence={presence} />}
                          onSave={
                            // An email screen's only reader is the campaign
                            // send path, which follows the version pointer —
                            // so its Save promotes, always, and the control
                            // collapses to a single button (no publish
                            // handler means no draft/publish split to offer).
                            isEmailScreen
                              ? handleSaveAndPublish
                              : editingLiveVersion
                                ? handleSaveDraft
                                : handleSave
                          }
                          onSaveAndPublish={
                            isEmailScreen ? undefined : handleSaveAndPublish
                          }
                          // Live only when the parent's pointer names THIS version.
                          livePublished={livePublished}
                          onPreview={handlePreview}
                          liveUrl={liveUrl}
                          onLiveClick={teamOnlyLivePageClick({
                            user,
                            hostId,
                            host: hostResult?.data,
                            screenId,
                            liveUrl,
                          })}
                          liveUnavailableReason={liveUnavailableReason}
                          onPropertiesEdit={() => setScreenDialog(true)}
                          saveBlockedReason={saveBlockedReason}
                          saveAvailable={saveAvailable}
                          // Save draft writes the draft document, not
                          // this version, so the canvas never reads
                          // clean while a draft is waiting — this is
                          // what still lets the button say Publish
                          // (AGL-3271).
                          draftSaved={workingDraftSaved}
                        />
                        {/* Surfaced as soon as their save lands, not on Save — finding
                out after twenty more minutes of editing is the bad
                version of this (AGL-674). */}
                        {remoteChanged && !draft.available ? (
                          <BesignerConflictAlertComponent noun="page" />
                        ) : null}
                        {/* Held or flagged by the page review (AGL-3374):
                            what visitors see, and what the owner can do. */}
                        <PageHoldBanner
                          hostId={hostId}
                          target={{ type: 'screen', id: screenId }}
                          sx={{ position: 'relative', zIndex: 'appBar' }}
                        />
                        {/* Around the layout banner as well as the canvas: the
                            banner's restyle picker lists the layout's
                            elements from this context, and outside it the
                            picker found none and stayed disabled. */}
                        <LayoutChromeContext.Provider
                          value={chromeContextValue}
                        >
                        {layoutId ? (
                          <Alert
                            severity="info"
                            // One line on a phone: the layout's name and the
                            // two ways into it. The sentence wrapped to four
                            // lines there, over the canvas it describes, and
                            // the layout's own elements now offer the same
                            // two things when tapped.
                            icon={compact ? false : undefined}
                            sx={(theme) => ({
                              borderRadius: 0,
                              // Stack above the canvas selection overlays.
                              position: 'relative',
                              zIndex: 'appBar',
                              ...(compact
                                ? {
                                    py: 0,
                                    px: 1.5,
                                    alignItems: 'center',
                                    // The console theme puts an Alert's
                                    // actions on a line of their own below
                                    // `sm`. Two short words fit beside the
                                    // name, which gives way instead.
                                    [theme.breakpoints.down('sm')]: {
                                      flexWrap: 'nowrap',
                                    },
                                    '& .MuiAlert-message': {
                                      py: 0.75,
                                      flex: '1 1 auto',
                                      minWidth: 0,
                                    },
                                    '& .MuiAlert-action': {
                                      pt: 0,
                                      mr: 0,
                                      alignItems: 'center',
                                      [theme.breakpoints.down('sm')]: {
                                        flexBasis: 'auto',
                                        flexShrink: 0,
                                      },
                                    },
                                  }
                                : {}),
                            })}
                            action={
                              <Stack direction="row" spacing={0.5}>
                                {/* The page may restyle the layout's elements
                                    for itself (AGL-3286) — content stays the
                                    layout's. */}
                                <LayoutStylePickerButton
                                  layoutId={layoutId}
                                  layoutName={layoutName}
                                  label={compact ? 'Restyle' : undefined}
                                />
                                <Button
                                  color="inherit"
                                  size="small"
                                  component={AppLink}
                                  componentVariant="naked"
                                  nativeButton={false}
                                  disabled={!layoutEditHref}
                                  href={layoutEditHref}
                                >
                                  {compact ? 'Edit' : 'Edit layout'}
                                </Button>
                              </Stack>
                            }
                          >
                            {compact ? (
                              <Typography variant="body2" noWrap>
                                {`Layout "${layoutName ?? layoutId}"`}
                              </Typography>
                            ) : (
                              `Shared layout "${
                                layoutName ?? layoutId
                              }" frames this page — its content is locked here, but you can restyle its elements for this page, or click one to edit the layout in a new tab.`
                            )}
                          </Alert>
                        ) : null}
                          <WorkspaceEditorComponent>
                            <ViewportRootComponent>
                              <ViewportCanvasComponent />
                            </ViewportRootComponent>
                          </WorkspaceEditorComponent>
                        </LayoutChromeContext.Provider>
                      </>
                    )}
                  </MainLayout>
                  <PropertiesDialogComponent
                    open={screenDialog}
                    onClose={() => {
                      // Dismissing without `Done` reverts the field, rather
                      // than keeping a typed slug the document never received
                      // — which is what let a phantom value survive into the
                      // next time the dialog was opened (AGL-2570).
                      setSlugInput(null)
                      setScreenDialog(false)
                    }}
                    onActionClick={async () => {
                      // The slug first, and only then the canvas save whose
                      // "Already saved" used to be mistaken for it (AGL-2570).
                      // A refused edit holds the dialog open — closing over it
                      // is how the value was lost in the first place.
                      if (!(await commitSlugEdit())) return
                      await handleSave()
                      setScreenDialog(false)
                    }}
                  >
                    <Stack spacing={1} sx={{ px: 3, pb: 3 }}>
                      <Typography variant="subtitle2">
                        {'Publishing'}
                      </Typography>
                      <Typography variant="caption" color="text.secondary">
                        {
                          'The slug is this page\'s own path segment; nesting under a parent page composes the full path (parent "company" + slug "about" → /company/about). A group adds nothing to the path. Use "/" for the home page. Clearing the slug and pressing Unpublish takes this page off the site; pages nested under it keep their own addresses.'
                        }
                      </Typography>
                      <TextField
                        select
                        size="small"
                        label="Parent page"
                        value={parentId ?? '__none__'}
                        onChange={handleParentChange}
                      >
                        <MenuItem value="__none__">
                          {'None (top level)'}
                        </MenuItem>
                        {parentOptions.map((screen) => (
                          <MenuItem key={screen.$id} value={screen.$id}>
                            {isScreenGroup(screen)
                              ? `${screen.displayName ?? screen.$id} (group)`
                              : (screen.displayName ?? screen.$id)}
                          </MenuItem>
                        ))}
                      </TextField>
                      <Stack
                        direction="row"
                        spacing={1}
                        sx={{ alignItems: 'flex-start' }}
                      >
                        <TextField
                          size="small"
                          label="Slug"
                          fullWidth
                          value={slugValue}
                          onChange={(e) => setSlugInput(e.target.value)}
                          error={Boolean(
                            slugConflict ||
                            unpublishedAncestor ||
                            reservedSegment ||
                            slugPathSeparator,
                          )}
                          helperText={
                            slugPathSeparator
                              ? SCREEN_SLUG_PATH_SEPARATOR_MESSAGE
                              : slugConflict
                              ? 'Another page already uses this path'
                              : reservedSegment
                                ? reservedScreenRouteMessage(
                                    reservedSegment,
                                  )
                                : unpublishedAncestor
                                  ? 'A parent page has no slug yet — publish the parent first'
                                  : isCollectionTemplate
                                    ? templateRoutes
                                      ? `A collection template — renders ${templateRoutes}, not this path`
                                      : 'A collection template — not served at a path of its own'
                                    : // PRESENT TENSE ONLY FOR WHAT IS LIVE
                                      // (AGL-2570). This line read "Served at
                                      // /x" the moment a character was typed,
                                      // for a value no document had yet
                                      // received and, on an unpublished
                                      // screen, for an address that 404s — the
                                      // dialog asserting a fact about the live
                                      // site from a text field.
                                      composedPath === publishedPath &&
                                        composedPath
                                      ? `Served at ${screenRoutePathToUrl(composedPath)}`
                                      : composedPath && publishedPath
                                        ? `Served at ${screenRoutePathToUrl(publishedPath)} — Done moves it to ${screenRoutePathToUrl(composedPath)}`
                                        : composedPath
                                          ? `Not published — Publish puts this page at ${screenRoutePathToUrl(composedPath)}`
                                          : publishedPath
                                            ? `Currently published at ${screenRoutePathToUrl(publishedPath)}`
                                            : 'Not published'
                          }
                        />
                        <Button
                          size="small"
                          variant="outlined"
                          onClick={handlePublish}
                          disabled={Boolean(
                            slugConflict ||
                            unpublishedAncestor ||
                            reservedSegment ||
                            slugPathSeparator ||
                            (!normalizedSlug && !publishedPath),
                          )}
                          sx={{ mt: 0.5, flexShrink: 0 }}
                        >
                          {normalizedSlug ? 'Publish' : 'Unpublish'}
                        </Button>
                      </Stack>
                      <Typography variant="subtitle2">
                        {'Shared layout'}
                        {/* AGL-2167 — binding a layout is the one control here whose
                effect is invisible on this screen's own canvas until it is
                set, and nesting rules are not guessable from a picker. */}
                        <HelpTip
                          title="Pages & layouts"
                          excerpt="A layout wraps this page in shared chrome — appbar, footer — maintained once. Layouts can nest; the page renders in the innermost slot."
                          href={besignerDocsUrl('layouts', '#what-a-layout-is')}
                          sx={{ ml: 0.25, fontSize: '0.9em' }}
                        />
                      </Typography>
                      <Typography variant="caption" color="text.secondary">
                        {
                          'Wraps this VERSION in chrome (appbar, footer, …) maintained once for every bound page. Applies per version — publishing this version brings its layout with it. Saved immediately.'
                        }
                      </Typography>
                      <TextField
                        select
                        size="small"
                        label="Layout"
                        value={
                          versionLayoutBound
                            ? (layoutId ?? '__none__')
                            : '__inherit__'
                        }
                        onChange={handleLayoutChange}
                      >
                        <MenuItem value="__inherit__">
                          {screenResult?.data?.layoutId
                            ? `Inherit from page (${
                                (layoutOptions ?? []).find(
                                  (layout) =>
                                    layout.$id === screenResult.data?.layoutId,
                                )?.displayName ?? screenResult.data.layoutId
                              })`
                            : 'Inherit from page (none)'}
                        </MenuItem>
                        <MenuItem value="__none__">{'None'}</MenuItem>
                        {(layoutOptions ?? []).map((layout) => (
                          <MenuItem key={layout.$id} value={layout.$id}>
                            {layout.displayName ?? layout.$id}
                          </MenuItem>
                        ))}
                      </TextField>
                      {/* The layout's properties, set for this version
                          (AGL-2893) with the controls the Attributes panel
                          uses. Keyed by the binding, so switching layouts
                          starts from that layout's stored values. */}
                      <ScreenLayoutProperties
                        key={layoutId ?? '-no-layout-'}
                        links={layoutPropertyLinks}
                        stored={
                          (result?.data as Aglyn.AglynScreenVersion | undefined)
                            ?.layoutPropValues
                        }
                        onSave={handleLayoutValuesSave}
                      />
                      <Typography variant="subtitle2">
                        {'SEO'}
                        {/* AGL-2167 — these three fields are per-screen overrides of
                site-wide defaults, and nothing on this panel says so or
                says where the defaults live. */}
                        <HelpTip
                          title="SEO"
                          excerpt="Per-page overrides of the site's SEO defaults. Left empty, a page falls back to the site-wide title pattern and social card."
                          href={besignerDocsUrl('seo', '#per-screen-seo')}
                          sx={{ ml: 0.25, fontSize: '0.9em' }}
                        />
                      </Typography>
                      <Typography variant="caption" color="text.secondary">
                        {'Search and social metadata for this page. Saved separately ' +
                          'from the canvas.'}
                      </Typography>
                      <ScreenSeoDraftFields
                        store={seoDrafts}
                        hostId={hostId}
                        saved={(screenResult?.data as any)?.seo}
                        onSave={handleSeoSave}
                        // Held while the screen read is the cache's (AGL-4047).
                        checkingText={
                          isSeedChecking({
                            fromCache: screenResult?.fromCache,
                            unreadable: screenResult?.status === 'error',
                          })
                            ? seedCheckingText('SEO settings')
                            : undefined
                        }
                      />
                      <Typography variant="subtitle2">
                        {'Password protection'}
                      </Typography>
                      <Typography variant="caption" color="text.secondary">
                        {(screenResult?.data as any)?.protection?.passwordHash
                          ? 'This page is password-protected. Enter a new password to ' +
                            'change it, or save empty to remove protection.'
                          : 'Visitors must enter this password to view the published ' +
                            'page. Leave empty for public.'}
                      </Typography>
                      <Stack
                        direction="row"
                        spacing={1}
                        sx={{ alignItems: 'center' }}
                      >
                        <TextField
                          size="small"
                          type="password"
                          label="Password"
                          value={protectPassword ?? ''}
                          onChange={(e) => setProtectPassword(e.target.value)}
                          sx={{ flex: 1 }}
                        />
                        <Button
                          size="small"
                          variant="outlined"
                          onClick={handleProtectionSave}
                          disabled={protectPassword == null}
                        >
                          {'Save'}
                        </Button>
                      </Stack>
                      {/* What a plugin makes of the page itself (AGL-3475):
                          a record template's dataset, base and fields. */}
                      <PluginWidgetSlot
                        slot="besignerPageProperties"
                        hostId={hostId}
                        orgId={orgId}
                        screenId={screenId}
                        screenKind={typeof screenKind === 'string' ? screenKind : undefined}
                      />
                    </Stack>
                  </PropertiesDialogComponent>
                  {Boolean(canvas.rootNode && jsonOpen) && (
                    <JsonEditor
                      open={Boolean(canvas.rootNode && jsonOpen)}
                      onClose={closeJsonEditor}
                      onSave={handleJsonSave}
                      defaultValue={canvas.nestedNodes as any}
                    />
                  )}
                </BesignerInspectorExtrasContext.Provider>
                </BesignerPageRecordProvider>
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

BesignerPage.displayName = 'Page:Besigner'

export default withSitePlugins(withBesignerContext(observer(BesignerPage)))
