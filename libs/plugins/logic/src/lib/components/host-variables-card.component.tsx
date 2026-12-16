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
  type AglynOrgBilling,
  checkQuota,
  formatVariableValue,
  HOST_VARIABLE_TYPE_LABELS,
  type HostVariable,
  type HostVariableType,
  pluginDocsHelp,
  VARIABLE_NAME_PATTERN,
} from '@aglyn/aglyn'
/*
 * The MODULE, not the barrel, for the two PURE helpers. Every spec that renders
 * this card mocks `@aglyn/tenant-feature-instance` wholesale to stage its
 * Firestore hooks, and a query builder imported through that barrel disappears
 * under the mock — which fails as "not a function" in the component rather than
 * as anything about the test's subject. Neither of these is a hook.
 */
import {
  ceilingedWindow,
  collectionCeiling,
} from '@aglyn/tenant-feature-instance/hooks/host-collection-queries'
import {
  pluginRecordListQuery,
  pluginRecordsFromRows,
} from '@aglyn/aglyn/plugin-manager/plugin-record-lists'
import { CardDisplay, useConfirmationContext } from '@aglyn/shared-ui-jsx'
import { ListPagination } from '@aglyn/shared-ui-jsx/components/list-pagination.component'
import { TABLE_PAGE_SIZE_DEFAULT } from '@aglyn/shared-ui-jsx/const/table-pagination'
import { useSnackbar } from '@aglyn/shared-ui-snackstack'
import { Timestamp } from '@aglyn/shared-util-timestamp'
import {
  isSampleRecord,
  SAMPLE_DATA_NOTE,
  SAMPLE_RECORD_FIELD,
} from '@aglyn/aglyn/plugin-manager/plugin-sample-data'
import {
  Alert,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  MenuItem,
  Stack,
  Switch,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material'
import { collection, deleteField, doc } from 'firebase/firestore'
import { getLiveCountFromServer } from '@aglyn/aglyn/app-utils/live-document-count.client'
import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react'
import {
  useFirestore,
  useFirestoreCollection,
  useHostResourceApi,
  useUser,
  writeGuardedBySeed,
} from '@aglyn/tenant-feature-instance'
import {
  heldSaveLabel,
  isSeedChecking,
  seedCheckingText,
  useHeldSave,
} from '@aglyn/tenant-feature-instance/hooks/use-seed-edits'
import { useSeedDraft } from '@aglyn/tenant-feature-instance/hooks/use-seed-draft'
import { writeSiteWideChange } from '@aglyn/tenant-feature-instance/hooks/helpers/site-wide-change'
import WhereUsedDialog from './where-used-dialog.component'
import { useConsoleWidgetSlot } from '@aglyn/aglyn/app-utils/console-widget-slot-context'
import { HOST_LOGIC_ZONE, type LogicProposal } from './logic-zones'
import {
  fetchWhereUsed,
  summarizeDependents,
  type WhereUsedResult,
} from '@aglyn/aglyn/app-utils/where-used'

// The entry/item editor is its own chunk, loaded when a dictionary or list
// variable is opened (AGL-3757).
const StructuredValueEditor = lazy(
  () => import('./structured-value-editor.component'),
)

/**
 * How many variables the card reads.
 *
 * A CEILING, not a page size — see the query, which explains why this list
 * cannot be paged by the server without making the duplicate-name check lie.
 */
const VARIABLE_CEILING = 100

/**
 * How many workflows the computed-variable picker offers.
 *
 * Paid for only while the editor is open, which is what makes a ceiling this
 * size affordable: it is one reader mid-edit rather than every visitor to the
 * page.
 */
const WORKFLOW_OPTION_CEILING = 100

export interface HostVariablesCardProps {
  hostId: string
  /** Resolved entitlement source for quota checks (AGL-395). */
  org?: Partial<AglynOrgBilling>
}

interface VariableDraft {
  /** Computed-source workflow doc id (AGL-261); name is the display hint. */
  workflowId: string
  id: string | null
  name: string
  type: HostVariableType
  value: string
  /** Workflow (by name) computing this variable at render (AGL-129). */
  workflowName: string
}

/** Per-type value editor: mirrors the mockup's type list. */
function VariableValueField(props: {
  draft: VariableDraft
  onChange: (value: string) => void
}) {
  const { draft, onChange } = props
  switch (draft.type) {
    case 'boolean':
      return (
        <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
          <Switch
            checked={draft.value === 'true'}
            onChange={(event) =>
              onChange(event.target.checked ? 'true' : 'false')
            }
          />
          <Typography variant="body2">
            {draft.value === 'true' ? 'True' : 'False'}
          </Typography>
        </Stack>
      )
    case 'date':
    case 'time':
      return (
        <TextField
          label="Value"
          type={draft.type}
          value={draft.value}
          onChange={(event) => onChange(event.target.value)}
          size="small"
          slotProps={{ inputLabel: { shrink: true } }}
        />
      )
    case 'number':
      return (
        <TextField
          label="Value"
          value={draft.value}
          onChange={(event) =>
            onChange(event.target.value.replace(/[^0-9.eE+-]/g, ''))
          }
          size="small"
        />
      )
    case 'dictionary':
    case 'collection':
      // Rows, never typed JSON (AGL-3757). Keyed by the draft and type so
      // opening another variable, or switching type, reads its value afresh.
      return (
        <Suspense fallback={null}>
          <StructuredValueEditor
            key={`${draft.id ?? 'new'}:${draft.type}`}
            shape={draft.type}
            value={draft.value}
            onChange={onChange}
          />
        </Suspense>
      )
    default:
      return (
        <TextField
          label="Value"
          value={draft.value}
          onChange={(event) => onChange(event.target.value)}
          size="small"
          multiline
        />
      )
  }
}

/**
 * Host variables (Component Builder, AGL-91): the mockup's Edit Variable
 * dialog — name + typed value — persisted to `hosts/{hostId}/variables`.
 * Any string prop can reference a variable with `{{name}}`; the org
 * compose pipeline resolves it at render. Soft delete keeps old tokens
 * rendering literally rather than breaking published pages.
 */
/** A stored variable as the editor holds it. */
function variableDraftOf(variable: any): VariableDraft {
  return {
    id: variable.$id,
    name: variable.name ?? '',
    type: variable.type ?? 'text',
    value: variable.value ?? '',
    workflowId: variable.workflowId ?? '',
    workflowName: variable.workflowName ?? '',
  }
}

export function HostVariablesCard(props: HostVariablesCardProps) {
  const { hostId } = props
  const firestore = useFirestore()
  const { data: user } = useUser()
  const createHostResource = useHostResourceApi()
  const { enqueueSnackbar } = useSnackbar()
  const { confirm } = useConfirmationContext()
  const { org } = props
  // Where-used dependents dialog (AGL-187).
  const [usage, setUsage] = useState<{
    name: string
    result: WhereUsedResult
  } | null>(null)
  const [usageLoading, setUsageLoading] = useState<string | null>(null)
  const {
    data: variableDocs,
    status: variablesStatus,
    /**
     * The rows this editor is seeded from are unconfirmed by the server
     * (AGL-1358). Editing copies a whole stored variable into `draft` and
     * writes all of it back, so `merge: true` protects nothing — every field
     * is in the payload. `value` is the literal every `{{name}}` binding on
     * every published page resolves to, and `workflowId` is what rebinds a
     * computed variable to its source (AGL-261), so a cached seed can point
     * a live binding back at a value or a workflow the author replaced.
     */
    fromCache: variablesFromCache,
    listen: variablesListen,
  } = useFirestoreCollection<any>(
    /*
     * ORDERED AND CEILINGED, deliberately not paged by the query (AGL-2501).
     *
     * `limit(100)` alone is answered in DOCUMENT-ID order, so the window is a
     * pseudo-random hundred that the `localeCompare` below arranges into a
     * convincing A-to-Z list. `variablesPerHost` runs to 5,000, so a Scale
     * site with three hundred variables sees a hundred of them and nothing
     * said so.
     *
     * `collectionCeiling` does not change WHICH hundred — document-id order is
     * what the bare cap already returned. What it changes is that the order is
     * NAMED, so the obvious next edit is caught: ordering on `name` would not
     * mis-sort this list, it would HIDE from it every variable written without
     * one, and `/api/hosts/resources` validates no field for presence while
     * `IMPORTABLE_FIELDS.variables` copies a name only if the exported
     * document carried it. The document name cannot be absent.
     *
     * The QUERY is not paged because `nameTaken` below tests the draft against
     * these rows. Case-insensitive uniqueness is what keeps legacy `{{name}}`
     * token resolution unambiguous (AGL-185), and on a ten-row server page
     * that check would compare a new variable against a tenth of the site and
     * cheerfully create the duplicate it exists to prevent.
     *
     * The check is still only as complete as the ceiling, and that is now
     * SAID rather than assumed: the notice under the list appears exactly when
     * the probe finds a variable this card did not read.
     */
    () =>
      collectionCeiling(
        collection(firestore, 'hosts', hostId, 'variables'),
        VARIABLE_CEILING,
      ),
    [firestore, hostId],
    { idField: '$id' },
  )
  const { rows: readVariables, truncated: variablesTruncated } =
    ceilingedWindow<any>(variableDocs, VARIABLE_CEILING)
  /*
   * The editor's draft, kept as EDITS over the variable as the list has it
   * now (AGL-4047): opened from the cache's row, the server's copy replaces
   * it under every field nobody touched, and Save is held until it has.
   * `readVariables` rather than the sorted list below, which is declared
   * after this; the same rows.
   */
  const [draft, setDraft] = useSeedDraft<VariableDraft>((opened) => {
    const row = opened.id
      ? readVariables.find((variable: any) => variable.$id === opened.id)
      : undefined
    return row ? variableDraftOf(row) : undefined
  })
  const draftChecking =
    Boolean(draft?.id) &&
    isSeedChecking({
      fromCache: variablesFromCache,
      unreadable: variablesStatus === 'error',
    })

  /** The shell's zone renderer (AGL-3603); `null` outside the console shell. */
  const ExtensionZone = useConsoleWidgetSlot()
  /**
   * The editor has been opened at least once in this session.
   *
   * A LATCH rather than `draft` itself, because the workflow picker below keys its
   * listeners on it. Tracking the dialog would tear that subscription down
   * on Cancel and pay for them again on the next Edit, so a merchant working
   * through ten variables would buy the same window ten times — worse than
   * the mount-time read this replaces. Latched, a reader who never edits pays
   * nothing and a reader who edits pays once.
   */
  const [editorOpened, setEditorOpened] = useState(false)
  if (draft && !editorOpened) setEditorOpened(true)
  /*
   * Workflow picker options (AGL-261): computed variables reference the
   * workflow by doc id instead of a typed name. The workflows are the
   * workflows plugin's, listed through the source it publishes (AGL-3080).
   *
   * READ WHEN THE EDITOR OPENS, not when the card mounts (AGL-2501). Nothing
   * outside the dialog below touches these rows — the table shows a computed
   * variable's stored `workflowName`, never a name looked up here — so an
   * unconditional listener would charge every visitor to this page for a
   * hundred workflows to fill a select most of them never see.
   *
   * Ceilinged and ordered for the same reason as the variables above: a bare
   * `limit` is answered in document-id order, so the `localeCompare` below
   * would arrange a pseudo-random hundred into a convincing alphabet and a
   * workflow past it could not be picked, with nothing saying why.
   */
  const { data: workflowDocs } = useFirestoreCollection<any>(
    () =>
      editorOpened
        ? pluginRecordListQuery('workflow', firestore, {
            hostId,
            limit: WORKFLOW_OPTION_CEILING + 1,
          })
        : null,
    [firestore, hostId, editorOpened],
    { idField: '$id' },
  )
  const { rows: readWorkflows, truncated: workflowOptionsTruncated } =
    ceilingedWindow<any>(workflowDocs, WORKFLOW_OPTION_CEILING)
  // Sorting the whole ceiling, not a page of it. The workflows plugin answers
  // live, named workflows only.
  const workflowOptions = pluginRecordsFromRows('workflow', readWorkflows)
    .map((workflow) => ({ id: workflow.id, name: workflow.name }))
    .sort((a, b) => a.name.localeCompare(b.name))
  /*
   * Sorting is safe HERE in a way it is not on a paged list: these rows are
   * the whole collection below the ceiling, not a slice of one, so the order
   * on screen is the order of everything the card holds.
   */
  const variables = useMemo(
    () =>
      readVariables
        .filter((variable: any) => !variable.deletedAt)
        .sort((a: any, b: any) =>
          String(a.name ?? '').localeCompare(String(b.name ?? '')),
        ),
    [readVariables],
  )
  // The page is a SLICE, because the rows are already in hand and `nameTaken`
  // needs all of them. What the card lacked was not a cheaper read but a
  // control: a hundred variables rendered as one wall.
  const [page, setPage] = useState(0)
  const [pageSize, setPageSize] = useState(TABLE_PAGE_SIZE_DEFAULT)
  const visibleVariables = useMemo(
    () => variables.slice(page * pageSize, page * pageSize + pageSize),
    [variables, page, pageSize],
  )
  /**
   * The variable HEAD-COUNT is a server aggregate, not the length of the
   * capped listener (AGL-1716, the AGL-1706 shape).
   *
   * The listener is `limit(100)` and `variables.length` was handed to
   * `checkQuota(org, 'variablesPerHost', …)`. The bands are 3 / 25 / 100 /
   * 1,000 / 5,000, so the window ties Pro's 100 and hides Business's 1,000
   * and Scale's 5,000 entirely: on those plans the gate compared 100 against
   * thousands and could never refuse, while `api/hosts/resources` counted
   * the collection and did. The card offered headroom that did not exist and
   * then failed the create.
   *
   * LIVE variables, as the enforcing route counts them (AGL-3918): a
   * deleted variable frees its slot. Every document less the tombstones
   * (`getLiveCountFromServer`), so the card asks the route's question in the
   * route's terms, which is the only thing that makes a console gate a
   * useful prediction of the route's verdict.
   *
   * THE LIST KEEPS ITS CAP. A create or a delete moves the number, so both
   * re-read it.
   */
  const [variableCountEpoch, setVariableCountEpoch] = useState(0)
  const [serverVariableCount, setServerVariableCount] = useState<number | null>(
    null,
  )
  useEffect(() => {
    let active = true
    void getLiveCountFromServer(collection(firestore, 'hosts', hostId, 'variables'))
      .then((count) => {
        if (active) setServerVariableCount(count)
      })
      .catch(() => {
        // Falls back to the loaded rows below — a LOWER bound, and this
        // card's prior behaviour. Deliberately not 0: `checkQuota` answers
        // from whatever it is handed, and 0 used is a confident wrong
        // number in the flattering direction.
      })
    return () => {
      active = false
    }
  }, [firestore, hostId, variableCountEpoch])
  const variableCount = serverVariableCount ?? variables.length
  /*
   * Opens a variable another plugin proposed (AGL-3603) as Add variable opens
   * one — the plan's cap asked first — unsaved. Save is the only write.
   */
  const propose = useCallback(
    (proposal: LogicProposal) => {
      if (proposal.kind !== 'variable') return false
      const quota = checkQuota(org, 'variablesPerHost', variableCount)
      if (!quota.allowed) {
        enqueueSnackbar(`Variable limit reached (${quota.limit}) — upgrade in Billing`, {
          variant: 'warning',
          persist: false,
        })
        return false
      }
      setDraft({ id: null, ...proposal.variable, workflowId: '', workflowName: '' })
      return true
    },
    [setDraft, org, variableCount, enqueueSnackbar],
  )

  const validName = VARIABLE_NAME_PATTERN.test(draft?.name ?? '')
  // Case-insensitive (AGL-185): names must stay unambiguous for legacy
  // {{name}} token resolution and picker display.
  const nameTaken = Boolean(
    draft &&
      variables.some(
        (variable: any) =>
          String(variable.name ?? '').toLowerCase() ===
            draft.name.trim().toLowerCase() && variable.$id !== draft.id,
      ),
  )

  const handleSave = useCallback(async () => {
    if (!draft || !validName || nameTaken) return
    const fields = {
      name: draft.name,
      type: draft.type,
      value: draft.value,
      workflowId: draft.workflowId.trim(),
      workflowName: draft.workflowName.trim(),
    }
    try {
      if (draft.id) {
        /**
         * Edit stays client-direct (no quota consumed) — and is refused when
         * its seed was never confirmed by the server (AGL-1358). `merge:
         * true` protects nothing here: `fields` is every editable key of the
         * stored row, copied off the listener whether or not it was touched.
         *
         * The guard WRAPS the write. An early return is a shape you can keep
         * while losing the protection; here the write is only reachable
         * through the verdict.
         */
        const madeOwn = isSampleRecord(variables.find((row: any) => row.$id === draft.id))
        const verdict = await writeGuardedBySeed(
          {
            subject: 'variable',
            unreadable: variablesStatus === 'error',
            fromCache: variablesFromCache,
            listen: variablesListen,
          },
          async () => {
            await writeSiteWideChange({
              firestore,
              user,
              hostId,
              write: (batch) =>
                batch.set(
                  doc(firestore, 'hosts', hostId, 'variables', draft.id),
                  {
                    ...fields,
                    updatedAt: Timestamp.now(),
                    // A sample the owner saves becomes theirs (AGL-4285).
                    ...(madeOwn ? { [SAMPLE_RECORD_FIELD]: deleteField() } : {}),
                  },
                  { merge: true },
                ),
            })
          },
        )
        // Before `setDraft(null)`, so a refusal keeps the dialog open with
        // what was typed. A save that silently does nothing sends the user
        // back to retype a form that will be refused again just as quietly.
        if (!verdict.ok) {
          return void enqueueSnackbar(verdict.message, {
            variant: 'warning',
            persist: false,
          })
        }
      } else {
        // New variable rides the quota-enforcing resources API (AGL-473).
        await createHostResource({ hostId, resource: 'variable', data: fields })
        // A create moves the count and the aggregate is a one-shot — the
        // listener refreshes the ROWS for free, the count has to be asked
        // again or the cap drifts stale for the rest of the session.
        setVariableCountEpoch((epoch) => epoch + 1)
      }
      setDraft(null)
      enqueueSnackbar(
        `Saved — use {{${draft.name}}} in any text to bind it`,
        { variant: 'success', persist: false },
      )
    } catch (error: any) {
      console.error(error)
      enqueueSnackbar(error?.message ?? 'An error has occurred', {
        variant: 'error',
        allowDuplicate: true,
      })
    }
  }, [
    setDraft,
    user,
    draft,
    validName,
    variables,
    nameTaken,
    firestore,
    hostId,
    createHostResource,
    enqueueSnackbar,
    variablesStatus,
    variablesFromCache,
    variablesListen,
  ])

  const handleShowUsage = useCallback(
    (variable: any) => async () => {
      setUsageLoading(variable.$id)
      const result = await fetchWhereUsed(user as any, {
        hostId,
        kind: 'variable',
        id: variable.$id,
        name: variable.name,
      })
      setUsageLoading(null)
      setUsage({ name: variable.name, result })
    },
    [user, hostId],
  )

  const handleDelete = useCallback(
    (variable: any) => async () => {
      // Real dependents warning (AGL-187) instead of the generic copy.
      const scan = await fetchWhereUsed(user as any, {
        hostId,
        kind: 'variable',
        id: variable.$id,
        name: variable.name,
      })
      const confirmed = await confirm({
        title: 'Delete this variable?',
        description: scan.total
          ? `"${variable.name}" is used in ${summarizeDependents(scan)}. ` +
            'Those bindings will render as empty or literal tokens after ' +
            'the next publish.'
          : `"${variable.name}" is not referenced by any published ` +
            'page, layout, or workflow.',
        confirmationText: 'Delete',
        confirmationButtonProps: { color: 'error' },
      })
        .then(() => true)
        .catch(() => false)
      if (!confirmed) return
      await writeSiteWideChange({
        firestore,
        user,
        hostId,
        write: (batch) =>
          batch.update(
            doc(firestore, 'hosts', hostId, 'variables', variable.$id),
            { deletedAt: Timestamp.now() },
          ),
      })
      // Deleting frees the slot (AGL-3918), so the head-count is re-read.
      setVariableCountEpoch((epoch) => epoch + 1)
      enqueueSnackbar('Variable deleted', {
        variant: 'success',
        persist: false,
      })
    },
    [user, confirm, firestore, hostId, enqueueSnackbar],
  )

  // A press while Save is held is kept, and saves once confirmed (AGL-4047).
  const held = useHeldSave(handleSave, {
    checking: draftChecking,
    subject: 'variable',
    onRefused: (message) => enqueueSnackbar(message, { variant: 'warning', persist: false }),
  })

  return (
    <CardDisplay
      header={'Variables'}
      help={pluginDocsHelp('bindings', { anchor: '#typed-variables' })}
      // Another way to start a variable (AGL-3603), in the card's header.
      actions={
        ExtensionZone ? (
          <ExtensionZone
            slot={HOST_LOGIC_ZONE.id}
            hostId={hostId}
            orgId={org?.$id}
            kind="variable"
            propose={propose}
          />
        ) : null
      }
      contentGutterX
      contentGutterY
    >
      <Stack spacing={1}>
        {variables.length === 0 ? (
          <Typography variant="body2" color="text.secondary">
            {'Define typed values once and put them into any text with ' +
              'Insert data in the Besigner — change the variable, every ' +
              'page updates on the next publish.'}
          </Typography>
        ) : (
          visibleVariables.map((variable: any) => (
            <Stack
              key={variable.$id}
              direction="row"
              spacing={1}
              sx={{ alignItems: 'center' }}
            >
              <Stack sx={{ flex: 1, minWidth: 0 }}>
                <Typography variant="body2" noWrap>
                  {variable.name}
                </Typography>
                <Typography variant="caption" color="text.secondary" noWrap>
                  {`${HOST_VARIABLE_TYPE_LABELS[variable.type as HostVariableType] ?? variable.type} · ${
                    formatVariableValue(variable as HostVariable) || '—'
                  }`}
                </Typography>
              </Stack>
              {isSampleRecord(variable) ? (
                <Tooltip title={SAMPLE_DATA_NOTE}>
                  <Chip label="Sample" size="small" color="info" variant="outlined" />
                </Tooltip>
              ) : null}
              <Button
                size="small"
                disabled={usageLoading === variable.$id}
                onClick={handleShowUsage(variable)}
              >
                {usageLoading === variable.$id ? 'Scanning…' : 'Usage'}
              </Button>
              <Button
                size="small"
                onClick={() => setDraft(variableDraftOf(variable))}
              >
                {'Edit'}
              </Button>
              <Button
                size="small"
                color="error"
                onClick={handleDelete(variable)}
              >
                {'Delete'}
              </Button>
            </Stack>
          ))
        )}
        {variables.length === 0 ? null : (
          <ListPagination
            page={page}
            pageSize={pageSize}
            rowCount={visibleVariables.length}
            // The variables the card HOLDS. Not `variableCount`, which is the
            // site's total including soft-deleted rows and answers the quota's
            // question rather than the reader's.
            count={variables.length}
            onPageChange={setPage}
            onPageSizeChange={setPageSize}
          />
        )}
        {variablesTruncated ? (
          <Alert severity="info">
            {`Showing ${VARIABLE_CEILING} variables, ordered by id. This site ` +
              'has more — the duplicate-name check below only covers the ' +
              'ones listed here, so a name may already be taken by one that ' +
              'is not.'}
          </Alert>
        ) : null}
        <Button
          size="small"
          color="primary"
          sx={{ alignSelf: 'flex-start' }}
          onClick={() => {
            // Plan cap (AGL-99): dark-launch — plan-less workspaces uncapped.
            // The site's variables, not this page of them (AGL-1716).
            const quota = checkQuota(org, 'variablesPerHost', variableCount)
            if (!quota.allowed) {
              return void enqueueSnackbar(
                `Variable limit reached (${quota.limit}) — upgrade in Billing`,
                { variant: 'warning', persist: false },
              )
            }
            setDraft({
              id: null,
              name: '',
              type: 'text',
              value: '',
              workflowId: '',
              workflowName: '',
            })
          }}
        >
          {'Add variable'}
        </Button>
      </Stack>
      <Dialog
        open={Boolean(draft)}
        onClose={() => setDraft(null)}
        maxWidth="xs"
        fullWidth
      >
        <DialogTitle>
          {draft?.id ? 'Edit Variable' : 'Add Variable'}
        </DialogTitle>
        <DialogContent
          sx={{ display: 'flex', flexDirection: 'column', gap: 2, pt: 1 }}
        >
          <TextField
            label="Name"
            helperText={
              nameTaken
                ? 'A variable with this name already exists'
                : 'Used to identify the variable'
            }
            error={(Boolean(draft?.name) && !validName) || nameTaken}
            value={draft?.name ?? ''}
            onChange={(event) =>
              setDraft((prev) =>
                prev
                  ? {
                      ...prev,
                      name: event.target.value.replace(
                        /[^a-zA-Z0-9_]/g,
                        '',
                      ),
                    }
                  : prev,
              )
            }
            size="small"
            autoFocus
            sx={{ mt: 1 }}
          />
          <TextField
            label="Type"
            value={draft?.type ?? 'text'}
            onChange={(event) =>
              setDraft((prev) =>
                prev
                  ? {
                      ...prev,
                      type: event.target.value as HostVariableType,
                      value: '',
                    }
                  : prev,
              )
            }
            size="small"
            select
          >
            {Object.entries(HOST_VARIABLE_TYPE_LABELS).map(
              ([value, label]) => (
                <MenuItem key={value} value={value}>
                  {label}
                </MenuItem>
              ),
            )}
          </TextField>
          {draft ? (
            <VariableValueField
              draft={draft}
              onChange={(value) =>
                setDraft((prev) => (prev ? { ...prev, value } : prev))
              }
            />
          ) : null}
          <TextField
            select
            label="Computed from workflow (optional)"
            helperText={
              workflowOptionsTruncated
                ? `Showing ${WORKFLOW_OPTION_CEILING} workflows, ordered by ` +
                  'id. This site has more, so one of them is not offered here.'
                : 'Pick a workflow — its result becomes this ' +
                  'variable\u2019s value at render; the value above is the ' +
                  'fallback (AGL-129)'
            }
            value={
              draft?.workflowId ||
              workflowOptions.find(
                (option) => option.name === draft?.workflowName,
              )?.id ||
              ''
            }
            onChange={(event) =>
              setDraft((prev) =>
                prev
                  ? {
                      ...prev,
                      workflowId: event.target.value,
                      workflowName:
                        workflowOptions.find(
                          (option) => option.id === event.target.value,
                        )?.name ?? '',
                    }
                  : prev,
              )
            }
            size="small"
          >
            <MenuItem value="">{'None'}</MenuItem>
            {workflowOptions.map((option) => (
              <MenuItem key={option.id} value={option.id}>
                {option.name}
              </MenuItem>
            ))}
          </TextField>
        </DialogContent>
        <DialogActions>
          {draftChecking ? (
            <Typography variant="body2" color="text.secondary" role="status" sx={{ mr: 'auto' }}>
              {seedCheckingText('variable')}
            </Typography>
          ) : null}
          <Button onClick={() => setDraft(null)}>{'Cancel'}</Button>
          <Button
            variant="contained"
            color="primary"
            disabled={!validName || nameTaken || held.saving}
            onClick={held.press}
          >
            {heldSaveLabel(held, 'Save variable')}
          </Button>
        </DialogActions>
      </Dialog>
      <WhereUsedDialog
        hostId={hostId}
        usage={usage}
        onClose={() => setUsage(null)}
      />
    </CardDisplay>
  )
}
HostVariablesCard.displayName = 'HostVariablesCard'

export default HostVariablesCard
