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
import type { CrmActivityKind, CrmActivityRow } from '@aglyn/aglyn'
import { useSnackbar } from '@aglyn/shared-ui-snackstack'
import { useUser, useUserName } from '@aglyn/tenant-feature-instance'
import {
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  MenuItem,
  Stack,
  TextField,
} from '@mui/material'
import {
  addDoc,
  collection,
  deleteField,
  doc,
  getCountFromServer,
  query,
  updateDoc,
  where,
} from 'firebase/firestore'
import { useCallback, useEffect, useRef, useState } from 'react'
import { crmActivityClientReads } from '../hooks/crm-activity-client-reads'
import { crmVisibleToClause } from '../hooks/use-crm-scope'
import { useCrmDefaultMarkFollowUp } from '../hooks/use-crm-sharing'
import {
  crmActivityLinkFromPicks,
  crmActivityPicksEqual,
  crmActivityPicksFrom,
  type CrmActivityPicks,
  resolveCrmActivityCompany,
} from '../model/crm-activity-link'
import { ActivityLinkFields } from './activity-link-fields'
import { ActivityRecordingFields } from './activity-recording'
import type { ActivityRecordLink, ActivityScope } from './activity-queries'
import { CrmSitePicker } from './crm-site-picker'

/** The longest body a single activity stores — a call summary, not a document. */
const BODY_MAX = 4000
const OUTCOME_MAX = 200
const DURATION_MAX_MINUTES = 24 * 60

/**
 * Epoch millis as the value a `datetime-local` input holds, in the LOCAL
 * zone — the input has no zone of its own, so an ISO string with a `Z`
 * would land the call an offset away from when it happened.
 */
function toLocalInput(ms: number): string {
  if (!Number.isFinite(ms)) return ''
  const date = new Date(ms)
  const pad = (value: number) => String(value).padStart(2, '0')
  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-` +
    `${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
  )
}

/** The inverse: a `datetime-local` value parsed as local time, or `null`. */
function fromLocalInput(value: string): number | null {
  if (!value) return null
  const ms = new Date(value).getTime()
  return Number.isFinite(ms) ? ms : null
}

interface Draft {
  kind: CrmActivityKind
  body: string
  /** The `datetime-local` string, not millis — what the input holds. */
  at: string
  outcome: string
  /** Free text until save, so a half-typed number does not snap to zero. */
  durationMinutes: string
  /**
   * Which way a call or an email went (AGL-3517) — Salesforce's Call Type
   * for a call — or `''` for not said. Kept across a kind change and
   * written only when the kind takes it.
   */
  direction: string
  /** **Name** and **Related To**, as the reader has left them. */
  picks: CrmActivityPicks
  /** A call's or a meeting's recordings, as library media ids. */
  mediaIds: string[]
  /** What was said, pasted or loaded from a `.txt`. */
  transcript: string
  /** Everyone else on a call or a meeting, besides **Name**. */
  participantIds: string[]
}

/** The kind a new activity opens on when the caller names none. */
const DEFAULT_KIND: CrmActivityKind = 'call'

const freshDraft = (
  kind: CrmActivityKind = DEFAULT_KIND,
  picks: CrmActivityPicks = crmActivityPicksFrom({}),
): Draft => ({
  kind,
  body: '',
  at: toLocalInput(Date.now()),
  outcome: '',
  durationMinutes: '',
  // Most logged calls and emails are the team's own.
  direction: 'outbound',
  picks,
  mediaIds: [],
  transcript: '',
  participantIds: [],
})

const draftFrom = (activity: CrmActivityRow): Draft => ({
  kind: Aglyn.isCrmActivityKind(activity.kind) ? activity.kind : 'other',
  body: activity.body ?? '',
  at: toLocalInput(activity.atMs),
  outcome: activity.outcome ?? '',
  durationMinutes:
    typeof activity.durationMinutes === 'number'
      ? String(activity.durationMinutes)
      : '',
  direction: Aglyn.crmActivityDirection(activity.kind, activity.direction) ?? '',
  picks: crmActivityPicksFrom(activity),
  mediaIds: Aglyn.normalizeCrmActivityMediaIds(activity.mediaIds),
  transcript: typeof activity.transcript === 'string' ? activity.transcript : '',
  participantIds: Aglyn.normalizeCrmActivityParticipantIds(
    activity.participantIds,
    activity.contactId,
  ),
})

