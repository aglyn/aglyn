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

import type * as Aglyn from '@aglyn/aglyn'
import {
  checkEntitlement,
  defaultMediaScopeOf,
  defaultScopeForNewResource,
  describeSharing,
  folderDepth,
  hostScopeToken,
  isOrgWideScope,
  isSiblingNameTaken,
  MEDIA_ALT_MAX_LENGTH,
  MEDIA_FOLDER_MAX_DEPTH,
  mediaFilterKeys,
  mediaFolderChoices,
  narrowsScope,
  newMediaFolderDoc,
  normalizeFolderName,
  normalizeMediaTags,
  ORG_SCOPE_TOKEN,
  planLabelGrantingFeature,
  planLegacyFolderMigration,
  wouldCreateCycle,
} from '@aglyn/aglyn'
import {
  pluginHostCollectionLabel,
  pluginHostCollectionRouteSlug,
} from '@aglyn/aglyn/plugin-manager/plugin-host-collections'
import { hostDisplayDomain } from '../../constants/tenant-links'
import { holdsSiteKey } from '@aglyn/aglyn/app-utils/host-permissions'
import { permissionRefusalText } from '@aglyn/aglyn/app-utils/org-permissions'
import { AppLink, useConfirmationContext } from '@aglyn/shared-ui-jsx'
import { BlockedControl } from '@aglyn/shared-ui-jsx/components/blocked-control.component'
import {
  SiteSharingField,
  type SiteSharingValue,
} from '@aglyn/shared-ui-jsx/components/site-sharing-field.component'
import ListFilterChips from '@aglyn/shared-ui-jsx/components/list-filter-chips.component'
import ListQueryNotices from '@aglyn/shared-ui-jsx/components/list-query-notices.component'
import { ListTable } from '@aglyn/shared-ui-jsx/components/list-table.component'
import {
  hiddenFilterVisibility,
  type ListFilterRequest,
  listFilterOperatorLabel,
} from '@aglyn/shared-ui-jsx/const/list-filter'
import {
  type ListFilterClause,
  type ListFilterOption,
  listFilterGridColumns,
  listSelectCodec,
} from '@aglyn/shared-ui-jsx/const/list-grid-filter'
import { useListGridFilter } from '@aglyn/shared-ui-jsx/hooks/use-list-grid-filter'
// Subpath, not the barrel: the empty state is console-only and the barrel
// rule in `shared-ui-jsx/src/index.ts` is enforced in CI.
import EmptyStateComponent from '@aglyn/shared-ui-jsx/components/empty-state.component'
import { useSnackbar } from '@aglyn/shared-ui-snackstack'
import AddIcon from '@mui/icons-material/Add'
import CloudUploadIcon from '@mui/icons-material/CloudUpload'
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutlined'
import GridViewIcon from '@mui/icons-material/GridView'
import ViewListIcon from '@mui/icons-material/ViewList'
import {
  DndContext,
  type DragEndEvent,
  PointerSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
} from '@dnd-kit/core'
import {
  Alert,
  Box,
  Breadcrumbs,
  Button,
  Checkbox,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Drawer,
  FormControlLabel,
  IconButton,
  LinearProgress,
  Link,
  Menu,
  MenuItem,
  Stack,
  Switch,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Tooltip,
  Typography,
} from '@mui/material'
import {
  getGridSingleSelectOperators,
  type GridColumnVisibilityModel,
} from '@mui/x-data-grid'
import {
  collection,
  doc,
  getCountFromServer,
  getDoc,
  limit,
  query,
  type QueryConstraint,
  type QueryDocumentSnapshot,
  serverTimestamp,
  startAfter,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore'
import {
  type ChangeEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import {
  useFirestore,
  useScopeTokens,
  useUser,
} from '@aglyn/tenant-feature-instance'
import { useOrgMemberOptions } from '@aglyn/tenant-feature-instance/hooks/use-org-member-options'
import { listQueryConstraints } from '@aglyn/tenant-feature-instance/hooks/use-list-query'
import { authorizedFetch } from '@aglyn/shared-util-http/authorized-token'
import useCurrentOrg from '../../hooks/use-current-org'
import useFirestoreCollection from '../../hooks/use-firestore-collection'
import useFirestoreDoc from '../../hooks/use-firestore-doc'
import useHostActivityLogger from '../../hooks/use-host-activity-logger'
import useOrgHosts from '../../hooks/use-org-hosts'
import {
  ALL_EXCEPT_MEDIA_NOTE,
  type LimitAccessUsage,
  limitAccessUsageOf,
  mediaSharingChoiceOf,
  mediaSharingKey,
  mediaSharingPreview,
} from './media-sharing'
import useOrgPermissions from '../../hooks/use-org-permissions'
import {
  compressesImagesOnUpload,
  MEDIA_UPLOAD_UNCOMPRESSED_PERMISSION,
} from '@aglyn/aglyn/app-utils/media-upload-compression'
import {
  MEDIA_COMPRESSION_OFF_TEXT,
  MEDIA_COMPRESSION_ON_TEXT,
} from './org-media-compression-card.component'
import firestoreOneShotRetry from '../../utils/firestore-one-shot-retry'
import {
  getDocBounded,
  getDocsBounded,
} from '@aglyn/tenant-feature-instance/hooks/firebase/firestore-bounded-read'
import { settleMediaPageRead } from './media-page-read'
import { imageEditCopyName } from '@aglyn/aglyn/app-utils/image-edit'
import { mediaSrc, mediaThumbnailSrc } from '@aglyn/aglyn/app-utils/media-src'
import { mediaOriginalSrc } from '@aglyn/aglyn/app-utils/media-ref'
import { mediaLibraryBytes } from '@aglyn/aglyn/app-utils/visitor-upload'
import { probeVideoFile } from '../../utils/video-probe'
import PluginWidgetSlot from '../plugin-widget-slot.component'
import { MediaFileInfo } from './media-file-info.component'
import {
  readAnalyticsDays,
  recentDayIds,
  sumAssetUsage,
  type MediaDayMedia,
} from '../../utils/analytics-day-cache'
import { useReleaseFlag } from '../../hooks/use-release-flags'
import {
  isAllowedUploadType,
  isAudioUploadType,
  isVideoUploadType,
  MEDIA_UPLOAD_KIND_LABELS,
  mediaPickerKindOf,
  mediaUploadKind,
  normalizeUploadContentType,
  SIGNED_UPLOAD_THRESHOLD_BYTES,
  requiresFileUploadEntitlement,
  uploadAcceptAttribute,
  uploadAcceptForKind,
  uploadAcceptForPickerKind,
  uploadTypesMessage,
  VIDEO_UPLOADS_PAUSED_MESSAGE,
  VIDEO_UPLOADS_RELEASE_FLAG,
} from '../../utils/media-upload-limits'
import { buildRoute, Route } from '../../constants/route-links'
import { useOrgSlug } from '../../hooks/use-org-scope'
import { ImageEditorDialog } from './image-editor-dialog.component'
import { MediaAssetCard } from './media-asset-card.component'
import { useMediaQuarantine } from './use-media-quarantine'
import { MediaAudioRightsDialog } from './media-audio-rights-dialog.component'
import { AUDIO_RIGHTS_FIELD } from '../../utils/media-audio-rights'
import { confirmMediaDelete } from './media-delete-confirm.component'
import { confirmLimitAccess } from './media-limit-access-confirm.component'
import {
  deletedMediaMessage,
  deleteFailureMessage,
  restoredMediaMessage,
  restoreFailureMessage,
} from './media-delete-copy'
import { MediaFolderCard } from './media-folder-card.component'
import { MediaFolderRail } from './media-folder-rail.component'
import { MediaLibraryUsage } from './media-library-usage.component'
import {
  formatMediaBytes,
  type MediaFilesPlace,
  mediaStorageLimitMessage,
  mediaUploadStorageVerdict,
} from './media-storage-copy'
import { useMediaStorageBand } from './use-media-storage-band'
import {
  movedMediaMessage,
  moveFailureMessage,
  partialMoveMessage,
} from './media-move-copy'
import {
  MEDIA_ALT_OPTIONS,
  MEDIA_ORIENTATION_OPTIONS,
  MEDIA_FILTER_HEADERS,
  MEDIA_SORT_LABELS,
  MEDIA_SORTS,
  MEDIA_TYPE_OPTIONS,
  mediaFilterFields,
  mediaFolderDescendants,
  mediaIdSearch,
  mediaQuery,
  type MediaSort,
  mediaSortOf,
} from '@aglyn/aglyn/app-utils/media-filter'
import { mediaKindOf } from '@aglyn/aglyn/app-utils/media-metadata'
import {
  mediaListColumns,
  mediaSortFromModel,
  mediaSortModel,
} from './media-list-view.component'
import { useMediaLibraryView } from './use-media-library-view'
import {
  EMPTY_MEDIA_SELECTION,
  forgetMediaSelection,
  type MediaSelectionState,
  nextMediaSelection,
} from './media-selection'
import {
  addMediaTag,
  describeMediaDelivery,
  removeMediaTag,
} from './media-detail-copy'
import { mediaUndoAction } from './media-undo-action'
import type { MediaLibraryDirection } from '@aglyn/aglyn/app-utils/media-library-move'
import { MediaLibraryMoveDialog } from './media-library-move-dialog.component'
import { moveToOtherLibraryLabel } from './media-library-move-copy'
import { useMediaPages } from './use-media-pages'
import {
  coverageOf,
  type MediaScanCoverage,
  usagePanelEmptyMessage,
} from './media-usage-copy'

export interface MediaLibraryComponentProps {
  /** Host scope — the site's own library. Mutually exclusive with orgId. */
  hostId?: string
  /** Org scope: the organization's shared library (same features). */
  orgId?: string
  /** When set, clicking an item selects it instead of exposing row actions. */
  onSelect?: (media: Aglyn.AglynHostMedia) => void
  /** With `onSelect`: the file the picker is showing, marked on its card. */
  pickedId?: string
  /**
   * Restrict the ORG library to what one site may actually render
   * (AGL-1045). Set by the picker: you can only place an asset the target
   * site is allowed to use, regardless of how much the person browsing can
   * see. An agency owner sees every internal asset in the org library — but
   * not while choosing an image for a client's page, where placing one
   * would 404 on that site's domain.
   *
   * Filtering by the TARGET host's tokens also satisfies the AGL-1042
   * rules: `['org', 'host:{target}']` is a subset of the viewer's own
   * tokens whenever they can edit that site at all, so every returned doc
   * passes their check too.
   */
  forHostId?: string
  /**
   * Narrow the library to one kind of file (AGL-2953), for a picker whose
   * field can hold nothing else: a video source, a poster still.
   *
   * The value is one of the Type filter's own, and the library behaves as if
   * that filter were set and could not be changed. The query and the
   * client-side pass both read it, the Type control shows it and is disabled,
   * and uploads offer and accept only that kind, a drop included. Absent, the
   * library lists every file and the Type filter belongs to the person using
   * it.
   */
  kind?: Aglyn.MediaPickerKind
  /**
   * The site and workspace a file here can move between (the site's Media
   * page passes both tabs the same pair). Set, the drawer and a selection
   * offer "Move to this site's library" from the organization library, or
   * "Move to organization library" from the site's. Absent (the workspace
   * Media page, a picker), there is no other library to name.
   */
  libraryMove?: { orgId: string; hostId: string }
}

/**
 * How a library narrowed to one kind names it (AGL-2953): in the empty state,
 * which otherwise invites uploads of every family, and in the refusal of a
 * dropped file of another kind.
 */
const PICKER_KIND_COPY: Readonly<
  Record<Aglyn.MediaPickerKind, { plural: string; one: string }>
> = {
  image: { plural: 'images', one: 'an image' },
  video: { plural: 'videos', one: 'a video' },
  pdf: { plural: 'PDFs', one: 'a PDF' },
  audio: { plural: 'audio files', one: 'an audio file' },
}

/** Page size for cursor pagination (AGL-174). */
const MEDIA_PAGE_SIZE = 60

/** What a member is told beside a control the workspace library's key opens. */
const ORG_MEDIA_REFUSAL = permissionRefusalText('org.media')
/** The same in a site's own library, which answers to the site's key. */
const SITE_MEDIA_REFUSAL = permissionRefusalText('site.edit')

/**
 * Docs per request in the folder sharing cascade (AGL-1045). Small enough
 * that the progress bar moves on a folder of a few hundred files and that
 * a failure loses at most this much work; large enough that a 500-file
 * folder is a handful of round-trips, not five hundred.
 */
const SCOPE_CHUNK_SIZE = 100

/**
 * The narrowest a media tile may be drawn before the grid drops a column
 * instead (AGL-2486). Derived from what the card actually has to fit, not
 * picked for a round number:
 *
 *   116px  the fixed thumbnail height both cards share (`THUMB_HEIGHT`).
 *          160px wide keeps it slightly landscape rather than a letterbox
 *          slot that crops every photo it is handed.
 *    16px  the text row's horizontal padding (`px: 1` either side).
 *   ~30px  the overflow-menu IconButton sitting beside the text.
 *
 * which leaves ~114px for the two `caption` lines. That is enough for the
 * `PNG · 192 KB` meta row to render whole — it is the longer of the two in
 * practice — and enough filename stem to tell two files apart, which is the
 * job the label has. Below this the filename degrades to `og--workflo…` and
 * the tile stops being scannable, so the grid gives up a column instead.
 */
const TILE_MIN_WIDTH = 160

/**
 * Says what the search box reads: the words of a file's name, or one file's
 * ID, link or reference (`mediaIdSearch`).
 */
const MEDIA_GRID_LOCALE_TEXT = {
  toolbarQuickFilterPlaceholder: 'Search by name or ID',
}

/** Held once, so the grid's props stay the same object between renders. */
const MEDIA_GRID_SLOT_PROPS = {
  toolbar: { csvOptions: { fileName: 'media' } },
}

/** The Tags select's operators — see the Tags codec in the library. */
const MEDIA_TAG_OPERATORS = getGridSingleSelectOperators().filter(
  (operator) => operator.value === 'is' || operator.value === 'isAnyOf',
)

/**
 * One "Used on" reference (AGL-845) as returned by /api/media/references —
 * carries what the client needs to deep-link back to the resource.
 */
interface MediaUsageRef {
  kind:
    | 'screen'
    | 'layout'
    | 'entry'
    | 'component'
    | 'site'
    | 'email'
    /** A plugin-owned document — `collectionId` says which kind (AGL-1867). */
    | 'plugin'
  id: string
  name: string
  hostId: string
  hostSubdomain: string
  versionId?: string
  collectionId?: string
  /** Whether the matching version is the published one (AGL-1413). */
  live?: boolean
  /** Field that carried it, for a match on a document's own fields. */
  field?: string
}

/** How each reference kind is labelled in the "Used on" list. */
const REF_KIND_LABEL: Record<MediaUsageRef['kind'], string> = {
  screen: 'Page',
  layout: 'Layout',
  entry: 'Content',
  component: 'Component',
  site: 'Site settings',
  email: 'Email',
  // Overridden per row by the collection's own label — see `refKindLabel`.
  // "Plugin" is only what an unlabelled row falls back to.
  plugin: 'Plugin',
}

/**
 * The chip on one reference row (AGL-1867).
 *
 * Plugin rows do not share a label: a product, an event and a bookable service
 * are all `kind: 'plugin'`, and telling an author their photo is used by a
 * "Plugin" is barely better than not telling them at all. The collection name
 * is the label — the owning plugin's if it declared one, else humanised by
 * the same helper the guard spec pins, so a newly scanned collection reads
 * correctly without a second list to keep in step.
 */
const refKindLabel = (reference: MediaUsageRef): string =>
  reference.kind === 'plugin' && reference.collectionId
    ? pluginHostCollectionLabel(reference.collectionId)
    : REF_KIND_LABEL[reference.kind]


const formatBytes = formatMediaBytes

/**
 * Drag wrapper for an asset card (AGL-172): drag id `media:{mediaId}`.
 * Disabled in picker mode where clicking selects instead.
 */
function DraggableCard(props: {
  mediaId: string
  disabled?: boolean
  children: React.ReactNode
}) {
  const { setNodeRef, attributes, listeners, isDragging } = useDraggable({
    id: `media:${props.mediaId}`,
    disabled: props.disabled,
  })
  return (
    <Box
      ref={setNodeRef}
      {...attributes}
      {...listeners}
      sx={{ opacity: isDragging ? 0.4 : 1 }}
    >
      {props.children}
    </Box>
  )
}
DraggableCard.displayName = 'DraggableCard'

/**
 * Breadcrumb drop target (AGL-819): dropping a dragged file/folder onto an
 * ancestor crumb (or "All files" → root) moves it up and out. Uses the
 * `gridfolder:` id space so it never collides with the rail's `folder:`.
 */
function CrumbDropZone(props: {
  targetId: string | null
  children: React.ReactNode
}) {
  const { setNodeRef, isOver } = useDroppable({
    id: props.targetId === null ? 'gridfolder:root' : `gridfolder:${props.targetId}`,
  })
  return (
    <Box
      ref={setNodeRef}
      sx={{
        borderRadius: 1,
        px: 0.5,
        transition: (theme) => theme.transitions.create(['background-color']),
        bgcolor: isOver ? 'primary.main' : undefined,
        color: isOver ? 'primary.contrastText' : undefined,
      }}
    >
      {props.children}
    </Box>
  )
}
CrumbDropZone.displayName = 'CrumbDropZone'

/** File → base64 (payload for the upload API). */
function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(reader.error)
    reader.onload = () => {
      const result = String(reader.result ?? '')
      resolve(result.slice(result.indexOf(',') + 1))
    }
    reader.readAsDataURL(file)
  })
}

/**
 * The doc revision the caller was looking at, as the replace route's 409
 * precondition. Absent rather than zero when the asset carries no timestamp —
 * the route treats a missing precondition as "no opinion", and sending one it
 * cannot compare would refuse every replace of a legacy document.
 */
function replacePrecondition(media: unknown): { expectedUpdatedAtMs?: number } {
  const updatedAt = (media as { updatedAt?: unknown })?.updatedAt as {
    toMillis?: () => number
    seconds?: number
  } | null
  const updatedAtMs =
    updatedAt?.toMillis?.() ??
    (updatedAt?.seconds ? updatedAt.seconds * 1000 : undefined)
  return updatedAtMs ? { expectedUpdatedAtMs: updatedAtMs } : {}
}

/**
 * Per-host media library (AGL-72/73): files live in Firebase Storage at
 * `hosts/{hostId}/media/{mediaId}` with a Firestore metadata mirror and a
 * bytes counter doc (`counters/media`) that feeds the storage quota meter.
 * Uploads/deletes go through `/api/media/upload` (AGL-85) — Storage rules
 * deny client writes, so auth, admin membership, and quota are enforced
 * server-side; the quota check here is just a friendlier early error.
 * Doubles as the browse grid inside MediaPickerDialog via `onSelect`.
 */
/**
 * A structural refusal has to STAY on screen (AGL-1475).
 *
 * The upload snackbars are transient by design — a dropped batch of thirty
 * files should not leave thirty notices behind. But a structural refusal is
 * not progress noise: it is the platform declining to store a file because its
 * bytes are not what it says they are, it names an action the author has to
 * take ("re-save it in the format it claims to be"), and in a batch drop it is
 * exactly the one message that must not scroll past. So a refusal carrying an
 * inspection code persists until it is dismissed, and every other upload
 * failure keeps the behaviour it had.
 *
 * The codes are the server's `UploadInspectionCode` values. An unrecognised
 * one degrades to the ordinary transient error rather than persisting
 * everything, which is the safe direction for a UI notice.
 */
const STRUCTURAL_REFUSAL_CODES = new Set([
  'executable_bytes',
  'type_mismatch',
  'macro_payload',
  'signature_match',
])

function uploadRefusalOptions(payload: { code?: unknown } | null | undefined) {
  const structural = STRUCTURAL_REFUSAL_CODES.has(String(payload?.code ?? ''))
  return {
    variant: 'error' as const,
    allowDuplicate: true,
    ...(structural ? { persist: true } : {}),
  }
}

