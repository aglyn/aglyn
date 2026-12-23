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

import { TransferResumeImport } from '@aglyn/aglyn/app-utils/transfer-resume-import'
import { SAMPLE_DATA_NOTE, isSampleRecord } from '@aglyn/aglyn/plugin-manager/plugin-sample-data'
import {
  createResourceUid,
  MEDIA_ALT_MAX_LENGTH,
  pluginDocsHelp,
  useTransferLauncher,
} from '@aglyn/aglyn'
import { type ConsolePluginPageProps } from '@aglyn/aglyn'
import { CardDisplay, useConfirmationContext } from '@aglyn/shared-ui-jsx'
import { useSnackbar } from '@aglyn/shared-ui-snackstack'
import { Timestamp } from '@aglyn/shared-util-timestamp'
import {
  ceilingedWindow,
  useFirestore,
  useFirestoreCollection,
  writeGuardedBySeed,
  type ListenHandle,
} from '@aglyn/tenant-feature-instance'
import {
  heldSaveLabel,
  isSeedChecking,
  seedCheckingText,
  useHeldSave,
} from '@aglyn/tenant-feature-instance/hooks/use-seed-edits'
import { useSeedDraft } from '@aglyn/tenant-feature-instance/hooks/use-seed-draft'
import {
  Alert,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Stack,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material'
import {
  collection,
  deleteField,
  doc,
  limit,
  orderBy,
  query,
  setDoc,
  updateDoc,
} from 'firebase/firestore'
import { useCallback, useMemo, useState } from 'react'
import { ListPagination } from '@aglyn/shared-ui-jsx/components/list-pagination.component'
import { TABLE_PAGE_SIZE_DEFAULT } from '@aglyn/shared-ui-jsx/const/table-pagination'
import { eventWrite } from '../model/event-write'
import {
  EMPTY_REPEAT,
  EMPTY_TICKET,
  recurrenceOfDraft,
  repeatDraftOf,
  repeatDraftProblem,
  ticketDraftOf,
  ticketOfDraft,
  type RepeatDraft,
  type TicketDraft,
} from '../model/event-editor-draft'
import { eventRecurrenceText } from '../model/event-recurrence'
import {
  EventCategoriesCard,
  EventCategoryPicker,
  EventRepeatFields,
  EventTicketFields,
  useEventCategories,
} from './event-v2-fields'
import { EVENTS_TRANSFER_RESOURCE } from '../transfer/events-transfer-key'

/**
 * How many event documents this page reads.
 *
 * A CEILING, not a page size: the rows are filtered for soft deletes and
 * re-sorted after reading, so a server page would arrive holding anywhere
 * from zero to ten events and the count under it would be about candidates
 * rather than about events.
 */
const EVENT_CEILING = 200

interface EventDraft {
  id: string | null
  title: string
  startsAt: string
  endsAt: string
  location: string
  organizer: string
  description: string
  coverImage: string
  coverImageAlt: string
  status: 'draft' | 'published'
  /** Calendar v2 (AGL-4252); written only where v2 is on. */
  categoryIds: string[]
  repeat: RepeatDraft
  ticket: TicketDraft
  /** A new site's sample event (AGL-4285): its save makes it the owner's. */
  sample?: boolean
}

/** The flag the editor's v2 boxes and the categories card follow. */
const EVENTS_CALENDAR_V2_FLAG = 'release_events_calendar_v2'

/** The zone the editor's date and time boxes are typed in: this browser's. */
function editorTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
  } catch {
    return 'UTC'
  }
}

interface EventRecord {
  $id: string
  title?: string
  startsAtMs?: number
  endsAtMs?: number
  location?: string
  organizer?: string
  description?: string
  coverImage?: string
  coverImageAlt?: string
  categoryIds?: string[]
  recurrence?: unknown
  ticket?: unknown
  /** `deleted` is written by the delete, beside `deletedAt`. */
  status?: 'draft' | 'published' | 'deleted'
  deletedAt?: unknown
  /** A new site's sample event (AGL-4285): never on the live calendar; saving it makes it the owner's. */
  sample?: boolean
}

