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
  evaluateHostFunction,
  FUNCTION_BUILTIN_NAMES,
  type FunctionComparator,
  functionGlobals,
  functionReferencedNames,
  type FunctionValueType,
  type HostFunction,
  type HostFunctionParameter,
  type HostVariable,
  pluginDocsHelp,
  VARIABLE_NAME_PATTERN,
} from '@aglyn/aglyn'
/*
 * The MODULE, not the barrel, for the two PURE helpers — every spec that
 * renders this card mocks `@aglyn/tenant-feature-instance` wholesale to stage
 * its Firestore hooks, and a query builder imported through that barrel
 * disappears under the mock. Neither of these is a hook.
 */
import {
  ceilingedWindow,
  collectionCeiling,
} from '@aglyn/tenant-feature-instance/hooks/host-collection-queries'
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
  Divider,
  IconButton,
  MenuItem,
  Stack,
  Switch,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material'
import {
  collection,
  deleteField,
  doc,
  getDocs,
  limit,
  query,
} from 'firebase/firestore'
import { getLiveCountFromServer } from '@aglyn/aglyn/app-utils/live-document-count.client'
import { useCallback, useEffect, useMemo, useState } from 'react'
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
import { ParameterChoicesEditor } from './parameter-choices-editor.component'
import WhereUsedDialog from './where-used-dialog.component'
import { FormulaBuilderButton } from './formula-builder.component'
import { formulaNames } from '../model/formula-names'
import { useConsoleWidgetSlot } from '@aglyn/aglyn/app-utils/console-widget-slot-context'
import {
  HOST_LOGIC_ZONE,
  LOGIC_FUNCTION_EDITOR_ZONE,
  type LogicProposal,
} from './logic-zones'
import {
  fetchWhereUsed,
  summarizeDependents,
  type WhereUsedResult,
} from '@aglyn/aglyn/app-utils/where-used'

/**
 * How many functions the card reads.
 *
 * A CEILING, not a page size — see the query, which explains why this list
 * cannot be paged by the server without making the duplicate-name check lie.
 */
const FUNCTION_CEILING = 100

export interface HostFunctionsCardProps {
  hostId: string
  /** Resolved entitlement source for quota checks (AGL-395). */
  org?: Partial<AglynOrgBilling>
}

const VALUE_TYPES: { value: FunctionValueType; label: string }[] = [
  { value: 'number', label: 'Number' },
  { value: 'text', label: 'Text' },
  { value: 'boolean', label: 'True/false' },
]

const COMPARATORS: FunctionComparator[] = ['==', '!=', '<', '<=', '>', '>=']

interface FunctionDraft extends HostFunction {
  id: string | null
}

function emptyDraft(): FunctionDraft {
  return {
    id: null,
    name: '',
    parameters: [{ name: 'P1', type: 'number', required: true }],
    variables: [{ name: 'P3', type: 'number' }],
    operations: [
      {
        if: { left: '', comparator: '<=', right: '' },
        then: [{ set: '', expression: '' }],
        otherwise: [],
      },
    ],
    returnValue: '',
  }
}

/**
 * What a VISITOR meets for one parameter (AGL-3202): the label above the
 * input, what it starts with, and — for a question with fixed answers — the
 * choices, one row each (AGL-3768). Empty fields are dropped from the
 * definition rather than stored as empty strings, so a function nobody has
 * dressed for visitors saves exactly the shape it always did.
 *
 * "Starts as" is picked, not typed, wherever there is a list to pick from:
 * the choices when there are any, on or off for a true/false.
 */