export interface LogActivityDialogProps {
  open: boolean
  onClose: () => void
  /** Where the activity is written, from `useActivityScope`. */
  scope: ActivityScope
  /**
   * The record the dialog was opened on, which prefills **Name** and
   * **Related To** (AGL-4123). A lead's own log offers neither: the lead is
   * the entry's only link until it converts.
   */
  link: ActivityRecordLink
  /**
   * The deal the dialog was opened on, as its page read it: **Name** opens on
   * its Primary and its contact roles lead the list.
   */
  deal?: { contactId?: unknown; contactRoles?: unknown } | null
  /**
   * When set, the dialog EDITS this activity rather than logging a new one.
   * The author and the scope stay what they were; what was said, when, how
   * it went, and who and what it is about can change.
   */
  activity?: CrmActivityRow | null
  /**
   * What a NEW activity opens as (AGL-2661) — the click-to-call button
   * opens the dialog already a call, so logging one is the button and a
   * sentence rather than the button, the kind and a sentence. Ignored for
   * an edit, whose kind is the activity's own.
   */
  kind?: CrmActivityKind
}

/**
 * Log a call, an email, a meeting, a note or something else against a
 * record (AGL-2600) — or correct one already logged.
 *
 * ## Who, what and which account
 *
 * **Name** and **Related To** are Salesforce's Who and What (AGL-4123), and
 * the company an entry rolls up to is stamped from them when it is saved —
 * `model/crm-activity-link.ts` has the rule, shared with every other writer.
 * The fields open on the record the dialog was opened from and the reader may
 * change them: an entry named for a deal shows on the deal, on the person's
 * timeline and on the company, whichever page it was logged from.
 *
 * ## What is written
 *
 * A new activity carries the whole `CrmScoped` stamp: `visibleTo` from
 * `crmScopeTokens`, so it lands in exactly the scope a contact captured on
 * this site would; `hostId` as provenance; `byUid` and `byName` for the
 * author, the name denormalized because a colleague reading the log cannot
 * resolve a uid (see `CrmActivity.byName`); `atMs` for when it HAPPENED,
 * which the reader picks and which defaults to now; and the timestamps.
 * Under the CRM default "All sites except…" the server then adds the marker a
 * site added later joins by, which the rules refuse from a browser (AGL-4047).
 *
 * An edit rewrites only the fields the dialog shows. `visibleTo` is never
 * touched — the rules refuse a scoped member changing it, and widening a
 * record is an act for an org-wide member on the record itself — and neither
 * is the author. The links are rewritten only when **Name** or **Related To**
 * changed, and then the company is worked out again, so an edit that corrects
 * a typo cannot move an entry off a timeline it was filed on. A kind that
 * stops taking an outcome takes the outcome and the duration off the document
 * rather than leaving a stale "left a voicemail" on what is now a note.
 *
 * ## Who may write
 *
 * The rules admit any member who may write scoped org data, on create and
 * on update alike; they do not distinguish the author. The card that opens
 * this dialog for an edit checks the author itself (`useCanEditActivity`),
 * so what reaches here has already passed the console's verdict.
 */
