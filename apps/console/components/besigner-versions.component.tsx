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

import { canvas, decodeStoredNodes, encodeStoredNodes } from '@aglyn/aglyn'
import {
  ICON_VARIANT_CLOSE,
  ICON_VARIANT_DATE_TIME,
  ICON_VARIANT_MENU_DOWN,
  ICON_VARIANT_MODIFY_DELETE,
  ICON_VARIANT_MODIFY_EDIT,
} from '@aglyn/shared-data-enums'
import { mdiHistory } from '@aglyn/shared-data-mdi'
import {
  HelpTip,
  MdiIcon,
  useConfirmationContext,
  useLoading,
} from '@aglyn/shared-ui-jsx'
import { ScrollTable } from '@aglyn/shared-ui-jsx/components/scroll-table.component'
import { useSnackbar } from '@aglyn/shared-ui-snackstack'
import { docsHelp } from '../constants/docs-links'
import { Timestamp } from '@aglyn/shared-util-timestamp'
import {
  Box,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  Stack,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material'
import {
  Bytes,
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  setDoc,
} from 'firebase/firestore'
import {
  recordClientPublish,
  signedInUid,
  updateContentDoc,
} from '@aglyn/tenant-feature-instance/hooks/helpers/content-write-actor'
import { observer } from 'mobx-react-lite'
import { useRouter } from 'next/navigation'
import { useCallback, useImperativeHandle, useMemo, useState, type Ref } from 'react'
import {
  useFirestore,
  useHostVersionApi,
  useUser,
} from '@aglyn/tenant-feature-instance'
import useFormsPublishBlock from '../hooks/use-forms-publish-block'
import revalidateLivePages, {
  describeRevalidateShortfall,
} from '../utils/revalidate-live-pages'
import rewriteStoredBindingTokens, {
  storedBindingTokenNeeds,
} from '../utils/rewrite-stored-binding-tokens'
import resolveComponentDefinition, {
  isComponentDefinitionRefusal,
} from '../utils/component-definition-write'
import { planLockReason } from '@aglyn/tenant-feature-instance/hooks/plan-feature-lock'
import { useResolvedActivityActors } from '@aglyn/tenant-feature-instance/hooks/use-resolved-activity-actors'
import {
  contentWriterLabel,
  storedEditWriter,
  storedPublishWriter,
} from '@aglyn/aglyn/app-utils/content-write-stamp'
import { BlockedControl } from '@aglyn/shared-ui-jsx/components/blocked-control.component'
import { PlanUpsellNotice } from '@aglyn/shared-ui-jsx/components/plan-upsell-notice.component'
import { usePlanFeatureLock } from '../hooks/use-plan-feature-lock'
import { buildRoute, Route } from '../constants/route-links'
import { useHostSubdomain } from '../components/host-id-provider'
import { useOrgSlug } from '../hooks/use-org-scope'
import useCurrentOrg from '../hooks/use-current-org'
import useFirestoreCollection from '../hooks/use-firestore-collection'
import useFirestoreDoc from '../hooks/use-firestore-doc'

/**
 * Every document type that owns a `versions` subcollection and has a
 * per-version besigner route (AGL-688).
 *
 * This used to be `kind === 'screen' ? 'screens' : 'layouts'`, written when
 * screens and layouts were the only two. Reusable components then got
 * versions of their own (AGL-679/680/681) and silently fell into the layouts
 * branch — the switcher would have read and written a component's versions
 * under `hosts/{hostId}/layouts/{componentId}/versions`, which is why the
 * component editor shipped with no switcher at all rather than a broken one.
 * An explicit map means the next document type is a compile error here, not
 * a wrong collection at runtime.
 *
 * TEMPLATES ARE DELIBERATELY ABSENT. They have versions, but no publish
 * step — `TEMPLATE_BESIGNER` carries no `versionId` segment, so there is no
 * per-version URL to navigate to and no parent pointer for "published" to
 * mean anything against. A switcher there would need a route change and a
 * different notion of "current" first; that is a decision, not an omission.
 */
interface VersionRouteArgs {
  orgSlug: string
  host: string
  id: string
  versionId: string
}

interface ParentType {
  collection: string
  besignerUrl: (args: VersionRouteArgs) => string
  /**
   * Why a version of this kind cannot be scheduled, or undefined when it can
   * (AGL-2878). Shown on the disabled Schedule button: a schedule nothing
   * will ever apply is a control that is enabled and inert.
   */
  scheduleUnavailableReason?: string
}

const PARENT_TYPES = {
  screen: {
    collection: 'screens',
    // Each type builds its own URL rather than the map holding a param
    // name: `buildRoute` is typed per route, so a computed key would erase
    // exactly the checking that makes this table worth having.
    besignerUrl: ({ orgSlug, host, id, versionId }: VersionRouteArgs) =>
      buildRoute(Route.SCREEN_BESIGNER, {
        orgSlug,
        host,
        screenId: id,
        versionId,
      }),
  },
  layout: {
    collection: 'layouts',
    besignerUrl: ({ orgSlug, host, id, versionId }: VersionRouteArgs) =>
      buildRoute(Route.LAYOUT_BESIGNER, {
        orgSlug,
        host,
        layoutId: id,
        versionId,
      }),
  },
  component: {
    collection: 'components',
    besignerUrl: ({ orgSlug, host, id, versionId }: VersionRouteArgs) =>
      buildRoute(Route.COMPONENT_BESIGNER, {
        orgSlug,
        host,
        componentId: id,
        versionId,
      }),
    // A component publish is a definition write onto the parent document, and
    // neither schedule executor writes one: the beat job scans screens, and
    // the lazy path runs where screens and layouts are read, never where
    // components are.
    scheduleUnavailableReason:
      'A reusable component cannot be scheduled — publish the version when ' +
      'it is ready',
  },
} as const satisfies Record<string, ParentType>

export type BesignerVersionParentKind = keyof typeof PARENT_TYPES

/**
 * Version actions this component owns but other besigner chrome triggers —
 * today the File ▸ New version menu item (AGL-1218).
 *
 * A ref rather than a context: the menu is a SIBLING of this component in
 * the app bar, not a descendant, so there is nothing for a provider here to
 * wrap. The entitlement check, the unsaved-canvas refusal and the name
 * dialog all stay in one place; callers get the button, not a second copy
 * of the rules.
 */
export interface BesignerVersionsActions {
  /** Same path as the panel's "New version" button. */
  createVersion: () => void
}

export interface BesignerVersionsProps {
  hostId: string
  /** Parent document holding the versions subcollection. */
  parent: { kind: BesignerVersionParentKind; id: string }
  /** Version currently open in the besigner. */
  versionId: string
  /** Published version pointer from the parent doc (`versionId` field). */
  publishedVersionId?: string
  /** Handle exposing {@link BesignerVersionsActions} to the page chrome. */
  actionsRef?: Ref<BesignerVersionsActions>
}

/**
 * App-bar version dropdown (current version id/name) + version list dialog:
 * open any version's besigner, publish a version (moves the parent doc's
 * `versionId` pointer the tenant renders through), or snapshot the SAVED
 * state of the open version as a new one. Creating a version requires the
 * canvas to be saved first — the snapshot copies the stored doc verbatim.
 */
/** A time and, beneath it, who: one cell of the versions table. */
function VersionStamp(props: {
  at: { toDate?: () => Date } | null | undefined
  by: string | null
}) {
  const when = props.at?.toDate?.().toLocaleString()
  if (!when && !props.by) return <>{'--'}</>
  return (
    <Stack spacing={0}>
      <Typography variant="body2" component="span">
        {when ?? '--'}
      </Typography>
      {props.by ? (
        <Typography variant="caption" color="text.secondary" component="span">
          {`by ${props.by}`}
        </Typography>
      ) : null}
    </Stack>
  )
}

export const BesignerVersionsComponent = observer(
  function BesignerVersionsComponent(props: BesignerVersionsProps) {
    const { hostId, parent, versionId, publishedVersionId, actionsRef } = props
    const firestore = useFirestore()
    // Publishing drops the live page's cache, and that route authenticates
    // with the caller's ID token (AGL-1150).
    const { data: user } = useUser()
    const orgSlug = useOrgSlug()
    const host = useHostSubdomain()
    const router = useRouter()
    const { enqueueSnackbar } = useSnackbar()
    const { formsOnForSite, refuse: refuseFormsOff } = useFormsPublishBlock()
    const { queueLoading } = useLoading()
    const { ready: orgReady } = useCurrentOrg()
    // Named versions are Pro and scheduling is Business: both stay on screen,
    // disabled with the plan that includes them, for a plan without them.
    const versioning = usePlanFeatureLock('versioning')
    const scheduling = usePlanFeatureLock('scheduledPublishing')
    const versioningReason = planLockReason('Saving named versions', versioning.planLabel)
    const schedulingReason = planLockReason('Scheduled publishing', scheduling.planLabel)
    const createHostVersion = useHostVersionApi()
    const { confirm } = useConfirmationContext()
    const [open, setOpen] = useState(false)
    // Name dialog serves both "create with a name" (AGL-59) and rename.
    const [nameDialog, setNameDialog] = useState<
      { mode: 'create' } | { mode: 'rename'; targetId: string } | null
    >(null)
    const [nameValue, setNameValue] = useState('')
    // Schedule dialog (AGL-61): datetime-local string for the picked time.
    const [scheduleFor, setScheduleFor] = useState<string | null>(null)
    const [scheduleAt, setScheduleAt] = useState('')

    const parentType: ParentType = PARENT_TYPES[parent.kind]
    const scheduleUnavailableReason = parentType.scheduleUnavailableReason
    const parentCollection = parentType.collection
    const parentPath = ['hosts', hostId, parentCollection, parent.id] as const
    // No orderBy: Firestore drops docs missing the ordered field, and the
    // oldest version docs predate `createdAt`. Sort client-side instead.
    const { data: versionDocs } = useFirestoreCollection<any>(
      () => query(collection(firestore, ...parentPath, 'versions'), limit(100)),
      [firestore, hostId, parentCollection, parent.id],
      { idField: '$id' },
    )
    // Parent doc carries the pending publish schedule (AGL-61).
    const { data: parentDoc } = useFirestoreDoc<any>(
      () => doc(firestore, ...parentPath),
      [firestore, hostId, parentCollection, parent.id],
      { idField: '$id' },
    )
    const schedule =
      parentDoc?.publishSchedule?.status === 'pending'
        ? parentDoc.publishSchedule
        : undefined
    const versions = [...(versionDocs ?? [])].sort(
      (a, b) => (b.createdAt?.seconds ?? 0) - (a.createdAt?.seconds ?? 0),
    )
    // WHO made, saved and published each version, by the address the
    // site's activity log resolves for that uid (see `content-write-stamp`).
    const writerRows = useMemo(() => {
      const uids = new Set<string>()
      for (const version of versionDocs ?? []) {
        for (const uid of [
          version.createdBy,
          storedEditWriter(version).by,
          storedPublishWriter(version).by,
        ]) {
          if (typeof uid === 'string' && uid) uids.add(uid)
        }
      }
      return [...uids].map((uid) => ({ actorId: uid }))
    }, [versionDocs])
    const resolvedWriters = useResolvedActivityActors(hostId, writerRows)
    const writerName = useCallback(
      (writer: { by: string | null; via: string | null }) =>
        contentWriterLabel(writer, {
          selfUid: user?.uid,
          emailOf: (uid) =>
            resolvedWriters.find((row) => row.actorId === uid)?.actorEmailNow,
        }),
      [resolvedWriters, user?.uid],
    )

    const besignerUrl = useCallback(
      (targetVersionId: string) =>
        parentType.besignerUrl({
          orgSlug,
          host,
          id: parent.id,
          versionId: targetVersionId,
        }),
      [parentType, orgSlug, host, parent.id],
    )

    const handleOpenVersion = useCallback(
      (targetVersionId: string) => () => {
        setOpen(false)
        if (targetVersionId !== versionId) {
          void router.push(besignerUrl(targetVersionId))
        }
      },
      [router, besignerUrl, versionId],
    )

    const handlePublish = useCallback(
      (targetVersionId: string) => async () => {
        const dequeue = queueLoading()
        try {
          // A version carrying a form does not go live on a site that
          // switched Forms off (AGL-3029). The version is read only when the
          // site has — everywhere else this costs nothing.
          if (formsOnForSite === false) {
            const target = await getDoc(
              doc(firestore, ...parentPath, 'versions', targetVersionId),
            )
            if (refuseFormsOff(decodeStoredNodes(target.get('nodes')))) return
          }
          // Publish-time normalization (AGL-193): legacy {{name}} tokens in
          // the version being published rewrite to rename-safe id form, so
          // actively-maintained content converges without the AGL-188
          // script. Best-effort — a failure never blocks the publish.
          try {
            const versionRef = doc(
              firestore,
              ...parentPath,
              'versions',
              targetVersionId,
            )
            const versionSnapshot = await getDoc(versionRef)
            /*
              The VERSION decides whether the lookups are worth reading
              (AGL-703).

              This block used to fetch every variable and every function on
              the site — two `limit(1000)` gets — and only then look at
              whether the version being published contained a token to
              rewrite. Almost none do: AGL-188 migrated the corpus and the
              picker has written id-form tokens ever since, so the common
              publish paid up to 2000 document reads to discover there was
              nothing to do.

              Read the one document that answers it first, and the two flags
              come back separately because the two rewrites are separate — a
              legacy `{{name}}` resolves against VARIABLES and a `{{fn:…}}`
              against FUNCTIONS, so a page holding only one kind reads only
              one collection. A page whose tokens are all `{{var:id}}` — what
              anything authored through the picker looks like — reads neither.
            */
            const needs = storedBindingTokenNeeds(versionSnapshot.get('nodes'))
            const [variableDocs, functionDocs] = await Promise.all([
              needs.variables
                ? getDocs(
                    query(
                      collection(firestore, 'hosts', hostId, 'variables'),
                      limit(1000),
                    ),
                  )
                : null,
              needs.functions
                ? getDocs(
                    query(
                      collection(firestore, 'hosts', hostId, 'functions'),
                      limit(1000),
                    ),
                  )
                : null,
            ])
            const toLookup = (
              docs: Awaited<ReturnType<typeof getDocs>> | null,
            ) => {
              const lookup: Record<string, { name?: string; $id?: string }> =
                {}
              for (const snapshot of docs?.docs ?? []) {
                const name = snapshot.get('name')
                if (!name || snapshot.get('deletedAt')) continue
                lookup[String(name)] = { name, $id: snapshot.id }
                lookup[snapshot.id] = { name, $id: snapshot.id }
              }
              return lookup
            }
            // Through the storage-form-aware rewrite (AGL-1397). A
            // besigner-saved version's `nodes` is a `Bytes`, and handing the
            // wrapper straight to `rewriteBindingTokensDeep` did not skip the
            // rewrite — it walked INTO the wrapper, found the page's text
            // sitting in the msgpack payload as a latin-1 string, rewrote a
            // token there, and wrote the mangled wrapper back as the nodes.
            const rewrite = rewriteStoredBindingTokens(
              versionSnapshot.get('nodes'),
              toLookup(variableDocs),
              toLookup(functionDocs),
            )
            if (rewrite?.changed) {
              await updateContentDoc(versionRef, { nodes: rewrite.value })
            }
          } catch (error) {
            console.warn('Publish-time token normalization skipped', error)
          }
          /*
            A COMPONENT'S PUBLISH IS A DEFINITION WRITE (AGL-2878).

            Screens and layouts are rendered through the pointer, so moving it
            is the publish. A component is not: `getComponents` reads the
            parent's own `nodes`, `rootId` and `props` and never opens a
            version, so a pointer move alone changes the Published chip and
            revalidates every dependent page onto exactly what it already
            serves — a rollback through this row would change nothing a
            visitor can see.

            Read after the normalization above, which may have rewritten the
            version's tokens, and resolved exactly as the besigner's Save &
            publish resolves the canvas.
          */
          let definitionFields: Record<string, unknown> = {}
          if (parent.kind === 'component') {
            const version = await getDoc(
              doc(firestore, ...parentPath, 'versions', targetVersionId),
            )
            const definition = resolveComponentDefinition({
              nodes: version.get('nodes'),
              rootId: version.get('rootId'),
              props: version.get('props'),
            })
            if (isComponentDefinitionRefusal(definition)) {
              enqueueSnackbar(definition.refusal, {
                variant: 'warning',
                allowDuplicate: true,
              })
              return
            }
            definitionFields = {
              // Compressed at rest (AGL-1151), as the besigner writes it.
              nodes: Bytes.fromUint8Array(
                encodeStoredNodes(definition.nodes)!,
              ),
              ...(definition.rootId ? { rootId: definition.rootId } : {}),
              props: definition.props,
            }
          }
          await updateContentDoc(doc(firestore, ...parentPath), {
            ...definitionFields,
            versionId: targetVersionId,
            updatedAt: Timestamp.now(),
          })
          await recordClientPublish({
            parent: doc(firestore, ...parentPath),
            version: doc(firestore, ...parentPath, 'versions', targetVersionId),
          })
          enqueueSnackbar(`Version ${targetVersionId} published`, {
            variant: 'success',
            persist: false,
          })
          // AGL-1150: this panel is where publishing usually happens, and it
          // dropped no cache at all until now — for screens or layouts. Fired
          // AFTER the snackbar and deliberately not awaited: the publish has
          // already succeeded, and the 60s window is still the backstop.
          //
          // `component` now included too (AGL-1161). Its dependents are a
          // node-tree scan rather than a pointer lookup, so the route reads
          // more and takes longer — which is exactly why this is not awaited.
          // Nobody is watching one URL after a component publish the way they
          // are after a screen publish.
          if (
            parent.kind === 'screen' ||
            parent.kind === 'layout' ||
            parent.kind === 'component'
          ) {
            void revalidateLivePages({
              user,
              hostId,
              ...(parent.kind === 'screen'
                ? { screenId: parent.id }
                : parent.kind === 'layout'
                  ? { layoutId: parent.id }
                  : { componentId: parent.id }),
            }).then((result) => {
              // Say so when the drop did not cover the whole site (AGL-1239).
              // The cap and the scan limit were only ever reported to a server
              // log, so the person publishing a site-wide component saw an
              // unqualified success and pages that did not change.
              const shortfall = describeRevalidateShortfall(result)
              if (shortfall) {
                enqueueSnackbar(shortfall, {
                  variant: 'warning',
                  persist: false,
                })
              }
            })
          }
        } catch (error) {
          console.error(error)
          enqueueSnackbar('An error has occurred', {
            variant: 'error',
            allowDuplicate: true,
          })
        } finally {
          dequeue()
        }
      },
      [
        firestore,
        hostId,
        parentPath,
        queueLoading,
        enqueueSnackbar,
        user,
        parent.kind,
        parent.id,
        formsOnForSite,
        refuseFormsOff,
      ],
    )

    const handleCreateVersion = useCallback(() => {
      // UX only. /api/hosts/versions re-checks `versioning` server-side and is
      // the actual gate (AGL-1369) — this just names the wall before the user
      // types a version name for a create that would be refused.
      //
      // Naming a wall that may not be there is the AGL-1380 shape: `org` is
      // undefined in flight and on a failed read, where `hasEntitlement`
      // answers NO. Say nothing about the plan until the plan is known.
      if (!orgReady) {
        return enqueueSnackbar('Checking your plan — try again in a moment', {
          variant: 'info',
          persist: false,
        })
      }
      if (versioning.locked) {
        return enqueueSnackbar(`${versioningReason} See Billing to upgrade.`, {
          variant: 'warning',
          persist: false,
        })
      }
      // Snapshot the SAVED doc, so unsaved canvas edits are never silently
      // captured (or lost) — require a save first.
      if (!canvas.isInitialSame) {
        return enqueueSnackbar('Save the canvas before creating a version', {
          variant: 'warning',
          persist: false,
        })
      }
      const currentName =
        (versionDocs ?? []).find((version: any) => version.$id === versionId)
          ?.displayName ?? versionId
      setNameValue(`Copy of ${currentName}`)
      setNameDialog({ mode: 'create' })
    }, [
      orgReady,
      versioning.locked,
      versioningReason,
      enqueueSnackbar,
      versionDocs,
      versionId,
    ])

    // The File menu's "New version" runs this exact handler (AGL-1218) —
    // gate, unsaved-canvas refusal, name dialog and all.
    useImperativeHandle(
      actionsRef,
      () => ({ createVersion: handleCreateVersion }),
      [handleCreateVersion],
    )

    const handleRename = useCallback(
      (targetId: string, currentName: string) => () => {
        setNameValue(currentName)
        setNameDialog({ mode: 'rename', targetId })
      },
      [],
    )

    const handleNameConfirm = useCallback(async () => {
      const dialog = nameDialog
      if (!dialog || !nameValue.trim()) return
      const dequeue = queueLoading()
      try {
        const timestamp = Timestamp.now()
        if (dialog.mode === 'rename') {
          await updateContentDoc(
            doc(firestore, ...parentPath, 'versions', dialog.targetId),
            { displayName: nameValue.trim(), updatedAt: timestamp },
          )
          setNameDialog(null)
          return void enqueueSnackbar('Version renamed', {
            variant: 'success',
            persist: false,
          })
        }
        // The snapshot rides /api/hosts/versions (AGL-1369). The rules deny
        // client `create` under a screen/layout/component's `versions`, so
        // this is the only path — and the route, not the check above, is what
        // actually enforces `versioning`: it counts the versions already
        // stored and requires the entitlement to retain more than one. The
        // copy is made server-side from `sourceVersionId`, so the node map is
        // never round-tripped through the browser to get here.
        const { id: newVersionId } = await createHostVersion({
          hostId,
          kind: parent.kind,
          parentId: parent.id,
          sourceVersionId: versionId,
          data: { displayName: nameValue.trim() },
        })
        enqueueSnackbar(`Version "${nameValue.trim()}" created`, {
          variant: 'success',
          persist: false,
        })
        setNameDialog(null)
        setOpen(false)
        void router.push(besignerUrl(newVersionId))
      } catch (error: any) {
        console.error(error)
        // The route's message is the useful one — it names the plan wall.
        enqueueSnackbar(error?.message ?? 'An error has occurred', {
          variant: 'error',
          allowDuplicate: true,
        })
      } finally {
        dequeue()
      }
    }, [
      nameDialog,
      nameValue,
      firestore,
      parentPath,
      versionId,
      queueLoading,
      enqueueSnackbar,
      router,
      besignerUrl,
      createHostVersion,
      hostId,
      parent.kind,
      parent.id,
    ])

    const handleDelete = useCallback(
      (targetId: string, name: string) => async () => {
        const confirmed = await confirm({
          title: 'Delete this version?',
          description:
            `"${name}" will be permanently deleted. ` +
            'This cannot be undone.',
          confirmationText: 'Delete',
          confirmationButtonProps: { color: 'error' },
        })
          .then(() => true)
          .catch(() => false)
        if (!confirmed) return
        const dequeue = queueLoading()
        try {
          await deleteDoc(doc(firestore, ...parentPath, 'versions', targetId))
          // Clear a pending schedule that pointed at the deleted version.
          if (schedule?.versionId === targetId) {
            await updateContentDoc(doc(firestore, ...parentPath), {
              publishSchedule: deleteField(),
              updatedAt: Timestamp.now(),
            })
          }
          enqueueSnackbar('Version deleted', {
            variant: 'success',
            persist: false,
          })
        } catch (error) {
          console.error(error)
          enqueueSnackbar('An error has occurred', {
            variant: 'error',
            allowDuplicate: true,
          })
        } finally {
          dequeue()
        }
      },
      [confirm, firestore, parentPath, schedule, queueLoading, enqueueSnackbar],
    )

    const handleScheduleOpen = useCallback(
      (targetId: string) => () => {
        // The button is disabled with this reason; the handler agrees with it.
        if (scheduleUnavailableReason) {
          return void enqueueSnackbar(scheduleUnavailableReason, {
            variant: 'info',
            persist: false,
          })
        }
        // Same as `handleCreateVersion` above (AGL-1380).
        if (!orgReady) {
          return void enqueueSnackbar(
            'Checking your plan — try again in a moment',
            { variant: 'info', persist: false },
          )
        }
        if (scheduling.locked) {
          return void enqueueSnackbar(`${schedulingReason} See Billing to upgrade.`, {
            variant: 'warning',
            persist: false,
          })
        }
        // Default one hour out, in the datetime-local format (local time).
        const initial = new Date(Date.now() + 60 * 60 * 1000)
        initial.setSeconds(0, 0)
        const pad = (value: number) => String(value).padStart(2, '0')
        setScheduleAt(
          `${initial.getFullYear()}-${pad(initial.getMonth() + 1)}-` +
            `${pad(initial.getDate())}T${pad(initial.getHours())}:` +
            `${pad(initial.getMinutes())}`,
        )
        setScheduleFor(targetId)
      },
      [
        orgReady,
        scheduling.locked,
        schedulingReason,
        enqueueSnackbar,
        scheduleUnavailableReason,
      ],
    )

    const handleScheduleConfirm = useCallback(async () => {
      if (!scheduleFor || !scheduleAt) return
      const publishAt = new Date(scheduleAt)
      if (Number.isNaN(publishAt.getTime()) || publishAt <= new Date()) {
        return void enqueueSnackbar('Pick a future date and time', {
          variant: 'warning',
          persist: false,
        })
      }
      const dequeue = queueLoading()
      try {
        await updateContentDoc(doc(firestore, ...parentPath), {
          publishSchedule: {
            versionId: scheduleFor,
            publishAt: Timestamp.fromDate(publishAt),
            status: 'pending',
            createdAt: Timestamp.now(),
            // Who scheduled it: the publish the platform applies later names them.
            createdBy: signedInUid(firestore),
          },
          updatedAt: Timestamp.now(),
        })
        enqueueSnackbar(
          `Scheduled to publish ${publishAt.toLocaleString()}`,
          { variant: 'success', persist: false },
        )
        setScheduleFor(null)
      } catch (error) {
        console.error(error)
        enqueueSnackbar('An error has occurred', {
          variant: 'error',
          allowDuplicate: true,
        })
      } finally {
        dequeue()
      }
    }, [
      scheduleFor,
      scheduleAt,
      firestore,
      parentPath,
      queueLoading,
      enqueueSnackbar,
    ])

    const handleScheduleCancel = useCallback(async () => {
      const dequeue = queueLoading()
      try {
        await updateContentDoc(doc(firestore, ...parentPath), {
          publishSchedule: deleteField(),
          updatedAt: Timestamp.now(),
        })
        enqueueSnackbar('Scheduled publication canceled', {
          variant: 'success',
          persist: false,
        })
      } catch (error) {
        console.error(error)
        enqueueSnackbar('An error has occurred', {
          variant: 'error',
          allowDuplicate: true,
        })
      } finally {
        dequeue()
      }
    }, [firestore, parentPath, queueLoading, enqueueSnackbar])

    const current = (versions ?? []).find(
      (version: any) => version.$id === versionId,
    )
    const label = current?.displayName ?? versionId

    return (
      <>
        <Button
          id="besigner-version-menu"
          size="small"
          color="inherit"
          onClick={() => setOpen(true)}
          aria-label={`Versions: ${label}`}
          title={label}
          startIcon={<MdiIcon path={mdiHistory.path} />}
          endIcon={<MdiIcon path={ICON_VARIANT_MENU_DOWN.path} />}
          sx={{
            maxWidth: 220,
            // On a phone the clock alone stands for the version, and the page
            // name beside it gets the room the id took.
            minWidth: 0,
            flexShrink: 0,
            '& .MuiButton-startIcon': {
              display: { xs: 'inherit', sm: 'none' },
              mr: 0,
            },
            // A version id is a CASE-SENSITIVE Firestore document id whose
            // alphabet contains both `I` and `l`, and this label falls back
            // to the raw id whenever a version has no display name. MUI's
            // button default painted `IpFQ51Z2y3` as `IPFQ51Z2Y3`, so an id
            // read off this chip and typed into a besigner URL came back as
            // `lpFQ51Z2y3` — a version that does not exist, which the editor
            // reports as a bare "Not found" over the canvas of a published
            // legal screen. Never transform an identifier.
            textTransform: 'none',
            '& .MuiButton-endIcon': { marginLeft: 0 },
          }}
        >
          <Typography
            variant="body2"
            component="span"
            noWrap
            sx={{ display: { xs: 'none', sm: 'block' } }}
          >
            {label}
          </Typography>
        </Button>
        <Dialog open={open} onClose={() => setOpen(false)} maxWidth="md" fullWidth>
          <DialogTitle
            sx={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
            }}
          >
            <Box
              component="span"
              sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5 }}
            >
              {/* Where the element picker keeps its close: on a phone the
                  dialog fills the screen and the Close action is a scroll
                  away, below every version. */}
              <IconButton
                edge="start"
                color="inherit"
                onClick={() => setOpen(false)}
                aria-label="close"
              >
                <MdiIcon path={ICON_VARIANT_CLOSE.path} />
              </IconButton>
              {'Versions'}
              <HelpTip
                {...docsHelp('versionsAndPublishing', {
                  anchor: '#the-versions-dialog',
                  excerpt:
                    'Save named versions of a page, open any of them, and publish one to roll back or schedule it to go live at a set time.',
                })}
                sx={{ fontSize: '0.7em' }}
              />
            </Box>
            <BlockedControl blocked={versioning.locked} reason={versioningReason}>
              <Button
                variant="outlined"
                color="primary"
                size="small"
                onClick={handleCreateVersion}
              >
                {'New version'}
              </Button>
            </BlockedControl>
          </DialogTitle>
          <DialogContent>
            {versioning.locked ? (
              <PlanUpsellNotice
                planLabel={versioning.planLabel}
                upgradeHref={versioning.upgradeHref}
                sx={{ mb: 2 }}
              >
                {'Save named versions of this page, reopen any of them, and ' +
                  'roll back by publishing an earlier one.'}
              </PlanUpsellNotice>
            ) : null}
            {scheduling.locked && !scheduleUnavailableReason ? (
              <PlanUpsellNotice
                planLabel={scheduling.planLabel}
                upgradeHref={scheduling.upgradeHref}
                sx={{ mb: 2 }}
              >
                {'Schedule a version to go live at a set date and time.'}
              </PlanUpsellNotice>
            ) : null}
            <ScrollTable size="small">
              <TableHead>
                <TableRow>
                  <TableCell>{'Version'}</TableCell>
                  <TableCell>{'Created'}</TableCell>
                  <TableCell>{'Updated'}</TableCell>
                  <TableCell>{'Last published'}</TableCell>
                  <TableCell align="right">{'Actions'}</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {(versions ?? []).map((version: any) => {
                  const isCurrent = version.$id === versionId
                  const isPublished = version.$id === publishedVersionId
                  return (
                    <TableRow key={version.$id} selected={isCurrent} hover>
                      <TableCell>
                        <Stack
                          direction="row"
                          spacing={1}
                          sx={{ alignItems: 'center' }}
                        >
                          <Typography variant="body2" component="span">
                            {version.displayName ?? version.$id}
                          </Typography>
                          {version.displayName ? (
                            <Typography
                              variant="caption"
                              color="text.secondary"
                              component="span"
                            >
                              {version.$id}
                            </Typography>
                          ) : null}
                          {isPublished ? (
                            <Chip
                              label="Published"
                              color="success"
                              size="small"
                            />
                          ) : null}
                          {isCurrent ? (
                            <Chip label="Open" size="small" variant="outlined" />
                          ) : null}
                          {schedule?.versionId === version.$id ? (
                            <Chip
                              label={`Publishes ${
                                schedule.publishAt
                                  ?.toDate?.()
                                  .toLocaleString() ?? ''
                              }`}
                              color="info"
                              size="small"
                              variant="outlined"
                              onDelete={handleScheduleCancel}
                            />
                          ) : null}
                        </Stack>
                      </TableCell>
                      <TableCell>
                        <VersionStamp
                          at={version.createdAt}
                          by={writerName({
                            by: typeof version.createdBy === 'string' ? version.createdBy : null,
                            via: null,
                          })}
                        />
                      </TableCell>
                      <TableCell>
                        <VersionStamp
                          at={version.updatedAt}
                          by={writerName(storedEditWriter(version))}
                        />
                      </TableCell>
                      <TableCell>
                        <VersionStamp
                          at={version.publishedAt}
                          by={writerName(storedPublishWriter(version))}
                        />
                      </TableCell>
                      <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                        <Button
                          size="small"
                          disabled={isCurrent}
                          onClick={handleOpenVersion(version.$id)}
                        >
                          {'Open'}
                        </Button>
                        <Button
                          size="small"
                          color="primary"
                          disabled={isPublished}
                          onClick={handlePublish(version.$id)}
                        >
                          {'Publish'}
                        </Button>
                        <Tooltip
                          title={
                            scheduleUnavailableReason ??
                            (scheduling.locked ? schedulingReason : undefined) ??
                            (isPublished
                              ? 'This version is already live — create a new version to schedule it'
                              : 'Publish this version automatically at a date/time')
                          }
                        >
                          <span>
                            <Button
                              size="small"
                              color="primary"
                              disabled={
                                isPublished ||
                                Boolean(scheduleUnavailableReason) ||
                                scheduling.locked
                              }
                              onClick={handleScheduleOpen(version.$id)}
                              aria-label="schedule publish"
                              startIcon={
                                <MdiIcon
                                  fontSize="inherit"
                                  path={ICON_VARIANT_DATE_TIME.path}
                                />
                              }
                            >
                              {'Schedule'}
                            </Button>
                          </span>
                        </Tooltip>
                        <Tooltip title="Rename">
                          <IconButton
                            size="small"
                            onClick={handleRename(
                              version.$id,
                              version.displayName ?? version.$id,
                            )}
                            aria-label="rename version"
                          >
                            <MdiIcon
                              fontSize="inherit"
                              path={ICON_VARIANT_MODIFY_EDIT.path}
                            />
                          </IconButton>
                        </Tooltip>
                        <Tooltip
                          title={
                            isPublished
                              ? 'The published version cannot be deleted'
                              : isCurrent
                                ? 'Close this version before deleting it'
                                : 'Delete'
                          }
                        >
                          <span>
                            <IconButton
                              size="small"
                              color="error"
                              disabled={isPublished || isCurrent}
                              onClick={handleDelete(
                                version.$id,
                                version.displayName ?? version.$id,
                              )}
                              aria-label="delete version"
                            >
                              <MdiIcon
                                fontSize="inherit"
                                path={ICON_VARIANT_MODIFY_DELETE.path}
                              />
                            </IconButton>
                          </span>
                        </Tooltip>
                      </TableCell>
                    </TableRow>
                  )
                })}
              </TableBody>
            </ScrollTable>
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setOpen(false)}>{'Close'}</Button>
          </DialogActions>
        </Dialog>
        <Dialog
          open={Boolean(nameDialog)}
          onClose={() => setNameDialog(null)}
          maxWidth="xs"
          fullWidth
        >
          <DialogTitle>
            {nameDialog?.mode === 'rename' ? 'Rename version' : 'New version'}
          </DialogTitle>
          <DialogContent>
            <TextField
              label="Version name"
              value={nameValue}
              onChange={(event) => setNameValue(event.target.value)}
              size="small"
              fullWidth
              autoFocus
              sx={{ mt: 1 }}
            />
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setNameDialog(null)}>{'Cancel'}</Button>
            <Button
              variant="contained"
              color="primary"
              disabled={!nameValue.trim()}
              onClick={handleNameConfirm}
            >
              {nameDialog?.mode === 'rename' ? 'Rename' : 'Create version'}
            </Button>
          </DialogActions>
        </Dialog>
        <Dialog
          open={Boolean(scheduleFor)}
          onClose={() => setScheduleFor(null)}
          maxWidth="xs"
          fullWidth
        >
          <DialogTitle>{'Schedule publication'}</DialogTitle>
          <DialogContent>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
              {'The selected version becomes the published version at the ' +
                'chosen time (applied on the next site refresh after it ' +
                'passes). Only one pending schedule exists per document.'}
            </Typography>
            <TextField
              label="Publish at"
              type="datetime-local"
              value={scheduleAt}
              onChange={(event) => setScheduleAt(event.target.value)}
              size="small"
              fullWidth
              slotProps={{ inputLabel: { shrink: true } }}
            />
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setScheduleFor(null)}>{'Cancel'}</Button>
            <Button
              variant="contained"
              color="primary"
              disabled={!scheduleAt}
              onClick={handleScheduleConfirm}
            >
              {'Schedule'}
            </Button>
          </DialogActions>
        </Dialog>
      </>
    )
  },
)

export default BesignerVersionsComponent