function ParameterAudienceFields(props: {
  parameter: HostFunctionParameter
  onChange: (next: HostFunctionParameter) => void
}) {
  const { parameter, onChange } = props
  const assign = (field: 'label' | 'defaultValue', value: string) => {
    const next = { ...parameter }
    if (value) next[field] = value
    else delete next[field]
    onChange(next)
  }
  const options = parameter.options ?? []
  const startsAsChoices: { value: string; label: string }[] | null =
    parameter.type === 'boolean'
      ? [
          { value: 'true', label: 'On' },
          { value: 'false', label: 'Off' },
        ]
      : options.length
        ? options.map((option) => ({
            value: option.value,
            label: option.label ?? option.value,
          }))
        : null
  return (
    <Stack spacing={1}>
      <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
        <Typography
          variant="body2"
          color="text.secondary"
          sx={{ width: 110, flexShrink: 0 }}
          noWrap
        >
          {parameter.name || '—'}
        </Typography>
        <TextField
          label="Label"
          placeholder={parameter.name}
          value={parameter.label ?? ''}
          onChange={(event) => assign('label', event.target.value.slice(0, 80))}
          size="small"
          sx={{ flex: 2 }}
        />
        {startsAsChoices ? (
          <TextField
            select
            label="Starts as"
            value={
              startsAsChoices.some(
                (choice) => choice.value === parameter.defaultValue,
              )
                ? parameter.defaultValue
                : ''
            }
            onChange={(event) => assign('defaultValue', event.target.value)}
            size="small"
            sx={{ flex: 1 }}
          >
            <MenuItem value="">
              <em>{'Nothing chosen'}</em>
            </MenuItem>
            {startsAsChoices.map((choice) => (
              <MenuItem key={choice.value} value={choice.value}>
                {choice.label}
              </MenuItem>
            ))}
          </TextField>
        ) : (
          <TextField
            label="Starts as"
            value={parameter.defaultValue ?? ''}
            onChange={(event) =>
              assign(
                'defaultValue',
                parameter.type === 'number'
                  ? event.target.value.replace(/[^0-9.-]/g, '')
                  : event.target.value.slice(0, 120),
              )
            }
            slotProps={
              parameter.type === 'number'
                ? { htmlInput: { inputMode: 'decimal' } }
                : undefined
            }
            size="small"
            sx={{ flex: 1 }}
          />
        )}
      </Stack>
      {parameter.type === 'boolean' ? null : (
        <ParameterChoicesEditor
          parameterName={parameter.name}
          type={parameter.type}
          options={parameter.options}
          onChange={(nextOptions) => {
            const next = { ...parameter }
            if (nextOptions.length) next.options = nextOptions
            else delete next.options
            // A start that is no longer a choice would preselect nothing.
            if (
              nextOptions.length &&
              next.defaultValue !== undefined &&
              !nextOptions.some((option) => option.value === next.defaultValue)
            ) {
              delete next.defaultValue
            }
            onChange(next)
          }}
        />
      )}
    </Stack>
  )
}

/** Small labelled row header matching the mockup's section styling. */
function SectionLabel(props: { children: string }) {
  return (
    <Typography variant="overline" color="text.secondary">
      {props.children}
    </Typography>
  )
}

/**
 * No-code function builder (Component Builder, AGL-92): the mockup's Edit
 * Function dialog — Parameters with required toggles, local Variables,
 * numbered conditional operation cards (If below is TRUE / Then do this /
 * Otherwise do this), a Return value select, and a test-run panel driving
 * the shared evaluator. Definitions persist to `hosts/{hostId}/functions`;
 * prop/event wiring lands with AGL-93.
 */
/** A stored function as the editor holds it. */
function functionDraftOf(definition: any): FunctionDraft {
  return {
    id: definition.$id,
    name: definition.name ?? '',
    parameters: definition.parameters ?? [],
    variables: definition.variables ?? [],
    operations: definition.operations ?? [],
    returnValue: definition.returnValue ?? '',
  }
}