export function MediaLibraryComponent(props: MediaLibraryComponentProps) {
  const { hostId, orgId, onSelect, pickedId, forHostId, kind, libraryMove } = props
  /** Where a file in THIS library goes when it moves to the other one. */
  const libraryMoveDirection: MediaLibraryDirection = orgId ? 'to-site' : 'to-org'
  const [libraryMoveIds, setLibraryMoveIds] = useState<string[] | null>(null)
  // Scope plumbing: one library serves both a site's media and the org
  // DAM — only the Firestore base path and the API identity differ.
  const scopeCollection = orgId ? 'orgs' : 'hosts'
  const scopeId = (orgId ?? hostId) as string
  const scopeBody = orgId ? { orgId } : { hostId }
  /**
   * The site an upload into the ORG library is made from, sent on the
   * requests that create an asset and on nothing else.
   *
   * The org's Default sharing (AGL-1048) can narrow a new file to the site it
   * was created in, and the upload routes only know that site if they are
   * told it. `forHostId` is set exactly where a site is on screen — a site's
   * Media tab and a picker opened for a site — so the org Media page names
   * none and its uploads stay on All sites, as the setting says. A site's own
   * library stores no scope, so it has nothing to send.
   */
  const uploadSiteBody = useMemo(
    () => (orgId && forHostId ? { forHostId } : {}),
    [orgId, forHostId],
  )
  // Scoped sharing (AGL-1045). Under the AGL-1042 rules a scoped member's
  // UNFILTERED list is rejected outright — Firestore fails the whole query
  // if any candidate document would fail — so this constraint is required
  // for the page to work at all, not a nicety. Org-wide members skip it:
  // they read everything, and adding the filter would cost them a
  // composite index for nothing.
  const {
    tokens: viewerTokens,
    orgWide: viewerOrgWide,
    loaded: scopeLoaded,
  } = useScopeTokens(orgId)
  /**
   * Queries wait for the member doc (AGL-1047).
   *
   * `useScopeTokens` reports `orgWide: true` while it loads — deliberately,
   * so an org-wide member never sees an empty library flash. The cost lands
   * on the other side: for a SCOPED collaborator that default makes the
   * first render issue an UNFILTERED list, which the AGL-1042 rules deny
   * per document. It recovers when the member doc arrives, so the library
   * looks fine and quietly logs a denial on every single mount.
   *
   * Waiting is strictly better than either default: no wasted denied
   * round-trip, no misleading error in the console, and no chance of a
   * page that renders empty with only a rules error to explain why. An
   * org-scope-less library (a host library) has nothing to wait for.
   */
  const scopeReady = !orgId || scopeLoaded
  // Picking for a site narrows to THAT site's read set; otherwise a scoped
  // member narrows to their own. An org-wide member browsing the library
  // outright needs no filter.
  // Memoised because it is a QUERY DEPENDENCY, not just a value. The
  // `forHostId` branch built a fresh array every render, and the effects
  // below end in `setFolderCounts`/`useMediaPages` — so a new array meant
  // re-render → new array → re-run, a self-sustaining loop firing one
  // `getCountFromServer` per folder (up to 500) for as long as the picker
  // stayed open. `viewerTokens` is already stable state.
  const scopeTokens = useMemo(
    () =>
      forHostId
        ? [ORG_SCOPE_TOKEN, hostScopeToken(forHostId)]
        : viewerTokens,
    [forHostId, viewerTokens],
  )
  const needsScope = Boolean(orgId) && (Boolean(forHostId) || !viewerOrgWide)

  const firestore = useFirestore()
  const { data: user } = useUser()
  const { enqueueSnackbar, closeSnackbar } = useSnackbar()
  const { confirm } = useConfirmationContext()
  // Sites in this org, for the "Selected sites…" chips and for turning
  // stored `host:` tokens back into names.
  const { hosts: orgHostList, ready: orgHostsReady } = useOrgHosts(
    firestore,
    (user as any)?.uid,
    orgId ?? undefined,
  )
  /** The workspace's site ids, for what a sharing choice would write (AGL-4047). */
  const orgHostIds = useMemo(
    () => orgHostList.map((host: any) => String(host.$id)),
    [orgHostList],
  )
  /** The sites the sharing field lists, by name. */
  const sharingSites = useMemo(
    () =>
      orgHostList.map((host: any) => ({
        id: String(host.$id),
        name: String(host.name ?? host.subdomain ?? host.$id),
      })),
    [orgHostList],
  )
  /** host id → display name, for turning `host:` tokens back into words. */
  const hostNameById = useMemo(
    () =>
      Object.fromEntries(
        orgHostList.map((host: any) => [
          host.$id,
          host.name ?? host.subdomain ?? host.$id,
        ]),
      ) as Record<string, string>,
    [orgHostList],
  )

  const { org, ready: orgReady } = useCurrentOrg()
  /**
   * Media entitlement state (AGL-2081). Both were enforced server-side with
   * ZERO console affordance:
   *
   * * `videoMedia` gates every non-image upload (`requiresFileUploadEntitlement`
   *   — video, PDF, Office documents, ZIP). A free-tier drop just failed,
   *   server-side, with nothing on screen naming the cause.
   * * `mediaCdn` silently decides whether an asset gets a `cdnPath`, which
   *   decides whether `mediaSrc` emits a stable CDN URL or a raw storage URL
   *   that BREAKS when the file is moved between folders. A free-tier org's
   *   asset URLs broke on a folder move with no way to learn why — the
   *   subtlest of the four, because nothing about it looks like a plan
   *   limit.
   *
   * Both read after `orgReady` at every use: `checkEntitlement(undefined)`
   * answers NO, and the library is one of the first things opened on a cold
   * console.
   */
  const fileUploads = orgReady && checkEntitlement(org as never, 'videoMedia')
  /**
   * Whether this org may store a NEW video (AGL-2830): the
   * `release_video_uploads` flag, which every ingress route also enforces.
   *
   * `released`, not `visible`: the routes give staff no preview, so a staff
   * session shown a video picker here would pick a file the server refuses.
   * Before Remote Config activates, `released` is the registry default (OFF),
   * so the library errs toward not offering a video rather than offering one
   * it then refuses. The paused chip waits for `ready`, so a workspace the
   * flag is on for never sees it flash.
   */
  const videoUploadsFlag = useReleaseFlag(VIDEO_UPLOADS_RELEASE_FLAG)
  const videoUploadsOpen = videoUploadsFlag.released
  // A narrowed library offers only its kind in the chooser (AGL-2953).
  const uploadAccept = kind
    ? uploadAcceptForPickerKind(kind, { video: videoUploadsOpen })
    : uploadAcceptAttribute({ video: videoUploadsOpen })
  const uploadTypesCopy = uploadTypesMessage({ video: videoUploadsOpen })
  const cdnDelivery = orgReady && checkEntitlement(org as never, 'mediaCdn')
  const fileUploadPlanLabel =
    planLabelGrantingFeature('videoMedia') ?? 'a higher plan'
  const cdnPlanLabel = planLabelGrantingFeature('mediaCdn') ?? 'a higher plan'
  /**
   * The scope stored on a folder created here (AGL-1466).
   *
   * A folder used to be written as `{ name, parentId, createdAt }` — no
   * `visibleTo` at all — and both enforcement layers fail closed on the
   * missing field, so every folder the console created was invisible to the
   * listener below the moment the library was opened for a site. The files
   * were fine; they just fell back to "No folder", which reads like data
   * loss rather than a scoping bug.
   *
   * `null` for a SITE library: `hosts/{hostId}/mediaFolders` is private by
   * construction and stores no scope. For the ORG library this is the same
   * AGL-1048 default the datasets and uploads created beside it take, so a
   * folder cannot end up scoped differently from its own contents just
   * because a different code path made it.
   */
  const newFolderScope = useMemo<Aglyn.ScopeToken[] | null>(
    () =>
      orgId
        ? defaultScopeForNewResource({
            defaultResourceScope: defaultMediaScopeOf(org as any),
            hostId: forHostId ?? null,
          })
        : null,
    [orgId, org, forHostId],
  )
  // The org is a path segment in every console route; the "Used on" deep
  // links (AGL-845) build `/[orgSlug]/hosts/[subdomain]/…` from it.
  const orgSlug = useOrgSlug()
  const logHostActivity = useHostActivityLogger(hostId ?? '')
  // Activity feeds are a host-dashboard feature; the org DAM skips them.
  const logActivity = hostId
    ? logHostActivity
    : ((() => undefined) as typeof logHostActivity)
  const inputRef = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  /**
   * The audio rights question in flight (AGL-3716): the files it names and
   * the answer's resolver. One question per batch, and nothing audio leaves
   * the browser until it is answered yes.
   */
  const [audioRightsAsk, setAudioRightsAsk] = useState<{
    fileNames: string[]
    resolve: (confirmed: boolean) => void
  } | null>(null)
  const askAudioRights = useCallback(
    (fileNames: string[]) =>
      new Promise<boolean>((resolve) => setAudioRightsAsk({ fileNames, resolve })),
    [],
  )
  const answerAudioRights = useCallback(
    (confirmed: boolean) => {
      audioRightsAsk?.resolve(confirmed)
      setAudioRightsAsk(null)
    },
    [audioRightsAsk],
  )

  /**
   * One usage scan (AGL-176/AGL-845/AGL-1413).
   *
   * Four places in this component ask "where is this used", and every one of
   * them is about to show the answer to somebody deciding whether to delete
   * or restrict an asset. They shared the fetch shape and nothing else, so
   * each read `references` alone — which cannot distinguish "we looked
   * everywhere and found nothing" from "we stopped looking". Reading the
   * coverage flag in one place is what makes that distinction impossible to
   * forget at the fourth call site.
   */
  const scanReferences = useCallback(
    async (
      mediaId: string,
    ): Promise<{ items: MediaUsageRef[]; coverage: MediaScanCoverage }> => {
      const response = await authorizedFetch(user, '/api/media/references', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...scopeBody, mediaId }),
      })
      if (!response.ok) throw new Error(`Scan failed (${response.status})`)
      const payload = await response.json()
      return {
        items: (payload?.references ?? []) as MediaUsageRef[],
        coverage: coverageOf(payload?.coverage),
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [user, scopeId, orgId],
  )

  // Organization (AGL-124), through the console's one grid-filter model
  // since AGL-3327: the Filters panel, the chips over the files and the
  // quick search, over the fields `media-filter` declares, each served by
  // the query below.
  const [searchWords, setSearchWords] = useState<string[]>([])
  const search = searchWords.join(' ')
  const searchState = useMemo(
    () => ({ words: searchWords, onChange: setSearchWords }),
    [searchWords],
  )
  // Folder scoping (AGL-172): 'all' = every file, null = root/no folder.
  const [currentFolder, setCurrentFolder] = useState<string | null | 'all'>(
    'all',
  )
  /** Whether the open folder's subfolders are read with it (AGL-3327). */
  const [includeSubfolders, setIncludeSubfolders] = useState(false)
  // Sort (AGL-134): the Grid view's Sort control and the List view's column
  // headers both set this one value.
  const [sortBy, setSortBy] = useState<MediaSort>('newest')
  /** The reader's own clauses: every filter but a picker's fixed kind. */
  const [clauses, setClauses] = useState<ListFilterClause[]>([])
  /**
   * The kind a narrowed library lists (AGL-2953), as the Type clause it
   * always was. The reader cannot remove it or ask for another type: the
   * Filters panel offers no Type field in a narrowed library and the chip
   * that shows it has no delete. The query reads it like any other clause, so
   * a narrowed library can neither ask for nor draw a file of another kind.
   */
  const kindClause = useMemo<ListFilterClause | null>(
    () => (kind ? { field: 'type', op: 'equals', value: kind } : null),
    [kind],
  )
  const effectiveClauses = useMemo(
    () =>
      kindClause
        ? [kindClause, ...clauses.filter((clause) => clause.field !== 'type')]
        : clauses,
    [kindClause, clauses],
  )

  /**
   * Whether a FILTER is hiding things, as opposed to the library being empty
   * (AGL-2501).
   *
   * `currentFolder` is deliberately not one. Opening an empty folder is not a
   * filter that matched nothing — it is a folder with nothing in it, and the
   * right answer there is the upload button, not "clear your filters".
   *
   * Nor is a narrowed library's `kind` (AGL-2953). Clear filters cannot lift
   * it, so a video picker holding no video is empty rather than filtered, and
   * the answer there is also the upload button.
   */
  const filtersActive = Boolean(search.trim() || clauses.length)
  const clearFilters = useCallback(() => {
    setSearchWords([])
    setClauses([])
  }, [])


  /**
   * Folder hierarchy (AGL-171): first-class docs replace the AGL-124
   * free-text `folder` string. Legacy strings migrate lazily below.
   *
   * This filter is DELIBERATELY not tolerant of a missing `visibleTo`
   * (AGL-1466). Every folder it failed to return was a folder nobody had
   * stamped, and the tempting reading — the editor says "All sites", the
   * AGL-1037 helpers treat absent as org-wide, so let the query agree — is
   * the one thing this must not do:
   *
   * * There is no narrow version of it. Firestore cannot ask for "field
   *   absent OR array-contains-any"; tolerating absent means DROPPING the
   *   `where`, which returns every folder in the org including the ones
   *   deliberately restricted to another client's site.
   * * The rules would refuse it anyway for the caller who needs it most. An
   *   unfiltered list is denied outright for a scoped collaborator — AGL-1047
   *   removed exactly this escape hatch after proving against the emulator
   *   that it let one list the whole collection.
   * * Absent is now a bug, not a legacy state. The backfill has run, the
   *   affected folders were repaired by hand, and the writes above stamp
   *   every new one, so failing closed reports the bug instead of hiding it.
   *
   * The dialog was the half that was wrong, and the dialog is what changed.
   */
  const { data: folderDocs } = useFirestoreCollection<any>(
    () =>
      // `null` skips the listener entirely until the read set is known —
      // see `scopeReady`. Issuing this unfiltered first would be denied.
      scopeReady
        ? query(
            collection(firestore, scopeCollection, scopeId, 'mediaFolders'),
            ...(needsScope
              ? [where('visibleTo', 'array-contains-any', scopeTokens)]
              : []),
            limit(500),
          )
        : null,
    [firestore, scopeId, needsScope, scopeTokens, scopeReady],
    { idField: '$id' },
  )
  const folderList: Array<Aglyn.AglynHostMediaFolder> = useMemo(
    () =>
      [...((folderDocs as any[]) ?? [])].sort(
        (a, b) =>
          (a.order ?? 0) - (b.order ?? 0) ||
          String(a.name).localeCompare(String(b.name)),
      ),
    [folderDocs],
  )

  /**
   * The folders the grid is inside (AGL-172): every file, the files in no
   * folder, or the open folder — with "Include subfolders", it and every
   * folder under it (AGL-3327). Keyed by the ids so a folder listener
   * delivering the same tree does not re-read the grid.
   */
  const folderIdList = useMemo(
    () =>
      typeof currentFolder === 'string' && currentFolder !== 'all'
        ? includeSubfolders
          ? mediaFolderDescendants(currentFolder, folderList as any)
          : [currentFolder]
        : [],
    [currentFolder, includeSubfolders, folderList],
  )
  const folderKey = folderIdList.join(',')
  const folderScope = useMemo<'all' | 'root' | readonly string[]>(
    () =>
      currentFolder === 'all' ? 'all' : currentFolder === null ? 'root' : folderIdList,
    // `folderKey` stands for the ids, which are a new array each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [currentFolder, folderKey],
  )

  /**
   * The query (AGL-174), planned by the console's list query plan (AGL-3327,
   * AGL-3321).
   *
   * Every filter and the search are predicates on it — nothing is matched
   * over the pages already read — and `media-scope-indexes.spec.ts` holds the
   * index file to every shape it can take. The folder and the scope clause
   * are its base. The scope clause is there for a scoped reader because under
   * the AGL-1042 rules an unfiltered list is refused outright for them, so it
   * is required for the page to work at all, not a nicety.
   *
   * What one query cannot hold is refused by name, not applied, and said
   * above the files (`ListQueryNotices`) — never matched over some of them.
   */
  const { plan: queryPlan, subfoldersDropped } = useMemo(
    () =>
      mediaQuery({
        clauses: effectiveClauses,
        sort: sortBy,
        folder: folderScope,
        scopeTokens: needsScope ? scopeTokens : null,
        search: searchWords,
      }),
    [effectiveClauses, sortBy, folderScope, needsScope, scopeTokens, searchWords],
  )
  /** The order the query reads in — a range filter's field, when one is set. */
  const effectiveSort = mediaSortOf(queryPlan.orderBy) ?? sortBy
  // The same predicates and order are the same query: a keystroke that
  // leaves the searched word alone reads nothing again.
  const queryKey = JSON.stringify({
    filters: queryPlan.filters,
    orderBy: queryPlan.orderBy,
  })
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const queryConstraints = useMemo(() => listQueryConstraints(queryPlan), [queryKey])
  const buildConstraints = useCallback(
    (cursor: QueryDocumentSnapshot | null): QueryConstraint[] => {
      const constraints: QueryConstraint[] = [...queryConstraints]
      if (cursor) constraints.push(startAfter(cursor))
      constraints.push(limit(MEDIA_PAGE_SIZE))
      return constraints
    },
    [queryConstraints],
  )

  const fetchPage = useCallback(
    async (cursor: QueryDocumentSnapshot | null) => {
      // Bounded (AGL-3660): a bare `getDocs` never settles in a tab the
      // multi-tab cache has stopped syncing, and the library sat on
      // "Loading media…" for as long as the tab stayed open. See
      // `settleMediaPageRead`.
      const { snapshot } = await firestoreOneShotRetry(
        () =>
          settleMediaPageRead(() =>
            getDocsBounded(
              query(
                collection(firestore, scopeCollection, scopeId, 'media'),
                ...buildConstraints(cursor),
              ),
            ),
          ),
        // Named for the session-health verdict (AGL-1063).
        `${scopeCollection}/media`,
      )
      return {
        docs: snapshot.docs.map((docSnap) => ({
          $id: docSnap.id,
          ...docSnap.data(),
        })),
        last: snapshot.docs[snapshot.docs.length - 1] ?? null,
        more: snapshot.docs.length === MEDIA_PAGE_SIZE,
      }
    },
    [firestore, scopeId, buildConstraints],
  )
  // Paged media loading (AGL-174): cursor pagination over query-side filters
  // replaced the old limit(500)+client-filter read. The window state itself
  // lives in `useMediaPages` (AGL-1462) — see that module's header for why a
  // mutation must be able to edit the loaded pages rather than re-read them.
  const mediaPages = useMediaPages<QueryDocumentSnapshot>({
    fetchPage,
    // Hold until the caller's read set is known — see `scopeReady`.
    ready: scopeReady,
    // Name the path and the scope state. "Missing or insufficient
    // permissions" with no context cost real time to diagnose — the useful
    // question is always WHICH collection, under WHICH scope, with WHICH
    // filter.
    onError: (error) =>
      console.error(
        `media query ${scopeCollection}/${scopeId}/media` +
          ` needsScope=${needsScope} tokens=${JSON.stringify(scopeTokens)}` +
          ` sort=${sortBy} folder=${String(currentFolder)}`,
        error,
      ),
  })
  const {
    docs: mediaDocs,
    loading: loadingMedia,
    /** Firestore error code when the last load failed, else null. */
    loadError,
    hasMore,
    refreshKey,
    loadMore: handleLoadMore,
    // Still the right answer where the SERVER decided something the client
    // cannot reconstruct: an upload (new ids, unknown sort position), a move
    // or a folder delete (the rail's counts are server-side aggregates), a
    // scope change (the document may have left the caller's read set), a
    // details save (a rename re-sorts, a folder change moves counts). Every
    // one of those pays a page read, deliberately. A delete does not.
    refresh,
    dropLocal,
    patchLocal,
  } = mediaPages
  const items: Aglyn.AglynHostMedia[] = useMemo(
    () => (mediaDocs as any[]).filter((item: any) => !item.deletedAt),
    [mediaDocs],
  )
  // Usage + total from the counter doc — accurate past pagination. The same
  // counter also holds the site's kept quote and form files (AGL-4096),
  // which count toward the workspace's storage but are not in this library.
  const { data: mediaCounter } = useFirestoreDoc<any>(
    () => doc(firestore, scopeCollection, scopeId, 'counters', 'media'),
    [firestore, scopeId],
  )
  const usedBytes = mediaLibraryBytes(mediaCounter)
  const totalCount = Number(mediaCounter?.['count'] ?? 0)
  /**
   * The org's storage band (AGL-3470): one allowance across every site's
   * library and the org's shared one, read once per library from the
   * function the upload gate itself uses. Held back until the org resolves,
   * so a cold console never writes a cap — least of all Free's — beside a
   * paying workspace's files.
   */
  const fetchedStorageBand = useMediaStorageBand({ orgId, hostId, user })
  const storageBand = orgReady ? fetchedStorageBand : null

  // Public origin for absolute Copy-URL (AGL-831): a host's own site domain
  // (custom cname or `{subdomain}.aglyn.app`), else the current console
  // origin — which also serves the /api/media/cdn route.
  // `null` rather than a `hosts/-none-` sentinel (AGL-1380 shape). `hostId` is
  // optional BY DESIGN — the org library mounts with no host at all — so this
  // was not a loading-window race that resolves: it was a read of a document
  // that never exists, refused by `rules:545` (`resource.data.get('memberRoles',
  // {})` on a missing doc), on 100% of org-library mounts and for as long as the
  // page stayed open. The three listener hooks retry a refused listen forever at
  // a 2s cadence (AGL-1066), so a permanently-denied ref is not one denial —
  // it is 1,800 an hour until the tab closes.
  //
  // Nothing is lost by holding: `assetOrigin` below already discards this
  // document unless `hostId` is truthy, so the read could only ever have been
  // waste even had it been allowed.
  const { data: hostDoc, status: hostDocStatus } = useFirestoreDoc<any>(
    () => (hostId ? doc(firestore, 'hosts', hostId) : null),
    [firestore, hostId],
  )
  /*
   * Who may change this library (AGL-4047). Every door that writes or scans it
   * goes through `resolveMediaScope`, or asks the same key at the rules, so the
   * library's controls answer to one key:
   *
   *   - the workspace library: "Edit the workspace media library" (`org.media`,
   *     the rules' `canWriteOrgMedia`);
   *   - a site's own library: "Edit site content" on that site (`site.edit`, the
   *     rules' `canWriteHostContent`), read as the door reads it: the site's
   *     stamp, else the preset of the member's role there. A reader not on the
   *     site's roster is staff, whom the server answers.
   *
   * That covers Upload, New folder, Replace file, Edit image, File info,
   * "Find where this is used" and every write the drawer, the menus and a
   * selection offer. A member without the key sees them switched off with the
   * permission named, instead of a request that fails. Held while the answer
   * loads; the reason is said only once it is in.
   *
   * Not Copy temporary link: `/api/media/sign` is read-level and asks only that
   * the member can see the file. Not Download or Copy URL either.
   */
  const orgPermissions = useOrgPermissions()
  const hostDocKnown = hostDocStatus === 'success'
  const mediaWriteHeld = orgId ? !orgPermissions.loaded : !hostDocKnown
  const mediaWriteRefused = orgId
    ? orgPermissions.loaded && !orgPermissions.can('org.media')
    : hostDocKnown &&
      Boolean(user?.uid && hostDoc?.memberRoles?.[user.uid]) &&
      !holdsSiteKey(hostDoc, user?.uid as string, 'site.edit')
  const mediaWriteReason = orgId ? ORG_MEDIA_REFUSAL : SITE_MEDIA_REFUSAL
  /** Off for either reason: a field or a drag that has no reason of its own. */
  const mediaWriteOff = mediaWriteHeld || mediaWriteRefused
  /**
   * Compress images on upload, for this batch (AGL-4259). Starts from the
   * workspace setting; the switch beside Upload media is shown only to a
   * member holding "Upload images without compression"
   * (`org.uploadUncompressedMedia`) — the permission, not a role — and only
   * then is `optimize` sent. The server decides again from the same
   * permission, so a request from anyone else is compressed regardless.
   */
  const canUploadUncompressed =
    orgPermissions.loaded && orgPermissions.can(MEDIA_UPLOAD_UNCOMPRESSED_PERMISSION)
  const workspaceCompresses = compressesImagesOnUpload(org as never)
  const [compressChoice, setCompressChoice] = useState<boolean | null>(null)
  const compressUploads = compressChoice ?? workspaceCompresses
  const compressBody = useMemo(
    () => (canUploadUncompressed ? { optimize: compressUploads } : {}),
    [canUploadUncompressed, compressUploads],
  )
  const assetOrigin = useMemo(() => {
    if (hostId && hostDoc) {
      // hostDisplayDomain covers both branches and reads the configured apex
      // (AGL-2172) — this re-derivation pinned a self-hoster's media URLs to
      // aglyn.app, an origin that does not serve their assets.
      const domain = hostDisplayDomain(hostDoc)
      if (domain) return `https://${domain}`
    }
    return typeof window !== 'undefined' ? window.location.origin : ''
  }, [hostId, hostDoc])

  const folderNameById = useMemo(
    () =>
      Object.fromEntries(folderList.map((folder) => [folder.$id, folder.name])),
    [folderList],
  )
  /**
   * The folder list every PICKER draws from (AGL-1470).
   *
   * `folderList` is flat and name-only. The rail nests it and reads correctly;
   * the two menus that pick a destination did not, so `Blog/Covers` and
   * `Press/Covers` appeared as two identical rows reading `Covers`. Choosing
   * the wrong one is silent — the object is rewritten under another prefix and
   * every id-based reference keeps resolving — which makes this the one place
   * a bare name is actively unsafe rather than merely terse.
   */
  const folderChoices = useMemo(
    () => mediaFolderChoices(folderList as any),
    [folderList],
  )
  /** `Blog / Covers` by id — what the move snackbar names as a destination. */
  const folderPathById = useMemo(
    () =>
      Object.fromEntries(
        folderChoices.map((choice) => [choice.$id, choice.label]),
      ),
    [folderChoices],
  )

  // One-shot legacy migration: create a root folder per distinct legacy
  // string and stamp `folderId` on its assets. Client-side under the
  // host-admin rules; ref-guarded so a mount runs it at most once.
  const migratedRef = useRef(false)
  useEffect(() => {
    if (migratedRef.current || !mediaDocs || !folderDocs) return
    const plan = planLegacyFolderMigration(
      mediaDocs as any[],
      folderDocs as any[],
    )
    if (!plan.assignments.length && !plan.foldersToCreate.length) return
    migratedRef.current = true
    const batch = writeBatch(firestore)
    const idByName: Record<string, string> = {}
    for (const folder of folderDocs as any[]) {
      if ((folder.parentId ?? null) === null) {
        idByName[String(folder.name).trim().toLowerCase()] = folder.$id
      }
    }
    for (const name of plan.foldersToCreate) {
      const ref = doc(collection(firestore, scopeCollection, scopeId, 'mediaFolders'))
      idByName[name.toLowerCase()] = ref.id
      // Org-wide rather than `newFolderScope` (AGL-1466). This folder is
      // about to collect assets that already carry their OWN scopes, and a
      // folder narrower than its contents recreates the exact symptom this
      // issue is about: a file visible to a site, filed under a folder that
      // site cannot see, so it shows up in "No folder". `'org'` is the only
      // token guaranteed to cover every asset the plan assigns to it, and a
      // folder holds nothing but a name.
      batch.set(
        ref,
        newMediaFolderDoc({
          name,
          parentId: null,
          createdAt: serverTimestamp(),
          visibleTo: orgId ? [ORG_SCOPE_TOKEN] : null,
        }),
      )
    }
    for (const assignment of plan.assignments) {
      const folderId = idByName[assignment.folderName.toLowerCase()]
      if (!folderId) continue
      batch.update(doc(firestore, scopeCollection, scopeId, 'media', assignment.mediaId), {
        folderId,
      })
    }
    batch
      .commit()
      // A genuine re-read: this stamped `folderId` on documents the current
      // query may not have matched, and it runs at most once per mount.
      .then(() => refresh())
      .catch((error) => console.error('media migration', error))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mediaDocs, folderDocs, firestore, scopeId])
  /**
   * What the library has seen of the values a reader picks from (AGL-3327):
   * tags, uploaders and custom-metadata keys, across every page read since
   * it opened. Accumulated rather than read off the current window, so a
   * filter that narrows the window does not take the other choices out of
   * the panel the reader would use to change it.
   */
  const [seen, setSeen] = useState<{
    tags: string[]
    uploaders: string[]
    metaKeys: string[]
  }>({ tags: [], uploaders: [], metaKeys: [] })
  useEffect(() => {
    setSeen((prev) => {
      const tags = new Set(prev.tags)
      const uploaders = new Set(prev.uploaders)
      const metaKeys = new Set(prev.metaKeys)
      for (const item of items as any[]) {
        for (const tag of item.tags ?? []) tags.add(String(tag))
        if (item.uploadedBy) uploaders.add(String(item.uploadedBy))
        for (const key of Object.keys(item.customMetadata ?? {})) metaKeys.add(key)
      }
      const same =
        tags.size === prev.tags.length &&
        uploaders.size === prev.uploaders.length &&
        metaKeys.size === prev.metaKeys.length
      return same
        ? prev
        : {
            tags: [...tags].sort(),
            uploaders: [...uploaders].sort(),
            metaKeys: [...metaKeys].sort(),
          }
    })
  }, [items])

  /**
   * Uploaders by name (AGL-3327), for the List view's column, the Uploaded by
   * filter and its chip. The roster route answers any member of the org,
   * which is who opens a library or a picker. Until it answers — or if it
   * cannot — a name is left blank rather than guessed; once it has, a uid it
   * does not know is someone who has left the workspace.
   */
  const rosterOrgId = orgId ?? ((org as any)?.$id as string | undefined)
  const roster = useOrgMemberOptions(rosterOrgId, { enabled: true })
  const uploaderLabel = useCallback(
    (uploadedBy: string | undefined): string => {
      if (!uploadedBy) return ''
      if (uploadedBy.startsWith('api:')) return 'API key'
      const member = roster.options.find((entry) => entry.uid === uploadedBy)
      if (member) return member.label
      return roster.ready && !roster.error ? 'Former member' : ''
    },
    [roster.options, roster.ready, roster.error],
  )

  /**
   * The fields the Filters panel offers (AGL-3327): each one the query can
   * serve for this reader. Type goes where a picker fixes it, and Tags where
   * the scope clause already holds the query's one array filter.
   */
  const panelFields = useMemo(
    () => mediaFilterFields({ typeLocked: Boolean(kind), scoped: needsScope }),
    [kind, needsScope],
  )
  const filterOptions = useMemo(() => {
    const clauseValues = (field: string) =>
      effectiveClauses
        .filter((clause) => clause.field === field)
        .flatMap((clause) => clause.value.split(','))
        .map((value) => value.trim())
        .filter(Boolean)
    const tags = [...new Set([...seen.tags, ...clauseValues('tags')])].sort()
    // Every member of the workspace, not only the uploaders read so far, so
    // a file on a page not yet loaded can still be asked for by who
    // uploaded it; plus the REST API keys and former members seen.
    const uploaders = [
      ...new Set([
        ...roster.options.map((member) => member.uid),
        ...seen.uploaders,
        ...clauseValues('uploadedBy'),
      ]),
    ]
    const options: Record<string, readonly ListFilterOption[]> = {
      tags: tags.map((tag) => ({ value: tag, label: tag })),
      uploadedBy: uploaders
        .map((uid) => ({ value: uid, label: uploaderLabel(uid) || uid }))
        .sort((a, b) => a.label.localeCompare(b.label)),
      alt: MEDIA_ALT_OPTIONS,
      orientation: MEDIA_ORIENTATION_OPTIONS,
    }
    if (!kind) options['type'] = MEDIA_TYPE_OPTIONS
    return options
  }, [
    seen.tags,
    seen.uploaders,
    roster.options,
    effectiveClauses,
    uploaderLabel,
    kind,
  ])
  const selectFields = useMemo(() => Object.keys(filterOptions), [filterOptions])
  /**
   * Tags is a select over the tags the library has seen, asked as the
   * query's `array-contains` over the tag array (`MEDIA_FILTER_FIELDS`): the
   * panel shows that clause as "is", and writes "is" back as "contains";
   * "is any of" is the select's own.
   */
  const filterCodecs = useMemo(
    () => ({
      tags: {
        toItem: (clause: ListFilterClause) =>
          clause.op === 'contains'
            ? { operator: 'is', value: clause.value }
            : listSelectCodec.toItem(clause),
        toClause: (item: { field: string; operator: string; value?: unknown }) =>
          item.operator === 'is'
            ? item.value
              ? { field: 'tags', op: 'contains', value: String(item.value) }
              : null
            : listSelectCodec.toClause(item as never),
      },
    }),
    [],
  )
  const gridFilter = useListGridFilter({
    clauses,
    onChange: setClauses,
    selectFields,
    codecs: filterCodecs,
    search: searchState,
  })

  /**
   * A search that names one file — its ID, a link to it, a `media:`
   * reference — answered by reading that document (`mediaIdSearch`). No word
   * index holds an ID, so the query cannot find it. One read, made when the
   * search is typed, never on mount.
   */
  const idSearch = useMemo(() => mediaIdSearch(searchWords), [searchWords])
  const idSearchKey = idSearch
    ? `${scopeCollection}/${scopeId}/${idSearch.mediaId}`
    : ''
  const [idLookup, setIdLookup] = useState<{
    key: string
    media: Aglyn.AglynHostMedia | null
  } | null>(null)
  useEffect(() => {
    if (!idSearch || !scopeReady) return
    let cancelled = false
    const key = idSearchKey
    getDocBounded(doc(firestore, scopeCollection, scopeId, 'media', idSearch.mediaId))
      .then(({ snapshot }) => {
        if (cancelled) return
        setIdLookup({
          key,
          media: snapshot.exists()
            ? ({ ...snapshot.data(), $id: snapshot.id } as Aglyn.AglynHostMedia)
            : null,
        })
      })
      .catch(() => {
        // A scoped reader is refused a file outside their sites, which for
        // them is a file this library does not have.
        if (!cancelled) setIdLookup({ key, media: null })
      })
    return () => {
      cancelled = true
    }
    // `idSearchKey` stands for the search, the library and the ID.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idSearchKey, scopeReady, firestore])
  const idLookupPending = Boolean(idSearch) && idLookup?.key !== idSearchKey
  /**
   * What the ID names, held to the same bounds as the query: a picker for a
   * site offers only what that site may render (AGL-1045), and a narrowed
   * library only its kind (AGL-2953). The scope test mirrors the query's
   * `visibleTo array-contains-any`, so a file with no scope stamped is not
   * offered under one either.
   */
  const idFound = idLookupPending ? null : (idLookup?.media ?? null)
  const idFoundInScope =
    idFound &&
    (!needsScope ||
      (Array.isArray((idFound as any).visibleTo) &&
        (idFound as any).visibleTo.some((token: string) =>
          scopeTokens.includes(token),
        )))
      ? idFound
      : null
  const idFoundKind = idFoundInScope ? mediaKindOf(idFoundInScope.contentType) : null
  const idMatch = idFoundInScope && (!kind || idFoundKind === kind) ? idFoundInScope : null
  /**
   * Why a search for one file's ID shows nothing, when it can say: the link
   * names another library, or the file is not the kind this picker takes.
   * Null leaves the ordinary "nothing matches" words.
   */
  const idSearchEmpty = useMemo(() => {
    if (!idSearch?.exact || idLookupPending || idMatch) return null
    const ownScope = orgId ? `org:${orgId}` : hostId
    const elsewhere =
      idSearch.scope &&
      !(idSearch.scope === ownScope || idSearch.scope.startsWith(`${ownScope}:`))
    return {
      label: 'No file with that ID here',
      description: elsewhere
        ? 'That link is to a file in another library. Open that library and ' +
          'search there.'
        : idFoundInScope && kind
          ? `That file is not ${PICKER_KIND_COPY[kind].one}, so it cannot be ` +
            'used here.'
          : 'Check the ID, or clear the search to see everything in this ' +
            'library.',
    }
  }, [idSearch, idLookupPending, idMatch, idFoundInScope, orgId, hostId, kind])

  /**
   * The files on screen: the query's answer, in the query's order. Every
   * filter and the search are on the query (AGL-3327), so there is nothing
   * left to match here. A file found by its ID leads, once; a search that can
   * only be an ID shows that file alone.
   */
  const visibleItems = useMemo(
    () =>
      idMatch
        ? [idMatch, ...items.filter((item: any) => item.$id !== idMatch.$id)]
        : idSearch?.exact
          ? []
          : items,
    [idMatch, idSearch, items],
  )
  /**
   * The order a ⇧-click measures against (AGL-1462): the cards as drawn,
   * after filtering and sorting. Deriving it here rather than inside the
   * click handler is what keeps the range honest when a delete has just
   * removed an item from the middle of a selected run.
   */
  const orderedIds = useMemo(
    () => visibleItems.map((item: any) => String(item.$id)),
    [visibleItems],
  )
  /**
   * Which of the cards on screen have been DISABLED by staff (AGL-1612).
   *
   * The deny list is Admin-SDK-only by design, so this is a route probe
   * rather than a listener — and it costs nothing on a healthy platform,
   * where the route answers "none" without reading a media document. Keyed
   * on the drawn order for the same reason ⇧-click is: the question is about
   * the cards a person is looking at.
   */
  const quarantined = useMediaQuarantine({
    mediaIds: orderedIds,
    orgId,
    hostId,
    user,
  })

  // Folders-as-grid-items (AGL-818): render the current level's folders as
  // cards ahead of the files. The "parent context" is the open folder when
  // browsing into one, else root. The explicit "No folder" view and any
  // active search hide folder cards (you're looking at files, not nav).
  const folderParentContext =
    typeof currentFolder === 'string' && currentFolder !== 'all'
      ? currentFolder
      : null
  const showFolderCards = currentFolder !== null && !search.trim()
  const visibleFolders = useMemo(
    () =>
      showFolderCards
        ? folderList.filter(
            (folder) => (folder.parentId ?? null) === folderParentContext,
          )
        : [],
    [showFolderCards, folderList, folderParentContext],
  )

  // Rail counts via server-side count() so they stay accurate past the
  // paginated window; `root` = total minus foldered.
  const [folderCounts, setFolderCounts] = useState<Record<string, number>>({})
  useEffect(() => {
    let active = true
    // Same wait as the grid — see `scopeReady`.
    if (!scopeReady) return undefined
    void Promise.all(
      folderList.map((folder) =>
        firestoreOneShotRetry(
          () =>
            getCountFromServer(
              query(
                collection(firestore, scopeCollection, scopeId, 'media'),
                where('folderId', '==', folder.$id),
                // Without this the count is an UNFILTERED list, which the
                // AGL-1042 rules deny per document for a scoped collaborator
                // — the `.catch` below then reports every folder as "0 files"
                // while the grid beside it shows the assets. Found by driving
                // the console as `scope-collab` (AGL-1047); needs the
                // folderId+visibleTo composite index, which the emulator does
                // NOT require and production does.
                ...(needsScope
                  ? [where('visibleTo', 'array-contains-any', scopeTokens)]
                  : []),
              ),
            ),
          // The SAME key as the grid's read above, deliberately: this is the
          // same collection under a second query shape, and counting it
          // twice would let one denied collection reach the two-collection
          // threshold on its own — the false prompt AGL-1063 must not fire.
          `${scopeCollection}/media`,
        )
          .then((snapshot) => [folder.$id, snapshot.data().count] as const)
          .catch(() => [folder.$id, 0] as const),
      ),
    ).then((entries) => {
      if (!active) return
      const counts = Object.fromEntries(entries)
      const foldered = entries.reduce((sum, [, count]) => sum + count, 0)
      counts['root'] = Math.max(0, totalCount - foldered)
      setFolderCounts(counts)
    })
    return () => {
      active = false
    }
  }, [
    folderList,
    firestore,
    scopeId,
    totalCount,
    refreshKey,
    needsScope,
    scopeTokens,
    scopeReady,
  ])

  // Breadcrumb chain for the open folder.
  const breadcrumb = useMemo(() => {
    if (typeof currentFolder !== 'string' || currentFolder === 'all') return []
    const foldersById = Object.fromEntries(
      folderList.map((folder) => [folder.$id, folder]),
    )
    const chain: Aglyn.AglynHostMediaFolder[] = []
    let cursor: string | null | undefined = currentFolder
    const seen = new Set<string>()
    while (cursor && foldersById[cursor] && !seen.has(cursor)) {
      seen.add(cursor)
      chain.unshift(foldersById[cursor])
      cursor = foldersById[cursor].parentId
    }
    return chain
  }, [currentFolder, folderList])

  // Folder CRUD (AGL-172) — shared validation from app-utils so the UI
  // can't create what enforcement would refuse.
  const foldersById = useMemo(
    () =>
      Object.fromEntries(folderList.map((folder) => [folder.$id, folder])),
    [folderList],
  )
  const handleFolderCreate = useCallback(
    async (rawName: string, parentId: string | null) => {
      const name = normalizeFolderName(rawName)
      if (!name) return null
      if (isSiblingNameTaken(name, parentId, folderList as any)) {
        enqueueSnackbar('A folder with that name already exists here', {
          variant: 'warning',
          persist: false,
        })
        return null
      }
      const parentDepth = parentId
        ? folderDepth(parentId, foldersById as any)
        : 0
      if (parentDepth + 1 > MEDIA_FOLDER_MAX_DEPTH) {
        enqueueSnackbar(
          `Folders can nest at most ${MEDIA_FOLDER_MAX_DEPTH} levels`,
          { variant: 'warning', persist: false },
        )
        return null
      }
      const ref = doc(collection(firestore, scopeCollection, scopeId, 'mediaFolders'))
      const batch = writeBatch(firestore)
      batch.set(
        ref,
        newMediaFolderDoc({
          name,
          parentId,
          createdAt: serverTimestamp(),
          visibleTo: newFolderScope,
        }),
      )
      /**
       * NOT awaited, and that is the fix (AGL-1470).
       *
       * `commit()` on the client SDK settles when the SERVER acknowledges,
       * while latency compensation has already applied the write locally —
       * so the rail drew the new folder immediately and the dialog sat open
       * behind it waiting on a round trip. A save that has visibly worked,
       * with the dialog still up, reads as a failure.
       *
       * The write is durable and retried by the SDK either way; awaiting it
       * bought nothing but the stall. What was genuinely missing is a word
       * when it lands, and a word when it does not.
       */
      void batch
        .commit()
        .then(() => {
          logActivity('Created media folder', { type: 'media', name })
          enqueueSnackbar(`Folder "${name}" created`, {
            variant: 'success',
            persist: false,
          })
        })
        .catch((error) => {
          console.error('media folder create', error)
          enqueueSnackbar(`Could not create the folder "${name}"`, {
            variant: 'error',
            allowDuplicate: true,
          })
        })
      return ref.id
    },
    [
      firestore,
      scopeId,
      folderList,
      foldersById,
      newFolderScope,
      enqueueSnackbar,
      logActivity,
    ],
  )
  const handleFolderRename = useCallback(
    async (folder: Aglyn.AglynHostMediaFolder, rawName: string) => {
      const name = normalizeFolderName(rawName)
      if (!name) return
      if (
        isSiblingNameTaken(
          name,
          folder.parentId ?? null,
          folderList as any,
          folder.$id,
        )
      ) {
        return void enqueueSnackbar(
          'A folder with that name already exists here',
          { variant: 'warning', persist: false },
        )
      }
      // API-routed: renaming a folder renames a REAL Storage prefix, so
      // the server relocates every asset underneath (urls follow).
      const response = await authorizedFetch(user, '/api/media/folders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...scopeBody,
          action: 'rename',
          folderId: folder.$id,
          name,
        }),
      })
      const payload = await response.json().catch(() => ({}))
      if (!response.ok) {
        return void enqueueSnackbar(payload?.error ?? 'Rename failed', {
          variant: 'error',
          allowDuplicate: true,
        })
      }
      refresh()
    },
    [firestore, scopeId, folderList, enqueueSnackbar, user, refresh],
  )
  const handleFolderDelete = useCallback(
    async (folder: Aglyn.AglynHostMediaFolder) => {
      const confirmed = await confirm({
        title: `Delete folder "${folder.name}"?`,
        description:
          'Its subfolders and files move up to the parent folder — nothing ' +
          'is deleted from storage.',
        confirmationText: 'Delete folder',
        confirmationButtonProps: { color: 'error' },
      })
        .then(() => true)
        .catch(() => false)
      if (!confirmed) return
      const parentId = folder.parentId ?? null
      // API-routed (AGL-171 policy preserved): the server re-parents
      // children and assets AND moves their Storage objects up a level.
      const response = await authorizedFetch(user, '/api/media/folders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...scopeBody,
          action: 'delete',
          folderId: folder.$id,
        }),
      })
      const payload = await response.json().catch(() => ({}))
      if (!response.ok) {
        return void enqueueSnackbar(payload?.error ?? 'Delete failed', {
          variant: 'error',
          allowDuplicate: true,
        })
      }
      if (currentFolder === folder.$id) setCurrentFolder(parentId ?? 'all')
      refresh()
      logActivity('Deleted media folder', { type: 'media', name: folder.name })
    },
    [
      confirm,
      firestore,
      scopeId,
      folderList,
      items,
      currentFolder,
      logActivity,
      refresh,
    ],
  )

  // Folder create/rename prompt (AGL-818): a single small dialog shared by
  // the grid toolbar's "New folder" and each folder card's overflow menu.
  const [folderPrompt, setFolderPrompt] = useState<{
    title: string
    value: string
    /**
     * Resolves `false` when the name was REFUSED — a duplicate sibling, a
     * name past the depth cap. The dialog then stays open holding what was
     * typed, instead of closing over a rejection and throwing the name away
     * (AGL-1470).
     */
    action: (name: string) => Promise<boolean | void>
  } | null>(null)
  const [folderPromptBusy, setFolderPromptBusy] = useState(false)
  const handleFolderPromptSave = useCallback(async () => {
    if (!folderPrompt) return
    setFolderPromptBusy(true)
    try {
      const accepted = await folderPrompt.action(folderPrompt.value)
      if (accepted !== false) setFolderPrompt(null)
    } finally {
      setFolderPromptBusy(false)
    }
  }, [folderPrompt])

  /**
   * Turn one asset private, or publish it again (AGL-1051).
   *
   * Confirmed in BOTH directions, because both are one-way for anything
   * already pointing at the asset. Going private breaks every existing
   * embed of it; going public hands out a URL that then works forever, for
   * anyone it reaches — that is the property the private flag existed to
   * remove, so it deserves the same pause.
   *
   * The "make private" copy used to say the file "will stop working
   * anywhere it is already used". That was not true (AGL-1881): the raw
   * `firebasestorage.googleapis.com` URL is served by Google, not by us,
   * and the flag never reached it. The route now revokes that URL for real
   * by rotating the object's download token, so the sentence is finally
   * accurate — and the copy names what is and is not reached, because a
   * revocation described as a recall is a false assurance handed to someone
   * making a decision on the strength of it.
   */
  const setAssetPrivate = useCallback(
    async (mediaId: string, makePrivate: boolean) => {
      const confirmed = await confirm({
        title: makePrivate ? 'Make this file private?' : 'Publish this file?',
        description: makePrivate
          ? 'Every link to this file stops working — including any public ' +
            'URL already copied or shared — and it can no longer be placed ' +
            'on a page. You will still be able to view and download it here ' +
            'through a temporary link. Copies anyone has already downloaded ' +
            'are not affected.'
          : 'It gets a permanent public URL. Anyone that URL reaches can ' +
            'open the file, and there is no way to withdraw it afterwards.',
        confirmationText: makePrivate ? 'Make private' : 'Publish',
      })
        .then(() => true)
        .catch(() => false)
      if (!confirmed) return
      const response = await authorizedFetch(user, '/api/media/folders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...scopeBody,
          action: 'set-private',
          mediaId,
          private: makePrivate,
        }),
      })
      const payload = await response.json().catch(() => ({}))
      if (!response.ok) {
        return void enqueueSnackbar(payload?.error ?? 'Could not update', {
          variant: 'error',
          allowDuplicate: true,
        })
      }
      // The client wrote this field and knows its new value (AGL-1462), and
      // no query filters on it — so there is nothing here a re-read would
      // learn, and a re-read would cost the loaded window.
      //
      // `url` moves with it (AGL-1881): going private revokes the raw
      // download URL server-side and deletes the field, so a tile still
      // holding the old value would render a dead image rather than the
      // file-type placeholder. Publishing gets the rebuilt one back off the
      // response, which is the only place the client can learn it.
      patchLocal([mediaId], {
        private: makePrivate,
        ...(makePrivate
          ? { url: undefined }
          : payload?.url
            ? { url: payload.url as string }
            : {}),
      } as Partial<Aglyn.AglynHostMedia>)
      enqueueSnackbar(
        makePrivate
          ? // Only claimed when the server says no public URL is left live.
            // The Storage call fails soft, so the flag can land without the
            // revocation — and telling someone their public link is dead
            // when it is not is the exact failure this change is about.
            payload?.rawUrlCleared
            ? 'File is now private — its public link no longer works'
            : 'File is now private, but its old public link could not be revoked. Try again.'
          : 'File published',
        {
          variant:
            makePrivate && !payload?.rawUrlCleared ? 'warning' : 'success',
          persist: false,
        },
      )
    },
    [user, scopeId, confirm, enqueueSnackbar, patchLocal],
  )

  // Multi-select + move (AGL-172): checkboxes are the accessible path;
  // dragging a selected card moves the whole selection.
  //
  // The state carries a ⇧-click anchor alongside the ids (AGL-1462), because
  // one checkbox at a time is thirty clicks to select thirty files — which is
  // what made the delete-then-re-page loop above worth thirty repetitions
  // instead of two. `media-selection` owns the arithmetic and the reason the
  // anchor is an id rather than an index.
  const [selection, setSelection] =
    useState<MediaSelectionState>(EMPTY_MEDIA_SELECTION)
  const selected = selection.ids
  const clearSelection = useCallback(
    () => setSelection(EMPTY_MEDIA_SELECTION),
    [],
  )
  /** Assets a plugin added through the `mediaLibrary` zone, shown selected. */
  const handleZoneCreated = useCallback(
    (ids: readonly string[]) => {
      if (ids.length) {
        setSelection({ ids: new Set(ids), anchorId: ids[0] ?? null })
      }
      refresh()
    },
    [refresh],
  )
  /** Forget assets that no longer exist, anchor included. */
  const forgetSelected = useCallback(
    (ids: string[]) => setSelection((prev) => forgetMediaSelection(prev, ids)),
    [],
  )
  const [moveAnchor, setMoveAnchor] = useState<HTMLElement | null>(null)
  /**
   * How far a bulk move has got, so the toolbar can say so (AGL-1470).
   *
   * A move of nineteen assets is nineteen serial round trips to Cloud Storage
   * and takes tens of seconds. Nothing on screen said that, so the grid and
   * the rail appeared to "lag a completed move by several seconds" — they were
   * not lagging, the move had not finished, and there was no way to tell the
   * two apart. Now the count moves while it runs.
   */
  const [moveProgress, setMoveProgress] = useState<{
    done: number
    total: number
  } | null>(null)
  /**
   * Move a selection, resumably, and report what actually happened (AGL-1469).
   *
   * The server bounds itself by a clock and hands back everything it did not
   * reach, so this loops until nothing remains. Three rules the old body broke:
   *
   * - **A partial result is never reported as a failure.** It says
   *   `Moved 7 of 19 — 12 could not be moved`, which is the vocabulary
   *   AGL-1461 established for delete.
   * - **Only the ids that MOVED leave the selection.** It used to clear the
   *   lot, so after a partial move the twelve that needed re-trying were
   *   deselected alongside the seven that did not — and the boundary was
   *   recoverable only by counting folders afterwards.
   * - **A transport failure means "not moved yet", not "not moved".** The
   *   response may be a gateway error over assets that did move, so anything
   *   this loop did not hear back about is reported as unmoved AND kept
   *   selected, which is the safe reading in both directions.
   */
  const moveMedia = useCallback(
    async (mediaIds: string[], folderId: string | null) => {
      if (!mediaIds.length) return
      const destination = folderId
        ? (folderPathById[folderId] ?? folderNameById[folderId] ?? null)
        : null
      // Same resolution the delete path uses (AGL-1461), for the same reason:
      // the grid has already moved by the time the snackbar lands.
      const nameOf = (mediaId: string) =>
        String(
          (items as any[]).find((item) => item.$id === mediaId)?.fileName ??
            mediaId,
        )
      const movedIds: string[] = []
      const failedIds: string[] = []
      let pending = [...mediaIds]
      let transportError: string | null = null
      setMoveProgress({ done: 0, total: mediaIds.length })
      try {
        while (pending.length) {
          // API-routed: moving between folders moves the REAL objects too.
          const response = await authorizedFetch(user, '/api/media/folders', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              ...scopeBody,
              action: 'move-assets',
              mediaIds: pending,
              folderId,
            }),
          })
          const payload = await response.json().catch(() => ({}))
          if (!response.ok) {
            // A 504 has no JSON body at all, which is exactly how the old
            // code arrived at a bare "Move failed" over seven completed
            // moves. Whatever is still pending is reported as unmoved.
            transportError = payload?.error ?? null
            break
          }
          const chunkMoved: string[] = payload?.movedIds ?? []
          const chunkFailed: string[] = payload?.failedIds ?? []
          movedIds.push(...chunkMoved)
          failedIds.push(...chunkFailed)
          setMoveProgress({
            done: movedIds.length + failedIds.length,
            total: mediaIds.length,
          })
          const remaining: string[] = payload?.remainingIds ?? []
          // A round that attempted nothing would loop forever — the server
          // promises at least one attempt, and this is what happens if that
          // promise is ever broken.
          if (!chunkMoved.length && !chunkFailed.length) {
            break
          }
          pending = remaining
        }
      } finally {
        setMoveProgress(null)
      }
      const unmoved = mediaIds.filter((id) => !movedIds.includes(id))
      // Drop only what moved: the rest stays selected, so the retry in front
      // of the author is the correct retry.
      forgetSelected(movedIds)
      if (movedIds.length) refresh()
      if (!unmoved.length) {
        return void enqueueSnackbar(
          movedMediaMessage(movedIds.length, destination),
          { variant: 'success', persist: false },
        )
      }
      if (!movedIds.length) {
        return void enqueueSnackbar(
          transportError ?? moveFailureMessage(unmoved.length, unmoved.map(nameOf)),
          { variant: 'error', allowDuplicate: true },
        )
      }
      enqueueSnackbar(
        partialMoveMessage({
          movedCount: movedIds.length,
          totalCount: mediaIds.length,
          destination,
          failedNames: unmoved.map(nameOf),
        }),
        // Persisted: it names a boundary the author has to act on, and the
        // grid behind it has already changed.
        { variant: 'warning', persist: true },
      )
    },
    [
      user,
      scopeId,
      enqueueSnackbar,
      refresh,
      forgetSelected,
      folderPathById,
      folderNameById,
      items,
    ],
  )

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
  )
  const handleDragEnd = useCallback(
    (event: DragEndEvent) => {
      const activeId = String(event.active.id)
      const overId = event.over ? String(event.over.id) : null
      if (!overId) return
      // Resolve the drop target folder (null = root). The rail uses
      // `folder:` ids; grid folder cards and breadcrumb crumbs use
      // `gridfolder:` so the two never register duplicate droppable ids.
      let targetId: string | null
      if (overId === 'folder:root' || overId === 'gridfolder:root') {
        targetId = null
      } else if (overId.startsWith('folder:')) {
        targetId = overId.slice(7)
      } else if (overId.startsWith('gridfolder:')) {
        targetId = overId.slice(11)
      } else {
        return
      }
      if (activeId.startsWith('media:')) {
        const mediaId = activeId.slice(6)
        const ids = selected.has(mediaId) ? [...selected] : [mediaId]
        void moveMedia(ids, targetId)
        return
      }
      // Folder drags come from the rail (`folderdrag:`) or a grid card
      // (`gridfolderdrag:`).
      const draggedFolderId = activeId.startsWith('gridfolderdrag:')
        ? activeId.slice(15)
        : activeId.startsWith('folderdrag:')
          ? activeId.slice(11)
          : null
      if (draggedFolderId) {
        const folderId = draggedFolderId
        if (folderId === targetId) return
        if (
          targetId &&
          wouldCreateCycle(folderId, targetId, foldersById as any)
        ) {
          return void enqueueSnackbar(
            'Cannot move a folder into itself or its subfolders',
            { variant: 'warning', persist: false },
          )
        }
        const folder = foldersById[folderId]
        if (!folder) return
        if (
          isSiblingNameTaken(
            folder.name,
            targetId,
            folderList as any,
            folderId,
          )
        ) {
          return void enqueueSnackbar(
            'A folder with that name already exists there',
            { variant: 'warning', persist: false },
          )
        }
        const targetDepth = targetId
          ? folderDepth(targetId, foldersById as any)
          : 0
        if (targetDepth + 1 > MEDIA_FOLDER_MAX_DEPTH) {
          return void enqueueSnackbar(
            `Folders can nest at most ${MEDIA_FOLDER_MAX_DEPTH} levels`,
            { variant: 'warning', persist: false },
          )
        }
        void updateDoc(
          doc(firestore, scopeCollection, scopeId, 'mediaFolders', folderId),
          { parentId: targetId },
        )
      }
    },
    [
      selected,
      moveMedia,
      foldersById,
      folderList,
      firestore,
      scopeId,
      enqueueSnackbar,
    ],
  )

  // Detail panel (AGL-173): drawer with preview, file facts, and all
  // metadata fields — folder is a picker over AGL-171 docs, tags are
  // normalized by the shared helper.
  const [editor, setEditor] = useState<{
    id: string
    media: any
    fileName: string
    folderId: string
    tags: string
    alt: string
    description: string
    // Custom metadata (AGL-822) edited as ordered rows, not a map, so
    // blank/duplicate keys are tolerable mid-edit and reorder is stable.
    customMeta: Array<{ key: string; value: string }>
    /**
     * Who the file is shared with, as edited here (AGL-1045, AGL-4047); org
     * library only. Null while the file stores NO scope (AGL-1480) — as
     * opposed to storing `['org']`. The drawer used to render the two
     * identically, and this is the most-travelled of the three surfaces that
     * did, so it is the one that taught the most people a file was shared
     * when it was not.
     */
    sharing: SiteSharingValue | null
    /** True when the file stores no scope; see `sharing`. */
    scopeUnset: boolean
  } | null>(null)
  /**
   * Why the drawer's sharing choice can't be saved, as the route would say it.
   * Nothing to say about leaving sites out until the sites have been read.
   */
  const editorSharingProblem = useMemo(() => {
    const sharing = editor?.sharing ?? null
    if (sharing?.mode === 'allExcept' && !orgHostsReady) return null
    return mediaSharingPreview(sharing, orgHostIds)?.problem ?? null
  }, [editor?.sharing, orgHostIds, orgHostsReady])
  const handleEditorSave = useCallback(async () => {
    if (!editor) return
    const folderId = editor.folderId || null
    // Custom metadata (AGL-822): rows → record (last write wins, blank
    // keys dropped). Only round-trips to the server route — which touches
    // the Storage object — when it actually changed.
    const nextMeta = Object.fromEntries(
      editor.customMeta
        .map((row) => [row.key.trim(), row.value] as const)
        .filter(([key]) => key),
    )
    const prevMeta = (editor.media?.customMetadata ?? {}) as Record<
      string,
      string
    >
    const metaChanged =
      JSON.stringify(Object.entries(nextMeta).sort()) !==
      JSON.stringify(Object.entries(prevMeta).sort())
    /**
     * What the document actually carries, nothing when it carries nothing
     * (AGL-1480) — matching the seed `onDetails` puts in the drawer, through
     * the same helper.
     *
     * The pairing is the whole safety property here. Both sides used to
     * substitute `[ORG_SCOPE_TOKEN]`, so an unset file compared equal to
     * itself and merely LOOKING at it wrote nothing; the damage was confined
     * to the screen. Fixing the seed alone would have made `scopeChanged`
     * true for every unset file the moment its drawer opened, turning a lie
     * on screen into a write nobody asked for — and `set-scope` cascades. So
     * these two move together or not at all.
     *
     * Nothing is also the honest previous value for the OTHER direction: a
     * deliberate save of exactly `['org']` on an unset file used to compare
     * equal to the default and be dropped, which is the one save this dialog
     * most needs to land.
     */
    const scopeChanged =
      mediaSharingKey(mediaSharingChoiceOf(editor.media)) !== mediaSharingKey(editor.sharing)
    // The sharing this save writes, or null when it writes none. Only an
    // org-wide member may change it — the route and the AGL-1042 rules refuse
    // anyone else — and it goes through the route, because the marker of a
    // file shared with all sites except some is the server's alone (AGL-4047).
    //
    // A choice that can't be stored refuses the save rather than writing a
    // substitute: the org token would share the file with every site, and
    // anything narrower would drop sites somebody picked.
    const sharingWrite = orgId && viewerOrgWide && scopeChanged ? editor.sharing : null
    const preview = mediaSharingPreview(sharingWrite, orgHostIds)
    if (preview?.problem) {
      return void enqueueSnackbar(preview.problem, {
        variant: 'warning',
        persist: false,
      })
    }
    const previousScope = (editor.media?.visibleTo ?? []) as readonly string[]
    const nextScope: readonly string[] = preview?.fields?.visibleTo ?? previousScope
    // Narrowing can break a LIVE page (AGL-1045). Before taking an asset
    // away from a site, find out which sites actually use it and name them
    // — silently breaking a published client site is the worst outcome this
    // project could produce. Widening needs no confirmation. A site left out
    // of "All sites except…" is one that loses it, and is named the same way.
    if (sharingWrite && narrowsScope(previousScope, nextScope)) {
      // Inline rather than reusing runReferenceAudit below: that one drives
      // the drawer's "Used on" panel state, and this needs a plain answer.
      //
      // The dialog opens at once and says it is checking; "Limit access" is
      // held until the scan answers (AGL-4047). A scan that read only part of
      // the workspace (more sites than one scan reads, AGL-1413) still names
      // what it found and says not every site was checked; only a scan that
      // failed says usage was not checked.
      const usage = scanReferences(editor.id).then(
        (scan) => limitAccessUsageOf([scan], nextScope),
        (): LimitAccessUsage => ({ state: 'failed' }),
      )
      const proceed = await confirmLimitAccess({
        title: 'Limit who can use this file?',
        count: 1,
        allExcept: sharingWrite.mode === 'allExcept',
        usage,
        confirm,
      })
      if (!proceed) return
    }
    let sharingRefusal: string | null = null
    try {
      await updateDoc(
        doc(firestore, scopeCollection, scopeId, 'media', editor.id),
        {
          folderId,
          // Legacy string kept in sync until every reader is on folderId.
          folder: folderId ? (folderNameById[folderId] ?? '') : '',
          // Rename (AGL-184): display-name only; the Storage object id/URL
          // stays stable so existing references keep resolving.
          ...(editor.fileName.trim()
            ? { fileName: editor.fileName.trim().slice(0, 200) }
            : {}),
          tags: normalizeMediaTags(editor.tags),
          alt: editor.alt.trim().slice(0, MEDIA_ALT_MAX_LENGTH),
          description: editor.description.trim(),
          // The library's filter and search keys (AGL-3327), re-derived from
          // the document as this save leaves it, so a rename is found by its
          // new name and an alt text added leaves "Alt text is missing".
          ...mediaFilterKeys({
            ...editor.media,
            fileName: editor.fileName.trim().slice(0, 200) || editor.media?.fileName,
            alt: editor.alt.trim().slice(0, MEDIA_ALT_MAX_LENGTH),
          }),
        },
      )
      // Sharing (AGL-1045), through the route since AGL-4047 — see
      // `sharingWrite`. After the details, which the rules let through
      // whatever the sharing becomes. A refusal is said, and the drawer stays.
      if (sharingWrite) {
        const response = await authorizedFetch(user, '/api/media/folders', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ...scopeBody,
            action: 'set-sharing',
            mediaIds: [editor.id],
            choice: sharingWrite,
          }),
        })
        if (!response.ok) {
          const payload = await response.json().catch(() => ({}))
          sharingRefusal = String(payload?.error ?? 'The sharing could not be changed.')
        }
      }
      if (metaChanged) {
        const response = await authorizedFetch(user, '/api/media/folders', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ...scopeBody,
            action: 'custom-metadata',
            mediaId: editor.id,
            customMetadata: nextMeta,
          }),
        })
        if (!response.ok) {
          const payload = await response.json().catch(() => ({}))
          throw new Error(payload?.error ?? 'Saving custom metadata failed')
        }
      }
      logActivity('Updated media details', {
        type: 'media',
        id: editor.id,
        name: editor.media?.fileName ?? editor.id,
      })
      refresh()
      if (sharingRefusal) {
        // The details landed; the sharing didn't. Said, and the drawer stays
        // open on the choice, so it can be tried again or changed.
        return void enqueueSnackbar(`Details saved. Its sharing didn’t change: ${sharingRefusal}`, {
          variant: 'warning',
          persist: false,
        })
      }
      enqueueSnackbar('Media details saved', {
        variant: 'success',
        persist: false,
      })
      setEditor(null)
    } catch (error: any) {
      enqueueSnackbar(error?.message ?? 'An error has occurred', {
        variant: 'error',
        allowDuplicate: true,
      })
    }
  }, [editor, folderNameById, firestore, scopeId, user, enqueueSnackbar, logActivity, refresh, orgHostIds, scanReferences, confirm])

  // Asset editing (AGL-184): replace-file + image transforms. AGL-827
  // generalized replace to any media so the card overflow menu can trigger
  // it without opening the drawer.
  const replaceInputRef = useRef<HTMLInputElement>(null)
  const [imageEditorOpen, setImageEditorOpen] = useState(false)

  /**
   * The drawer's tags, parsed the way the SAVE path parses them (AGL-2143).
   *
   * `Aglyn.normalizeMediaTags` is the same function `handleSave` runs, so a
   * chip on screen is exactly a tag that will be stored — whitespace-only and
   * duplicate entries are dropped on entry rather than being stored and then
   * silently discarded, which is what made a trailing space look like a tag.
   */
  const editorTags = useMemo(
    () => normalizeMediaTags(editor?.tags ?? ''),
    [editor?.tags],
  )
  const [tagDraft, setTagDraft] = useState('')

  /** The drawer's delivery footer (AGL-2143). See `describeMediaDelivery`. */
  const delivery = useMemo(
    () => describeMediaDelivery(editor?.media),
    [editor?.media],
  )

  /** Folds the draft into the stored comma-joined string, or drops it. */
  const commitTagDraft = useCallback(() => {
    const next = addMediaTag(editor?.tags ?? '', tagDraft)
    setTagDraft('')
    if (next === null) return
    setEditor((prev) => (prev ? { ...prev, tags: next } : prev))
  }, [editor?.tags, tagDraft])
  /**
   * The tail every replace shares: report, log, close, reload.
   *
   * Split out because a replace now arrives three ways — a base64 body, a
   * signed finalize, and the image editor's transform — and the half that
   * has to stay identical between them is what the person sees afterwards.
   */
  const finishReplace = useCallback(
    async (media: any, response: Response) => {
      const payload = await response.json().catch(() => ({}))
      if (!response.ok) {
        enqueueSnackbar(payload?.error ?? 'Replace failed', {
          ...uploadRefusalOptions(payload),
          allowDuplicate: true,
        })
        return false
      }
      // Not "Image replaced" any more (AGL-2732): the same button now swaps a
      // PDF, a deck or a film.
      enqueueSnackbar('File replaced', { variant: 'success', persist: false })
      logActivity('Replaced media file', {
        type: 'media',
        id: media.$id ?? media.id,
        name: media?.fileName ?? media.$id ?? media.id,
      })
      setEditor(null)
      refresh()
      return true
    },
    [enqueueSnackbar, logActivity, refresh],
  )
  const replaceMediaBytes = useCallback(
    async (media: any, base64: string, contentType: string, extra?: object) => {
      if (!media) return false
      const response = await authorizedFetch(user, '/api/media/replace', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...scopeBody,
          mediaId: media.$id ?? media.id,
          contentType,
          data: base64,
          ...replacePrecondition(media),
          ...compressBody,
          ...(extra ?? {}),
        }),
      })
      return finishReplace(media, response)
    },
    [user, scopeId, finishReplace, compressBody],
  )
  const replaceBytes = useCallback(
    (base64: string, contentType: string) =>
      replaceMediaBytes(editor?.media, base64, contentType),
    [editor, replaceMediaBytes],
  )
  /**
   * Replace an asset's bytes with a file a person just chose (AGL-2732).
   *
   * Three things the old image-only path did not have to do:
   *
   * 1. **Route on size.** A 7 MB PDF cannot ride a base64 JSON body — Vercel
   *    rejects the request at ~4.5 MB before any handler runs — and that,
   *    not the 415, is why replacing the published brand guidelines was
   *    impossible. Above the threshold the bytes go browser→storage through
   *    a signed URL and the route finalizes them, exactly as a first upload
   *    does.
   * 2. **Probe a video.** The poster and the duration come from the browser,
   *    because there is no decoder on either server. A replace that skipped
   *    the probe would land a new film with the previous one's poster
   *    deleted and none to put back.
   * 3. **Check the family here too.** The route refuses a cross-family swap,
   *    but the picker is already narrowed to the family, so a file that
   *    reaches this check came from a drag or a browser that reports types
   *    loosely — and saying which kinds are involved is more use than a 415.
   */
  const replaceMediaFile = useCallback(
    async (media: any, file: File) => {
      if (!media || !file) return
      const contentType = normalizeUploadContentType(file.type, file.name)
      const kind = mediaUploadKind(contentType)
      if (!kind) {
        return void enqueueSnackbar(
          `"${file.name}" skipped — ${uploadTypesCopy.toLowerCase()}`,
          { variant: 'warning', persist: false, allowDuplicate: true },
        )
      }
      // A replace stores a new file, so a paused video is refused here too
      // (AGL-2830). The route refuses it regardless; this says so before a
      // byte is sent.
      if (kind === 'video' && !videoUploadsOpen) {
        return void enqueueSnackbar(
          `"${file.name}" skipped — ${VIDEO_UPLOADS_PAUSED_MESSAGE}`,
          { variant: 'warning', persist: false, allowDuplicate: true },
        )
      }
      const assetKind = mediaUploadKind(
        normalizeUploadContentType(String(media.contentType ?? ''), ''),
      )
      if (assetKind && assetKind !== kind) {
        return void enqueueSnackbar(
          `"${file.name}" is ${MEDIA_UPLOAD_KIND_LABELS[kind]} and this ` +
            `file is ${MEDIA_UPLOAD_KIND_LABELS[assetKind]} — replacing ` +
            'keeps the same link everywhere it is used, so upload it as a ' +
            'new file instead.',
          { variant: 'warning', persist: false, allowDuplicate: true },
        )
      }
      // New audio under an existing link needs its rights confirmed too
      // (AGL-3716), as the route requires.
      if (kind === 'audio' && !(await askAudioRights([file.name]))) return
      const rightsBody = kind === 'audio' ? { [AUDIO_RIGHTS_FIELD]: true } : {}
      const mediaId = media.$id ?? media.id
      setBusy(true)
      try {
        // The video probe (AGL-2742), before either branch because both need
        // it and neither server can produce it.
        const probe = kind === 'video' ? await probeVideoFile(file) : null
        const videoBody = probe
          ? {
              ...(probe.video ? { video: probe.video } : {}),
              ...(probe.posterBase64 ? { poster: probe.posterBase64 } : {}),
              ...(probe.reason && !probe.posterBase64
                ? { posterError: probe.reason }
                : {}),
            }
          : {}
        if (file.size <= SIGNED_UPLOAD_THRESHOLD_BYTES) {
          await replaceMediaBytes(media, await fileToBase64(file), contentType, {
            fileName: file.name,
            ...videoBody,
            ...rightsBody,
          })
          return
        }
        const mint = await authorizedFetch(user, '/api/media/replace', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ...scopeBody,
            mediaId,
            contentType,
            fileName: file.name,
            sizeBytes: file.size,
            ...replacePrecondition(media),
            ...rightsBody,
          }),
        })
        const minted = await mint.json().catch(() => ({}))
        if (!mint.ok || !minted?.uploadUrl) {
          return void enqueueSnackbar(
            minted?.error ?? `Replace failed for "${file.name}"`,
            uploadRefusalOptions(minted),
          )
        }
        const put = await fetch(minted.uploadUrl, {
          method: 'PUT',
          // Must match the type the signed URL was minted for exactly.
          headers: { 'Content-Type': minted.contentType ?? contentType },
          body: file,
        })
        if (!put.ok) {
          return void enqueueSnackbar(
            `Replace failed for "${file.name}" — try again`,
            { variant: 'error', allowDuplicate: true },
          )
        }
        const finalize = await authorizedFetch(user, '/api/media/replace', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ...scopeBody,
            mediaId,
            fileName: file.name,
            ...replacePrecondition(media),
            ...videoBody,
            ...rightsBody,
            ...compressBody,
          }),
        })
        await finishReplace(media, finalize)
      } catch (error) {
        console.error(error)
        enqueueSnackbar(`Replace failed for "${file.name}"`, {
          variant: 'error',
          allowDuplicate: true,
        })
      } finally {
        setBusy(false)
      }
    },
    [
      user,
      scopeId,
      replaceMediaBytes,
      finishReplace,
      enqueueSnackbar,
      videoUploadsOpen,
      uploadTypesCopy,
      askAudioRights,
      compressBody,
    ],
  )
  /**
   * Whether this asset's file cannot be replaced right now because video
   * uploads are paused (AGL-2830). A video's replacement is a new video, so
   * both choosers ask this before opening rather than offering a file the
   * route will refuse.
   */
  const replaceIsPaused = useCallback(
    (media: any) =>
      !videoUploadsOpen &&
      mediaUploadKind(
        normalizeUploadContentType(String(media?.contentType ?? ''), ''),
      ) === 'video',
    [videoUploadsOpen],
  )
  // Card-level replace: the overflow "Replace file" opens a chooser for that
  // specific asset. A ref holds the target so click() isn't racing a state
  // update.
  const cardReplaceInputRef = useRef<HTMLInputElement>(null)
  const cardReplaceTargetRef = useRef<any>(null)
  const requestCardReplace = useCallback(
    (media: any) => {
      if (replaceIsPaused(media)) {
        enqueueSnackbar(VIDEO_UPLOADS_PAUSED_MESSAGE, {
          variant: 'warning',
          persist: false,
        })
        return
      }
      cardReplaceTargetRef.current = media
      const input = cardReplaceInputRef.current
      // Written straight onto the node rather than through state (AGL-2732):
      // one hidden input serves every card, and the picker opens in the same
      // tick as this click — a re-render would arrive after the dialog.
      if (input) {
        input.accept = uploadAcceptForKind(
          mediaUploadKind(
            normalizeUploadContentType(String(media?.contentType ?? ''), ''),
          ),
          { video: videoUploadsOpen },
        )
      }
      input?.click()
    },
    [replaceIsPaused, enqueueSnackbar, videoUploadsOpen],
  )
  const handleCardReplaceFile = useCallback(
    async (event: ChangeEvent<HTMLInputElement>) => {
      const file = event.target.files?.[0]
      event.target.value = ''
      const media = cardReplaceTargetRef.current
      cardReplaceTargetRef.current = null
      if (!file || !media) return
      await replaceMediaFile(media, file)
    },
    [replaceMediaFile],
  )
  const handleReplaceFile = useCallback(
    async (event: ChangeEvent<HTMLInputElement>) => {
      const file = event.target.files?.[0]
      event.target.value = ''
      if (!file) return
      await replaceMediaFile(editor?.media, file)
    },
    [editor, replaceMediaFile],
  )

  // Bulk tag/delete (AGL-173) on the current selection.
  const [bulkTag, setBulkTag] = useState<{
    mode: 'add' | 'remove'
    value: string
  } | null>(null)
  const handleBulkTag = useCallback(async () => {
    if (!bulkTag) return
    const [tag] = normalizeMediaTags(bulkTag.value)
    if (!tag) return void setBulkTag(null)
    const batch = writeBatch(firestore)
    for (const item of items as any[]) {
      if (!selected.has(item.$id)) continue
      const tags: string[] = item.tags ?? []
      const next =
        bulkTag.mode === 'add'
          ? normalizeMediaTags([...tags, tag])
          : tags.filter((existing) => existing !== tag)
      batch.update(doc(firestore, scopeCollection, scopeId, 'media', item.$id), {
        tags: next,
      })
    }
    await batch.commit()
    setBulkTag(null)
    // Same tag arithmetic the batch just wrote, applied to the loaded window
    // (AGL-1462). Tagging 40 files and losing the window is the same cost as
    // deleting one and losing it. A file untagged under a Tags filter stays
    // on screen, showing its new tags, until the next read: the query decides
    // what matches, never a pass over the rows already read (AGL-3327).
    patchLocal(selected, (item: any) => {
      const tags: string[] = item.tags ?? []
      return {
        tags:
          bulkTag.mode === 'add'
            ? normalizeMediaTags([...tags, tag])
            : tags.filter((existing) => existing !== tag),
      }
    })
    enqueueSnackbar(
      `${bulkTag.mode === 'add' ? 'Tagged' : 'Untagged'} ${selected.size} file${selected.size === 1 ? '' : 's'}`,
      { variant: 'success', persist: false },
    )
  }, [
    bulkTag,
    items,
    selected,
    firestore,
    scopeId,
    enqueueSnackbar,
    patchLocal,
  ])
  /**
   * Put deleted assets back (AGL-1467).
   *
   * The consuming half of the tombstone `/api/media/upload`'s DELETE branch
   * now writes. One request per file, like the delete it reverses, so a
   * partial failure reports both halves rather than collapsing into "Undo
   * failed" — and the server's own sentence is carried through, because the
   * two refusals it can answer with are things only it knows: the retention
   * window has closed, or restoring the bytes would breach the storage plan.
   *
   * This one DOES `refresh()`, and it is the AGL-1462 rule rather than an
   * exception to it: a restored document is a document the server re-created,
   * whose position in the sort order the client cannot reconstruct. The read
   * is affordable precisely because an undo is rare — the interaction AGL-1462
   * was about is a delete loop run sixty-five times, and nobody runs an undo
   * loop.
   */
  const restoreMedia = useCallback(
    async (targets: { id: string; fileName: string }[]): Promise<boolean> => {
      if (!targets.length) return false
      setBusy(true)
      const restored: string[] = []
      const failures: string[] = []
      try {
        for (const target of targets) {
          try {
            const response = await authorizedFetch(user, '/api/media/restore', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ ...scopeBody, mediaId: target.id }),
            })
            const payload = await response.json().catch(() => ({}))
            if (!response.ok) {
              failures.push(
                restoreFailureMessage(target.fileName, payload?.error),
              )
              continue
            }
            restored.push(target.fileName)
          } catch (error) {
            console.error(error)
            failures.push(restoreFailureMessage(target.fileName))
          }
        }
        if (restored.length) {
          enqueueSnackbar(restoredMediaMessage(restored), {
            variant: 'success',
            persist: false,
          })
          logActivity('Restored media', {
            type: 'media',
            name: `${restored.length}`,
          })
          refresh()
        }
        for (const failure of failures) {
          enqueueSnackbar(failure, { variant: 'error', allowDuplicate: true })
        }
        return failures.length === 0
      } finally {
        setBusy(false)
      }
    },
    [user, scopeId, enqueueSnackbar, logActivity, refresh],
  )

  /**
   * The Undo control itself, built once for both delete surfaces.
   *
   * The control lives in `media-undo-action.tsx` (AGL-1482) — its label, the
   * restore it calls and the dismiss-on-success-only rule are pure logic, and
   * out there they are proved by clicking the button rather than by reading
   * this callback's source. What stays here is the binding: one action, both
   * surfaces, for the reason AGL-1461 routed the card and the drawer through
   * a single `handleDelete`.
   */
  const undoAction = useCallback(
    (targets: { id: string; fileName: string }[]) =>
      mediaUndoAction(targets, { restoreMedia, closeSnackbar }),
    [closeSnackbar, restoreMedia],
  )

  const handleBulkDelete = useCallback(async () => {
    const count = selected.size
    if (!count) return
    const confirmed = await confirm({
      title: `Delete ${count} file${count === 1 ? '' : 's'}?`,
      description:
        'The files are permanently removed from storage, and elements using ' +
        'their URLs will stop rendering them. This cannot be undone from the ' +
        'console.',
      confirmationText: 'Delete',
      confirmationButtonProps: { color: 'error' },
    })
      .then(() => true)
      .catch(() => false)
    if (!confirmed) return
    setBusy(true)
    // Named, not counted (AGL-1461). The grid has already moved by the time
    // the snackbar lands, so a bare count leaves nothing on screen saying
    // WHICH files went — the gap that let two wrong deletions through the
    // 2026-08-13 pass unnoticed.
    const nameOf = (mediaId: string) =>
      String(
        (items as any[]).find((item) => item.$id === mediaId)?.fileName ??
          mediaId,
      )
    const deleted: string[] = []
    const failed: string[] = []
    /**
     * The ids the SERVER confirmed, kept apart from the display names
     * (AGL-1462). One request per file means a failure part-way leaves some
     * files in place — dropping the whole selection from the window would
     * hide a file that is still there, which is the same class of mistake as
     * the snackbar that named nothing.
     */
    const deletedIds: string[] = []
    /**
     * Id AND name together, which is what an undo needs (AGL-1467): the id
     * addresses the tombstone and the name is what a refusal has to be able
     * to say out loud. `deletedIds` alone would give an error message with
     * nothing in it a person recognises.
     */
    const restorable: { id: string; fileName: string }[] = []
    try {
      for (const mediaId of selected) {
        // One request per file, so a failure part-way leaves the earlier
        // ones deleted. Throwing here reported "an error has occurred" and
        // named neither half — carry on and report both.
        try {
          const response = await authorizedFetch(user, '/api/media/upload', {
            method: 'DELETE',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ...scopeBody, mediaId }),
          })
          if (!response.ok) throw new Error(`Delete failed (${response.status})`)
          const fileName = nameOf(mediaId)
          deleted.push(fileName)
          deletedIds.push(mediaId)
          // Only what the server said it wrote a tombstone for. An asset whose
          // document had already gone leaves nothing to restore, and offering
          // Undo for it would be the AGL-1461 defect exactly: a control with
          // nothing behind it.
          const payload = await response.json().catch(() => ({}))
          if (payload?.restorable) restorable.push({ id: mediaId, fileName })
        } catch (error) {
          console.error(error)
          failed.push(nameOf(mediaId))
        }
      }
      clearSelection()
      dropLocal(deletedIds)
      if (deleted.length) {
        enqueueSnackbar(deletedMediaMessage(deleted), {
          variant: 'success',
          persist: false,
          // The bulk pass is the one that runs sixty-five times in an
          // afternoon, which is where the two wrong deletions of 2026-08-13
          // came from. It is the LAST place undo should be missing.
          ...(restorable.length ? { action: undoAction(restorable) } : {}),
        })
        logActivity('Deleted media (bulk)', {
          type: 'media',
          name: `${deleted.length}`,
        })
      }
      if (failed.length) {
        enqueueSnackbar(deleteFailureMessage(failed), {
          variant: 'error',
          allowDuplicate: true,
        })
      }
    } catch (error) {
      console.error(error)
      enqueueSnackbar(deleteFailureMessage([]), {
        variant: 'error',
        allowDuplicate: true,
      })
    } finally {
      setBusy(false)
    }
  }, [
    selected,
    items,
    confirm,
    user,
    scopeId,
    enqueueSnackbar,
    logActivity,
    clearSelection,
    dropLocal,
    undoAction,
  ])

  /**
   * "Shared with" for a whole selection or a whole folder (AGL-1045).
   *
   * One dialog for both, because they ask the same question and answering
   * it differently in two places is how the two paths drift. The drawer's
   * per-asset control stays where it is — it edits one asset alongside its
   * other fields, and folding it in here would mean opening a dialog to
   * rename a file.
   *
   * Org library only, and org-wide members only: the AGL-1042 rules deny a
   * scoped member the write, and a control that always fails is worse than
   * no control (same call as the drawer's read-only mode).
   */
  const [scopeDialog, setScopeDialog] = useState<{
    target:
      | { kind: 'selection'; ids: string[] }
      | { kind: 'folder'; id: string; name: string }
    /**
     * Who they are to be shared with (AGL-4047), or null while nothing is
     * chosen: the files disagree, or nothing is stored.
     */
    sharing: SiteSharingValue | null
    /** True when the chosen assets do not currently agree on a scope. */
    mixed: boolean
    /**
     * True when NOTHING is stored (AGL-1466) — as opposed to `['org']`
     * being stored. The two are not the same thing and this dialog used to
     * render them identically, which is what hid the missing writes.
     */
    unset: boolean
    /** Files under the folder — null while the count is in flight. */
    fileCount: number | null
    applyToFiles: boolean
  } | null>(null)
  /** Progress of the running apply, and where a failed one stopped. */
  const [scopeRun, setScopeRun] = useState<{
    done: number
    total: number
    running: boolean
  } | null>(null)
  const canShareScope = Boolean(orgId) && viewerOrgWide && !onSelect

  /**
   * The sharing actually STORED on a media doc — `null` when the field is
   * absent (AGL-1466).
   *
   * This used to answer `[ORG_SCOPE_TOKEN]` for an absent field, "defaulted
   * the way the rules do". The rules do the opposite: `hasAny` and
   * `array-contains-any` both fail closed on a missing field, so an absent
   * scope means visible to NO site, and the dialog was reporting the exact
   * inverse of the truth. Nothing downstream may re-introduce that
   * substitution — it is the reason a folder tree could be missing from
   * every host for three weeks with the sharing dialog saying "All sites".
   *
   * Through the shared helper since AGL-1480: this component had written the
   * substitution out longhand THREE times, and fixing the two somebody
   * happened to name left the third — the details drawer, one click from
   * every card — still saying "All sites". Since AGL-4047 the helper reads
   * the choice, all sites except some included (`mediaSharingChoiceOf`).
   */
  const scopeOfMedia = useCallback(
    (media: any): SiteSharingValue | null => mediaSharingChoiceOf(media),
    [],
  )

  const openSelectionScope = useCallback(() => {
    const ids = [...selected]
    const choices = ids.map((id) =>
      scopeOfMedia(items.find((item: any) => item.$id === id)),
    )
    const keys = choices.map(mediaSharingKey)
    const agreed = keys.length && keys.every((key) => key === keys[0])
    // Mixed selections start with nothing chosen. Pre-filling one of the
    // values would make Apply overwrite the others with a scope nobody
    // typed — the widening direction of that is a silent leak.
    const value = agreed ? choices[0] : null
    setScopeRun(null)
    setScopeDialog({
      target: { kind: 'selection', ids },
      sharing: value,
      // They agree, and what they agree on is "nothing stored" — which the
      // dialog has to say rather than paper over.
      unset: Boolean(agreed) && !value,
      mixed: !agreed,
      fileCount: ids.length,
      applyToFiles: true,
    })
  }, [selected, items, scopeOfMedia])

  const openFolderScope = useCallback(
    (folder: any) => {
      const stored = mediaSharingChoiceOf(folder)
      setScopeRun(null)
      setScopeDialog({
        target: { kind: 'folder', id: folder.$id, name: folder.name },
        sharing: stored,
        unset: !stored,
        mixed: false,
        fileCount: null,
        applyToFiles: true,
      })
      // Count the subtree so the prompt can name it. `preview` runs the
      // same walk the write does, so the number shown is the number that
      // will be touched — not a directory-only count that under-reports
      // every subfolder. Nothing is written on a preview, and it needs no
      // choice: the count does not depend on one.
      void (async () => {
        const response = await authorizedFetch(user, '/api/media/folders', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ...scopeBody,
            action: 'set-sharing',
            folderId: folder.$id,
            preview: true,
          }),
        })
        const payload = await response.json().catch(() => ({}))
        const count = response.ok ? Number(payload?.assets ?? 0) : -1
        setScopeDialog((prev) =>
          prev && prev.target.kind === 'folder' && prev.target.id === folder.$id
            ? { ...prev, fileCount: count }
            : prev,
        )
      })()
    },
    [user, scopeId, orgId],
  )

  /**
   * Name the sites that lose a file before narrowing it.
   *
   * Bounded: the scan is one request per asset, so past a couple of dozen
   * it costs more than the answer is worth and the warning says it was not
   * asked. A scan that fails leaves the others' answers standing; only when
   * none answers is usage "not checked" (AGL-4047).
   */
  const REFERENCE_SCAN_LIMIT = 20
  const sitesLosingAccess = useCallback(
    async (mediaIds: string[], nextScope: readonly string[]): Promise<LimitAccessUsage> => {
      if (!mediaIds.length) return { state: 'checked', names: [], everywhere: true }
      if (mediaIds.length > REFERENCE_SCAN_LIMIT) return { state: 'tooMany', limit: REFERENCE_SCAN_LIMIT }
      const scans = await Promise.all(
        mediaIds.map((mediaId) => scanReferences(mediaId).catch(() => null)),
      )
      return limitAccessUsageOf(scans, nextScope)
    },
    [scanReferences],
  )

  /**
   * Shares a selection through the route (AGL-4047), a slice at a time so the
   * dialog shows progress and a failure resumes from the last slice written.
   */
  const applyScopeToSelection = useCallback(
    async (ids: string[], choice: SiteSharingValue, nextScope: readonly string[], from: number) => {
      const narrowing = ids.filter((id) =>
        narrowsScope(
          (items.find((item: any) => item.$id === id)?.visibleTo ?? []) as readonly string[],
          nextScope,
        ),
      )
      if (narrowing.length && from === 0) {
        // Opened at once, "Limit access" held until the scans answer (AGL-4047).
        const proceed = await confirmLimitAccess({
          title: `Limit who can use ${narrowing.length} file${narrowing.length === 1 ? '' : 's'}?`,
          count: narrowing.length,
          allExcept: choice.mode === 'allExcept',
          usage: sitesLosingAccess(narrowing, nextScope),
          confirm,
        })
        if (!proceed) return false
      }
      let cursor = from
      setScopeRun({ done: cursor, total: ids.length, running: true })
      while (cursor < ids.length) {
        const slice = ids.slice(cursor, cursor + SCOPE_CHUNK_SIZE)
        const response = await authorizedFetch(user, '/api/media/folders', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ...scopeBody,
            action: 'set-sharing',
            mediaIds: slice,
            choice,
          }),
        })
        const payload = await response.json().catch(() => ({}))
        if (!response.ok) {
          setScopeRun({ done: cursor, total: ids.length, running: false })
          throw new Error(payload?.error ?? 'Applying sharing failed')
        }
        cursor += slice.length
        setScopeRun({ done: cursor, total: ids.length, running: true })
      }
      enqueueSnackbar(
        `Sharing updated for ${ids.length} file${ids.length === 1 ? '' : 's'}`,
        { variant: 'success', persist: false },
      )
      clearSelection()
      return true
    },
    [items, sitesLosingAccess, confirm, user, scopeId, orgId, enqueueSnackbar],
  )

  const applyScopeToFolder = useCallback(
    async (folderId: string, choice: SiteSharingValue, cascade: boolean, from: number) => {
      let cursor = from
      // Corrected by the first response; the folder doc itself is one write,
      // so one is the floor.
      let total = Math.max(1, cursor)
      setScopeRun({ done: cursor, total, running: true })
      // Walked in slices so the dialog can show real progress on a folder
      // holding hundreds of files, and so a failure resumes from the last
      // committed slice instead of starting over.
      for (;;) {
        const response = await authorizedFetch(user, '/api/media/folders', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ...scopeBody,
            action: 'set-sharing',
            folderId,
            choice,
            cascade,
            chunkStart: cursor,
            chunkSize: SCOPE_CHUNK_SIZE,
          }),
        })
        const payload = await response.json().catch(() => ({}))
        if (!response.ok) {
          setScopeRun({ done: cursor, total, running: false })
          throw new Error(payload?.error ?? 'Applying sharing failed')
        }
        total = Number(payload?.total ?? total)
        cursor = Number(payload?.next ?? cursor)
        setScopeRun({ done: cursor, total, running: true })
        if (payload?.done !== false) break
      }
      const files = Math.max(0, total - 1)
      enqueueSnackbar(
        cascade
          ? `Sharing updated for the folder and ${files} file${files === 1 ? '' : 's'}`
          : 'Folder sharing updated',
        { variant: 'success', persist: false },
      )
      return true
    },
    [user, scopeId, orgId, enqueueSnackbar],
  )

  /** Why the dialog's choice can't be applied, as the route would say it. */
  const scopeDialogPreview = useMemo(
    () => mediaSharingPreview(scopeDialog?.sharing ?? null, orgHostIds),
    [scopeDialog?.sharing, orgHostIds],
  )
  const scopeDialogProblem =
    scopeDialog?.sharing?.mode === 'allExcept' && !orgHostsReady
      ? null
      : (scopeDialogPreview?.problem ?? null)

  const handleScopeApply = useCallback(async () => {
    if (!scopeDialog?.sharing) return
    const nextScope = scopeDialogPreview?.fields?.visibleTo
    if (!nextScope) {
      if (scopeDialogPreview?.problem) {
        enqueueSnackbar(scopeDialogPreview.problem, { variant: 'warning', persist: false })
      }
      return
    }
    const from = scopeRun && !scopeRun.running ? scopeRun.done : 0
    try {
      const finished =
        scopeDialog.target.kind === 'selection'
          ? await applyScopeToSelection(scopeDialog.target.ids, scopeDialog.sharing, nextScope, from)
          : await applyScopeToFolder(
              scopeDialog.target.id,
              scopeDialog.sharing,
              scopeDialog.applyToFiles,
              from,
            )
      if (!finished) return setScopeRun(null)
      setScopeDialog(null)
      setScopeRun(null)
      refresh()
    } catch (error: any) {
      enqueueSnackbar(error?.message ?? 'An error has occurred', {
        variant: 'error',
        allowDuplicate: true,
      })
    }
  }, [scopeDialog, scopeDialogPreview, scopeRun, applyScopeToSelection, applyScopeToFolder, enqueueSnackbar, refresh])

  // Per-asset delivery stats (AGL-176), loaded when the drawer opens: 30 days
  // of origin-serve counters from the analytics day-docs (edge cache hits
  // aren't counted — labeled as such). The reference scan is the expensive part
  // and stays on-demand below.
  //
  // The day-docs are NOT per-asset — each holds a `media` map keyed by asset id
  // — so this used to re-read the same thirty documents for every asset the
  // author clicked (AGL-1440). `readAnalyticsDays` reads each day once per
  // window: the twenty-nine closed days can never change again, and the live
  // day carries a 60 s TTL. See that module for what invalidates a day and what
  // the worst stale read costs.
  const [usage, setUsage] = useState<{
    serves: number
    bytes: number
  } | null>(null)
  const editorId = editor?.id
  useEffect(() => {
    if (!editorId) {
      setUsage(null)
      return
    }
    let active = true
    void (async () => {
      const now = Date.now()
      const dayIds = recentDayIds(now, 30)
      const days = await readAnalyticsDays<MediaDayMedia>({
        scopeKey: `${scopeCollection}/${scopeId}`,
        field: 'media',
        dayIds,
        liveDay: dayIds[0],
        now,
        fallback: {},
        read: async (day) =>
          (
            await getDoc(
              doc(firestore, scopeCollection, scopeId, 'analytics', day),
            )
          ).get('media') ?? {},
      })
      if (!active) return
      setUsage(sumAssetUsage(days, editorId))
    })()
    return () => {
      active = false
    }
  }, [editorId, scopeId, scopeCollection, firestore])

  // "Used on" reference audit (AGL-845): scanning every published screen,
  // layout, and content entry for this asset's URLs is expensive, so it runs
  // ONLY when the user asks ("Find where this is used"), never on drawer open.
  const [refsAudit, setRefsAudit] = useState<{
    status: 'idle' | 'loading' | 'done' | 'error'
    items: MediaUsageRef[]
    coverage: MediaScanCoverage
  }>({ status: 'idle', items: [], coverage: 'partial' })
  // Reset the audit whenever the drawer switches assets.
  useEffect(() => {
    setRefsAudit({ status: 'idle', items: [], coverage: 'partial' })
  }, [editorId])
  const runReferenceAudit = useCallback(async () => {
    if (!editorId) return
    setRefsAudit({ status: 'loading', items: [], coverage: 'partial' })
    try {
      const scan = await scanReferences(editorId)
      setRefsAudit({ status: 'done', ...scan })
    } catch (error) {
      console.error('media reference audit failed', error)
      setRefsAudit({ status: 'error', items: [], coverage: 'partial' })
    }
  }, [editorId, scanReferences])

  // Deep link for a reference row — the `[host]` segment is the subdomain,
  // and org assets can live on any of the org's sites (hence per-ref host).
  const referenceHref = useCallback(
    (reference: MediaUsageRef): string | null => {
      if (!orgSlug) return null
      // An org-level reference (the org's own `logoUrl`) carries no site, so
      // it links to org settings rather than falling through to plain text.
      if (reference.kind === 'site' && !reference.hostSubdomain) {
        return buildRoute(Route.ORG_SETTINGS, { orgSlug })
      }
      if (!reference.hostSubdomain) return null
      // Site settings — `logoUrl`, `seo.favicon`, `seo.image` — are edited on
      // the site's Setup page.
      if (reference.kind === 'site') {
        return buildRoute(Route.HOST_SETUP, {
          orgSlug,
          host: reference.hostSubdomain,
        })
      }
      if (reference.kind === 'component') {
        return buildRoute(Route.COMPONENT_DETAILS, {
          orgSlug,
          host: reference.hostSubdomain,
          componentId: reference.id,
        })
      }
      if (reference.kind === 'screen' && reference.versionId) {
        return buildRoute(Route.SCREEN_DETAILS, {
          orgSlug,
          host: reference.hostSubdomain,
          screenId: reference.id,
          versionId: reference.versionId,
        })
      }
      if (reference.kind === 'layout') {
        return buildRoute(Route.LAYOUT_DETAILS, {
          orgSlug,
          host: reference.hostSubdomain,
          layoutId: reference.id,
        })
      }
      // A site email (AGL-1867). The template key is the document id, and
      // the version the scan matched is the one worth opening — the same
      // deep-link shape screens get, pointed at the email besigner.
      if (reference.kind === 'email' && reference.versionId) {
        return buildRoute(Route.HOST_EMAIL_BESIGNER, {
          orgSlug,
          host: reference.hostSubdomain,
          templateKey: reference.id,
          versionId: reference.versionId,
        })
      }
      // A plugin-owned document (AGL-1867) — a product, an event, a service.
      // The destination is the plugin's own console page, which is where the
      // author edits or removes the thing holding the asset, and the PLUGIN
      // says which page that is (AGL-3080): core's hand-kept map had three
      // that pointed somewhere the document is not, and an author sent to the
      // wrong hub concludes the panel is lying. A collection with no declared
      // slug renders as plain text rather than being dropped: the ROW is the
      // safety answer, the link is a convenience, and making coverage wait on
      // a route is how the collection ends up uncovered.
      if (reference.kind === 'plugin') {
        const slug = reference.collectionId
          ? pluginHostCollectionRouteSlug(reference.collectionId)
          : undefined
        // An org-owned document whose site the scan did not visit carries no
        // subdomain, and a hub link without one points nowhere.
        return slug && reference.hostSubdomain
          ? buildRoute(Route.HOST_PLUGIN, {
              orgSlug,
              host: reference.hostSubdomain,
              pluginSlug: slug,
            })
          : null
      }
      if (reference.kind === 'entry') {
        /*
          Straight to the ENTRY that holds the asset (AGL-2498), not to its
          collection.

          This used to be `…/content?collection=<id>`, which was as close as
          it could get: the entry had no address of its own, so "Used on"
          could only open the right list and leave the reader to find the row.
          Both halves are path segments now, and the scan already carries both
          (`collectionId` and the entry's own `id`), so the link lands on the
          document the asset is actually in.

          A reference with no collection still cannot be addressed — nothing
          knows which list it belongs to — so it falls back to the manager.
          The ROW is the safety answer; the link is the convenience.
        */
        if (reference.collectionId) {
          return buildRoute(Route.CONTENT_ENTRY_DETAILS, {
            orgSlug,
            host: reference.hostSubdomain,
            // The scan carries the collection's document ID, and the route
            // segment is its SLUG. That resolves: the content scope accepts an
            // id and rewrites the address to the slug form, precisely so links
            // like this one — and every `…/content/{id}` written before the
            // segment changed — keep working. Teaching the scan to carry the
            // slug as well would buy one avoided redirect for a second field
            // that can disagree with the first.
            collectionSlug: reference.collectionId,
            entryId: reference.id,
          })
        }
        return buildRoute(Route.HOST_CONTENT, {
          orgSlug,
          host: reference.hostSubdomain,
        })
      }
      return null
    },
    [orgSlug],
  )

  // Single-file upload (AGL-820): extracted from the input handler so the
  // Upload button and drag-and-drop share one path. Returns bytes added on
  // success (0 when skipped/failed) so a batch can keep a running quota
  // estimate — the counter doc only refreshes after the whole batch.
  const uploadOne = useCallback(
    async (
      file: File,
      addedBytes: number,
      rightsConfirmed = false,
    ): Promise<number> => {
      // Canonical type (AGL-1317): folds zip aliases and infers pdf/zip
      // from the name when the browser reports an empty type.
      const contentType = normalizeUploadContentType(file.type, file.name)
      // One allowlist (AGL-1465) — the same predicate the server's 415 gate
      // calls, so the UI cannot accept a drop the API will refuse.
      if (!isAllowedUploadType(contentType)) {
        enqueueSnackbar(
          `"${file.name}" skipped — ${uploadTypesCopy.toLowerCase()}`,
          { variant: 'warning', persist: false, allowDuplicate: true },
        )
        return 0
      }
      // A narrowed library stores only its kind (AGL-2953). The chooser is
      // narrowed too, but a drop never passes through it, and a file of
      // another kind would upload into a grid that then hides it.
      if (kind && mediaPickerKindOf(contentType) !== kind) {
        enqueueSnackbar(
          `"${file.name}" skipped — only ${PICKER_KIND_COPY[kind].plural} ` +
            'can be added here',
          { variant: 'warning', persist: false, allowDuplicate: true },
        )
        return 0
      }
      // An audio file goes only with its rights confirmed (AGL-3716). The batch
      // asked before this ran; a declined answer skips its audio here.
      const audio = isAudioUploadType(contentType)
      if (audio && !rightsConfirmed) {
        enqueueSnackbar(
          `"${file.name}" skipped — confirm you own it or have a license to use it`,
          { variant: 'warning', persist: false, allowDuplicate: true },
        )
        return 0
      }
      const rightsBody = audio ? { [AUDIO_RIGHTS_FIELD]: true } : {}
      // The video flag (AGL-2830), refused before a byte leaves the browser.
      // The picker no longer offers a video, but a drag-and-drop never goes
      // through the picker, so this is the check that holds for both.
      if (isVideoUploadType(contentType) && !videoUploadsOpen) {
        enqueueSnackbar(
          `"${file.name}" skipped — ${VIDEO_UPLOADS_PAUSED_MESSAGE}`,
          { variant: 'warning', persist: false, allowDuplicate: true },
        )
        return 0
      }
      // AGL-1422. An unresolved org checks as the FREE tier, not as
      // "unknown" — and the library is one of the first things opened on a
      // cold console, so a drop-in during that window was refused against a
      // plan the workspace is not on. Pending declines and says only that.
      if (!orgReady) {
        enqueueSnackbar('Checking your plan — try again in a moment', {
          variant: 'info',
          persist: false,
          allowDuplicate: true,
        })
        return 0
      }
      // `videoMedia` (AGL-2081). Both upload routes enforce this —
      // `media/upload/route.ts:240` and `upload-url/route.ts:166` — and the
      // library had no gate at all, so a free-tier video or PDF drop was
      // refused as a bare server error with nothing on screen naming the
      // cause. A paid-feature refusal delivered as an upload failure.
      //
      // After the `orgReady` guard above on purpose: `checkEntitlement`
      // answers NO for an undefined org, and this is one of the first things
      // opened on a cold console.
      if (
        requiresFileUploadEntitlement(contentType) &&
        !checkEntitlement(org as never, 'videoMedia')
      ) {
        enqueueSnackbar(
          `"${file.name}" needs ${fileUploadPlanLabel} — images upload on ` +
            'every plan. See Billing to upgrade.',
          { variant: 'warning', persist: false, allowDuplicate: true },
        )
        return 0
      }
      // The pooled band (AGL-3470), not this library against one site's
      // share of it: the server refuses on every library the org owns,
      // summed, against `hostLimit × storagePerHostMb` (AGL-2075). This only
      // ever refuses where the server would — a hard band, past its cap — so
      // a paid upload the server accepts and bills is never turned away here,
      // and with no band to hand the server decides alone.
      const storage = mediaUploadStorageVerdict({
        band: storageBand,
        scopeBytes: usedBytes,
        incomingBytes: addedBytes + file.size,
      })
      if (!storage.allowed) {
        enqueueSnackbar(mediaStorageLimitMessage(storage.limitMb), {
          variant: 'warning',
          persist: false,
          allowDuplicate: true,
        })
        return 0
      }
      // Uploads land in the currently open folder (AGL-172).
      const uploadFolderId =
        typeof currentFolder === 'string' && currentFolder !== 'all'
          ? currentFolder
          : null
      /*
       * The video probe (AGL-2742), run BEFORE either upload branch because
       * both need its result and neither server can produce it.
       *
       * This is the one moment the platform has a decoder and the file in the
       * same place. After the PUT the bytes are in Cloud Storage and the only
       * thing that could read a duration or paint a first frame out of them is
       * an ffmpeg this repo does not have and a transcoder the budget does not
       * justify. A `<video>` and a `<canvas>` do it here for nothing.
       *
       * `probeVideoFile` never throws and never blocks for more than its own
       * timeouts, so the worst case is the upload this console has always
       * done, a few seconds later. It is skipped outright for a non-video, so
       * an image path is untouched.
       */
      const probe = contentType.startsWith('video/')
        ? await probeVideoFile(file)
        : null
      // One shape, sent by both branches. `posterError` carries the client's
      // reason only when there is no poster — a captured poster alongside a
      // "could not read the duration" note is a success with a footnote, and
      // the server records the footnote against the metadata, not the poster.
      const videoBody = probe
        ? {
            ...(probe.video ? { video: probe.video } : {}),
            ...(probe.posterBase64 ? { poster: probe.posterBase64 } : {}),
            ...(probe.reason && !probe.posterBase64
              ? { posterError: probe.reason }
              : {}),
          }
        : {}
      try {
        // Large files go direct-to-storage via signed URLs (AGL-167/1317):
        // Vercel 413s any request body over 4.5MB at the platform layer, so
        // the base64-JSON route can only carry ~3.3MB of raw file. Anything
        // above the threshold PUTs straight to GCS instead.
        //
        // This used to be a CONJUNCTION of a per-type ceiling lookup and the
        // size test (AGL-1454). A type with no ceiling entry made the first
        // operand falsy, so the conjunction short-circuited and the file took
        // the base64 route AT ANY SIZE — which is why every image over ~3 MB
        // 413'd. Routing is now on size alone: `isAllowedUploadType` above
        // already established the type, and every allowed type has a ceiling
        // by construction of `UPLOAD_TYPES`.
        if (file.size > SIGNED_UPLOAD_THRESHOLD_BYTES) {
          const mint = await authorizedFetch(user, '/api/media/upload-url', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              ...scopeBody,
              // Checked at the mint too, so a refused site moves no bytes.
              ...uploadSiteBody,
              contentType,
              fileName: file.name,
              sizeBytes: file.size,
              // The signed URL is bound to the folder's Storage path.
              folderId: uploadFolderId,
              ...rightsBody,
            }),
          })
          const minted = await mint.json().catch(() => ({}))
          if (!mint.ok || !minted?.uploadUrl) {
            enqueueSnackbar(
              minted?.error ?? `Upload failed for "${file.name}"`,
              uploadRefusalOptions(minted),
            )
            return 0
          }
          const put = await fetch(minted.uploadUrl, {
            method: 'PUT',
            // Must match the type the signed URL was minted for exactly.
            headers: { 'Content-Type': minted.contentType ?? contentType },
            body: file,
          })
          if (!put.ok) {
            enqueueSnackbar(`Upload failed for "${file.name}" — try again`, {
              variant: 'error',
              allowDuplicate: true,
            })
            return 0
          }
          const finalize = await authorizedFetch(
            user,
            '/api/media/upload-url',
            {
              method: 'PATCH',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                ...scopeBody,
                // The finalize writes the document, so it is the request the
                // site's Default sharing is applied from.
                ...uploadSiteBody,
                mediaId: minted.mediaId,
                fileName: file.name,
                folderId: uploadFolderId,
                // AGL-2742. Rides the finalize call the client was already
                // making rather than a second round trip — and only on this
                // branch does the poster's base64 have to be watched against
                // the 4.5 MB body wall, which `MEDIA_POSTER_MAX_BYTES` sits
                // an order of magnitude below.
                ...videoBody,
                ...rightsBody,
                // Read at the finalize, the request that decides what is stored.
                ...compressBody,
              }),
            },
          )
          const finalized = await finalize.json().catch(() => ({}))
          if (!finalize.ok) {
            enqueueSnackbar(
              finalized?.error ?? `Upload failed for "${file.name}"`,
              uploadRefusalOptions(finalized),
            )
            return 0
          }
          enqueueSnackbar(`Uploaded "${file.name}"`, {
            variant: 'success',
            persist: false,
          })
          logActivity('Uploaded media', { type: 'media', name: file.name })
          return file.size
        }
        const response = await authorizedFetch(user, '/api/media/upload', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ...scopeBody,
            ...uploadSiteBody,
            fileName: file.name,
            contentType,
            folderId: uploadFolderId,
            // AGL-2742 — the same fields on the direct route. A video small
            // enough to take this branch is under 3 MB, so its poster is a
            // rounding error beside the file itself.
            ...videoBody,
            ...rightsBody,
            ...compressBody,
            data: await fileToBase64(file),
          }),
        })
        const payload = await response.json().catch(() => ({}))
        if (!response.ok) {
          enqueueSnackbar(
            payload?.error ?? `Upload failed for "${file.name}"`,
            uploadRefusalOptions(payload),
          )
          return 0
        }
        enqueueSnackbar(`Uploaded "${file.name}"`, {
          variant: 'success',
          persist: false,
        })
        logActivity('Uploaded media', { type: 'media', name: file.name })
        return file.size
      } catch (error) {
        console.error(error)
        enqueueSnackbar(`Upload failed for "${file.name}"`, {
          variant: 'error',
          allowDuplicate: true,
        })
        return 0
      }
    },
    [
      user,
      scopeId,
      // So a picker retargeted at another site uploads there.
      uploadSiteBody,
      org,
      orgReady,
      usedBytes,
      storageBand,
      currentFolder,
      enqueueSnackbar,
      logActivity,
      videoUploadsOpen,
      uploadTypesCopy,
      kind,
      compressBody,
    ],
  )

  // Batch upload (AGL-820): sequential so quota + counter stay sane; one
  // refresh at the end. Fed by the file input and by drag-and-drop.
  const handleFiles = useCallback(
    async (files: File[]) => {
      if (!files.length) return
      // One rights question for every audio file in the batch (AGL-3716).
      const audioNames = files
        .filter((file) =>
          isAudioUploadType(normalizeUploadContentType(file.type, file.name)),
        )
        .map((file) => file.name)
      const rightsConfirmed = audioNames.length
        ? await askAudioRights(audioNames)
        : false
      setBusy(true)
      let added = 0
      try {
        for (const file of files) {
          added += await uploadOne(file, added, rightsConfirmed)
        }
      } finally {
        setBusy(false)
        refresh()
      }
    },
    [uploadOne, refresh, askAudioRights],
  )

  const handleUpload = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      const files = event.target.files ? Array.from(event.target.files) : []
      event.target.value = ''
      void handleFiles(files)
    },
    [handleFiles],
  )

  // Drag-and-drop upload (AGL-820): native HTML5 file drops are separate
  // from dnd-kit's pointer-based card dragging, so they don't conflict. A
  // depth counter tolerates dragenter/leave firing across child elements.
  const [isFileDropActive, setIsFileDropActive] = useState(false)
  const dropDepthRef = useRef(0)
  const isFileDrag = (event: React.DragEvent) =>
    Array.from(event.dataTransfer?.types ?? []).includes('Files')
  const handleFileDragEnter = useCallback(
    (event: React.DragEvent) => {
      if (!isFileDrag(event)) return
      event.preventDefault()
      dropDepthRef.current += 1
      if (!mediaWriteOff) setIsFileDropActive(true)
    },
    [mediaWriteOff],
  )
  const handleFileDragOver = useCallback(
    (event: React.DragEvent) => {
      if (!isFileDrag(event)) return
      event.preventDefault()
      event.dataTransfer.dropEffect = mediaWriteOff ? 'none' : 'copy'
    },
    [mediaWriteOff],
  )
  const handleFileDragLeave = useCallback((event: React.DragEvent) => {
    if (!isFileDrag(event)) return
    dropDepthRef.current -= 1
    if (dropDepthRef.current <= 0) {
      dropDepthRef.current = 0
      setIsFileDropActive(false)
    }
  }, [])
  const handleFileDrop = useCallback(
    (event: React.DragEvent) => {
      if (!isFileDrag(event)) return
      event.preventDefault()
      dropDepthRef.current = 0
      setIsFileDropActive(false)
      // The drop takes the Upload button's door, so it answers as the button does.
      if (mediaWriteOff) {
        if (mediaWriteRefused) {
          enqueueSnackbar(mediaWriteReason, { variant: 'warning', persist: false })
        }
        return
      }
      const files = Array.from(event.dataTransfer?.files ?? [])
      void handleFiles(files)
    },
    [handleFiles, mediaWriteOff, mediaWriteRefused, mediaWriteReason, enqueueSnackbar],
  )

  const handleCopyUrl = useCallback(
    (media: Aglyn.AglynHostMedia) => () => {
      // Prefer the stable CDN path (AGL-175/829) made ABSOLUTE with the
      // asset's public origin (AGL-831) so it's usable when pasted anywhere.
      // Older assets without a cdnPath fall back to the raw storage URL.
      const value = media.cdnPath
        ? `${assetOrigin}${media.cdnPath}`
        : media.url
      if (!value) return
      void navigator.clipboard.writeText(value)
      enqueueSnackbar('URL copied — paste it into an Image or Video element', {
        variant: 'success',
        persist: false,
      })
    },
    [assetOrigin, enqueueSnackbar],
  )

  /**
   * Mint and copy the short-lived link for a PRIVATE asset (AGL-2055).
   *
   * `POST /api/media/sign` has existed since AGL-1051 and nothing called it.
   * That left the private flag half a feature: `handleCopyUrl` above hides
   * itself for a private asset — correctly, there is no permanent URL — and
   * so the console offered no way to fetch the bytes at all. Both the docs
   * (`/content-and-data/media/overview#private-files`) and the "Make
   * private" confirmation promise a temporary link, so the promise was the
   * only place the capability appeared.
   *
   * Org library only, matching `onSetPrivate`: the route signs an `org:`
   * scope and refuses anything else, so offering this on a site library
   * would hand over a control that always 404s.
   *
   * The URL is NOT read back into state. It expires in about fifteen
   * minutes, so holding it would mean rendering a control that silently
   * decays; minting per click is the only shape that cannot be stale.
   */
  const handleCopySignedLink = useCallback(
    (media: Aglyn.AglynHostMedia) => async () => {
      const mediaId = media.$id as string
      if (!orgId || !mediaId) return
      try {
        const response = await authorizedFetch(user, '/api/media/sign', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ orgId, mediaId }),
        })
        const payload = await response.json().catch(() => ({}))
        if (!response.ok || !payload?.url) {
          return void enqueueSnackbar(
            payload?.error ?? 'Could not create a link for this file',
            { variant: 'error', allowDuplicate: true },
          )
        }
        // Absolute, like `handleCopyUrl`: the value is going to the
        // clipboard and will be pasted somewhere with no origin of its own.
        await navigator.clipboard.writeText(`${assetOrigin}${payload.url}`)
        // The expiry is the whole point of the feature, so it is said out
        // loud rather than left in the docs. Derived from the response
        // instead of restating the TTL constant, which would be a second
        // copy of it free to drift.
        const minutes = Math.max(
          1,
          Math.round((Number(payload.expiresAtMs) - Date.now()) / 60000),
        )
        enqueueSnackbar(
          `Temporary link copied — it stops working in about ${minutes} ` +
            `minute${minutes === 1 ? '' : 's'}`,
          { variant: 'success', persist: false },
        )
      } catch {
        enqueueSnackbar('Could not create a link for this file', {
          variant: 'error',
          allowDuplicate: true,
        })
      }
    },
    [orgId, user, assetOrigin, enqueueSnackbar],
  )

  /**
   * Give the operator the FILE (AGL-2143).
   *
   * `/product/media`'s asset-detail mockup puts `DOWNLOAD` beside `REPLACE`
   * as one of the asset's two primary actions, and no download existed
   * anywhere in the DAM — `grep -i download` over these components returned
   * one prose string. The closest affordance was `Copy URL`, which is a
   * different act, and for a PRIVATE asset is not even close: those serve
   * only through short-lived signed URLs, so "copy the link" is the one thing
   * that does not get you the file. A DAM we sell as "a real home for every
   * asset" could not give the asset back.
   *
   * Fetched to a blob and saved through an object URL rather than pointed at
   * with `<a download>`: `download` is IGNORED cross-origin, so a raw storage
   * URL would open the image in a tab under a hashed object name instead of
   * saving it as `hero-bg.jpg`. The blob path is also what makes a private
   * asset work at all, because the signed URL is minted per click and never
   * held in state — the same reason `handleCopySignedLink` mints per click,
   * a URL that expires in fifteen minutes cannot be rendered into a control.
   *
   * The signed URL is fetched RELATIVE and only absolutized for the
   * clipboard elsewhere: relative keeps the request same-origin, which is
   * what lets `fetch` read the bytes without a CORS grant.
   *
   * A fetch that fails falls back to opening the URL, which still gets the
   * user their file — just under the server's own filename. Silently doing
   * nothing would be the worse half of a half-built feature.
   */
  const handleDownload = useCallback(
    (media: Aglyn.AglynHostMedia) => async () => {
      // `fileName` is the DISPLAY name, which is the point: the mockup
      // promises the asset back, and a save named by the storage object's
      // hash is a file the operator then has to rename by hand.
      const fileName = String(media.fileName ?? '').trim() || 'download'
      let href: string | undefined
      try {
        if (media.private) {
          const mediaId = media.$id as string
          if (!orgId || !mediaId) return
          const response = await authorizedFetch(user, '/api/media/sign', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ orgId, mediaId }),
          })
          const payload = await response.json().catch(() => ({}))
          if (!response.ok || !payload?.url) {
            return void enqueueSnackbar(
              payload?.error ?? 'Could not download this file',
              { variant: 'error', allowDuplicate: true },
            )
          }
          href = String(payload.url)
        } else {
          href = mediaSrc(media)
        }
        if (!href) return
        // The ORIGINAL, not the display copy the bare CDN url serves for an
        // oversized or metadata-carrying image (AGL-3486).
        href = mediaOriginalSrc(href)
        const bytes = await fetch(href)
        if (!bytes.ok) throw new Error(String(bytes.status))
        const blob = await bytes.blob()
        const objectUrl = URL.createObjectURL(blob)
        const link = document.createElement('a')
        link.href = objectUrl
        link.download = fileName
        document.body.appendChild(link)
        link.click()
        link.remove()
        // Freed on the next tick, not immediately: revoking before the
        // browser has started reading the blob cancels the save.
        setTimeout(() => URL.revokeObjectURL(objectUrl), 10_000)
      } catch {
        if (href) {
          window.open(href, '_blank', 'noopener')
          return void enqueueSnackbar(
            'Opened the file in a new tab — your browser blocked the direct ' +
              'download',
            { variant: 'info', persist: false },
          )
        }
        enqueueSnackbar('Could not download this file', {
          variant: 'error',
          allowDuplicate: true,
        })
      }
    },
    [orgId, user, enqueueSnackbar],
  )

  const handleDelete = useCallback(
    (media: Aglyn.AglynHostMedia) => async (): Promise<boolean> => {
      const fileName = media.fileName ?? media.$id
      // Reference-aware warning (AGL-176/AGL-1413): the confirmation carries
      // a real account of where the asset is used, not a generic one — and
      // where it looks UNUSED, an honest account of how hard we looked.
      //
      // Deletion is irreversible and this dialog is the last thing between
      // the author and it, so silence has to be earned. Before AGL-1413 the
      // dialog said nothing whenever the scan came back empty, and the scan
      // came back empty for every asset held by a component, by a site
      // setting, or by any version other than the published one. Nothing on
      // screen distinguished "checked, and nothing uses it" from "did not
      // check the half of the corpus that had it".
      //
      // NOT awaited (AGL-1461). The scan walks up to a 1,500-document budget
      // across every site in the org, and awaiting it here is what made ⋮ →
      // Delete look like a dead button — long enough that the natural
      // response was to click a destructive control a second time. The scan
      // starts and the dialog opens in the same tick;
      // `MediaDeleteConfirmDescription` writes the sentence in when the
      // answer lands.
      //
      // `confirmMediaDelete` owns that ordering, and owns it in a module so
      // it can be RUN (AGL-1482): the spec beside it hands the flow a scan
      // that never settles and asserts the dialog opens regardless. Note what
      // is passed — the scan FUNCTION, not its answer. A caller that awaited
      // the scan would have nothing to hand this.
      const confirmed = await confirmMediaDelete({
        fileName,
        mediaId: media.$id as string,
        scanReferences,
        confirm,
      })
      if (!confirmed) return false
      try {
        const response = await authorizedFetch(user, '/api/media/upload', {
          method: 'DELETE',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...scopeBody, mediaId: media.$id }),
        })
        if (!response.ok) throw new Error(`Delete failed (${response.status})`)
        const payload = await response.json().catch(() => ({}))
        // Names what went (AGL-1461). "File deleted" left nothing on screen
        // identifying the file, which is why two wrong deletions in the
        // 2026-08-13 pass were caught by memory rather than by the UI.
        //
        // And now offers it back (AGL-1467). `restorable` is the server saying
        // a tombstone exists — the action is only attached when there is
        // something for it to call, which is the whole difference between this
        // and the recovery wording AGL-1461 refused to ship.
        enqueueSnackbar(deletedMediaMessage([fileName]), {
          variant: 'success',
          persist: false,
          ...(payload?.restorable
            ? {
                action: undoAction([
                  { id: String(media.$id), fileName: String(fileName) },
                ]),
              }
            : {}),
        })
        // Edit the window; do not re-read it (AGL-1462). `refresh()` here
        // dropped every page past the first, so deleting the tenth file of a
        // loaded 174-asset library meant re-reading it to see the other 173 —
        // 180 documents per file deleted, on a project already at ~40k reads
        // a day. One document went and the client knows which.
        dropLocal([media.$id as string])
        forgetSelected([media.$id as string])
        logActivity('Deleted media', {
          type: 'media',
          id: media.$id,
          name: fileName,
        })
        return true
      } catch (error) {
        console.error(error)
        enqueueSnackbar(deleteFailureMessage([fileName]), {
          variant: 'error',
          allowDuplicate: true,
        })
        return false
      }
    },
    [
      confirm,
      scanReferences,
      user,
      scopeId,
      enqueueSnackbar,
      logActivity,
      dropLocal,
      forgetSelected,
      undoAction,
    ],
  )

  /**
   * Open a file's Details drawer — from its card, or its row in the List
   * view.
   *
   * The third AGL-1466 surface, and the busiest (AGL-1480). This seeded the
   * "Shared with" control with the org token whenever the field was absent,
   * so the drawer said "All sites" about a file both enforcement layers hide
   * from every one of them. A null choice and the flag below say the true
   * thing instead; persisting the default on open was the other option and
   * AGL-1466 ruled it out — opening a drawer would write, the write
   * cascades, the AGL-1042 rules refuse it from anyone who is not org-wide,
   * and it repairs only what somebody happens to look at.
   */
  const openDetails = useCallback((media: Aglyn.AglynHostMedia) => {
    const sharing = mediaSharingChoiceOf(media)
    setEditor({
      id: media.$id as string,
      media,
      fileName: (media as any).fileName ?? '',
      folderId: (media as any).folderId ?? '',
      tags: ((media as any).tags ?? []).join(', '),
      alt: (media as any).alt ?? '',
      description: (media as any).description ?? '',
      customMeta: Object.entries((media as any).customMetadata ?? {}).map(
        ([key, value]) => ({ key, value: String(value) }),
      ),
      sharing,
      scopeUnset: sharing === null,
    })
  }, [])

  // The two views (AGL-3327): the thumbnail Grid every library opened on,
  // and the List — the console's shared table. The reader's choice is kept
  // on their profile, so it holds on every library and every device.
  const [view, setView] = useMediaLibraryView()
  /**
   * The List view's columns, typed for the Filters panel. The Grid view's
   * toolbar is the same grid with its body collapsed, so these are also the
   * columns its panel lists and its Export writes.
   */
  /**
   * The row actions, read at click time rather than captured by the columns.
   *
   * Several of these handlers are rebuilt on every render of the library,
   * and the grid treats a new `columns` array as new columns — it re-derives
   * its column state in an effect. Capturing them would hand the grid new
   * columns on every keystroke anywhere on the page, which is the AGL-2854
   * shape: an update per commit, counted until React throws #185. Through a
   * ref the columns change only when what they draw changes.
   */
  const rowActionsRef = useRef({
    handleCopyUrl,
    handleCopySignedLink,
    setAssetPrivate,
    handleDownload,
    requestCardReplace,
    openDetails,
    handleDelete,
  })
  rowActionsRef.current = {
    handleCopyUrl,
    handleCopySignedLink,
    setAssetPrivate,
    handleDownload,
    requestCardReplace,
    openDetails,
    handleDelete,
  }
  const listColumns = useMemo(
    () =>
      listFilterGridColumns(
        mediaListColumns({
          formatBytes,
          folderLabel: (media) =>
            media.folderId
              ? (folderPathById[media.folderId] ?? '')
              : String(media.folder ?? ''),
          uploaderLabel,
          draggable: onSelect || mediaWriteOff
            ? undefined
            : (media, children) => (
                <DraggableCard mediaId={media.$id as string}>
                  {children}
                </DraggableCard>
              ),
          quarantine: (media) => quarantined[media.$id as string] ?? null,
          actions: onSelect
            ? undefined
            : (media) => {
                const run = () => rowActionsRef.current
                return {
                  onCopyUrl: () => run().handleCopyUrl(media)(),
                  // Whoever can see the file: its route asks no more (AGL-4047).
                  onCopySignedLink: orgId
                    ? () => void run().handleCopySignedLink(media)()
                    : undefined,
                  onSetPrivate:
                    orgId && viewerOrgWide
                      ? (makePrivate) =>
                          void run().setAssetPrivate(
                            media.$id as string,
                            makePrivate,
                          )
                      : undefined,
                  onDownload: () => void run().handleDownload(media)(),
                  onReplace: () => run().requestCardReplace(media),
                  onDetails: () => run().openDetails(media),
                  onDelete: () => void run().handleDelete(media)(),
                  writeHeld: mediaWriteHeld,
                  writeRefusal: mediaWriteRefused ? mediaWriteReason : undefined,
                }
              },
        }),
        panelFields,
        filterOptions,
        MEDIA_FILTER_HEADERS,
      ).map((column) =>
        // Tags is asked as the query's `contains` and picked from the tags
        // seen, so its select offers the one operator its codec reads.
        column.field === 'tags' && column.type === 'singleSelect'
          ? { ...column, filterable: true, filterOperators: MEDIA_TAG_OPERATORS }
          : column,
      ),
    [
      folderPathById,
      uploaderLabel,
      onSelect,
      quarantined,
      orgId,
      viewerOrgWide,
      mediaWriteHeld,
      mediaWriteRefused,
      mediaWriteReason,
      mediaWriteOff,
      panelFields,
      filterOptions,
    ],
  )
  /**
   * The reader's column choices, with every filter-only field kept hidden:
   * those are columns only so the panel can reach them, and have nothing to
   * draw (`hiddenFilterColumns`).
   */
  const [columnChoices, setColumnChoices] = useState<GridColumnVisibilityModel>(
    {},
  )
  const columnVisibilityModel = useMemo(
    () => ({
      ...columnChoices,
      ...hiddenFilterVisibility(
        panelFields,
        listColumns
          .filter((column) => column.hideable !== false || column.renderCell)
          .map((column) => column.field),
      ),
    }),
    [columnChoices, panelFields, listColumns],
  )
  /**
   * What both views' grids share: the columns, the filter model, the search
   * (AGL-3327). The chips over the files show every clause in force; the
   * toolbar's Filters panel adds them and its search is the library search.
   * In a library limited to some sites that search is a name range beside
   * the scope clause, which holds the query's one array filter
   * (`mediaScopedSearchClause`), and the library says so. In the List view
   * the toolbar is the table's own; in the Grid view it is the same grid
   * with its body collapsed, beside the Sort control a card grid needs
   * because it has no column headers to click.
   */
  const gridToolbarProps = useMemo(
    () => ({
      columns: listColumns,
      filterMode: 'server' as const,
      // A server-filtered grid hides its search box unless asked; the
      // library's search is on the query, so the box is shown.
      quickFilter: true,
      filterModel: gridFilter.filterModel,
      onFilterModelChange: gridFilter.onFilterModelChange,
      columnVisibilityModel,
      onColumnVisibilityModelChange: setColumnChoices,
      localeText: MEDIA_GRID_LOCALE_TEXT,
      slotProps: MEDIA_GRID_SLOT_PROPS,
    }),
    [
      listColumns,
      gridFilter.filterModel,
      gridFilter.onFilterModelChange,
      columnVisibilityModel,
    ],
  )
  /**
   * The Grid view's toolbar, as ONE element for as long as its props hold
   * (AGL-2854). A keystroke anywhere on the page re-renders the library, and
   * a toolbar re-rendered with it re-runs the quick filter's adornment
   * effect, which sets state during the commit; a burst of those passes
   * React's nested-update limit. The same element is skipped instead.
   */
  const gridViewToolbar = useMemo(
    () => <ListTable {...gridToolbarProps} toolbarOnly />,
    [gridToolbarProps],
  )
  const listSelection = useMemo(
    () =>
      onSelect
        ? undefined
        : {
            selected: [...selected],
            onChange: (ids: string[]) =>
              setSelection((prev) => ({ ...prev, ids: new Set(ids) })),
          },
    [onSelect, selected],
  )
  const listSortModel = useMemo(
    () => mediaSortModel(effectiveSort),
    [effectiveSort],
  )
  /**
   * The List view's table, held as one element for as long as what it draws
   * holds, for the reason the Grid view's toolbar is (AGL-2854).
   */
  const listViewTable = useMemo(
    () => (
      <ListTable
        {...gridToolbarProps}
        rows={visibleItems}
        loading={loadingMedia || idLookupPending}
        hideFooter
        sortingMode="server"
        sortModel={listSortModel}
        onSortModelChange={(model) =>
          setSortBy(mediaSortFromModel(model, sortBy))
        }
        selectable={listSelection}
        onOpen={(_id, row) =>
          onSelect ? onSelect(row as Aglyn.AglynHostMedia) : openDetails(row)
        }
        noRowsLabel={
          idSearchEmpty?.label ??
          (filtersActive
            ? 'No media matches these filters'
            : kind
              ? `No ${PICKER_KIND_COPY[kind].plural} here yet`
              : 'No media here yet')
        }
        noRowsDescription={
          idSearchEmpty?.description ??
          (filtersActive
            ? 'Try a different search, folder, or type — or clear the ' +
              'filters to see everything in this library.'
            : 'Drop files here or use Upload media above.')
        }
        noRowsAction={
          filtersActive ? (
            <Button size="small" onClick={clearFilters}>
              {'Clear filters'}
            </Button>
          ) : null
        }
      />
    ),
    [
      gridToolbarProps,
      visibleItems,
      loadingMedia,
      idLookupPending,
      idSearchEmpty,
      listSortModel,
      sortBy,
      listSelection,
      onSelect,
      openDetails,
      filtersActive,
      kind,
      clearFilters,
    ],
  )
  /**
   * What the query could not take, as the chip would read it: the header,
   * the operator and the value by its label (AGL-3327).
   */
  const refusedNotices = useMemo(
    () =>
      queryPlan.refused.map((entry) => {
        if (entry.clause === 'search') return { label: 'Search', reason: entry.reason }
        const clause = entry.clause as ListFilterRequest
        const named = (value: string) =>
          filterOptions[clause.field]?.find((option) => option.value === value)
            ?.label ?? value
        const value = clause.value
          .split(',')
          .map((part) => part.trim())
          .filter(Boolean)
          .map(named)
          .join(', ')
        return {
          label: [
            MEDIA_FILTER_HEADERS[clause.field] ?? clause.field,
            listFilterOperatorLabel(clause.op),
            value,
          ]
            .filter(Boolean)
            .join(' '),
          reason: entry.reason,
        }
      }),
    [queryPlan.refused, filterOptions],
  )
  const queryNotices = useMemo(
    () => [
      ...queryPlan.notices,
      ...(subfoldersDropped
        ? [
            'Include subfolders is off for this folder: it has more ' +
              'subfolders than one query can look through, so only the ' +
              'files directly in it are shown.',
          ]
        : []),
      ...(effectiveSort !== sortBy
        ? [
            `Sorted ${MEDIA_SORT_LABELS[effectiveSort].toLowerCase()} first: ` +
              'a range filter orders the files by the field it ranges over.',
          ]
        : []),
    ],
    [queryPlan.notices, subfoldersDropped, effectiveSort, sortBy],
  )
  const kindLabel = kind
    ? (MEDIA_TYPE_OPTIONS.find((option) => option.value === kind)?.label ?? kind)
    : null

  const currentFolderName =
    typeof currentFolder === 'string' && currentFolder !== 'all'
      ? folderNameById[currentFolder]
      : null
  /**
   * Where the grid is, for the toolbar's files line (AGL-3470) — counted by
   * the rail's server-side totals, never by the cards loaded so far. `null`
   * (the library total alone) with no folder open, and while a count the
   * line would quote has not arrived.
   */
  const usagePlace = ((): MediaFilesPlace | null => {
    if (currentFolder === 'all') return null
    if (currentFolder === null) {
      const count = folderCounts['root']
      return typeof count === 'number' ? { kind: 'root', count } : null
    }
    const counts = folderIdList.map((id) => folderCounts[id])
    if (!currentFolderName || counts.some((count) => typeof count !== 'number')) {
      return null
    }
    return {
      kind: 'folder',
      name: currentFolderName,
      count: counts.reduce<number>((sum, count) => sum + (count ?? 0), 0),
      withSubfolders: folderIdList.length > 1,
    }
  })()

  /**
   * The `mediaLibrary` zone (AGL-3602): another way to add a file, drawn
   * beside Upload media and again in the empty state. Not offered in a
   * library narrowed to video or PDFs, which a picture could not go in. A
   * widget hands back the assets it added, and they are shown selected.
   */
  const mediaLibraryZone =
    kind && kind !== 'image' ? null : (
      <PluginWidgetSlot
        slot="mediaLibrary"
        hostId={orgId ? (forHostId ?? null) : (hostId ?? null)}
        orgId={orgId ?? org?.$id}
        library={orgId ? 'org' : 'host'}
        folderId={
          typeof currentFolder === 'string' && currentFolder !== 'all'
            ? currentFolder
            : null
        }
        onCreated={handleZoneCreated}
      />
    )

  return (
    <DndContext sensors={sensors} onDragEnd={handleDragEnd}>
      <MediaAudioRightsDialog
        fileNames={audioRightsAsk?.fileNames ?? []}
        onAnswer={answerAudioRights}
      />
      <Box
        onDragEnter={handleFileDragEnter}
        onDragOver={handleFileDragOver}
        onDragLeave={handleFileDragLeave}
        onDrop={handleFileDrop}
        sx={{ position: 'relative' }}
      >
      {/* The folder rail takes ~200px, which leaves a phone too little for
          the toolbar and grid beside it, so it sits above them on xs. */}
      <Stack
        direction={{ xs: 'column', sm: 'row' }}
        spacing={2}
        sx={{ alignItems: { xs: 'stretch', sm: 'flex-start' } }}
      >
        <MediaFolderRail
          folders={folderList as any}
          current={currentFolder}
          onSelect={setCurrentFolder}
          counts={folderCounts}
          onCreate={handleFolderCreate}
          onRename={handleFolderRename}
          onDelete={handleFolderDelete}
          // The same dialog and the same gate as the folder card's Shared
          // with… below, so the tree and the grid never disagree (AGL-4047).
          onSetScope={canShareScope ? openFolderScope : undefined}
          readOnly={Boolean(onSelect)}
          writeHeld={mediaWriteHeld}
          writeRefusal={mediaWriteRefused ? mediaWriteReason : undefined}
        />
        <Stack spacing={2} sx={{ flex: 1, minWidth: 0 }}>
      <Stack
        direction="row"
        spacing={2}
        useFlexGap
        sx={{ alignItems: 'center', flexWrap: 'wrap', rowGap: 1 }}
      >
        <BlockedControl blocked={mediaWriteRefused} reason={mediaWriteReason}>
          <Button
            variant="contained"
            color="primary"
            disabled={busy || mediaWriteHeld}
            onClick={() => inputRef.current?.click()}
            sx={{ whiteSpace: 'nowrap' }}
          >
            {'Upload media'}
          </Button>
        </BlockedControl>
        {canUploadUncompressed ? (
          <Tooltip title={compressUploads ? MEDIA_COMPRESSION_ON_TEXT : MEDIA_COMPRESSION_OFF_TEXT}>
            <FormControlLabel
              control={
                <Switch
                  size="small"
                  checked={compressUploads}
                  disabled={mediaWriteOff}
                  onChange={(event) => setCompressChoice(event.target.checked)}
                />
              }
              label="Compress images"
              slotProps={{ typography: { variant: 'body2' } }}
              sx={{ mr: 0, whiteSpace: 'nowrap' }}
            />
          </Tooltip>
        ) : null}
        {onSelect ? null : (
          <BlockedControl blocked={mediaWriteRefused} reason={mediaWriteReason}>
            <Button
              variant="outlined"
              color="primary"
              disabled={mediaWriteHeld}
              sx={{ whiteSpace: 'nowrap' }}
              onClick={() =>
                setFolderPrompt({
                  title: folderParentContext
                    ? `New folder in "${folderNameById[folderParentContext] ?? ''}"`
                    : 'New folder',
                  value: '',
                  action: async (name) =>
                    Boolean(await handleFolderCreate(name, folderParentContext)),
                })
              }
            >
              {'New folder'}
            </Button>
          </BlockedControl>
        )}
        {/* Other ways to add a file, from plugins (AGL-3602). */}
        {mediaLibraryZone}
        <MediaLibraryUsage
          libraryCount={totalCount}
          place={usagePlace}
          scopeBytes={usedBytes}
          band={storageBand}
        />
        {/* Media entitlement state (AGL-2081). Neither of these had ANY
            console affordance — no toggle, no state, no locked branch — while
            both changed what the library actually does. Stated as fact, not
            sold: there is nothing here to switch on, and the honest answer to
            "why did my video fail" / "why did my image URL break" is a line
            that says so.

            Rendered only once `orgReady`, so a cold console never tells a
            paying workspace it is on the free tier. */}
        {/* Video ingress is behind a release flag (AGL-2830) on every plan.
            No upgrade lifts it, so it is stated as a fact rather than as a
            plan limit, and it waits for Remote Config to answer so a
            workspace the flag is on for never sees it flash. */}
        {videoUploadsFlag.ready && !videoUploadsOpen ? (
          <Tooltip title={VIDEO_UPLOADS_PAUSED_MESSAGE}>
            <Chip
              size="small"
              variant="outlined"
              color="default"
              label="Video uploads paused"
            />
          </Tooltip>
        ) : null}
        {orgReady && !fileUploads ? (
          <Tooltip
            title={
              `Images upload on every plan. ` +
              `${videoUploadsOpen ? 'Video, PDF' : 'PDF'}, Word, Excel, ` +
              `PowerPoint and ZIP need ${fileUploadPlanLabel}.`
            }
          >
            <Chip
              size="small"
              variant="outlined"
              color="default"
              label={`Images only · ${fileUploadPlanLabel} for files`}
            />
          </Tooltip>
        ) : null}
        {orgReady && !cdnDelivery ? (
          <Tooltip
            title={
              'Assets are served straight from storage, so an asset URL ' +
              'changes if you move the file to another folder. ' +
              `${cdnPlanLabel} serves them from the CDN at a stable address ` +
              'with responsive image variants.'
            }
          >
            <Chip
              size="small"
              variant="outlined"
              color="default"
              label={`No CDN · URLs change on move`}
            />
          </Tooltip>
        ) : null}
        <ToggleButtonGroup
          size="small"
          exclusive
          value={view}
          onChange={(_event, next) => {
            if (next) setView(next)
          }}
          aria-label="View"
          sx={{ ml: 'auto !important' }}
        >
          <ToggleButton value="grid" aria-label="Grid view">
            <Tooltip title="Grid view">
              <GridViewIcon fontSize="small" />
            </Tooltip>
          </ToggleButton>
          <ToggleButton value="list" aria-label="List view">
            <Tooltip title="List view">
              <ViewListIcon fontSize="small" />
            </Tooltip>
          </ToggleButton>
        </ToggleButtonGroup>
        <Box
          component="input"
          ref={inputRef}
          type="file"
          multiple
          accept={uploadAccept}
          onChange={handleUpload}
          sx={{ display: 'none' }}
        />
        <Box
          component="input"
          ref={cardReplaceInputRef}
          type="file"
          // One hidden input serves every card, so the family narrowing is
          // written onto the node by `requestCardReplace` in the same tick as
          // the click (AGL-2732). This is the value before any card has asked.
          accept={uploadAccept}
          onChange={handleCardReplaceFile}
          sx={{ display: 'none' }}
        />
      </Stack>
      {kindLabel || gridFilter.clauses.length ? (
        <Stack
          direction="row"
          spacing={1}
          useFlexGap
          sx={{ alignItems: 'center', flexWrap: 'wrap' }}
        >
          {kindLabel && kind ? (
            // Fixed by the picker (AGL-2953): shown, so the reader knows why
            // only one kind is listed, and not removable.
            <Tooltip
              title={`This picker only takes ${PICKER_KIND_COPY[kind].plural}`}
            >
              <Chip
                size="small"
                color="primary"
                label={`Type is ${kindLabel}`}
              />
            </Tooltip>
          ) : null}
          <ListFilterChips
            fields={panelFields}
            headers={MEDIA_FILTER_HEADERS}
            clauses={gridFilter.clauses}
            onChange={gridFilter.setClauses}
            options={filterOptions}
          />
        </Stack>
      ) : null}
      {view === 'grid' ? (
        <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
          <Box sx={{ flex: 1, minWidth: 0 }}>
            {gridViewToolbar}
          </Box>
          <TextField
            select
            size="small"
            label="Sort"
            value={effectiveSort}
            onChange={(event) => setSortBy(event.target.value as MediaSort)}
            sx={{ minWidth: 120 }}
          >
            {MEDIA_SORTS.map((sort) => (
              <MenuItem key={sort} value={sort}>
                {MEDIA_SORT_LABELS[sort]}
              </MenuItem>
            ))}
          </TextField>
        </Stack>
      ) : null}
      {/* What the query could not take, said above the files (AGL-3327). */}
      <ListQueryNotices refused={refusedNotices} notices={queryNotices} />
      {needsScope && !onSelect ? (
        <Typography variant="caption" color="text.secondary">
          {'The Tags filter isn’t available in a library limited to some ' +
            'sites.'}
        </Typography>
      ) : null}
      {breadcrumb.length ? (
        <Stack
          useFlexGap
          direction="row"
          spacing={2}
          sx={{ alignItems: 'center', flexWrap: 'wrap' }}
        >
        <Breadcrumbs>
          <CrumbDropZone targetId={null}>
            <Link
              component="button"
              variant="body2"
              underline="hover"
              color="inherit"
              onClick={() => setCurrentFolder('all')}
            >
              {'All files'}
            </Link>
          </CrumbDropZone>
          {breadcrumb.map((folder, index) =>
            index === breadcrumb.length - 1 ? (
              <Typography key={folder.$id} variant="body2">
                {folder.name}
              </Typography>
            ) : (
              <CrumbDropZone key={folder.$id} targetId={folder.$id}>
                <Link
                  component="button"
                  variant="body2"
                  underline="hover"
                  color="inherit"
                  onClick={() => setCurrentFolder(folder.$id)}
                >
                  {folder.name}
                </Link>
              </CrumbDropZone>
            ),
          )}
        </Breadcrumbs>
          <FormControlLabel
            control={
              <Checkbox
                size="small"
                checked={includeSubfolders}
                onChange={(event) => setIncludeSubfolders(event.target.checked)}
              />
            }
            label={<Typography variant="body2">{'Include subfolders'}</Typography>}
          />
        </Stack>
      ) : null}
      {moveProgress ? (
        // A nineteen-asset move is nineteen serial round trips to Cloud
        // Storage. Saying so is what separates "still working" from the
        // "the grid lags a completed move" reading (AGL-1470).
        <Typography variant="body2" color="text.secondary">
          {`Moving ${moveProgress.done} of ${moveProgress.total} file${moveProgress.total === 1 ? '' : 's'}…`}
        </Typography>
      ) : null}
      {!onSelect && selected.size ? (
        <Stack
          direction="row"
          spacing={1}
          useFlexGap
          sx={{ alignItems: 'center', flexWrap: 'wrap' }}
        >
          <Typography variant="body2">
            {`${selected.size} selected`}
          </Typography>
          <BlockedControl blocked={mediaWriteRefused} reason={mediaWriteReason}>
            <Button
              size="small"
              disabled={mediaWriteHeld}
              onClick={(event) => setMoveAnchor(event.currentTarget)}
            >
              {'Move to folder…'}
            </Button>
          </BlockedControl>
          {libraryMove ? (
            <BlockedControl blocked={mediaWriteRefused} reason={mediaWriteReason}>
              <Button
                size="small"
                disabled={mediaWriteHeld}
                onClick={() => setLibraryMoveIds([...selected])}
              >
                {moveToOtherLibraryLabel(libraryMoveDirection)}
              </Button>
            </BlockedControl>
          ) : null}
          <BlockedControl blocked={mediaWriteRefused} reason={mediaWriteReason}>
            <Button
              size="small"
              disabled={mediaWriteHeld}
              onClick={() => setBulkTag({ mode: 'add', value: '' })}
            >
              {'Add tag…'}
            </Button>
          </BlockedControl>
          <BlockedControl blocked={mediaWriteRefused} reason={mediaWriteReason}>
            <Button
              size="small"
              disabled={mediaWriteHeld}
              onClick={() => setBulkTag({ mode: 'remove', value: '' })}
            >
              {'Remove tag…'}
            </Button>
          </BlockedControl>
          {canShareScope ? (
            <BlockedControl blocked={mediaWriteRefused} reason={mediaWriteReason}>
              <Button
                size="small"
                disabled={mediaWriteHeld}
                onClick={openSelectionScope}
              >
                {'Shared with…'}
              </Button>
            </BlockedControl>
          ) : null}
          <BlockedControl blocked={mediaWriteRefused} reason={mediaWriteReason}>
            <Button
              size="small"
              color="error"
              disabled={mediaWriteHeld}
              onClick={handleBulkDelete}
            >
              {'Delete…'}
            </Button>
          </BlockedControl>
          <Button size="small" onClick={clearSelection}>
            {'Clear'}
          </Button>
          <Menu
            anchorEl={moveAnchor}
            open={Boolean(moveAnchor)}
            onClose={() => setMoveAnchor(null)}
          >
            <MenuItem
              onClick={() => {
                setMoveAnchor(null)
                void moveMedia([...selected], null)
              }}
            >
              {'No folder'}
            </MenuItem>
            {folderChoices.map((choice) => (
              <MenuItem
                key={choice.$id}
                onClick={() => {
                  setMoveAnchor(null)
                  void moveMedia([...selected], choice.$id)
                }}
                // Indented AND pathed. The indent is the sidebar's shape,
                // which is what makes the list scannable; the path is what
                // makes a row unambiguous once it scrolls away from its
                // parent (AGL-1470).
                sx={{ pl: 2 + choice.depth * 1.5 }}
              >
                {choice.label}
              </MenuItem>
            ))}
          </Menu>
        </Stack>
      ) : null}
      {busy || loadingMedia || moveProgress ? <LinearProgress /> : null}
      {loadError && !loadingMedia ? (
        // Never the empty state: "no media" is a claim about the library,
        // and a failed read is a claim about us (AGL-1062).
        <Alert
          severity="warning"
          action={
            <Button color="inherit" size="small" onClick={refresh}>
              {'Retry'}
            </Button>
          }
        >
          {loadError === 'permission-denied'
            ? 'Your media could not be loaded — this account may not have access to this library, or the session needs refreshing. Nothing has been deleted.'
            : 'Your media could not be loaded. Nothing has been deleted — try again in a moment.'}
        </Alert>
      ) : view === 'list' ? (
        // The List view (AGL-3327). Files only: folders are the rail and the
        // breadcrumbs here, which are also where a dragged row is dropped. The
        // table keeps its toolbar when nothing matches, so the filter that
        // emptied it can be changed from where it was set.
        listViewTable
      ) : visibleFolders.length === 0 && visibleItems.length === 0 ? (
        /*
          The same empty state every other list in the console draws (AGL-2501).

          This was one line of grey body text where screens, layouts,
          components and templates all show an illustration, a sentence and
          the button that fills the space. We also need a better empty
          view on the DAM like we have everywhere else.

          Three DIFFERENT empty states, kept apart, because "nothing here"
          means three different things and only one of them is worth an
          upload button:

          - still loading — nothing is known yet, so nothing is claimed;
          - a filter matched nothing — the library is not empty, the QUERY is,
            and offering "upload" answers a question nobody asked;
          - genuinely empty — the onboarding moment.
        */
        <EmptyStateComponent
          label={
            loadingMedia || idLookupPending
              ? 'Loading media…'
              : idSearchEmpty
                ? idSearchEmpty.label
                : filtersActive
                ? 'No media matches these filters'
                : kind
                  ? `No ${PICKER_KIND_COPY[kind].plural} here yet`
                  : 'No media here yet'
          }
          description={
            loadingMedia || idLookupPending
              ? undefined
              : idSearchEmpty
                ? idSearchEmpty.description
                : filtersActive
                ? 'Try a different search, folder, or type — or clear the ' +
                  'filters to see everything in this library.'
                : kind
                  ? // Names only the kind the narrowed library can take
                    // (AGL-2953), since it refuses every other one.
                    `Upload ${PICKER_KIND_COPY[kind].one} to use it here. ` +
                    'Drop it here or use Upload media above.'
                  : 'Upload images, video, PDFs and documents to use on your ' +
                    'site. Drop them here or use Upload media above.'
          }
          // Nothing is offered while the read is still in flight: an upload
          // button under "Loading media…" invites a second library.
          action={
            loadingMedia || idLookupPending ? null : filtersActive ? (
              <Button size="small" onClick={clearFilters}>
                {'Clear filters'}
              </Button>
            ) : (
              <Stack direction="row" spacing={1} sx={{ justifyContent: 'center' }}>
                <BlockedControl blocked={mediaWriteRefused} reason={mediaWriteReason}>
                  <Button
                    size="small"
                    variant="contained"
                    disabled={mediaWriteHeld}
                    onClick={() => inputRef.current?.click()}
                  >
                    {'Upload media'}
                  </Button>
                </BlockedControl>
                {mediaLibraryZone}
              </Stack>
            )
          }
        />
      ) : (
        /**
         * An INTRINSIC grid, not a twelve-column split (AGL-2486).
         *
         * This was `<Grid container>` with `size={{ xs: 6, sm: 4, md: 3, lg: 2 }}`,
         * and it had two separate faults that compounded:
         *
         * 1. A twelve-column split fixes the COLUMN COUNT — `lg: 2` is six
         *    across, at every width in that band. Narrowing the container
         *    could only squash the tiles, never drop a column, so thumbnails
         *    compressed and filenames truncated to `og--workflo…`.
         * 2. Those breakpoints read the VIEWPORT, not this container. Inside
         *    the media picker dialog — a ~1200px box on a 2560px monitor —
         *    `lg` was always what matched, so the grid packed six columns
         *    into dialog-sized space no matter how narrow the dialog got.
         *
         * `auto-fill` + `minmax(TILE_MIN_WIDTH, 1fr)` inverts it: the tile
         * declares the width it needs to stay legible and the column count
         * falls out of the space actually available, which is the container's
         * own width. Fewer, correctly-sized tiles instead of more, broken ones.
         *
         * `auto-fill` rather than `auto-fit` on purpose. `auto-fit` collapses
         * the empty tracks and lets `1fr` stretch what is left, so a folder
         * holding one file would draw a single card the full width of the
         * dialog. `auto-fill` keeps the empty tracks, so the last row of a
         * short folder lines up with every other row.
         *
         * Folders and files share the one grid and the one track definition,
         * so a row of folders is sized exactly like a row of files.
         */
        <Box
          sx={{
            display: 'grid',
            gridTemplateColumns: `repeat(auto-fill, minmax(${TILE_MIN_WIDTH}px, 1fr))`,
            gap: 2,
          }}
        >
          {visibleFolders.map((folder) => (
            <Box key={`folder-${folder.$id}`} sx={{ minWidth: 0 }}>
              <MediaFolderCard
                folder={folder}
                count={
                  (folderCounts[folder.$id] ?? 0) +
                  folderList.filter((child) => child.parentId === folder.$id)
                    .length
                }
                onOpen={() => setCurrentFolder(folder.$id)}
                readOnly={Boolean(onSelect)}
                onNewSubfolder={() =>
                  setFolderPrompt({
                    title: `New folder in "${folder.name}"`,
                    value: '',
                    action: async (name) =>
                      Boolean(await handleFolderCreate(name, folder.$id)),
                  })
                }
                onRename={() =>
                  setFolderPrompt({
                    title: 'Rename folder',
                    value: folder.name,
                    action: (name) => handleFolderRename(folder, name),
                  })
                }
                onDelete={() => void handleFolderDelete(folder)}
                onSetScope={
                  canShareScope ? () => openFolderScope(folder) : undefined
                }
                writeHeld={mediaWriteHeld}
                writeRefusal={mediaWriteRefused ? mediaWriteReason : undefined}
                scopeLabel={
                  orgId &&
                  Array.isArray((folder as any).visibleTo) &&
                  !isOrgWideScope((folder as any).visibleTo)
                    ? describeSharing(folder as unknown as Record<string, unknown>, hostNameById)
                    : undefined
                }
              />
            </Box>
          ))}
          {visibleItems.map((media: any) => (
            <Box key={media.$id} sx={{ minWidth: 0 }}>
              <DraggableCard
                mediaId={media.$id as string}
                disabled={Boolean(onSelect) || mediaWriteOff}
              >
                <MediaAssetCard
                  media={media}
                  formatBytes={formatBytes}
                  // AGL-1612 — absent for every healthy asset, which is
                  // almost all of them; the card renders no marker at all
                  // in that case.
                  quarantine={quarantined[media.$id as string]}
                  onSelect={onSelect}
                  selectable={!onSelect}
                  selected={
                    onSelect
                      ? media.$id === pickedId
                      : selected.has(media.$id as string)
                  }
                  // ⇧-click ranges over what is ON SCREEN (AGL-1462) — the
                  // filtered, sorted order, not the fetch order, because that
                  // is the run of cards a person is pointing at.
                  onToggleSelect={(checked, options) =>
                    setSelection((prev) =>
                      nextMediaSelection(prev, {
                        orderedIds,
                        id: media.$id as string,
                        checked,
                        range: options?.range,
                      }),
                    )
                  }
                  onCopyUrl={handleCopyUrl(media)}
                  // AGL-2143. Not gated at all: a public asset needs no route,
                  // and the private branch inside the handler carries the same
                  // orgId guard the sign route enforces anyway.
                  onDownload={onSelect ? undefined : handleDownload(media)}
                  // The route signs an `org:` scope only, and the card hides
                  // the item unless the asset is actually private (AGL-2055).
                  // For whoever can see the file, which is all that route asks
                  // (AGL-4047): a site's collaborator too, and without the
                  // media key.
                  onCopySignedLink={
                    orgId && !onSelect ? handleCopySignedLink(media) : undefined
                  }
                  // Every family, not only images (AGL-2732). This prop was
                  // gated on `image/`, which is why an audit run against a
                  // PDF concluded the console had no replace at all: the
                  // capability shipped in AGL-184 and was invisible on every
                  // asset that was not a picture.
                  onReplace={() => requestCardReplace(media)}
                  onDetails={() => openDetails(media)}
                  onDelete={handleDelete(media)}
                  // Org library only, and org-wide members only (AGL-1051).
                  // A host's own library is already unreachable from other
                  // sites, and the route refuses a scoped collaborator
                  // anyway — offering a control that always 403s is worse
                  // than not offering it.
                  onSetPrivate={
                    orgId && viewerOrgWide && !onSelect
                      ? (makePrivate) =>
                          void setAssetPrivate(media.$id as string, makePrivate)
                      : undefined
                  }
                  writeHeld={mediaWriteHeld}
                  writeRefusal={mediaWriteRefused ? mediaWriteReason : undefined}
                />
              </DraggableCard>
            </Box>
          ))}
        </Box>
      )}
      {hasMore ? (
        <Button
          size="small"
          disabled={loadingMedia}
          onClick={handleLoadMore}
          sx={{ alignSelf: 'flex-start' }}
        >
          {'Load more'}
        </Button>
      ) : null}
      {libraryMove && libraryMoveIds && user ? (
        <MediaLibraryMoveDialog
          open
          user={user}
          orgId={libraryMove.orgId}
          hostId={libraryMove.hostId}
          direction={libraryMoveDirection}
          mediaIds={libraryMoveIds}
          nameOf={(mediaId) =>
            String((items as any[]).find((item) => item.$id === mediaId)?.fileName ?? mediaId)
          }
          onClose={() => setLibraryMoveIds(null)}
          onFinished={({ movedIds, message, variant }) => {
            setLibraryMoveIds(null)
            // Only what moved leaves the selection; the rest is the retry.
            forgetSelected(movedIds)
            if (editor && movedIds.includes(editor.id)) setEditor(null)
            if (movedIds.length) refresh()
            enqueueSnackbar(message, {
              variant,
              ...(variant === 'success' ? { persist: false } : { persist: true }),
            })
          }}
        />
      ) : null}
      <Drawer
        anchor="right"
        open={Boolean(editor)}
        onClose={() => setEditor(null)}
      >
        <Stack spacing={2} sx={{ width: 340, maxWidth: '100vw', p: 2 }}>
          {/* Every field below reaches the file through a door that refuses
              without the key: one sentence for all of them. */}
          {mediaWriteRefused ? (
            <Alert severity="info">{mediaWriteReason}</Alert>
          ) : null}
          <TextField
            size="small"
            label="File name"
            disabled={mediaWriteOff}
            value={editor?.fileName ?? ''}
            onChange={(event) =>
              setEditor((prev) =>
                prev ? { ...prev, fileName: event.target.value } : prev,
              )
            }
            helperText="Display name only — the URL stays the same"
          />
          {editor?.media?.url ? (
            String(editor.media.contentType ?? '').startsWith('video/') ? (
              <Box
                component="video"
                // The CDN URL, not the raw storage one — viable for video
                // since `serveMediaCdn` honors Range (AGL-1442 S4): this
                // player has `controls`, and scrubbing it issues ranged
                // fetches. Falls back to `media.url` when there is no
                // `cdnPath` (free tier, private assets).
                src={mediaSrc(editor.media)}
                controls
                muted
                sx={{ width: '100%', borderRadius: 1 }}
              />
            ) : String(editor.media.contentType ?? '').startsWith(
                'image/',
              ) ? (
              <Box
                component="img"
                // A 200px-tall preview in a 340px drawer: the 640px WebP
                // variant (retina headroom), same S1 move the grid tile got
                // — this drawer was the raw-URL consumer S1's sweep missed.
                src={mediaThumbnailSrc(editor.media, 640)}
                alt={editor.alt}
                sx={{
                  width: '100%',
                  maxHeight: 200,
                  objectFit: 'contain',
                  borderRadius: 1,
                  bgcolor: 'action.hover',
                }}
              />
            ) : null
          ) : null}
          <Typography variant="caption" color="text.secondary" component="div">
            {[
              formatBytes(editor?.media?.sizeBytes ?? 0),
              editor?.media?.width && editor?.media?.height
                ? `${editor.media.width} × ${editor.media.height}px`
                : null,
              editor?.media?.contentType,
              editor?.media?.createdAt?.seconds
                ? new Date(
                    editor.media.createdAt.seconds * 1000,
                  ).toLocaleDateString()
                : null,
            ]
              .filter(Boolean)
              .join(' · ')}
          </Typography>
          <Stack useFlexGap direction="row" spacing={1} sx={{ flexWrap: 'wrap', gap: 1 }}>
            {editor?.media?.url && !editor.media.private ? (
              <Button size="small" onClick={handleCopyUrl(editor.media)}>
                {'Copy URL'}
              </Button>
            ) : null}
            {/* AGL-2143: the mockup's second primary action. Works for a
                private asset too, which is where `Copy URL` cannot help. */}
            {editor?.media ? (
              <Button
                size="small"
                onClick={() => void handleDownload(editor.media)()}
              >
                {'Download file'}
              </Button>
            ) : null}
            {/* Replace is for EVERY family (AGL-2732); the transforms beside
                it are genuinely image-only — there is nothing to crop or
                rotate about a PDF — so the two split here rather than
                sharing one `image/` test. */}
            {editor?.media ? (
              <BlockedControl blocked={mediaWriteRefused} reason={mediaWriteReason}>
                <Button
                  size="small"
                  disabled={mediaWriteHeld}
                  onClick={() => {
                    if (replaceIsPaused(editor.media)) {
                      enqueueSnackbar(VIDEO_UPLOADS_PAUSED_MESSAGE, {
                        variant: 'warning',
                        persist: false,
                      })
                      return
                    }
                    replaceInputRef.current?.click()
                  }}
                >
                  {'Replace file'}
                </Button>
              </BlockedControl>
            ) : null}
            {editor?.media && libraryMove ? (
              <BlockedControl blocked={mediaWriteRefused} reason={mediaWriteReason}>
                <Button
                  size="small"
                  disabled={mediaWriteHeld}
                  onClick={() => setLibraryMoveIds([editor.id])}
                >
                  {moveToOtherLibraryLabel(libraryMoveDirection)}
                </Button>
              </BlockedControl>
            ) : null}
            {/* Either of its saves is a write: the replace door, or a new file. */}
            {String(editor?.media?.contentType ?? '').startsWith('image/') ? (
              <BlockedControl blocked={mediaWriteRefused} reason={mediaWriteReason}>
                <Button
                  size="small"
                  disabled={mediaWriteHeld}
                  onClick={() => setImageEditorOpen(true)}
                >
                  {'Edit image'}
                </Button>
              </BlockedControl>
            ) : null}
          </Stack>
          <Box
            component="input"
            ref={replaceInputRef}
            type="file"
            // Narrowed to the asset's own family, so the picker cannot offer a
            // file the route is about to refuse.
            accept={uploadAcceptForKind(
              mediaUploadKind(
                normalizeUploadContentType(
                  String(editor?.media?.contentType ?? ''),
                  '',
                ),
              ),
              { video: videoUploadsOpen },
            )}
            onChange={handleReplaceFile}
            sx={{ display: 'none' }}
          />
          {/* DELIVERY (AGL-2143). The mockup's footer names `CDN · variants
              320 / 640 / 1280` with a status dot, and those are exactly the
              widths `media-variants.ts` generates — and never surfaced. An
              org WITHOUT `mediaCdn` is told plenty (the "No CDN · URLs change
              on move" chip in the toolbar and its tooltip); an org that has
              PAID for it was told nothing at all, which is the wrong way
              round for an upgrade we want renewed.

              Driven by the asset's own `variants` array, not by
              `MEDIA_CDN_VARIANT_WIDTHS`. The constant says what the generator
              SHOULD produce; the array says what this file actually has. A
              non-image, or an image whose generation failed or has not run,
              therefore says so instead of claiming three widths that do not
              exist — and `media-variants.ts` is explicit that an empty array
              means either "nothing eligible" or "generation failed", so the
              honest word for both is that there are none. */}
          <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
            <Box
              sx={{
                width: 8,
                height: 8,
                borderRadius: '50%',
                flexShrink: 0,
                bgcolor: delivery.onCdn ? 'success.main' : 'action.disabled',
              }}
            />
            <Typography
              variant="caption"
              color="text.secondary"
              component="div"
            >
              {delivery.label}
            </Typography>
          </Stack>
          <Typography variant="caption" color="text.secondary" component="div">
            {usage === null
              ? 'Checking delivery stats…'
              : usage.serves || usage.bytes
                ? `${usage.serves.toLocaleString()} origin serves / ${formatBytes(usage.bytes)} (30d, cache misses only)`
                : 'No origin serves in the last 30 days'}
          </Typography>
          <TextField
            select
            size="small"
            label="Folder"
            disabled={mediaWriteOff}
            value={editor?.folderId ?? ''}
            onChange={(event) =>
              setEditor((prev) =>
                prev ? { ...prev, folderId: event.target.value } : prev,
              )
            }
          >
            <MenuItem value="">{'No folder'}</MenuItem>
            {/* Same paths as the bulk picker (AGL-1470) — this one also has
                to render the CURRENT folder in the closed field, where a bare
                "Covers" says even less. */}
            {folderChoices.map((choice) => (
              <MenuItem
                key={choice.$id}
                value={choice.$id}
                sx={{ pl: 2 + choice.depth * 1.5 }}
              >
                {choice.label}
              </MenuItem>
            ))}
          </TextField>
          {/* TAG CHIPS (AGL-2143). The mockup shows `brand` / `hero` /
              `homepage` as chips, and this drawer was the one place tags were
              raw text — the library toolbar has rendered them as filter chips
              all along. Reading back `brand,hero,homepage` from a free-text
              field is also how a trailing space becomes a distinct tag no
              filter chip will ever match.

              The STORED value is unchanged: still the comma-joined string on
              `editor.tags`, normalised by the same `Aglyn.normalizeMediaTags`
              the save path already runs, so nothing downstream changes and a
              tag typed here is byte-identical to one typed before. */}
          <Box>
            <Typography
              variant="caption"
              color="text.secondary"
              component="div"
              sx={{ mb: 0.5 }}
            >
              {'Tags'}
            </Typography>
            <Stack
              useFlexGap
              direction="row"
              sx={{ flexWrap: 'wrap', gap: 0.5, mb: 1 }}
            >
              {editorTags.length ? (
                editorTags.map((tag) => (
                  <Chip
                    key={tag}
                    size="small"
                    label={tag}
                    disabled={mediaWriteOff}
                    onDelete={() =>
                      setEditor((prev) =>
                        prev
                          ? {
                              ...prev,
                              tags: removeMediaTag(prev.tags, tag),
                            }
                          : prev,
                      )
                    }
                  />
                ))
              ) : (
                <Typography variant="caption" color="text.disabled">
                  {'No tags yet'}
                </Typography>
              )}
            </Stack>
            <TextField
              size="small"
              fullWidth
              label="Add a tag"
              disabled={mediaWriteOff}
              value={tagDraft}
              onChange={(event) => setTagDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key !== 'Enter') return
                event.preventDefault()
                commitTagDraft()
              }}
              // Also on blur, because the commonest way to lose a typed tag
              // is to click Save without pressing Enter first — the same
              // shape as the besigner attribute that commits on blur.
              onBlur={commitTagDraft}
              helperText="Press Enter to add"
            />
          </Box>
          {/* AGL-1896. The field itself is not new — what is new is that
              something finally READS it. Until now this was a private note
              on the asset: every placement asked the author to type alt
              again from scratch, so the same logo on eight pages needed it
              eight times and in practice shipped blank on the customer's
              published site. The helper text is the whole feature from the
              author's side; without it, nobody has a reason to fill this in
              once instead of eight times. */}
          <TextField
            size="small"
            label="Alt text"
            disabled={mediaWriteOff}
            value={editor?.alt ?? ''}
            onChange={(event) =>
              setEditor((prev) =>
                prev ? { ...prev, alt: event.target.value } : prev,
              )
            }
            // `slotProps.htmlInput`, not the `inputProps` shorthand — MUI 9
            // dropped the latter from the TextField prop union, so it does
            // not compile.
            slotProps={{
              htmlInput: { maxLength: MEDIA_ALT_MAX_LENGTH },
            }}
            helperText={
              'Describes the image for screen readers and search engines. ' +
              'Used automatically wherever this file is placed — you can ' +
              'still override it on any individual placement.'
            }
          />
          <TextField
            size="small"
            label="Description"
            disabled={mediaWriteOff}
            value={editor?.description ?? ''}
            onChange={(event) =>
              setEditor((prev) =>
                prev ? { ...prev, description: event.target.value } : prev,
              )
            }
            multiline
            minRows={2}
          />
          {/* Sharing scope (AGL-1045). Org library only — a site's own
              library is private by construction. Read-only for scoped
              members: the AGL-1042 rules deny them the write, so offering
              a control that always fails would be worse than showing the
              value. */}
          {orgId ? (
            <Box>
              {viewerOrgWide ? (
                <>
                  {/*
                    The state this drawer used to hide (AGL-1480), said in
                    the words the folder dialog already uses. It costs a
                    sentence and it is the difference between someone
                    reading "All sites" off a file no site can see and
                    someone being told to choose.
                  */}
                  {editor?.scopeUnset ? (
                    <Alert severity="warning" sx={{ mb: 1 }}>
                      {'This file has never been shared. Nothing is stored, ' +
                        'so it is hidden from every site and any page using ' +
                        'it there renders nothing. Choose who it is shared ' +
                        'with to fix that.'}
                    </Alert>
                  ) : null}
                  {/*
                    Radios and a visible list of sites (AGL-4047): All sites,
                    the sites chosen, or all sites except the ones left out.
                    No choice shows as picked until someone picks one.
                  */}
                  <BlockedControl
                    blocked={mediaWriteRefused}
                    reason={mediaWriteReason}
                    fullWidth
                  >
                    <SiteSharingField
                      value={editor?.sharing ?? null}
                      onChange={(sharing) =>
                        setEditor((prev) =>
                          prev
                            ? {
                                ...prev,
                                // Any choice ends the unset state — from here
                                // the control shows what was picked, not what
                                // was (not) stored.
                                scopeUnset: false,
                                sharing,
                              }
                            : prev,
                        )
                      }
                      sites={sharingSites}
                      sitesReady={orgHostsReady}
                      readOnly={mediaWriteOff}
                      problem={editorSharingProblem}
                    />
                  </BlockedControl>
                  {editor?.sharing?.mode === 'allExcept' ? (
                    <Typography variant="caption" color="text.secondary" component="div">
                      {ALL_EXCEPT_MEDIA_NOTE}
                    </Typography>
                  ) : null}
                </>
              ) : (
                <>
                  <Typography
                    variant="caption"
                    color="text.secondary"
                    component="div"
                    sx={{ mb: 0.5 }}
                  >
                    {'Shared with'}
                  </Typography>
                  <Typography variant="body2">
                    {/*
                      A scoped member cannot fix this — the AGL-1042 rules deny
                      them the write — but they are the ones who notice the file
                      missing from their site, so they get the reason rather
                      than `describeSharing`'s "No sites", which reads like a
                      setting somebody chose (AGL-1480).
                    */}
                    {editor?.scopeUnset
                      ? 'Never shared — hidden from every site'
                      : describeSharing(editor?.media, hostNameById)}
                  </Typography>
                </>
              )}
            </Box>
          ) : null}
          <Box>
            <Typography
              variant="caption"
              color="text.secondary"
              component="div"
              sx={{ mb: 0.5 }}
            >
              {'Custom metadata'}
            </Typography>
            <Stack spacing={1}>
              {(editor?.customMeta ?? []).map((row, index) => (
                <Stack
                  key={index}
                  direction="row"
                  spacing={1}
                  sx={{ alignItems: 'center' }}
                >
                  <TextField
                    size="small"
                    label="Key"
                    disabled={mediaWriteOff}
                    value={row.key}
                    onChange={(event) =>
                      setEditor((prev) =>
                        prev
                          ? {
                              ...prev,
                              customMeta: prev.customMeta.map((item, itemIndex) =>
                                itemIndex === index
                                  ? { ...item, key: event.target.value }
                                  : item,
                              ),
                            }
                          : prev,
                      )
                    }
                    sx={{ flex: 1 }}
                  />
                  <TextField
                    size="small"
                    label="Value"
                    disabled={mediaWriteOff}
                    value={row.value}
                    onChange={(event) =>
                      setEditor((prev) =>
                        prev
                          ? {
                              ...prev,
                              customMeta: prev.customMeta.map((item, itemIndex) =>
                                itemIndex === index
                                  ? { ...item, value: event.target.value }
                                  : item,
                              ),
                            }
                          : prev,
                      )
                    }
                    sx={{ flex: 1 }}
                  />
                  <Tooltip title="Remove this custom field">
                    <IconButton
                      size="small"
                      aria-label="Remove field"
                      disabled={mediaWriteOff}
                      onClick={() =>
                        setEditor((prev) =>
                          prev
                            ? {
                                ...prev,
                                customMeta: prev.customMeta.filter(
                                  (_item, itemIndex) => itemIndex !== index,
                                ),
                              }
                            : prev,
                        )
                      }
                    >
                      <DeleteOutlineIcon fontSize="small" />
                    </IconButton>
                  </Tooltip>
                </Stack>
              ))}
              <Button
                size="small"
                startIcon={<AddIcon />}
                disabled={mediaWriteOff}
                onClick={() =>
                  setEditor((prev) =>
                    prev
                      ? {
                          ...prev,
                          customMeta: [
                            ...prev.customMeta,
                            { key: '', value: '' },
                          ],
                        }
                      : prev,
                  )
                }
                sx={{ alignSelf: 'flex-start' }}
              >
                {'Add field'}
              </Button>
            </Stack>
          </Box>
          {/* FILE INFO (AGL-3331): what was measured about the stored file,
              and what the file carries inside itself — read on first open
              for any asset uploaded before the reader existed, and edited
              INTO the file on its own Save, because that edit changes the
              bytes every page serves rather than a field on this document.
              Keyed on the asset so switching files never shows one file's
              details under another's name. */}
          {editor?.media ? (
            <MediaFileInfo
              key={editor.id}
              mediaId={editor.id}
              media={editor.media}
              scopeBody={scopeBody}
              user={user}
              writeHeld={mediaWriteHeld}
              writeRefusal={mediaWriteRefused ? mediaWriteReason : undefined}
              onFileChanged={(update) => {
                setEditor((prev) =>
                  prev ? { ...prev, media: { ...prev.media, ...update } } : prev,
                )
                logActivity('Edited details inside a media file', {
                  type: 'media',
                  id: editor.id,
                  name: editor.media?.fileName ?? editor.id,
                })
                refresh()
              }}
            />
          ) : null}
          {/* "Used on" audit (AGL-845): on-demand — the scan is expensive, so
              it runs only when the user asks, and lists each place the asset is
              referenced with a deep link to open it. */}
          <Box>
            <Stack
              direction="row"
              spacing={1}
              sx={{
                alignItems: 'center',
                justifyContent: 'space-between',
                mb: 0.5,
              }}
            >
              <Typography
                variant="caption"
                color="text.secondary"
                component="div"
              >
                {'Used on'}
              </Typography>
              {refsAudit.status === 'done' ? (
                <Button size="small" disabled={mediaWriteOff} onClick={runReferenceAudit}>
                  {'Rescan'}
                </Button>
              ) : null}
            </Stack>
            {refsAudit.status === 'idle' ? (
              // The scan's door is the library's own (`/api/media/references`).
              <BlockedControl blocked={mediaWriteRefused} reason={mediaWriteReason}>
                <Button
                  size="small"
                  variant="outlined"
                  disabled={mediaWriteHeld}
                  onClick={runReferenceAudit}
                  sx={{ alignSelf: 'flex-start' }}
                >
                  {'Find where this is used'}
                </Button>
              </BlockedControl>
            ) : refsAudit.status === 'loading' ? (
              <Typography variant="body2" color="text.secondary">
                {'Scanning pages, layouts, and content…'}
              </Typography>
            ) : refsAudit.status === 'error' ? (
              <Stack spacing={1} sx={{ alignItems: 'flex-start' }}>
                <Typography variant="body2" color="warning.main">
                  {'Could not scan for usage — this is not the same as ' +
                    'nothing using it. Try again before deleting.'}
                </Typography>
                <Button size="small" disabled={mediaWriteOff} onClick={runReferenceAudit}>
                  {'Try again'}
                </Button>
              </Stack>
            ) : refsAudit.items.length === 0 ? (
              // Three sentences for three answers (AGL-1413). The old one
              // said "Not referenced by any published screen, layout, or
              // content entry" whatever had actually been read — which was
              // true of the corpus it named and false of the asset, for
              // anything held by a component, a site setting, or an
              // unpublished version.
              <Typography
                variant="body2"
                color={
                  refsAudit.coverage === 'partial'
                    ? 'warning.main'
                    : 'text.secondary'
                }
              >
                {usagePanelEmptyMessage(refsAudit.coverage)}
              </Typography>
            ) : (
              <Stack spacing={0.75}>
                <Typography variant="caption" color="text.secondary">
                  {`Referenced in ${refsAudit.items.length} place${
                    refsAudit.items.length === 1 ? '' : 's'
                  }.` +
                    (refsAudit.coverage === 'partial'
                      ? ' More may exist — the scan did not finish.'
                      : '')}
                </Typography>
                {refsAudit.items.map((reference) => {
                  const href = referenceHref(reference)
                  return (
                    <Stack
                      key={`${reference.kind}-${reference.hostId}-${reference.id}-${reference.versionId ?? ''}`}
                      direction="row"
                      spacing={1}
                      sx={{
                        alignItems: 'center',
                        justifyContent: 'space-between',
                      }}
                    >
                      {href ? (
                        <AppLink href={href}>{reference.name}</AppLink>
                      ) : (
                        <Typography variant="body2" noWrap>
                          {reference.name}
                        </Typography>
                      )}
                      <Stack direction="row" spacing={0.5}>
                        {/* A row an author cannot act on is barely a report:
                            `seo.favicon` says WHICH setting to change, and
                            "Draft" says the page visitors see is not the one
                            holding the file (AGL-1413). */}
                        {reference.field ? (
                          <Chip
                            size="small"
                            variant="outlined"
                            label={reference.field}
                          />
                        ) : null}
                        {reference.live === false ? (
                          <Chip size="small" color="warning" label={'Draft'} />
                        ) : null}
                        <Chip
                          size="small"
                          variant="outlined"
                          label={refKindLabel(reference)}
                        />
                      </Stack>
                    </Stack>
                  )
                })}
              </Stack>
            )}
          </Box>
          {/* Delete lives HERE, directly under "Used on" (AGL-1461).
              The drawer is where an author establishes that this is the right
              file — the preview, the folder, the tags, and above all FIND
              WHERE THIS IS USED, which is the check that should precede a
              delete. Before this the only delete control was the grid card's
              overflow menu, so the check and the act happened in different
              places and the context that made the act safe was gone by the
              time it happened. That is how, on 2026-08-13, two files that
              should have been kept were deleted.

              Kept at the opposite end of the row from Save, and error-
              coloured, because the two controls are one mis-aim apart. */}
          <Stack
            direction="row"
            spacing={1}
            sx={{ justifyContent: 'space-between', alignItems: 'center' }}
          >
            {editor?.media ? (
              <BlockedControl blocked={mediaWriteRefused} reason={mediaWriteReason}>
                <Button
                  size="small"
                  color="error"
                  disabled={mediaWriteHeld}
                  startIcon={<DeleteOutlineIcon fontSize="small" />}
                  onClick={async () => {
                    // Same handler as the grid card: one confirmation, one
                    // reference scan, one activity entry. A second delete
                    // implementation here is how the two surfaces drift.
                    const deleted = await handleDelete(editor.media)()
                    // The drawer describes a file that no longer exists.
                    if (deleted) setEditor(null)
                  }}
                >
                  {'Delete file'}
                </Button>
              </BlockedControl>
            ) : (
              <span />
            )}
            <Stack direction="row" spacing={1}>
              <Button onClick={() => setEditor(null)}>{'Cancel'}</Button>
              <BlockedControl blocked={mediaWriteRefused} reason={mediaWriteReason}>
                <Button
                  variant="contained"
                  color="primary"
                  disabled={mediaWriteHeld}
                  onClick={handleEditorSave}
                >
                  {'Save'}
                </Button>
              </BlockedControl>
            </Stack>
          </Stack>
        </Stack>
      </Drawer>
      <ImageEditorDialog
        open={imageEditorOpen}
        // Load via the same-origin cdnPath (AGL-832) so the editor canvas
        // stays untainted/exportable — the raw storage URL lacks CORS. The
        // ORIGINAL form of it (AGL-3486): "Replace original" must not save
        // the downscaled display copy back over the file.
        src={mediaOriginalSrc(
          editor?.media?.cdnPath ?? editor?.media?.url ?? '',
        )}
        fileName={editor?.fileName || editor?.media?.fileName || 'image'}
        onClose={() => setImageEditorOpen(false)}
        onSave={async (result) => {
          setImageEditorOpen(false)
          if (result.saveAsCopy) {
            // Save-as-copy uploads a new asset via the upload path.
            setBusy(true)
            try {
              const copyName = imageEditCopyName(editor?.fileName || 'image')
              const response = await authorizedFetch(
                user,
                '/api/media/upload',
                {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({
                    ...scopeBody,
                    // A copy is a new asset, created where the editor is open.
                    ...uploadSiteBody,
                    fileName: copyName,
                    contentType: result.contentType,
                    folderId:
                      typeof currentFolder === 'string' &&
                      currentFolder !== 'all'
                        ? currentFolder
                        : null,
                    data: result.data,
                  }),
                },
              )
              if (response.ok) {
                enqueueSnackbar('Saved edited copy', {
                  variant: 'success',
                  persist: false,
                })
                setEditor(null)
                refresh()
              } else {
                const payload = await response.json().catch(() => ({}))
                enqueueSnackbar(payload?.error ?? 'Save failed', {
                  variant: 'error',
                  allowDuplicate: true,
                })
              }
            } finally {
              setBusy(false)
            }
          } else {
            setBusy(true)
            try {
              await replaceBytes(result.data, result.contentType)
            } finally {
              setBusy(false)
            }
          }
        }}
      />
      <Dialog
        open={Boolean(bulkTag)}
        onClose={() => setBulkTag(null)}
        maxWidth="xs"
        fullWidth
      >
        <DialogTitle>
          {bulkTag?.mode === 'remove'
            ? `Remove a tag from ${selected.size} files`
            : `Add a tag to ${selected.size} files`}
        </DialogTitle>
        <DialogContent>
          <TextField
            autoFocus
            fullWidth
            size="small"
            label="Tag"
            value={bulkTag?.value ?? ''}
            onChange={(event) =>
              setBulkTag((prev) =>
                prev ? { ...prev, value: event.target.value } : prev,
              )
            }
            sx={{ mt: 1 }}
          />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setBulkTag(null)}>{'Cancel'}</Button>
          <Button
            variant="contained"
            color="primary"
            disabled={!bulkTag?.value.trim()}
            onClick={handleBulkTag}
          >
            {'Apply'}
          </Button>
        </DialogActions>
      </Dialog>
      {/* Sharing for a selection or a folder subtree (AGL-1045). */}
      <Dialog
        open={Boolean(scopeDialog)}
        onClose={() => {
          if (scopeRun?.running) return
          setScopeDialog(null)
          setScopeRun(null)
        }}
        maxWidth="xs"
        fullWidth
      >
        <DialogTitle>
          {scopeDialog?.target.kind === 'folder'
            ? `Shared with — "${scopeDialog.target.name}"`
            : `Shared with — ${scopeDialog?.target.ids.length ?? 0} file${
                scopeDialog?.target.ids.length === 1 ? '' : 's'
              }`}
        </DialogTitle>
        <DialogContent>
          <Stack spacing={1.5} sx={{ mt: 1 }}>
            {scopeDialog?.mixed ? (
              <Alert severity="info">
                {'These files are not shared the same way today. Choosing ' +
                  'here replaces the sharing on all of them.'}
              </Alert>
            ) : null}
            {/*
              The state this dialog used to hide (AGL-1466). An absent
              `visibleTo` was rendered as "All sites", the exact inverse of
              what the read side does with it, so a folder that no site
              could see reported itself as shared with all of them. Saying
              it out loud is the whole point: it costs a sentence, and it is
              what turns the next occurrence of this class from three weeks
              invisible into one glance.
            */}
            {scopeDialog?.unset ? (
              <Alert severity="warning">
                {scopeDialog.target.kind === 'folder'
                  ? 'This folder has never been shared. Nothing is stored, ' +
                    'so it is hidden from every site — and any file inside ' +
                    'it shows up under "No folder" there. Choose who it is ' +
                    'shared with to fix that.'
                  : 'These files have never been shared. Nothing is stored, ' +
                    'so they are hidden from every site. Choose who they ' +
                    'are shared with to fix that.'}
              </Alert>
            ) : null}
            {/*
              Radios and a visible list of sites (AGL-4047): All sites, the
              sites chosen, or all sites except the ones left out. No choice
              shows as picked until someone picks one, which is what an unset
              folder and a mixed selection both need.
            */}
            <SiteSharingField
              value={scopeDialog?.sharing ?? null}
              onChange={(sharing) =>
                setScopeDialog((prev) =>
                  prev
                    ? {
                        ...prev,
                        // Any choice ends the unset state — from here the
                        // control shows what the user picked, not what was
                        // (not) stored.
                        unset: false,
                        sharing,
                      }
                    : prev,
                )
              }
              sites={sharingSites}
              sitesReady={orgHostsReady}
              readOnly={Boolean(scopeRun?.running)}
              problem={scopeDialogProblem}
            />
            {scopeDialog?.sharing?.mode === 'allExcept' ? (
              <Typography variant="caption" color="text.secondary">
                {ALL_EXCEPT_MEDIA_NOTE}
              </Typography>
            ) : null}
            {scopeDialog?.target.kind === 'folder' ? (
              <>
                <FormControlLabel
                  control={
                    <Checkbox
                      size="small"
                      checked={scopeDialog.applyToFiles}
                      onChange={(event) =>
                        setScopeDialog((prev) =>
                          prev
                            ? { ...prev, applyToFiles: event.target.checked }
                            : prev,
                        )
                      }
                    />
                  }
                  label={
                    scopeDialog.fileCount == null
                      ? 'Also apply to the files in this folder and its subfolders?'
                      : scopeDialog.fileCount < 0
                        ? 'Also apply to the files in this folder and its subfolders? (count unavailable)'
                        : `Also apply to the ${scopeDialog.fileCount} file${
                            scopeDialog.fileCount === 1 ? '' : 's'
                          } in this folder and its subfolders?`
                  }
                />
                <Typography variant="caption" color="text.secondary">
                  {'Files keep their own sharing — a folder applies its ' +
                    'setting when you save it, and moving a file into this ' +
                    'folder later does not re-share it.'}
                </Typography>
              </>
            ) : null}
            {scopeRun ? (
              <Box>
                <LinearProgress
                  variant="determinate"
                  value={
                    scopeRun.total
                      ? Math.min(100, (scopeRun.done / scopeRun.total) * 100)
                      : 0
                  }
                />
                <Typography variant="caption" color="text.secondary">
                  {scopeRun.running
                    ? `Updating ${scopeRun.done} of ${scopeRun.total}…`
                    : `Stopped after ${scopeRun.done} of ${scopeRun.total} — Apply resumes from here.`}
                </Typography>
              </Box>
            ) : null}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button
            disabled={scopeRun?.running}
            onClick={() => {
              setScopeDialog(null)
              setScopeRun(null)
            }}
          >
            {'Cancel'}
          </Button>
          <Button
            variant="contained"
            color="primary"
            disabled={
              scopeRun?.running ||
              !scopeDialog?.sharing ||
              Boolean(scopeDialogProblem)
            }
            onClick={handleScopeApply}
          >
            {scopeRun && !scopeRun.running ? 'Resume' : 'Apply'}
          </Button>
        </DialogActions>
      </Dialog>
      <Dialog
        open={Boolean(folderPrompt)}
        onClose={() => setFolderPrompt(null)}
        maxWidth="xs"
        fullWidth
      >
        <DialogTitle>{folderPrompt?.title}</DialogTitle>
        <DialogContent>
          <TextField
            autoFocus
            fullWidth
            size="small"
            label="Name"
            value={folderPrompt?.value ?? ''}
            onChange={(event) =>
              setFolderPrompt((prev) =>
                prev ? { ...prev, value: event.target.value } : prev,
              )
            }
            onKeyDown={(event) => {
              if (event.key === 'Enter' && folderPrompt?.value.trim()) {
                event.preventDefault()
                void handleFolderPromptSave()
              }
            }}
            sx={{ mt: 1 }}
          />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setFolderPrompt(null)}>{'Cancel'}</Button>
          <Button
            variant="contained"
            color="primary"
            disabled={folderPromptBusy || !folderPrompt?.value.trim()}
            onClick={handleFolderPromptSave}
          >
            {'Save'}
          </Button>
        </DialogActions>
      </Dialog>
        </Stack>
      </Stack>
      {isFileDropActive ? (
        <Box
          sx={{
            position: 'absolute',
            inset: 0,
            zIndex: (theme) => theme.zIndex.modal - 1,
            borderRadius: 1,
            border: '2px dashed',
            borderColor: 'primary.main',
            // Through `theme.vars` where the theme has them: on the console's
            // CSS-variables theme `theme.palette` is bound to the default
            // (light) color scheme, so a palette read sheets the library in
            // near-white whichever scheme is showing. `theme.alpha` spells
            // the channel form for a variable and a literal `rgba()` for a
            // plain theme.
            bgcolor: (theme) =>
              theme.alpha(
                (theme.vars ?? theme).palette.background.paper,
                0.9,
              ),
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            pointerEvents: 'none',
          }}
        >
          <Stack spacing={1} sx={{ alignItems: 'center' }}>
            <CloudUploadIcon color="primary" sx={{ fontSize: 56 }} />
            <Typography variant="h6" color="primary">
              {'Drop files to upload'}
            </Typography>
            <Typography variant="body2" color="text.secondary">
              {currentFolderName
                ? `into "${currentFolderName}"`
                : 'into the library'}
            </Typography>
          </Stack>
        </Box>
      ) : null}
      </Box>
    </DndContext>
  )
}
MediaLibraryComponent.displayName = 'MediaLibraryComponent'

export default MediaLibraryComponent
