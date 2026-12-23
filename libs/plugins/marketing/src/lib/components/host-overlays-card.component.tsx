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
import {
  type AglynOrgBilling,
  checkEntitlement,
  createResourceUid,
  pluginDocsHelp,
} from '@aglyn/aglyn'
import {
  compareOverlayPrecedence,
  OVERLAY_COPY_LIMITS,
  OVERLAY_LIST_CEILING,
  OVERLAY_POPUP_TRIGGERS,
  overlayCopyFromProposal,
  overlayDraftFromProposal,
  overlayStatus,
  type HostOverlay,
  type OverlayCopyProposal,
} from '../model'
import { mdiChevronDown, mdiChevronUp } from '@aglyn/shared-data-mdi'
import {
  CardDisplay,
  MdiIcon,
  useConfirmationContext,
} from '@aglyn/shared-ui-jsx'
import { ScrollTable } from '@aglyn/shared-ui-jsx/components/scroll-table.component'
import { useSnackbar } from '@aglyn/shared-ui-snackstack'
import { Timestamp } from '@aglyn/shared-util-timestamp'
import {
  Alert,
  Button,
  Chip,
  IconButton,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  MenuItem,
  Stack,
  Switch,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material'
import { collection, doc, limit, orderBy, query } from 'firebase/firestore'
import {
  useFirestore,
  useFirestoreCollection,
  useHostActivityLogger,
  writeGuardedBySeed,
  useUser,
} from '@aglyn/tenant-feature-instance'
import {
  heldSaveLabel,
  isSeedChecking,
  seedCheckingText,
  useHeldSave,
} from '@aglyn/tenant-feature-instance/hooks/use-seed-edits'
import { useSeedDraft } from '@aglyn/tenant-feature-instance/hooks/use-seed-draft'
import { writeSiteWideChange } from '@aglyn/tenant-feature-instance/hooks/helpers/site-wide-change'
import {
  overlayDisplayName,
  overlayEngagementLabel,
  overlayPagesLabel,
  overlayWindowLabel,
} from './overlay-labels'
import {
  OVERLAY_COPY_HELPER_TEXT,
  shownAsTypedHelperText,
  useOverlayCopyEditor,
} from './use-overlay-copy-editor'
import {
  HostOverlaysZone,
  OverlayEditorZone,
  type MarketingOverlayDraftResult,
} from './overlay-zones'

export interface HostOverlaysCardProps {
  hostId: string
  /** Resolved entitlement source (AGL-395). */
  org?: Partial<AglynOrgBilling>
}

type OverlayDraft = HostOverlay & { $id?: string }

/**
 * How many overlays the card reads.
 *
 * A ceiling rather than a page size — see the query, which explains why this
 * one list is deliberately not paginated. Generous on purpose: a site runs a
 * handful of banners and popups, and the number exists to bound a pathological
 * collection rather than to bound a normal one.
 */
const CEILING = OVERLAY_LIST_CEILING

const EMPTY_BAR: OverlayDraft = {
  kind: 'bar',
  enabled: true,
  bar: { dismissible: true },
}
const EMPTY_POPUP: OverlayDraft = {
  kind: 'popup',
  enabled: true,
  popup: { trigger: 'delay', triggerValue: 3, frequencyDays: 7 },
}

function toDatetimeLocal(ms?: number): string {
  if (!ms) return ''
  const date = new Date(ms)
  const pad = (value: number) => String(value).padStart(2, '0')
  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-` +
    `${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
  )
}

function fromDatetimeLocal(value: string): number | undefined {
  if (!value) return undefined
  const ms = new Date(value).getTime()
  return Number.isFinite(ms) ? ms : undefined
}

function parsePatterns(value: string): string[] {
  return value
    .split(',')
    .map((pattern) => pattern.trim())
    .filter(Boolean)
}

/**
 * Marketing hub overlays manager (AGL-251): multiple announcement bars
 * and popups at `hosts/{hostId}/overlays`, each with a schedule window
 * and page targeting; the tenant render shows the first active match per
 * kind (overlay docs win over the legacy single bar/popup fields). A bar's
 * text and a popup's headline and body are edited through
 * `useOverlayCopyEditor`, like the single bar and popup cards (AGL-2885).
 */
export function HostOverlaysCard(props: HostOverlaysCardProps) {
  const { hostId } = props
  const firestore = useFirestore()
  const { data: user } = useUser()
  const { org } = props
  const { enqueueSnackbar } = useSnackbar()
  const { confirm } = useConfirmationContext()
  const logActivity = useHostActivityLogger(hostId)
  const entitled = checkEntitlement(org, 'marketingOverlays')

  const {
    data: overlayDocs,
    status: overlaysStatus,
    /**
     * The overlay rows the editor is seeded from are unconfirmed by the
     * server (AGL-1358). Editing one spreads the whole stored row into
     * `editor` and writes it back with NO options argument at all — a full
     * document replace — so a cached seed reverts every field nobody
     * touched. Including `stats`, the lifetime impression/click/dismissal
     * counters the org beacon increments: a save here would roll live
     * engagement numbers back to whenever the snapshot was taken.
     */
    fromCache: overlaysFromCache,
    listen: overlaysListen,
  } = useFirestoreCollection<any>(
    () =>
      query(
        collection(firestore, 'hosts', hostId, 'overlays'),
        /*
         * ORDERED AND CEILINGED, deliberately not paged (AGL-2501).
         *
         * ## Why the read is ordered
         *
         * `limit(50)` alone is answered in DOCUMENT-ID order over ids from
         * `createResourceUid()`, so the window was a pseudo-random fifty that
         * the client sort below arranged into a believable precedence list.
         * `name` is the one field every overlay carries: `handleSave` writes
         * `name: (…).trim() || null` on every save, and it is the only writer
         * that CREATES one — the analytics beacon uses `update()` precisely so
         * a stale page cannot mint a stats-only stray, and `overlays` is not
         * in `IMPORTABLE_FIELDS`, so no restore path makes one either. A null
         * name still matches an `orderBy`; an ABSENT field would not.
         *
         * ## Why this list is not paged
         *
         * The row order IS the feature: the first enabled overlay of each kind
         * is the one a visitor sees (AGL-270), and the arrows reorder by
         * swapping `order` with the ADJACENT row. A page boundary separates a
         * row from the neighbor it would swap with, so the eleventh overlay
         * could never be moved into tenth place — the same reason the console's
         * screen tree and starter bundles are ceilinged rather than paged.
         *
         * `orderBy('order')` is not an option either, and that is what makes
         * the precedence sort a client-side one: `EMPTY_BAR` and `EMPTY_POPUP`
         * carry no `order`, and only `handleMove` ever writes one, so ordering
         * the query on it would hide every overlay nobody has reordered rather
         * than mis-sorting it. The client sort holds the WHOLE window, which is
         * what makes sorting it here honest.
         */
        orderBy('name'),
        // One past the ceiling, so "there are more overlays than these" is a
        // fact rather than a guess from `length === 50`.
        limit(CEILING + 1),
      ),
    [firestore, hostId],
    { idField: '$id' },
  )
  const truncated = (overlayDocs?.length ?? 0) > CEILING
  const overlays: OverlayDraft[] = [...(overlayDocs ?? [])]
    .slice(0, CEILING)
    .sort(compareOverlayPrecedence)

  /*
   * The editor's draft, kept as EDITS over the overlay as the list has it
   * now (AGL-4047): opened from the cache's row, the server's copy replaces
   * it under every field nobody touched (`stats` among them), and Save is
   * held until it has.
   */
  const [editor, setEditor] = useSeedDraft<OverlayDraft>((opened) =>
    opened.$id ? overlays.find((overlay) => overlay.$id === opened.$id) : undefined,
  )
  const editorChecking =
    Boolean(editor?.$id) &&
    isSeedChecking({
      fromCache: overlaysFromCache,
      unreadable: overlaysStatus === 'error',
    })
  // The editor's copy is held in its stored form; the fields show it as typed.
  const copy = useOverlayCopyEditor({
    hostId,
    usesTokens:
      entitled &&
      [editor?.bar?.text, editor?.popup?.headline, editor?.popup?.body].some(
        (text) => text?.includes('{{'),
      ),
  })
  const barTextShownAsTyped = copy.shownAsTyped(editor?.bar?.text)
  const headlineShownAsTyped = copy.shownAsTyped(editor?.popup?.headline)
  const bodyShownAsTyped = copy.shownAsTyped(editor?.popup?.body)
  const patch = (partial: Partial<OverlayDraft>) =>
    setEditor((previous) => (previous ? { ...previous, ...partial } : previous))
  const patchBar = (partial: Partial<NonNullable<OverlayDraft['bar']>>) =>
    setEditor((previous) =>
      previous
        ? { ...previous, bar: { ...(previous.bar ?? {}), ...partial } }
        : previous,
    )
  const patchPopup = (partial: Partial<NonNullable<OverlayDraft['popup']>>) =>
    setEditor((previous) =>
      previous
        ? { ...previous, popup: { ...(previous.popup ?? {}), ...partial } }
        : previous,
    )

  const handleSave = async () => {
    if (!editor) return
    if (editor.kind === 'bar' && !editor.bar?.text?.trim()) {
      return void enqueueSnackbar('Enter the bar text', {
        variant: 'warning',
        persist: false,
      })
    }
    if (editor.kind === 'popup' && !editor.popup?.body?.trim()) {
      return void enqueueSnackbar('Enter the popup body', {
        variant: 'warning',
        persist: false,
      })
    }
    const id = editor.$id ?? createResourceUid()
    const {
      $id: _ignored,
      createdAt: _createdAt,
      updatedAt: _updatedAt,
      ...payload
    } = editor as OverlayDraft & { createdAt?: unknown; updatedAt?: unknown }
    try {
      // JSON round-trip strips undefined values Firestore rejects. The copy
      // is stored again here, for a name typed before the variables arrived.
      const cleaned = JSON.parse(
        JSON.stringify({
          ...payload,
          ...(payload.bar
            ? { bar: { ...payload.bar, text: copy.stored(payload.bar.text) } }
            : {}),
          ...(payload.popup
            ? {
                popup: {
                  ...payload.popup,
                  headline: copy.stored(payload.popup.headline),
                  body: copy.stored(payload.popup.body),
                },
              }
            : {}),
          name: (editor.name ?? '').trim() || null,
        }),
      )
      /**
       * Refuse an EDIT whose seed the server never confirmed (AGL-1358).
       *
       * This write has no options argument, so it is a full document replace
       * of a payload copied wholesale off the listener — `merge` would not
       * have helped anyway, since every field is present. The activity log
       * is inside the guard too: a logged "Updated overlay" whose write never
       * happened is worse than neither, because the history then disagrees
       * with the overlay it claims to explain.
       *
       * Only the edit path. A NEW overlay starts from `EMPTY_BAR`/
       * `EMPTY_POPUP` at a fresh uid and can overwrite nothing, and the first
       * snapshot of any listener is `fromCache: true`, so guarding a create
       * would refuse a save that was never unsafe.
       *
       * The guard WRAPS the write: an early return is a shape you can keep
       * while losing the protection.
       */
      const verdict = await writeGuardedBySeed(
        {
          subject: 'overlay',
          unreadable: Boolean(editor.$id) && overlaysStatus === 'error',
          fromCache: Boolean(editor.$id) && overlaysFromCache,
          listen: overlaysListen,
        },
        async () => {
          await writeSiteWideChange({
            firestore,
            user,
            hostId,
            write: (batch) =>
              batch.set(doc(firestore, 'hosts', hostId, 'overlays', id), {
                ...cleaned,
                updatedAt: Timestamp.now(),
                ...(editor.$id ? {} : { createdAt: Timestamp.now() }),
              }),
          })
          logActivity(editor.$id ? 'Updated overlay' : 'Created overlay', {
            type: 'content',
            id,
            ...(editor.name ? { name: editor.name } : {}),
          })
        },
      )
      // A refusal keeps the editor open with everything that was typed.
      if (!verdict.ok) {
        return void enqueueSnackbar(verdict.message, {
          variant: 'warning',
          persist: false,
        })
      }
      enqueueSnackbar('Overlay saved', { variant: 'success', persist: false })
      setEditor(null)
    } catch (error) {
      console.error(error)
      enqueueSnackbar('An error has occurred', { variant: 'error' })
    }
  }

  /*
   * What a widget in the list's zone asks for (AGL-3603): a new overlay from
   * proposed copy, cut to the overlay's limits and written SWITCHED OFF —
   * through the same site-wide write a typed overlay takes — then opened in
   * the editor, where a person reads it, changes it and turns it on.
   */
  const createOverlayDraft = async (
    kind: HostOverlay['kind'],
    proposal: OverlayCopyProposal,
  ): Promise<MarketingOverlayDraftResult> => {
    const draft = overlayDraftFromProposal(kind, proposal)
    if (!draft) {
      return {
        ok: false,
        error:
          kind === 'bar'
            ? 'There was no bar text to save.'
            : 'There was no popup body to save.',
      }
    }
    const id = createResourceUid()
    // The list orders on `name`, which every overlay carries, null or not.
    const stored = { ...draft, name: draft.name ?? null }
    try {
      await writeSiteWideChange({
        firestore,
        user,
        hostId,
        write: (batch) =>
          batch.set(doc(firestore, 'hosts', hostId, 'overlays', id), {
            ...stored,
            createdAt: Timestamp.now(),
            updatedAt: Timestamp.now(),
          }),
      })
    } catch (error) {
      console.error(error)
      return { ok: false, error: 'The overlay could not be saved. Try again.' }
    }
    logActivity('Created overlay', {
      type: 'content',
      id,
      ...(draft.name ? { name: draft.name } : {}),
    })
    // Re-opened on the stored overlay, so it follows that row from here.
    setEditor(null)
    setEditor({ ...draft, $id: id })
    return { ok: true, id }
  }

  /*
   * What a widget in the editor's zone proposes (AGL-3603), put into the
   * editor's own fields unsaved. Copy is stored as the editor stores typed
   * copy, so a proposed variable name is kept the way a typed one is.
   */
  const proposeOverlayCopy = (proposal: OverlayCopyProposal) => {
    if (!editor) return
    const values = overlayCopyFromProposal(editor.kind, proposal)
    if (values.name) patch({ name: values.name })
    if (editor.kind === 'bar') {
      if (values.text) patchBar({ text: copy.stored(values.text) })
      return
    }
    patchPopup({
      ...(values.headline ? { headline: copy.stored(values.headline) } : {}),
      ...(values.body ? { body: copy.stored(values.body) } : {}),
      ...(values.ctaLabel ? { ctaLabel: values.ctaLabel } : {}),
      ...(values.trigger ? { trigger: values.trigger } : {}),
      ...(values.triggerValue !== undefined ? { triggerValue: values.triggerValue } : {}),
    })
  }

  const overlayRules = { limits: OVERLAY_COPY_LIMITS, triggers: OVERLAY_POPUP_TRIGGERS }

  const handleDelete = async (overlay: OverlayDraft) => {
    if (!overlay.$id) return
    const confirmed = await confirm({
      title: 'Delete overlay?',
      description: `"${overlay.name ?? overlay.$id}" stops showing immediately.`,
      confirmationText: 'Delete',
      confirmationButtonProps: { color: 'error' },
    })
      // Resolves with no value and rejects on cancel — gating on the
      // resolved value alone made this always return (AGL-950).
      .then(() => true)
      .catch(() => false)
    if (!confirmed) return
    await writeSiteWideChange({
      firestore,
      user,
      hostId,
      write: (batch) =>
        batch.delete(doc(firestore, 'hosts', hostId, 'overlays', overlay.$id)),
    })
    enqueueSnackbar('Overlay deleted', { variant: 'success', persist: false })
    logActivity('Deleted overlay', {
      type: 'content',
      id: overlay.$id,
      ...(overlay.name ? { name: overlay.name } : {}),
    })
  }

  // Ordering (AGL-270): the first active overlay per kind wins, so the
  // list order is meaningful — swap `order` with the neighbor.
  const handleMove = async (index: number, direction: -1 | 1) => {
    const neighbor = overlays[index + direction]
    const current = overlays[index]
    if (!neighbor?.$id || !current?.$id) return
    const currentOrder = current.order ?? index
    const neighborOrder = neighbor.order ?? index + direction
    // One batch, so the swap lands whole — and the order decides which
    // overlay a visitor sees, so it carries the site's cache drop.
    await writeSiteWideChange({
      firestore,
      user,
      hostId,
      write: (batch) => {
        batch.set(
          doc(firestore, 'hosts', hostId, 'overlays', current.$id as string),
          { order: neighborOrder === currentOrder ? neighborOrder + direction : neighborOrder },
          { merge: true },
        )
        batch.set(
          doc(firestore, 'hosts', hostId, 'overlays', neighbor.$id as string),
          { order: currentOrder },
          { merge: true },
        )
      },
    }).catch(console.error)
  }

  const handleToggle = async (overlay: OverlayDraft) => {
    if (!overlay.$id) return
    await writeSiteWideChange({
      firestore,
      user,
      hostId,
      write: (batch) =>
        batch.set(
          doc(firestore, 'hosts', hostId, 'overlays', overlay.$id),
          { enabled: overlay.enabled === false },
          { merge: true },
        ),
    })
  }

  const statusChip = (overlay: OverlayDraft) => {
    const status = overlayStatus(overlay, Date.now())
    if (status === 'off') return <Chip size="small" label="Off" />
    if (status === 'scheduled') {
      return <Chip size="small" color="info" label="Scheduled" />
    }
    return <Chip size="small" color="success" label="Live" />
  }

  // A press while Save is held is kept, and saves once confirmed (AGL-4047).
  const held = useHeldSave(handleSave, {
    checking: editorChecking,
    subject: 'overlay',
    onRefused: (message) => enqueueSnackbar(message, { variant: 'warning', persist: false }),
  })

  return (
    <CardDisplay
      header="Announcement bars & popups"
      help={pluginDocsHelp('marketingOverlays', {
        anchor: '#frequency',
        excerpt:
          'Every bar and popup on this site, with its schedule, page ' +
          'targeting, and how often a visitor sees it again.',
      })}
      contentGutterX
      contentGutterY
      contentBordered="all"
    >
      {!entitled ? (
        <Alert severity="info">
          {'Announcement bars and popups are included from the Starter ' +
            'plan — see Billing to upgrade.'}
        </Alert>
      ) : (
        <Stack spacing={2}>
          <Typography variant="body2" color="text.secondary">
            {'Configure as many bars and popups as you need, each with its ' +
              'own schedule and page targeting. When several match a page, ' +
              'the first per kind shows.'}
          </Typography>
          <Stack direction="row" spacing={1}>
            <Button
              size="small"
              color="primary"
              variant="contained"
              onClick={() => setEditor({ ...EMPTY_BAR })}
            >
              {'New bar'}
            </Button>
            <Button
              size="small"
              color="primary"
              variant="contained"
              onClick={() => setEditor({ ...EMPTY_POPUP })}
            >
              {'New popup'}
            </Button>
            {/*
              Other ways to start an overlay, from plugins (AGL-3603): the
              `hostOverlays` zone this plugin declares, drawn through the
              shell's own gated slot.
            */}
            <HostOverlaysZone
              hostId={hostId}
              createOverlayDraft={createOverlayDraft}
              {...overlayRules}
            />
          </Stack>
          {truncated ? (
            <Alert severity="info">
              {`Showing ${CEILING} overlays, ordered by name. This site has ` +
                'more than that — delete the ones you have finished with, or ' +
                'the ones below the ceiling cannot be reordered against them.'}
            </Alert>
          ) : null}
          {overlays.length === 0 ? (
            <Stack spacing={1} sx={{ alignItems: 'flex-start' }}>
              <Typography variant="body2" color="text.secondary">
                {'No overlays yet — the single announcement bar and popup ' +
                  'below keep working as your default surfaces.'}
              </Typography>
              {/* Other ways to start an overlay, the row's zone again. */}
              <HostOverlaysZone
                hostId={hostId}
                createOverlayDraft={createOverlayDraft}
                {...overlayRules}
              />
            </Stack>
          ) : (
            <ScrollTable size="small">
              <TableHead>
                <TableRow>
                  <TableCell>{'Name'}</TableCell>
                  <TableCell>{'Kind'}</TableCell>
                  <TableCell>{'Status'}</TableCell>
                  <TableCell>{'Window'}</TableCell>
                  <TableCell>{'Pages'}</TableCell>
                  <TableCell>{'Engagement'}</TableCell>
                  <TableCell align="right">{'Actions'}</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {overlays.map((overlay) => (
                  <TableRow key={overlay.$id}>
                    <TableCell>
                      <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
                        <span>{overlayDisplayName(overlay)}</span>
                        {/* A new site's sample (AGL-4285). */}
                        {isSampleRecord(overlay as { sample?: unknown }) ? (
                          <Tooltip title={SAMPLE_DATA_NOTE}>
                            <Chip label="Sample" size="small" color="info" variant="outlined" sx={{ flexShrink: 0 }} />
                          </Tooltip>
                        ) : null}
                      </Stack>
                    </TableCell>
                    <TableCell>
                      {overlay.kind === 'bar' ? 'Bar' : 'Popup'}
                    </TableCell>
                    <TableCell>{statusChip(overlay)}</TableCell>
                    <TableCell>{overlayWindowLabel(overlay)}</TableCell>
                    <TableCell>{overlayPagesLabel(overlay)}</TableCell>
                    <TableCell>
                      {/* Engagement (AGL-271): lifetime counters the org beacon increments. */}
                      <Typography variant="caption" color="text.secondary">
                        {overlayEngagementLabel(overlay.stats)}
                      </Typography>
                    </TableCell>
                    <TableCell align="right">
                      <IconButton
                        size="small"
                        aria-label="move up"
                        disabled={overlays.indexOf(overlay) === 0}
                        onClick={() =>
                          void handleMove(overlays.indexOf(overlay), -1)
                        }
                      >
                        <MdiIcon path={mdiChevronUp.path} sx={{ fontSize: '1rem' }} />
                      </IconButton>
                      <IconButton
                        size="small"
                        aria-label="move down"
                        disabled={
                          overlays.indexOf(overlay) === overlays.length - 1
                        }
                        onClick={() =>
                          void handleMove(overlays.indexOf(overlay), 1)
                        }
                      >
                        <MdiIcon
                          path={mdiChevronDown.path}
                          sx={{ fontSize: '1rem' }}
                        />
                      </IconButton>
                      <Switch
                        size="small"
                        checked={overlay.enabled !== false}
                        onChange={() => handleToggle(overlay)}
                        slotProps={{ input: { 'aria-label': 'Enabled' } }}
                      />
                      <Button
                        size="small"
                        color="primary"
                        onClick={() => setEditor({ ...overlay })}
                      >
                        {'Edit'}
                      </Button>
                      <Button
                        size="small"
                        color="error"
                        onClick={() => handleDelete(overlay)}
                      >
                        {'Delete'}
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </ScrollTable>
          )}
        </Stack>
      )}

      <Dialog
        open={Boolean(editor)}
        onClose={() => setEditor(null)}
        maxWidth="sm"
        fullWidth
      >
        <DialogTitle>
          {editor?.$id
            ? 'Edit overlay'
            : editor?.kind === 'bar'
              ? 'New announcement bar'
              : 'New popup'}
        </DialogTitle>
        <DialogContent>
          {editor ? (
            <Stack spacing={2} sx={{ mt: 1 }}>
              <TextField
                size="small"
                label="Name"
                value={editor.name ?? ''}
                onChange={(event) => patch({ name: event.target.value })}
                helperText="Internal label shown in this list"
              />
              {/*
                Copy proposed by a plugin (AGL-3603): the `overlayEditor`
                zone this plugin declares. A widget fills these fields
                unsaved; Save below is the only write.
              */}
              <OverlayEditorZone
                hostId={hostId}
                overlayId={editor.$id ?? ''}
                kind={editor.kind}
                copy={{
                  name: editor.name ?? '',
                  text: copy.editable(editor.bar?.text),
                  headline: copy.editable(editor.popup?.headline),
                  body: copy.editable(editor.popup?.body),
                  ctaLabel: editor.popup?.ctaLabel ?? '',
                  ctaHref: editor.popup?.ctaHref ?? '',
                  trigger: editor.popup?.trigger ?? 'delay',
                  triggerValue: editor.popup?.triggerValue ?? null,
                }}
                proposeValues={proposeOverlayCopy}
                {...overlayRules}
              />
              {editor.kind === 'bar' ? (
                <>
                  <TextField
                    size="small"
                    label="Text"
                    required
                    value={copy.editable(editor.bar?.text)}
                    onChange={(event) =>
                      patchBar({ text: copy.stored(event.target.value) })
                    }
                    error={barTextShownAsTyped.length > 0}
                    helperText={
                      shownAsTypedHelperText(barTextShownAsTyped) ??
                      OVERLAY_COPY_HELPER_TEXT
                    }
                  />
                  <TextField
                    size="small"
                    label="Link (optional)"
                    value={editor.bar?.href ?? ''}
                    onChange={(event) => patchBar({ href: event.target.value })}
                  />
                  <Stack direction="row" spacing={1}>
                    <TextField
                      size="small"
                      label="Background color"
                      value={editor.bar?.backgroundColor ?? ''}
                      onChange={(event) =>
                        patchBar({ backgroundColor: event.target.value })
                      }
                    />
                    <TextField
                      size="small"
                      label="Text color"
                      value={editor.bar?.textColor ?? ''}
                      onChange={(event) =>
                        patchBar({ textColor: event.target.value })
                      }
                    />
                  </Stack>
                </>
              ) : (
                <>
                  <TextField
                    size="small"
                    label="Headline"
                    value={copy.editable(editor.popup?.headline)}
                    onChange={(event) =>
                      patchPopup({ headline: copy.stored(event.target.value) })
                    }
                    error={headlineShownAsTyped.length > 0}
                    helperText={shownAsTypedHelperText(headlineShownAsTyped)}
                  />
                  <TextField
                    size="small"
                    label="Body"
                    required
                    multiline
                    minRows={2}
                    value={copy.editable(editor.popup?.body)}
                    onChange={(event) =>
                      patchPopup({ body: copy.stored(event.target.value) })
                    }
                    error={bodyShownAsTyped.length > 0}
                    helperText={
                      shownAsTypedHelperText(bodyShownAsTyped) ??
                      OVERLAY_COPY_HELPER_TEXT
                    }
                  />
                  <Stack direction="row" spacing={1}>
                    <TextField
                      size="small"
                      label="CTA label"
                      value={editor.popup?.ctaLabel ?? ''}
                      onChange={(event) =>
                        patchPopup({ ctaLabel: event.target.value })
                      }
                    />
                    <TextField
                      size="small"
                      label="CTA link"
                      value={editor.popup?.ctaHref ?? ''}
                      onChange={(event) =>
                        patchPopup({ ctaHref: event.target.value })
                      }
                    />
                  </Stack>
                  <Stack direction="row" spacing={1}>
                    <TextField
                      select
                      size="small"
                      label="Trigger"
                      sx={{ minWidth: 140 }}
                      value={editor.popup?.trigger ?? 'delay'}
                      onChange={(event) =>
                        patchPopup({
                          trigger: event.target
                            .value as NonNullable<
                            OverlayDraft['popup']
                          >['trigger'],
                        })
                      }
                    >
                      <MenuItem value="delay">{'After a delay'}</MenuItem>
                      <MenuItem value="scroll">{'On scroll'}</MenuItem>
                      <MenuItem value="exit">{'On exit intent'}</MenuItem>
                    </TextField>
                    <TextField
                      size="small"
                      type="number"
                      label={
                        (editor.popup?.trigger ?? 'delay') === 'scroll'
                          ? 'Scroll %'
                          : 'Seconds'
                      }
                      value={editor.popup?.triggerValue ?? 3}
                      onChange={(event) =>
                        patchPopup({
                          triggerValue: Number(event.target.value),
                        })
                      }
                    />
                    {/*
                      `Once per session` (AGL-2174). `/product/marketing`
                      sells "per-session frequency caps" in as many words
                      and the only cap that existed was day-based — a
                      visitor who dismissed a popup did not see it again
                      for a week, which is a different promise. The two are
                      alternatives, so the day field goes away when the
                      session cap is on rather than sitting there ignored.
                     */}
                    <TextField
                      select
                      size="small"
                      label="Frequency"
                      value={editor.popup?.oncePerSession ? 'session' : 'days'}
                      onChange={(event) =>
                        patchPopup({
                          oncePerSession: event.target.value === 'session',
                        })
                      }
                      sx={{ minWidth: 170 }}
                    >
                      <MenuItem value="session">
                        {'Once per session'}
                      </MenuItem>
                      <MenuItem value="days">{'Re-show after a while'}</MenuItem>
                    </TextField>
                    {editor.popup?.oncePerSession ? null : (
                      <TextField
                        size="small"
                        type="number"
                        label="Re-show after (days)"
                        value={editor.popup?.frequencyDays ?? 7}
                        onChange={(event) =>
                          patchPopup({
                            frequencyDays: Number(event.target.value),
                          })
                        }
                      />
                    )}
                  </Stack>
                </>
              )}
              <Stack direction="row" spacing={1}>
                <TextField
                  size="small"
                  type="datetime-local"
                  label="Show from"
                  slotProps={{ inputLabel: { shrink: true } }}
                  value={toDatetimeLocal(editor.startAtMs)}
                  onChange={(event) =>
                    patch({ startAtMs: fromDatetimeLocal(event.target.value) })
                  }
                />
                <TextField
                  size="small"
                  type="datetime-local"
                  label="Show until"
                  slotProps={{ inputLabel: { shrink: true } }}
                  value={toDatetimeLocal(editor.endAtMs)}
                  onChange={(event) =>
                    patch({ endAtMs: fromDatetimeLocal(event.target.value) })
                  }
                />
              </Stack>
              <TextField
                size="small"
                label="Show on pages"
                value={(editor.pathPatterns ?? []).join(', ')}
                onChange={(event) =>
                  patch({ pathPatterns: parsePatterns(event.target.value) })
                }
                helperText={
                  'Comma-separated paths; /blog/* matches a section. ' +
                  'Empty = every page.'
                }
              />
              <TextField
                size="small"
                label="Never show on"
                value={(editor.excludePathPatterns ?? []).join(', ')}
                onChange={(event) =>
                  patch({
                    excludePathPatterns: parsePatterns(event.target.value),
                  })
                }
              />
            </Stack>
          ) : null}
        </DialogContent>
        <DialogActions>
          {editorChecking ? (
            <Typography variant="body2" color="text.secondary" role="status" sx={{ mr: 'auto' }}>
              {seedCheckingText('overlay')}
            </Typography>
          ) : null}
          <Button color="inherit" onClick={() => setEditor(null)}>
            {'Cancel'}
          </Button>
          <Button
            variant="contained"
            color="primary"
            onClick={held.press}
            disabled={
              copy.pending(editor?.bar?.text, editor?.popup?.headline, editor?.popup?.body) ||
              held.saving
            }
          >
            {heldSaveLabel(held, 'Save')}
          </Button>
        </DialogActions>
      </Dialog>
    </CardDisplay>
  )
}
HostOverlaysCard.displayName = 'HostOverlaysCard'

export default HostOverlaysCard