export function HostFunctionsCard(props: HostFunctionsCardProps) {
  const { hostId } = props
  const firestore = useFirestore()
  const { data: user } = useUser()
  const createHostResource = useHostResourceApi()
  const { enqueueSnackbar } = useSnackbar()
  const { confirm } = useConfirmationContext()
  const { org } = props
  const {
    data: functionDocs,
    status: functionsStatus,
    /**
     * The rows this editor is seeded from are unconfirmed by the server
     * (AGL-1358). Editing destructures a whole stored function into `draft`
     * and writes `{...definition}` back, so `merge: true` protects nothing —
     * the payload is literally every field of the definition. `parameters`
     * and `operations` are arrays, which a merge replaces wholesale rather
     * than diffing, so a cached seed does not lose one edit: it restores that
     * snapshot's entire logic body and parameter list, and every caller's
     * arguments are positional against the list it just reverted.
     */
    fromCache: functionsFromCache,
    listen: functionsListen,
  } = useFirestoreCollection<any>(
    /*
     * ORDERED AND CEILINGED, deliberately not paged by the query (AGL-2501) —
     * the same decision as the variables card beside it, for the same two
     * reasons.
     *
     * `limit(100)` alone is answered in DOCUMENT-ID order, so the window is a
     * pseudo-random hundred that the `localeCompare` below dresses up as an
     * alphabetical list, and nothing said the list was bounded.
     *
     * `collectionCeiling` does not change WHICH hundred — document-id order is
     * what the bare cap already returned. What it changes is that the order is
     * NAMED, so the obvious next edit is caught: ordering on `name` would HIDE
     * every function written without one rather than mis-sorting the list, and
     * `/api/hosts/resources` validates no field for presence while
     * `IMPORTABLE_FIELDS.functions` copies one only if the export carried it.
     *
     * The QUERY is not paged because `nameTaken` below tests the draft against
     * these rows: case-insensitive uniqueness is what keeps legacy
     * `{{fn:name(...)}}` resolution unambiguous (AGL-185), and on a ten-row
     * server page that check would compare a new function against a tenth of
     * the site and create the duplicate it exists to prevent.
     */
    () =>
      collectionCeiling(
        collection(firestore, 'hosts', hostId, 'functions'),
        FUNCTION_CEILING,
      ),
    [firestore, hostId],
    { idField: '$id' },
  )
  const { rows: readFunctions, truncated: functionsTruncated } =
    ceilingedWindow<any>(functionDocs, FUNCTION_CEILING)
  // Sorting is safe here in a way it is not on a paged list: these rows are
  // the whole collection below the ceiling, not a slice of one.
  const functions = useMemo(
    () =>
      readFunctions
        .filter((definition: any) => !definition.deletedAt)
        .sort((a: any, b: any) =>
          String(a.name ?? '').localeCompare(String(b.name ?? '')),
        ),
    [readFunctions],
  )
  // The page is a SLICE: the rows are already in hand and `nameTaken` needs
  // all of them.
  const [page, setPage] = useState(0)
  const [pageSize, setPageSize] = useState(TABLE_PAGE_SIZE_DEFAULT)
  const visibleFunctions = useMemo(
    () => functions.slice(page * pageSize, page * pageSize + pageSize),
    [functions, page, pageSize],
  )
  /**
   * The function HEAD-COUNT is a server aggregate, not the length of the
   * capped listener (AGL-1716, the AGL-1706 shape) — the same fix as the
   * variables card beside it, for the same reason.
   *
   * The listener is `limit(100)` and `functions.length` fed
   * `checkQuota(org, 'functionsPerHost', …)`, whose bands are 1 / 10 / 50 /
   * 250 / 500 / 1,000. Everything from Business up sits above the window, so
   * on those plans the gate compared 100 against hundreds and could never
   * refuse, while `api/hosts/resources` counted the collection and did.
   *
   * LIVE functions, as that route counts them (AGL-3918): a deleted
   * function frees its slot. Every document less the tombstones
   * (`getLiveCountFromServer`). A create or a delete moves the number, so
   * both re-read it.
   */
  const [functionCountEpoch, setFunctionCountEpoch] = useState(0)
  const [serverFunctionCount, setServerFunctionCount] = useState<number | null>(
    null,
  )
  useEffect(() => {
    let active = true
    void getLiveCountFromServer(collection(firestore, 'hosts', hostId, 'functions'))
      .then((count) => {
        if (active) setServerFunctionCount(count)
      })
      .catch(() => {
        // Falls back to the loaded rows — a LOWER bound and the prior
        // behaviour, never 0, which `checkQuota` would answer as "no usage"
        // on a site that is over its band.
      })
    return () => {
      active = false
    }
  }, [firestore, hostId, functionCountEpoch])
  const functionCount = serverFunctionCount ?? functions.length

  /*
   * The editor's draft, kept as EDITS over the function as the list has it
   * now (AGL-4047): opened from the cache's row, the server's copy replaces
   * it under every field nobody touched, and Done is held until it has.
   */
  const [draft, setDraft] = useSeedDraft<FunctionDraft>((opened) => {
    const row = opened.id
      ? functions.find((definition: any) => definition.$id === opened.id)
      : undefined
    return row ? functionDraftOf(row) : undefined
  })
  const draftChecking =
    Boolean(draft?.id) &&
    isSeedChecking({
      fromCache: functionsFromCache,
      unreadable: functionsStatus === 'error',
    })

  // Where-used dialog (AGL-193).
  const [usage, setUsage] = useState<{
    name: string
    result: WhereUsedResult
  } | null>(null)
  const [usageLoading, setUsageLoading] = useState<string | null>(null)

  const [testArgs, setTestArgs] = useState<Record<string, string>>({})
  const [testResult, setTestResult] = useState<string | null>(null)

  const patch = useCallback(
    (updater: (previous: FunctionDraft) => FunctionDraft) =>
      setDraft((previous) => (previous ? updater(previous) : previous)),
    [setDraft],
  )

  /**
   * The shell's zone renderer (AGL-3603), for what other plugins add beside
   * Add function and inside a saved function's editor; `null` outside the
   * console shell.
   */
  const ExtensionZone = useConsoleWidgetSlot()
  /*
   * Opens a function another plugin proposed in this editor, unsaved: a new
   * one as Add function opens one — so the plan's cap is asked first — and a
   * change to a saved one in place of what the editor holds. Save is the
   * only write.
   */
  const propose = useCallback(
    (proposal: LogicProposal) => {
      if (proposal.kind !== 'function') return false
      if (!proposal.functionId) {
        const quota = checkQuota(org, 'functionsPerHost', functionCount)
        if (!quota.allowed) {
          enqueueSnackbar(`Function limit reached (${quota.limit}) — upgrade in Billing`, {
            variant: 'warning',
            persist: false,
          })
          return false
        }
      }
      setTestArgs({})
      setTestResult(null)
      // A change to a saved function opens on that function and lands as
      // edits over it, so the rest follows the stored row (AGL-4047).
      const row = proposal.functionId
        ? functions.find((definition: any) => definition.$id === proposal.functionId)
        : undefined
      setDraft(null)
      setDraft(row ? functionDraftOf(row) : { ...proposal.definition, id: proposal.functionId })
      if (row) {
        setDraft((opened) => opened && { ...opened, ...proposal.definition, id: proposal.functionId })
      }
      return true
    },
    [org, functionCount, enqueueSnackbar, functions, setDraft],
  )
  /*
   * The saved function the editor has open, named as it is STORED: a rename
   * being typed is not a different function.
   */
  const storedName = draft?.id
    ? functions.find((row: any) => row.$id === draft.id)?.name ?? draft.name
    : null

  const names = [
    ...(draft?.parameters ?? []).map((parameter) => parameter.name),
    ...(draft?.variables ?? []).map((variable) => variable.name),
  ].filter((name) => VARIABLE_NAME_PATTERN.test(name))

  /**
   * The site's variables, for the formula builder's value picker
   * (AGL-3757). Read the first time a builder opens, like the test run's
   * read below, so an author who never builds a formula costs nothing.
   */
  const [siteVariables, setSiteVariables] = useState<HostVariable[] | null>(
    null,
  )
  const loadSiteVariables = useCallback(() => {
    if (siteVariables) return
    setSiteVariables([])
    getDocs(query(collection(firestore, 'hosts', hostId, 'variables'), limit(100)))
      .then((snapshot) => {
        const rows: HostVariable[] = []
        snapshot.forEach((row) => {
          const data = row.data() as HostVariable & { deletedAt?: unknown }
          if (data?.name && !data.deletedAt) rows.push(data)
        })
        setSiteVariables(rows)
      })
      .catch((error) => {
        // The builder still offers the function's own names.
        console.error(error)
      })
  }, [siteVariables, firestore, hostId])
  const formulaNameOptions = formulaNames({
    parameters: draft?.parameters ?? [],
    locals: draft?.variables ?? [],
    siteVariables: siteVariables ?? [],
  })

  // Case-insensitive uniqueness (AGL-185): function names must stay
  // unambiguous for legacy {{fn:name(...)}} token resolution.
  const nameTaken = Boolean(
    draft &&
      functions.some(
        (definition: any) =>
          String(definition.name ?? '').toLowerCase() ===
            draft.name.trim().toLowerCase() && definition.$id !== draft.id,
      ),
  )

  /**
   * A test run sees what a published page sees (AGL-3202): the site
   * variables the draft names. Read on the click, and only when the draft
   * names something outside itself, so opening this card still costs the one
   * functions window and nothing else — a listener here would bill a hundred
   * variable reads to every author who never presses Run.
   */
  const handleTestRun = useCallback(async () => {
    if (!draft) return
    let globals: Record<string, number | string | boolean> = {}
    if (functionReferencedNames(draft).length) {
      try {
        const snapshot = await getDocs(
          query(collection(firestore, 'hosts', hostId, 'variables'), limit(100)),
        )
        const lookup: Record<string, HostVariable> = {}
        snapshot.forEach((row) => {
          const data = row.data() as HostVariable & { deletedAt?: unknown }
          if (data?.name && !data.deletedAt) lookup[row.id] = data
        })
        globals = functionGlobals(draft, lookup)
      } catch (error) {
        // The run still happens: an unreadable variable list reads as the
        // evaluator's own "Unknown name", which names what was missing.
        console.error(error)
      }
    }
    const result = evaluateHostFunction(draft, testArgs, { globals })
    setTestResult(
      result.ok === false
        ? `Error: ${result.error}`
        : `Result: ${String(result.value)}`,
    )
  }, [draft, testArgs, firestore, hostId])

  const handleSave = useCallback(async () => {
    if (!draft || !draft.name.trim() || nameTaken) return
    const { id: draftId, ...definition } = draft
    const fields = { ...definition, name: draft.name.trim().slice(0, 60) }
    try {
      if (draftId) {
        /**
         * Edit stays client-direct (no quota consumed) — and is refused when
         * its seed was never confirmed by the server (AGL-1358). `fields` is
         * the whole definition spread out of the listener row, so `merge:
         * true` has nothing left to protect.
         *
         * The guard WRAPS the write. An early return is a shape you can keep
         * while losing the protection; here the write is only reachable
         * through the verdict.
         */
        const madeOwn = isSampleRecord(functions.find((row: any) => row.$id === draftId))
        const verdict = await writeGuardedBySeed(
          {
            subject: 'function',
            unreadable: functionsStatus === 'error',
            fromCache: functionsFromCache,
            listen: functionsListen,
          },
          async () => {
            await writeSiteWideChange({
              firestore,
              user,
              hostId,
              write: (batch) =>
                batch.set(
                  doc(firestore, 'hosts', hostId, 'functions', draftId),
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
        // the whole edited body and its test run still on screen.
        if (!verdict.ok) {
          return void enqueueSnackbar(verdict.message, {
            variant: 'warning',
            persist: false,
          })
        }
      } else {
        // New function rides the quota-enforcing resources API (AGL-473).
        await createHostResource({ hostId, resource: 'function', data: fields })
        // A create moves the count; the one-shot aggregate below does not
        // refresh itself the way the listener refreshes the rows.
        setFunctionCountEpoch((epoch) => epoch + 1)
      }
      setDraft(null)
      setTestResult(null)
      enqueueSnackbar('Function saved', { variant: 'success', persist: false })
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
    nameTaken,
    functions,
    firestore,
    hostId,
    createHostResource,
    enqueueSnackbar,
    functionsStatus,
    functionsFromCache,
    functionsListen,
  ])

  const handleShowUsage = useCallback(
    (definition: any) => async () => {
      setUsageLoading(definition.$id)
      const result = await fetchWhereUsed(user as any, {
        hostId,
        kind: 'function',
        id: definition.$id,
        name: definition.name,
      })
      setUsageLoading(null)
      setUsage({ name: definition.name, result })
    },
    [user, hostId],
  )

  const handleDelete = useCallback(
    (definition: any) => async () => {
      // Dependents warning (AGL-187): screens/layouts binding the function
      // and workflow steps calling it.
      const scan = await fetchWhereUsed(user as any, {
        hostId,
        kind: 'function',
        id: definition.$id,
        name: definition.name,
      })
      const confirmed = await confirm({
        title: 'Delete this function?',
        description: scan.total
          ? `"${definition.name}" is used in ${summarizeDependents(scan)} ` +
            'and those bindings and workflow steps will stop running.'
          : `"${definition.name}" will no longer be runnable.`,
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
            doc(firestore, 'hosts', hostId, 'functions', definition.$id),
            { deletedAt: Timestamp.now() },
          ),
      })
      // Deleting frees the slot (AGL-3918), so the head-count is re-read.
      setFunctionCountEpoch((epoch) => epoch + 1)
      enqueueSnackbar('Function deleted', {
        variant: 'success',
        persist: false,
      })
    },
    [user, confirm, firestore, hostId, enqueueSnackbar],
  )

  const setRow = (
    section: 'then' | 'otherwise',
    operationIndex: number,
    rowIndex: number,
    key: 'set' | 'expression',
    value: string,
  ) =>
    patch((previous) => {
      const operations = previous.operations.map((operation, index) =>
        index === operationIndex
          ? {
              ...operation,
              [section]: operation[section].map((row, index2) =>
                index2 === rowIndex ? { ...row, [key]: value } : row,
              ),
            }
          : operation,
      )
      return { ...previous, operations }
    })

  const renderSetRows = (section: 'then' | 'otherwise', operationIndex: number) => {
    const operation = draft?.operations[operationIndex]
    if (!operation) return null
    return (
      <Stack spacing={1}>
        {operation[section].map((row, rowIndex) => (
          <Stack
            key={rowIndex}
            direction="row"
            spacing={1}
            sx={{ alignItems: 'center' }}
          >
            <Typography variant="caption">{'SET'}</Typography>
            <TextField
              value={row.set}
              onChange={(event) =>
                setRow(section, operationIndex, rowIndex, 'set', event.target.value)
              }
              size="small"
              select
              sx={{ minWidth: 90 }}
            >
              {names.map((name) => (
                <MenuItem key={name} value={name}>
                  {name}
                </MenuItem>
              ))}
            </TextField>
            <Typography variant="caption">{'equal to'}</Typography>
            <TextField
              value={row.expression}
              placeholder="P1 + P2"
              onChange={(event) =>
                setRow(
                  section,
                  operationIndex,
                  rowIndex,
                  'expression',
                  event.target.value,
                )
              }
              size="small"
              sx={{ flex: 1 }}
            />
            <FormulaBuilderButton
              current={row.expression}
              names={formulaNameOptions}
              onOpen={loadSiteVariables}
              onUse={(expression) =>
                setRow(section, operationIndex, rowIndex, 'expression', expression)
              }
            />
            <IconButton
              size="small"
              aria-label="remove operation row"
              onClick={() =>
                patch((previous) => ({
                  ...previous,
                  operations: previous.operations.map((op, index) =>
                    index === operationIndex
                      ? {
                          ...op,
                          [section]: op[section].filter(
                            (_, index2) => index2 !== rowIndex,
                          ),
                        }
                      : op,
                  ),
                }))
              }
            >
              {'×'}
            </IconButton>
          </Stack>
        ))}
        <Button
          size="small"
          sx={{ alignSelf: 'flex-start' }}
          onClick={() =>
            patch((previous) => ({
              ...previous,
              operations: previous.operations.map((op, index) =>
                index === operationIndex
                  ? {
                      ...op,
                      [section]: [...op[section], { set: '', expression: '' }],
                    }
                  : op,
              ),
            }))
          }
        >
          {'Add set'}
        </Button>
      </Stack>
    )
  }

  // A press while Save is held is kept, and saves once confirmed (AGL-4047).
  const held = useHeldSave(handleSave, {
    checking: draftChecking,
    subject: 'function',
    onRefused: (message) => enqueueSnackbar(message, { variant: 'warning', persist: false }),
  })

  return (
    <CardDisplay
      header={'Functions'}
      help={pluginDocsHelp('bindings', { anchor: '#functions-card' })}
      // Another way to start a function (AGL-3603), in the card's header.
      actions={
        ExtensionZone ? (
          <ExtensionZone
            slot={HOST_LOGIC_ZONE.id}
            hostId={hostId}
            orgId={org?.$id}
            kind="function"
            propose={propose}
          />
        ) : null
      }
      contentGutterX
      contentGutterY
    >
      <Stack spacing={1}>
        {functions.length === 0 ? (
          <Typography variant="body2" color="text.secondary">
            {'Build no-code logic: parameters in, conditional operations, ' +
              'a value out. Wire functions into components and workflows ' +
              'as the builder grows.'}
          </Typography>
        ) : (
          visibleFunctions.map((definition: any) => (
            <Stack
              key={definition.$id}
              direction="row"
              spacing={1}
              sx={{ alignItems: 'center' }}
            >
              <Stack sx={{ flex: 1, minWidth: 0 }}>
                <Typography variant="body2" noWrap>
                  {definition.name}
                </Typography>
                <Typography variant="caption" color="text.secondary" noWrap>
                  {`${(definition.parameters ?? []).map((p: any) => p.name).join(', ') || 'no parameters'} → ${definition.returnValue || '—'}`}
                </Typography>
              </Stack>
              {isSampleRecord(definition) ? (
                <Tooltip title={SAMPLE_DATA_NOTE}>
                  <Chip label="Sample" size="small" color="info" variant="outlined" />
                </Tooltip>
              ) : null}
              <Button
                size="small"
                disabled={usageLoading === definition.$id}
                onClick={handleShowUsage(definition)}
              >
                {usageLoading === definition.$id ? 'Scanning…' : 'Usage'}
              </Button>
              <Button
                size="small"
                onClick={() => {
                  setTestArgs({})
                  setTestResult(null)
                  setDraft(functionDraftOf(definition))
                }}
              >
                {'Edit'}
              </Button>
              <Button
                size="small"
                color="error"
                onClick={handleDelete(definition)}
              >
                {'Delete'}
              </Button>
            </Stack>
          ))
        )}
        {functions.length === 0 ? null : (
          <ListPagination
            page={page}
            pageSize={pageSize}
            rowCount={visibleFunctions.length}
            // The functions the card HOLDS. Not `functionCount`, which is the
            // site's total including soft-deleted rows and answers the quota's
            // question rather than the reader's.
            count={functions.length}
            onPageChange={setPage}
            onPageSizeChange={setPageSize}
          />
        )}
        {functionsTruncated ? (
          <Alert severity="info">
            {`Showing ${FUNCTION_CEILING} functions, ordered by id. This site ` +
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
            // The site's functions, not this page of them (AGL-1716).
            const quota = checkQuota(org, 'functionsPerHost', functionCount)
            if (!quota.allowed) {
              return void enqueueSnackbar(
                `Function limit reached (${quota.limit}) — upgrade in Billing`,
                { variant: 'warning', persist: false },
              )
            }
            setTestArgs({})
            setTestResult(null)
            setDraft(emptyDraft())
          }}
        >
          {'Add function'}
        </Button>
      </Stack>

      <Dialog
        open={Boolean(draft)}
        onClose={() => setDraft(null)}
        maxWidth="sm"
        fullWidth
      >
        <DialogTitle>
          {draft?.id ? 'Edit Function' : 'Add Function'}
        </DialogTitle>
        <DialogContent
          sx={{ display: 'flex', flexDirection: 'column', gap: 1.5, pt: 1 }}
        >
          {ExtensionZone && draft?.id && storedName != null ? (
            <ExtensionZone
              slot={LOGIC_FUNCTION_EDITOR_ZONE.id}
              hostId={hostId}
              orgId={org?.$id}
              target={{ id: draft.id, name: storedName }}
              propose={propose}
            />
          ) : null}
          <TextField
            label="Name"
            helperText={
              nameTaken
                ? 'A function with this name already exists'
                : 'Used to identify the function'
            }
            error={nameTaken}
            value={draft?.name ?? ''}
            onChange={(event) =>
              patch((previous) => ({ ...previous, name: event.target.value }))
            }
            size="small"
            autoFocus
            sx={{ mt: 1 }}
          />

          <SectionLabel>{'Parameters'}</SectionLabel>
          {(draft?.parameters ?? []).map((parameter, index) => (
            <Stack
              key={index}
              direction="row"
              spacing={1}
              sx={{ alignItems: 'center' }}
            >
              <TextField
                label="Name"
                value={parameter.name}
                onChange={(event) =>
                  patch((previous) => ({
                    ...previous,
                    parameters: previous.parameters.map((p, index2) =>
                      index2 === index
                        ? {
                            ...p,
                            name: event.target.value.replace(
                              /[^a-zA-Z0-9_]/g,
                              '',
                            ),
                          }
                        : p,
                    ),
                  }))
                }
                size="small"
                sx={{ width: 110 }}
              />
              <TextField
                label="Type"
                value={parameter.type}
                onChange={(event) =>
                  patch((previous) => ({
                    ...previous,
                    parameters: previous.parameters.map((p, index2) =>
                      index2 === index
                        ? { ...p, type: event.target.value as FunctionValueType }
                        : p,
                    ),
                  }))
                }
                size="small"
                select
                sx={{ width: 130 }}
              >
                {VALUE_TYPES.map((type) => (
                  <MenuItem key={type.value} value={type.value}>
                    {type.label}
                  </MenuItem>
                ))}
              </TextField>
              <Stack
                direction="row"
                spacing={0.5}
                sx={{ alignItems: 'center', flex: 1 }}
              >
                <Typography variant="caption" color="text.secondary">
                  {'Required'}
                </Typography>
                <Switch
                  size="small"
                  checked={Boolean(parameter.required)}
                  onChange={(event) =>
                    patch((previous) => ({
                      ...previous,
                      parameters: previous.parameters.map((p, index2) =>
                        index2 === index
                          ? { ...p, required: event.target.checked }
                          : p,
                      ),
                    }))
                  }
                />
              </Stack>
              <IconButton
                size="small"
                aria-label="remove parameter"
                onClick={() =>
                  patch((previous) => ({
                    ...previous,
                    parameters: previous.parameters.filter(
                      (_, index2) => index2 !== index,
                    ),
                  }))
                }
              >
                {'×'}
              </IconButton>
            </Stack>
          ))}
          <Button
            size="small"
            sx={{ alignSelf: 'flex-start' }}
            onClick={() =>
              patch((previous) => ({
                ...previous,
                parameters: [
                  ...previous.parameters,
                  {
                    name: `P${previous.parameters.length + 1}`,
                    type: 'number',
                    required: false,
                  },
                ],
              }))
            }
          >
            {'Add parameter'}
          </Button>

          {(draft?.parameters ?? []).length ? (
            <>
              <SectionLabel>{'What visitors see'}</SectionLabel>
              <Typography variant="caption" color="text.secondary">
                {'Used by a Function Widget on a page. A parameter with ' +
                  'choices is asked as a list — Add choice gives it one — a ' +
                  'number as a number box and a true/false as a switch.'}
              </Typography>
              {(draft?.parameters ?? []).map((parameter, index) => (
                <ParameterAudienceFields
                  // Keyed by position: the name is being edited one row up.
                  key={index}
                  parameter={parameter}
                  onChange={(next) =>
                    patch((previous) => ({
                      ...previous,
                      parameters: previous.parameters.map((p, index2) =>
                        index2 === index ? next : p,
                      ),
                    }))
                  }
                />
              ))}
            </>
          ) : null}

          <SectionLabel>{'Variables'}</SectionLabel>
          {(draft?.variables ?? []).map((variable, index) => (
            <Stack
              key={index}
              direction="row"
              spacing={1}
              sx={{ alignItems: 'center' }}
            >
              <TextField
                label="Name"
                value={variable.name}
                onChange={(event) =>
                  patch((previous) => ({
                    ...previous,
                    variables: previous.variables.map((v, index2) =>
                      index2 === index
                        ? {
                            ...v,
                            name: event.target.value.replace(
                              /[^a-zA-Z0-9_]/g,
                              '',
                            ),
                          }
                        : v,
                    ),
                  }))
                }
                size="small"
                sx={{ width: 110 }}
              />
              <TextField
                label="Type"
                value={variable.type}
                onChange={(event) =>
                  patch((previous) => ({
                    ...previous,
                    variables: previous.variables.map((v, index2) =>
                      index2 === index
                        ? { ...v, type: event.target.value as FunctionValueType }
                        : v,
                    ),
                  }))
                }
                size="small"
                select
                sx={{ width: 130 }}
              >
                {VALUE_TYPES.map((type) => (
                  <MenuItem key={type.value} value={type.value}>
                    {type.label}
                  </MenuItem>
                ))}
              </TextField>
              <IconButton
                size="small"
                aria-label="remove variable"
                sx={{ ml: 'auto' }}
                onClick={() =>
                  patch((previous) => ({
                    ...previous,
                    variables: previous.variables.filter(
                      (_, index2) => index2 !== index,
                    ),
                  }))
                }
              >
                {'×'}
              </IconButton>
            </Stack>
          ))}
          <Button
            size="small"
            sx={{ alignSelf: 'flex-start' }}
            onClick={() =>
              patch((previous) => ({
                ...previous,
                variables: [
                  ...previous.variables,
                  { name: `V${previous.variables.length + 1}`, type: 'number' },
                ],
              }))
            }
          >
            {'Add variable'}
          </Button>

          <SectionLabel>{'Operations'}</SectionLabel>
          <Typography variant="caption" color="text.secondary">
            {'Press ƒx beside a box to build its formula by picking values — ' +
              'add, smallest of, format as money and more. A box also takes ' +
              'a formula written out: + − × ÷ and parentheses, any site ' +
              'variable by its name (a dictionary’s members as ' +
              'name.member), and ' +
              `${FUNCTION_BUILTIN_NAMES.map((name) => `${name}()`).join(', ')}.`}
          </Typography>
          {(draft?.operations ?? []).map((operation, index) => (
            <Stack
              key={index}
              spacing={1}
              sx={{
                border: 1,
                borderColor: 'divider',
                borderRadius: 1,
                p: 1.5,
              }}
            >
              <Typography variant="caption" color="text.secondary">
                {`${index + 1} · If below is TRUE`}
              </Typography>
              <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
                <TextField
                  value={operation.if.left}
                  placeholder="P1"
                  onChange={(event) =>
                    patch((previous) => ({
                      ...previous,
                      operations: previous.operations.map((op, index2) =>
                        index2 === index
                          ? { ...op, if: { ...op.if, left: event.target.value } }
                          : op,
                      ),
                    }))
                  }
                  size="small"
                  sx={{ flex: 1 }}
                />
                <FormulaBuilderButton
                  current={operation.if.left}
                  names={formulaNameOptions}
                  onOpen={loadSiteVariables}
                  onUse={(expression) =>
                    patch((previous) => ({
                      ...previous,
                      operations: previous.operations.map((op, index2) =>
                        index2 === index
                          ? { ...op, if: { ...op.if, left: expression } }
                          : op,
                      ),
                    }))
                  }
                />
                <TextField
                  value={operation.if.comparator}
                  onChange={(event) =>
                    patch((previous) => ({
                      ...previous,
                      operations: previous.operations.map((op, index2) =>
                        index2 === index
                          ? {
                              ...op,
                              if: {
                                ...op.if,
                                comparator: event.target
                                  .value as FunctionComparator,
                              },
                            }
                          : op,
                      ),
                    }))
                  }
                  size="small"
                  select
                  sx={{ width: 84 }}
                >
                  {COMPARATORS.map((comparator) => (
                    <MenuItem key={comparator} value={comparator}>
                      {comparator}
                    </MenuItem>
                  ))}
                </TextField>
                <TextField
                  value={operation.if.right}
                  placeholder="P2"
                  onChange={(event) =>
                    patch((previous) => ({
                      ...previous,
                      operations: previous.operations.map((op, index2) =>
                        index2 === index
                          ? { ...op, if: { ...op.if, right: event.target.value } }
                          : op,
                      ),
                    }))
                  }
                  size="small"
                  sx={{ flex: 1 }}
                />
                <FormulaBuilderButton
                  current={operation.if.right}
                  names={formulaNameOptions}
                  onOpen={loadSiteVariables}
                  onUse={(expression) =>
                    patch((previous) => ({
                      ...previous,
                      operations: previous.operations.map((op, index2) =>
                        index2 === index
                          ? { ...op, if: { ...op.if, right: expression } }
                          : op,
                      ),
                    }))
                  }
                />
              </Stack>
              <Typography variant="caption" color="text.secondary">
                {'Then do this'}
              </Typography>
              {renderSetRows('then', index)}
              <Typography variant="caption" color="text.secondary">
                {'Otherwise do this'}
              </Typography>
              {renderSetRows('otherwise', index)}
            </Stack>
          ))}
          <Button
            size="small"
            sx={{ alignSelf: 'flex-start' }}
            onClick={() =>
              patch((previous) => ({
                ...previous,
                operations: [
                  ...previous.operations,
                  {
                    if: { left: '', comparator: '<=', right: '' },
                    then: [{ set: '', expression: '' }],
                    otherwise: [],
                  },
                ],
              }))
            }
          >
            {'Add operation'}
          </Button>

          <TextField
            label="Return value"
            value={draft?.returnValue ?? ''}
            onChange={(event) =>
              patch((previous) => ({
                ...previous,
                returnValue: event.target.value,
              }))
            }
            size="small"
            select
          >
            {names.map((name) => (
              <MenuItem key={name} value={name}>
                {name}
              </MenuItem>
            ))}
          </TextField>

          <Divider />
          <SectionLabel>{'Test run'}</SectionLabel>
          <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap' }}>
            {(draft?.parameters ?? []).map((parameter) => (
              <TextField
                key={parameter.name}
                label={parameter.name}
                value={testArgs[parameter.name] ?? ''}
                onChange={(event) =>
                  setTestArgs((previous) => ({
                    ...previous,
                    [parameter.name]: event.target.value,
                  }))
                }
                size="small"
                sx={{ width: 110 }}
              />
            ))}
            <Button size="small" color="primary" onClick={handleTestRun}>
              {'Run'}
            </Button>
          </Stack>
          {testResult ? (
            <Alert
              severity={testResult.startsWith('Error') ? 'warning' : 'success'}
            >
              {testResult}
            </Alert>
          ) : null}
        </DialogContent>
        <DialogActions>
          {draftChecking ? (
            <Typography variant="body2" color="text.secondary" role="status" sx={{ mr: 'auto' }}>
              {seedCheckingText('function')}
            </Typography>
          ) : null}
          <Button onClick={() => setDraft(null)}>{'Cancel'}</Button>
          <Button
            variant="contained"
            color="primary"
            disabled={!draft?.name.trim() || nameTaken || held.saving}
            onClick={held.press}
          >
            {heldSaveLabel(held, 'Done')}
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
HostFunctionsCard.displayName = 'HostFunctionsCard'

export default HostFunctionsCard