/**
 * A host's events.
 *
 * This was a hand-rolled `onSnapshot` with its own retry, and it carried a
 * FOURTH copy of the AGL-1066 defect: `attempt = 0` in the success handler.
 * Under `persistentLocalCache` the cached emission that precedes every
 * refusal handed the budget back, so `unreadable` — the whole point of the
 * counter — could not fire in the one state that needed it, a populated
 * editor over a read that had stopped working.
 *
 * Rather than repair a fourth counter, the copy is gone. `useFirestoreCollection`
 * is the same `onSnapshot`-plus-retry that absorbs the AGL-216/217
 * post-sign-in denial, and it carries the signals this page's save needs
 * (`fromCache`, and `serverDenied` for the refusal the budget cannot yet
 * express) plus denial reporting into `session-health` this page never had.
 * There was never a reason it could not: the file has imported from
 * `@aglyn/tenant-feature-instance` all along.
 */
function useHostEvents(hostId: string): {
  events: EventRecord[]
  truncated: boolean
  fromCache: boolean
  /** The listener, so a save waits on that read alone (AGL-4135). */
  listen: ListenHandle
  unreadable: boolean
} {
  const firestore = useFirestore()
  const { data, status, fromCache, listen } = useFirestoreCollection<EventRecord>(
    () =>
      hostId
        ? query(
            collection(firestore, 'hosts', hostId, 'events'),
            /*
             * ORDERED, so the window is the newest 200 rather than a sample.
             *
             * A `limit()` with no `orderBy` returns documents in ID order, so
             * this was reading an arbitrary 200 of the collection and then
             * sorting them by date in the browser — which looks newest-first
             * and is not: a site past 200 events would simply never see the
             * ones whose ids sorted late, including the next one happening.
             *
             * `orderBy` DROPS documents missing the field, so it is only safe
             * once every writer is known to set it, and every one does for
             * `startsAtMs`. The editor refuses a save without it (the guard
             * in `handleSave`); the events import writes through the same
             * rule (`model/event-write.ts`), which refuses a row without one;
             * a site package restore writes the stored events it carries,
             * start included. The server feed already orders by it.
             */
            orderBy('startsAtMs', 'desc'),
            /*
             * One document more than the ceiling, so "there is more than
             * this" is a fact rather than a comparison against the cap —
             * which is wrong in exactly the case it matters, a site holding
             * precisely 200 events. The probe row is dropped below and is
             * never rendered or counted.
             */
            limit(EVENT_CEILING + 1),
          )
        : null,
    [firestore, hostId],
    { idField: '$id' },
  )

  const { rows, truncated } = ceilingedWindow<EventRecord>(data, EVENT_CEILING)
  return { events: rows, truncated, fromCache, listen, unreadable: status === 'error' }
}

/** datetime-local ↔ epoch-ms without timezone surprises. */
function toLocalInput(ms: number | null | undefined): string {
  if (!ms) return ''
  const date = new Date(ms)
  const pad = (value: number) => String(value).padStart(2, '0')
  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-` +
    `${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
  )
}

/**
 * Events manager (AGL-145 → AGL-394): the Event Calendar add-on's console
 * surface, now owned by the plugin so the console shell renders it through
 * the ConsoleExtension registry rather than a hardcoded page. Events carry
 * schedule/location/organizer/cover and a draft/published status; visitors
 * see published events through the Event List canvas element.
 *
 * Reaching this component means the org holds `eventCalendar`. The shell
 * resolves that entitlement and renders its own refusal instead of mounting
 * anything an extension registered (AGL-2484), so there is no unentitled
 * state to render here; the sentence a refused org reads is registered as
 * this plugin's `upgradeNotice` in `plugin.ts`.
 */
/** A stored event as the editor holds it. */
function eventDraftOf(event: EventRecord): EventDraft {
  return {
    id: event.$id,
    title: event.title ?? '',
    startsAt: toLocalInput(event.startsAtMs),
    endsAt: toLocalInput(event.endsAtMs),
    location: event.location ?? '',
    organizer: event.organizer ?? '',
    description: event.description ?? '',
    coverImage: event.coverImage ?? '',
    coverImageAlt: event.coverImageAlt ?? '',
    status: event.status === 'published' ? 'published' : 'draft',
    categoryIds: Array.isArray(event.categoryIds) ? event.categoryIds : [],
    repeat: repeatDraftOf(event.recurrence),
    ticket: ticketDraftOf(event.ticket),
    ...(isSampleRecord(event) ? { sample: true } : {}),
  }
}