export function LogActivityDialog(props: LogActivityDialogProps) {
  const { open, onClose, scope, link, deal, activity, kind: presetKind } = props
  const { firestore, dataScope, hostId, mountedHostId, readTokens, writeTokens, needsSite } =
    scope
  const { consentGroup, org } = scope
  const markUnderDefault = useCrmDefaultMarkFollowUp(mountedHostId, dataScope?.[1] ?? null, org)
  const { data: user } = useUser()
  const authorName = useUserName()
  const { enqueueSnackbar } = useSnackbar()
  const [draft, setDraft] = useState<Draft>(freshDraft)
  const [saving, setSaving] = useState(false)
  // A recording still uploading: saving now would file the call without it.
  const [uploading, setUploading] = useState(false)

  /*
   * Seeded on OPEN, not on mount: the dialog stays mounted between uses so
   * its state survives a close, and "log another call" must start from now
   * rather than from the last call's timestamp. The record is read through a
   * ref, because a deal is a live document and a colleague's save to it must
   * not wipe what the reader has typed so far.
   */
  const openedOn = useRef({ link, deal })
  useEffect(() => {
    openedOn.current = { link, deal }
  }, [link, deal])
  useEffect(() => {
    if (!open) return
    const seed = openedOn.current
    const primary = seed.deal ? Aglyn.dealPrimaryContactId(Aglyn.dealContactRolesOf(seed.deal)) : null
    setDraft(
      activity
        ? draftFrom(activity)
        : freshDraft(presetKind, crmActivityPicksFrom(seed.link, primary)),
    )
  }, [open, activity, presetKind])

  const hasOutcome = Aglyn.activityKindHasOutcome(draft.kind)
  const takesRecording = Aglyn.activityKindTakesRecording(draft.kind)
  const directions = Aglyn.CRM_ACTIVITY_DIRECTIONS[draft.kind] ?? []
  const direction = Aglyn.crmActivityDirection(draft.kind, draft.direction)
  const atMs = fromLocalInput(draft.at)
  const body = draft.body.trim()
  /*
   * A lead's own log shows neither field: a lead is not a contact **Name**
   * could hold, and in Salesforce's model too it names no What. A contact
   * beside the lead means it converted, and the entry reads like any other.
   */
  const filedOn = activity ?? link
  const leadOnly = Boolean(filedOn.leadId) && !filedOn.contactId
  const { picks } = draft
  // An activity attached to nothing is a sentence nobody can find (AGL-2606).
  const linked = leadOnly || Boolean(picks.contactId || picks.related)
  const duration = draft.durationMinutes.trim()
    ? Number(draft.durationMinutes)
    : null
  const durationValid =
    duration === null ||
    (Number.isInteger(duration) &&
      duration >= 0 &&
      duration <= DURATION_MAX_MINUTES)
  const canSave =
    Boolean(dataScope) &&
    Boolean(user?.uid) &&
    // A NEW activity is stamped with a scope: the whole org where every site
    // sees the CRM's records, else the picked site's — and in an org that
    // keeps its sites apart there is nothing to write until one is picked
    // (AGL-2630). An edit never touches either.
    (Boolean(activity) || writeTokens.length > 0) &&
    body.length > 0 &&
    atMs !== null &&
    durationValid &&
    linked &&
    !uploading &&
    !saving

  const handleSave = useCallback(async () => {
    // Every guard the button reads, again — a callback can outlive the
    // render that disabled it.
    if (!dataScope || !user?.uid || !body || atMs === null || !durationValid || !linked) {
      return
    }
    if (!activity && !writeTokens.length) return
    setSaving(true)
    try {
      const named = crmActivityLinkFromPicks(picks, filedOn.leadId)
      const stamped = () =>
        resolveCrmActivityCompany(
          named,
          { groupId: consentGroup?.groupId, org },
          crmActivityClientReads(firestore, dataScope[1]),
        )
      const said = {
        kind: draft.kind,
        body: body.slice(0, BODY_MAX),
        atMs,
      }
      const outcome = hasOutcome ? draft.outcome.trim().slice(0, OUTCOME_MAX) : ''
      const durationMinutes = hasOutcome && duration !== null ? duration : null
      // Only a call or a meeting keeps a recording; one turned into a note
      // lets it go, and the file stays in the library where it was filed.
      const mediaIds = takesRecording ? Aglyn.normalizeCrmActivityMediaIds(draft.mediaIds) : []
      const transcript = takesRecording ? Aglyn.normalizeCrmActivityTranscript(draft.transcript) : ''
      // Others on the call: never the entry's own Name, and nobody on a note.
      const participantIds = Aglyn.activityKindTakesParticipants(draft.kind)
        ? Aglyn.normalizeCrmActivityParticipantIds(draft.participantIds, picks.contactId)
        : []
      if (activity) {
        const relinked = crmActivityPicksEqual(picks, crmActivityPicksFrom(activity))
          ? null
          : await stamped()
        await updateDoc(
          doc(
            firestore,
            dataScope[0],
            dataScope[1],
            Aglyn.CRM_COLLECTIONS.activities,
            activity.$id,
          ),
          {
            ...said,
            // Cleared rather than left: an entry moved off a deal must stop
            // showing on it. A lead's own link is never the fields' to change.
            ...(relinked
              ? {
                  contactId: relinked.contactId ?? deleteField(),
                  dealId: relinked.dealId ?? deleteField(),
                  companyId: relinked.companyId ?? deleteField(),
                }
              : {}),
            // Cleared rather than left: a call turned into a note must not
            // keep the call's outcome, and Firestore refuses `undefined`.
            outcome: outcome ? outcome : deleteField(),
            direction: direction ?? deleteField(),
            durationMinutes:
              durationMinutes !== null ? durationMinutes : deleteField(),
            mediaIds: mediaIds.length ? mediaIds : deleteField(),
            transcript: transcript ? transcript : deleteField(),
            participantIds: participantIds.length ? participantIds : deleteField(),
            updatedAt: new Date(),
          },
        )
        enqueueSnackbar('Activity updated', { variant: 'success', persist: false })
      } else {
        /*
         * THE PER-RECORD CEILING (AGL-2611): one aggregate on the record
         * this dialog is filing under, before the write — the same count
         * the automation step and the REST create take, on the same link.
         * Scoped to the tokens this viewer may list, as every activity
         * listener is, so the rules admit the aggregate for a scoped
         * member exactly as they admit the timeline.
         */
        const lead = Aglyn.crmActivityCeilingLink(named)
        if (lead) {
          const logged = (
            await getCountFromServer(
              query(
                collection(
                  firestore,
                  dataScope[0],
                  dataScope[1],
                  Aglyn.CRM_COLLECTIONS.activities,
                ),
                ...crmVisibleToClause(readTokens),
                where(lead.field, '==', lead.id),
              ),
            )
          ).data().count
          if (!Aglyn.crmActivityLogHasRoom(logged)) {
            enqueueSnackbar(Aglyn.CRM_ACTIVITY_LOG_FULL_MESSAGE, {
              variant: 'warning',
              persist: false,
            })
            return
          }
        }
        const links = await stamped()
        const added = await addDoc(
          collection(
            firestore,
            dataScope[0],
            dataScope[1],
            Aglyn.CRM_COLLECTIONS.activities,
          ),
          {
            ...said,
            ...(outcome ? { outcome } : {}),
            ...(durationMinutes !== null ? { durationMinutes } : {}),
            ...(direction ? { direction } : {}),
            ...(mediaIds.length ? { mediaIds } : {}),
            ...(transcript ? { transcript } : {}),
            ...(participantIds.length ? { participantIds } : {}),
            // Only the links it has: `stampCrmActivityCompany` leaves no blank
            // key, and Firestore refuses `undefined`.
            ...links,
            visibleTo: writeTokens,
            hostId,
            byUid: user.uid,
            // Absent rather than blank while the profile is still resolving:
            // the row reads a stored name over anything else, and an empty
            // string would be a name.
            ...(authorName ? { byName: authorName } : {}),
            createdAt: new Date(),
            updatedAt: new Date(),
          },
        )
        // Under "All sites except…", the marker a site added later joins by (AGL-4047).
        markUnderDefault([added.id])
        enqueueSnackbar('Activity logged', { variant: 'success', persist: false })
      }
      onClose()
    } catch (error) {
      console.error(error)
      enqueueSnackbar('An error has occurred', {
        variant: 'error',
        allowDuplicate: true,
      })
    } finally {
      setSaving(false)
    }
  }, [
    dataScope,
    user,
    body,
    atMs,
    durationValid,
    draft.kind,
    draft.outcome,
    draft.mediaIds,
    draft.transcript,
    draft.participantIds,
    takesRecording,
    direction,
    hasOutcome,
    duration,
    activity,
    firestore,
    enqueueSnackbar,
    linked,
    picks,
    filedOn.leadId,
    consentGroup,
    org,
    readTokens,
    writeTokens,
    hostId,
    authorName,
    markUnderDefault,
    onClose,
  ])

  return (
    <Dialog open={open} onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>{activity ? 'Edit activity' : 'Log activity'}</DialogTitle>
      <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
        {/* Only for a new activity at the organization level — see `canSave`. */}
        {activity ? null : (
          <CrmSitePicker
            hostId={mountedHostId}
            disabled={saving}
            optional={needsSite === false}
            helperText={
              needsSite === false
                ? undefined
                : 'The site this activity is logged from — it decides which of your sites may see it.'
            }
          />
        )}
        <Stack direction="row" spacing={1} sx={{ mt: 1 }}>
          <TextField
            select
            size="small"
            label="Kind"
            value={draft.kind}
            onChange={(event) =>
              setDraft((prev) => ({
                ...prev,
                kind: Aglyn.isCrmActivityKind(event.target.value)
                  ? event.target.value
                  : prev.kind,
              }))
            }
            sx={{ minWidth: 140 }}
          >
            {Aglyn.CRM_ACTIVITY_KINDS.map((kind) => (
              <MenuItem key={kind} value={kind}>
                {Aglyn.CRM_ACTIVITY_KIND_LABELS[kind]}
              </MenuItem>
            ))}
          </TextField>
          {directions.length ? (
            <TextField
              select
              size="small"
              label="Direction"
              value={direction ?? ''}
              onChange={(event) =>
                setDraft((prev) => ({ ...prev, direction: String(event.target.value) }))
              }
              slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }}
              sx={{ minWidth: 130 }}
            >
              <MenuItem value="">{'Not said'}</MenuItem>
              {directions.map((entry) => (
                <MenuItem key={entry} value={entry}>
                  {Aglyn.CRM_ACTIVITY_DIRECTION_LABELS[entry]}
                </MenuItem>
              ))}
            </TextField>
          ) : null}
          <TextField
            size="small"
            label="When"
            type="datetime-local"
            value={draft.at}
            onChange={(event) =>
              setDraft((prev) => ({ ...prev, at: event.target.value }))
            }
            error={draft.at.length > 0 && atMs === null}
            slotProps={{ inputLabel: { shrink: true } }}
            sx={{ flex: 1 }}
          />
        </Stack>
        <TextField
          size="small"
          label="What happened"
          value={draft.body}
          onChange={(event) =>
            setDraft((prev) => ({ ...prev, body: event.target.value }))
          }
          multiline
          minRows={3}
          autoFocus
          slotProps={{ htmlInput: { maxLength: BODY_MAX } }}
        />
        {hasOutcome ? (
          <Stack direction="row" spacing={1}>
            <TextField
              size="small"
              label="Outcome"
              placeholder="Left a voicemail"
              value={draft.outcome}
              onChange={(event) =>
                setDraft((prev) => ({ ...prev, outcome: event.target.value }))
              }
              slotProps={{ htmlInput: { maxLength: OUTCOME_MAX } }}
              sx={{ flex: 1 }}
            />
            <TextField
              size="small"
              label="Minutes"
              type="number"
              value={draft.durationMinutes}
              onChange={(event) =>
                setDraft((prev) => ({
                  ...prev,
                  durationMinutes: event.target.value,
                }))
              }
              error={!durationValid}
              slotProps={{
                htmlInput: { min: 0, max: DURATION_MAX_MINUTES, step: 1 },
              }}
              sx={{ width: 120 }}
            />
          </Stack>
        ) : null}
        {takesRecording ? (
          <ActivityRecordingFields
            firestore={firestore}
            orgId={scope.orgId}
            mediaIds={draft.mediaIds}
            onMediaIdsChange={(next) => setDraft((prev) => ({ ...prev, mediaIds: next }))}
            transcript={draft.transcript}
            onTranscriptChange={(next) => setDraft((prev) => ({ ...prev, transcript: next }))}
            disabled={saving}
            onBusyChange={setUploading}
          />
        ) : null}
        {leadOnly ? null : (
          <ActivityLinkFields
            scope={scope}
            picks={picks}
            onChange={(next) => setDraft((prev) => ({ ...prev, picks: next }))}
            link={link}
            deal={deal}
            disabled={saving}
            participantIds={
              Aglyn.activityKindTakesParticipants(draft.kind) ? draft.participantIds : undefined
            }
            onParticipantIdsChange={(next) =>
              setDraft((prev) => ({ ...prev, participantIds: next }))
            }
          />
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={saving}>
          {'Cancel'}
        </Button>
        <Button
          variant="contained"
          color="primary"
          disabled={!canSave}
          onClick={handleSave}
        >
          {activity ? 'Save' : 'Log'}
        </Button>
      </DialogActions>
    </Dialog>
  )
}
LogActivityDialog.displayName = 'LogActivityDialog'

export default LogActivityDialog