export function EventsConsolePage(props: ConsolePluginPageProps) {
  const { hostId } = props
  // Calendar v2 (AGL-4252): categories, repeats and tickets, where the
  // workspace has it (staff see it to support one that does).
  const v2 = Boolean(props.releaseVerdict?.(EVENTS_CALENDAR_V2_FLAG).visible)
  const categories = useEventCategories(v2 ? hostId : '')
  const firestore = useFirestore()
  const { enqueueSnackbar } = useSnackbar()
  const { confirm } = useConfirmationContext()

  const {
    events: eventDocs,
    /**
     * The rows this editor is seeded from are unconfirmed by the server
     * (AGL-1358). Editing copies a whole stored event into `draft` and one
     * `setDoc` writes all of it back, so `merge: true` protects nothing.
     * `status` is the field that costs the most: a cached seed can
     * UNPUBLISH a live, indexed event — or republish one that was pulled
     * down — from the Save button of an unrelated edit, and `endsAtMs` is
     * rewritten on every save whether or not anyone touched the schedule.
     */
    fromCache: eventsFromCache,
    listen: eventsListen,
    truncated: eventsTruncated,
    unreadable: eventsUnreadable,
  } = useHostEvents(hostId)
  const events = eventDocs
    .filter((event) => !event.deletedAt)
    .sort((a, b) => (b.startsAtMs ?? 0) - (a.startsAtMs ?? 0))

  /*
   * The page is a SLICE of the ceiling this page already holds. Sorting is
   * allowed here for the reason it is not allowed on a server-paged list: the
   * whole window is in hand, so newest-first is the order of the window and
   * not of one arbitrary page inside it.
   */
  const [page, setPage] = useState(0)
  const [pageSize, setPageSize] = useState(TABLE_PAGE_SIZE_DEFAULT)
  const visibleEvents = useMemo(
    () => events.slice(page * pageSize, page * pageSize + pageSize),
    [events, page, pageSize],
  )

  /*
   * The editor's draft, kept as EDITS over the event as the list has it now
   * (AGL-4047): opened from the cache's row, the server's copy replaces it
   * under every field nobody touched (`status` among them), and Save is held
   * until it has.
   */
  const [draft, setDraft] = useSeedDraft<EventDraft>((opened) => {
    const row = opened.id ? events.find((event) => event.$id === opened.id) : undefined
    return row ? eventDraftOf(row) : undefined
  })
  const draftChecking =
    Boolean(draft?.id) &&
    isSeedChecking({ fromCache: eventsFromCache, unreadable: eventsUnreadable })

  /*
   * Import and Export open the console's wizard and dialog on this site's
   * events. Outside the console shell there is no launcher, and no buttons.
   * The list needs no refresh after an import: it is a live listener.
   */
  const transfer = useTransferLauncher()
  const transferTarget = { resource: EVENTS_TRANSFER_RESOURCE, scope: 'host' as const, hostId }
  // Import for those who may write the records, Export for those who may read them.
  const canImport = Boolean(transfer?.can('import', transferTarget))
  const canExport = Boolean(transfer?.can('export', transferTarget))
  const transferActions =
    transfer && (canImport || canExport) ? (
      <Stack direction="row" spacing={1}>
        {/* An import left unfinished, reopened where it stopped (AGL-3549). */}
        <TransferResumeImport target={transferTarget} />
        {canImport && (
          <Button size="small" onClick={() => transfer.openImport(transferTarget)}>
            {'Import'}
          </Button>
        )}
        {canExport && (
          <Button
            size="small"
            onClick={() =>
              transfer.openExport(transferTarget)
            }
          >
            {'Export'}
          </Button>
        )}
      </Stack>
    ) : null

  const handleSave = useCallback(async () => {
    if (!draft || !draft.title.trim()) return
    const startsAtMs = draft.startsAt ? new Date(draft.startsAt).getTime() : 0
    const endsAtMs = draft.endsAt ? new Date(draft.endsAt).getTime() : 0
    if (!startsAtMs) {
      return void enqueueSnackbar('Set a start time', {
        variant: 'warning',
        persist: false,
      })
    }
    const repeatProblem = v2 ? repeatDraftProblem(draft.repeat, draft.startsAt.slice(0, 10) || null) : null
    if (repeatProblem) {
      return void enqueueSnackbar(repeatProblem, { variant: 'warning', persist: false })
    }
    try {
      const id = draft.id ?? createResourceUid()
      /**
       * Refuse an EDIT whose seed the server never confirmed (AGL-1358).
       *
       * One `setDoc` serves create and edit here, so the guard has to be
       * conditioned on `draft.id` rather than sitting on a branch of its
       * own. A NEW event is built from blanks at a fresh uid and can
       * overwrite nothing, while the first snapshot of any listener is
       * `fromCache: true` — an unconditional guard would refuse every
       * create, which is the common case, not a corner.
       *
       * The guard WRAPS the write. An early return is a shape you can keep
       * while losing the protection; here the write is only reachable
       * through the verdict.
       */
      const verdict = await writeGuardedBySeed(
        {
          subject: 'event',
          unreadable: Boolean(draft.id) && eventsUnreadable,
          fromCache: Boolean(draft.id) && eventsFromCache,
          listen: eventsListen,
        },
        async () => {
          // The stored form is the shared rule's (`model/event-write.ts`),
          // which the events import writes through too. This is a `merge`
          // write, so whatever the rule removes has to be DELETED here —
          // leaving the key out would keep it (AGL-2418: a cover
          // description outliving its cover).
          const write = eventWrite({
            title: draft.title,
            startsAtMs,
            endsAtMs,
            location: draft.location,
            organizer: draft.organizer,
            description: draft.description,
            coverImage: draft.coverImage,
            coverImageAlt: draft.coverImageAlt,
            status: draft.status,
            // The v2 fields only where v2 is on: left undefined, a stored
            // series, its categories and its ticket stay as they are.
            ...(v2
              ? {
                  categoryIds: draft.categoryIds,
                  timeZone: editorTimeZone(),
                  recurrence: recurrenceOfDraft(draft.repeat),
                  ticket: ticketOfDraft(draft.ticket),
                }
              : {}),
          })
          await setDoc(
            doc(firestore, 'hosts', hostId, 'events', id),
            {
              ...write.fields,
              ...Object.fromEntries(
                write.remove.map((key) => [key, deleteField()]),
              ),
              updatedAt: Timestamp.now(),
              ...(draft.id ? {} : { createdAt: Timestamp.now() }),
              // A sample saved is the owner's event now (AGL-4285): the live
              // calendar shows it once it is published.
              ...(draft.id && draft.sample ? { sample: deleteField() } : {}),
            },
            { merge: true },
          )
        },
      )
      // Before `setDraft(null)`, so a refusal keeps the dialog open with
      // what was typed — in the same warning vocabulary as the start-time
      // refusal above it.
      if (!verdict.ok) {
        return void enqueueSnackbar(verdict.message, {
          variant: 'warning',
          persist: false,
        })
      }
      setDraft(null)
      enqueueSnackbar('Event saved', { variant: 'success', persist: false })
    } catch (error) {
      console.error(error)
      enqueueSnackbar('An error has occurred', {
        variant: 'error',
        allowDuplicate: true,
      })
    }
  }, [
    setDraft,
    draft,
    firestore,
    hostId,
    enqueueSnackbar,
    eventsFromCache,
    eventsListen,
    eventsUnreadable,
    v2,
  ])

  const handleDelete = useCallback(
    (event: EventRecord) => async () => {
      const confirmed = await confirm({
        title: 'Delete this event?',
        description: `"${event.title}" disappears from your site.`,
        confirmationText: 'Delete',
        confirmationButtonProps: { color: 'error' },
      })
        .then(() => true)
        .catch(() => false)
      if (!confirmed) return
      // `status` too: the public listing asks for `status == 'published'`
      // on its query, and cannot ask for a missing `deletedAt`.
      await updateDoc(doc(firestore, 'hosts', hostId, 'events', event.$id), {
        deletedAt: Timestamp.now(),
        status: 'deleted',
      })
    },
    [confirm, firestore, hostId],
  )

  // A press while Save is held is kept, and saves once confirmed (AGL-4047).
  const held = useHeldSave(handleSave, {
    checking: draftChecking,
    subject: 'event',
    onRefused: (message) => enqueueSnackbar(message, { variant: 'warning', persist: false }),
  })

  return (
    <Stack spacing={2}>
      <CardDisplay
        header={'Events'}
        help={pluginDocsHelp('events', { anchor: '#manage-events' })}
        HeaderProps={transferActions ? { action: transferActions } : undefined}
        contentGutterX
        contentGutterY
      >
        <Stack spacing={1}>
          {events.length === 0 ? (
            <Typography variant="body2" color="text.secondary">
              {'Create events here, then drop an Event List element on any ' +
                'page — published events render with SEO Event markup.'}
            </Typography>
          ) : (
            visibleEvents.map((event) => (
              <Stack
                key={event.$id}
                direction="row"
                spacing={1}
                sx={{ alignItems: 'center' }}
              >
                <Chip
                  size="small"
                  label={event.status ?? 'draft'}
                  color={event.status === 'published' ? 'success' : 'default'}
                />
                {isSampleRecord(event) ? (
                  <Tooltip title={SAMPLE_DATA_NOTE}>
                    <Chip size="small" label="Sample" color="info" variant="outlined" />
                  </Tooltip>
                ) : null}
                <Stack sx={{ flex: 1, minWidth: 0 }}>
                  <Typography variant="body2" noWrap>
                    {event.title}
                  </Typography>
                  <Typography variant="caption" color="text.secondary" noWrap>
                    {new Date(event.startsAtMs ?? 0).toLocaleString()}
                    {event.location ? ` · ${event.location}` : ''}
                    {v2 && event.recurrence ? ` · ${eventRecurrenceText(event.recurrence)}` : ''}
                  </Typography>
                </Stack>
                <Button
                  size="small"
                  onClick={() => setDraft(eventDraftOf(event))}
                >
                  {'Edit'}
                </Button>
                <Button size="small" color="error" onClick={handleDelete(event)}>
                  {'Delete'}
                </Button>
              </Stack>
            ))
          )}
          {events.length === 0 ? null : (
            <ListPagination
              page={page}
              pageSize={pageSize}
              rowCount={visibleEvents.length}
              // The events this page HOLDS, after the soft-deleted ones are
              // dropped — a slice of rows already read, so the total is exact
              // for the window. The alert below says when the window is short
              // of the site.
              count={events.length}
              onPageChange={setPage}
              onPageSizeChange={setPageSize}
            />
          )}
          {eventsTruncated ? (
            <Alert severity="info">
              {`Showing the newest ${EVENT_CEILING} events. This site has ` +
                'more, and the older ones are not reachable from here.'}
            </Alert>
          ) : null}
          <Button
            size="small"
            color="primary"
            sx={{ alignSelf: 'flex-start' }}
            onClick={() =>
              setDraft({
                id: null,
                title: '',
                startsAt: '',
                endsAt: '',
                location: '',
                organizer: '',
                description: '',
                coverImage: '',
                coverImageAlt: '',
                status: 'draft',
                categoryIds: [],
                repeat: { ...EMPTY_REPEAT },
                ticket: { ...EMPTY_TICKET },
              })
            }
          >
            {'Add event'}
          </Button>
        </Stack>

        <Dialog
          open={Boolean(draft)}
          onClose={() => setDraft(null)}
          maxWidth="sm"
          fullWidth
        >
          <DialogTitle>{draft?.id ? 'Edit event' : 'Add event'}</DialogTitle>
          <DialogContent
            sx={{ display: 'flex', flexDirection: 'column', gap: 1.5, pt: 1 }}
          >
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
            <Stack direction="row" spacing={1}>
              <TextField
                label="Starts"
                type="datetime-local"
                value={draft?.startsAt ?? ''}
                onChange={(event) =>
                  setDraft((prev) =>
                    prev ? { ...prev, startsAt: event.target.value } : prev,
                  )
                }
                size="small"
                slotProps={{ inputLabel: { shrink: true } }}
                sx={{ flex: 1 }}
              />
              <TextField
                label="Ends"
                type="datetime-local"
                value={draft?.endsAt ?? ''}
                onChange={(event) =>
                  setDraft((prev) =>
                    prev ? { ...prev, endsAt: event.target.value } : prev,
                  )
                }
                size="small"
                slotProps={{ inputLabel: { shrink: true } }}
                sx={{ flex: 1 }}
              />
            </Stack>
            <Stack direction="row" spacing={1}>
              <TextField
                label="Location"
                value={draft?.location ?? ''}
                onChange={(event) =>
                  setDraft((prev) =>
                    prev ? { ...prev, location: event.target.value } : prev,
                  )
                }
                size="small"
                sx={{ flex: 1 }}
              />
              <TextField
                label="Organizer"
                value={draft?.organizer ?? ''}
                onChange={(event) =>
                  setDraft((prev) =>
                    prev ? { ...prev, organizer: event.target.value } : prev,
                  )
                }
                size="small"
                sx={{ flex: 1 }}
              />
            </Stack>
            <TextField
              label="Cover image URL"
              value={draft?.coverImage ?? ''}
              onChange={(event) =>
                setDraft((prev) =>
                  prev ? { ...prev, coverImage: event.target.value } : prev,
                )
              }
              size="small"
            />
            {/*
              AGL-2418, matching the collection entry editor's wording. Shown
              only beside a cover, because a description with nothing to
              describe is a field nobody can answer. Left empty the thumbnail
              renders `alt=""`, which is right here — the title sits next to
              it — so this is for the cover that carries something the title
              does not: a face, a venue, a poster with the lineup on it.
            */}
            {draft?.coverImage?.trim() ? (
              <TextField
                label="Cover image description"
                placeholder="What the picture shows"
                value={draft?.coverImageAlt ?? ''}
                onChange={(event) =>
                  setDraft((prev) =>
                    prev
                      ? {
                          ...prev,
                          coverImageAlt: event.target.value.slice(
                            0,
                            MEDIA_ALT_MAX_LENGTH,
                          ),
                        }
                      : prev,
                  )
                }
                size="small"
                helperText={
                  'Read aloud by screen readers. Leave empty if the picture is decorative.'
                }
              />
            ) : null}
            <TextField
              label="Description"
              value={draft?.description ?? ''}
              onChange={(event) =>
                setDraft((prev) =>
                  prev ? { ...prev, description: event.target.value } : prev,
                )
              }
              size="small"
              multiline
              minRows={3}
            />
            {v2 && draft ? (
              <>
                <EventCategoryPicker
                  categories={categories}
                  value={draft.categoryIds}
                  onChange={(categoryIds) => setDraft((prev) => (prev ? { ...prev, categoryIds } : prev))}
                />
                <EventRepeatFields
                  value={draft.repeat}
                  onChange={(repeat) => setDraft((prev) => (prev ? { ...prev, repeat } : prev))}
                  problem={repeatDraftProblem(draft.repeat, draft.startsAt.slice(0, 10) || null)}
                />
                <EventTicketFields
                  hostId={hostId}
                  value={draft.ticket}
                  onChange={(ticket) => setDraft((prev) => (prev ? { ...prev, ticket } : prev))}
                />
              </>
            ) : null}
          </DialogContent>
          <DialogActions sx={{ justifyContent: 'space-between' }}>
            <Button
              onClick={() =>
                setDraft((prev) =>
                  prev
                    ? {
                        ...prev,
                        status:
                          prev.status === 'published' ? 'draft' : 'published',
                      }
                    : prev,
                )
              }
            >
              {draft?.status === 'published' ? 'Set to draft' : 'Set published'}
            </Button>
            <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
              {draftChecking ? (
                <Typography variant="body2" color="text.secondary" role="status">
                  {seedCheckingText('event')}
                </Typography>
              ) : null}
              <Button onClick={() => setDraft(null)}>{'Cancel'}</Button>
              <Button
                variant="contained"
                color="primary"
                disabled={!draft?.title.trim() || held.saving}
                onClick={held.press}
              >
                {heldSaveLabel(held, 'Save event')}
              </Button>
            </Stack>
          </DialogActions>
        </Dialog>
      </CardDisplay>
      {v2 ? <EventCategoriesCard hostId={hostId} categories={categories} /> : null}
    </Stack>
  )
}
EventsConsolePage.displayName = 'EventsConsolePage'

export default EventsConsolePage
