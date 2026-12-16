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
  ACTION_EVENT_PARAM_NAME_MAX_LENGTH,
  ACTION_MAX_EVENT_PARAMS,
  applyElementVisibility,
  elementCommandsOf,
  canvas,
  checkEntitlement,
  components,
  createResourceUid,
  declaredInteractionSteps,
  ELEMENT_VISIBILITY_MAX_DELAY_MS,
  ensureElementHiddenStyle,
  isClientActionStep,
  isClientStepEntitled,
  isInteractionAttributeAllowed,
  isScreenGroup,
  planLabelGrantingFeature,
  SCROLL_TO_MAX_OFFSET_PX,
  validateInteraction,
  type InteractionStepDeclaration,
} from '@aglyn/aglyn'
// The analytics module is not on the `@aglyn/aglyn` barrel — it is imported by
// the plugin SERVER graph, where the barrel's React contexts break the RSC
// build (AGL-830) — so its constants come from the subpath, as every other
// console call site takes them.
import { ANALYTICS_PARAM_MAX_LENGTH } from '@aglyn/aglyn/app-utils/analytics-events'
import * as Besigner from '@aglyn/besigner'
import { nodeElementSelector } from '@aglyn/besigner-ui'
import { useSnackbar } from '@aglyn/shared-ui-snackstack'
import {
  Alert,
  Button,
  Checkbox,
  Chip,
  Collapse,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  FormControlLabel,
  Link,
  MenuItem,
  Paper,
  Stack,
  TextField,
  Typography,
} from '@mui/material'
import { collection, doc, limit, query, setDoc } from 'firebase/firestore'
import { observer } from 'mobx-react-lite'
import { useCallback, useMemo, useState } from 'react'
import {
  useFirestore,
  useHostResourceApi,
  useOrgPlan,
  writeGuardedBySeed,
  type ListenHandle,
} from '@aglyn/tenant-feature-instance'
import {
  isSeedChecking,
  seedCheckingText,
  useHeldSave,
  useSeedEdits,
} from '@aglyn/tenant-feature-instance/hooks/use-seed-edits'
import { HelpTip } from '@aglyn/shared-ui-jsx'
import { docsHelp } from '../constants/docs-links'
import useFirestoreCollection from '../hooks/use-firestore-collection'
import { buildInteractionCandidate } from './interaction-builder-doc'

export interface InteractionBuilderState {
  /** Existing action id when editing; null for a new interaction. */
  id: string | null
  nodeId: string
  event: string
}

export interface InteractionBuilderDialogProps {
  hostId: string
  state: InteractionBuilderState
  /** Existing action doc when editing. */
  existing?: any
  /**
   * `existing` came from a cached snapshot the server has not confirmed
   * (AGL-1066). Passed in because the listener lives in the provider.
   *
   * Required rather than optional (AGL-1358): an optional prop a caller
   * forgets is a guard that is off while looking present.
   */
  existingFromCache: boolean
  /** That listener, so a save waits on that read alone (AGL-4135). */
  existingListen?: ListenHandle | null
  /**
   * Where the save goes, when it is not the `actions` collection.
   *
   * An interaction authored on an element belongs to the DOCUMENT that holds
   * the element, so the provider hands the dialog a writer that puts it on
   * the node. Everything above this line is unchanged — the same fields, the
   * same validation, the same `candidate`. Only the destination moves.
   *
   * Returning false leaves the dialog open with every step as configured,
   * which is what a refused Firestore write already does.
   */
  onSave?: (candidate: unknown, id: string) => Promise<boolean> | boolean
  onClose: () => void
}

type StepDraft = Record<string, any> & { type: string }

/** The platform's own steps, in the order the picker lists them. */
const PLATFORM_STEP_TYPES: Array<{ value: string; label: string }> = [
  // Element, menu & drawer choreography (AGL-562; menu commands
  // AGL-568) — the nav-menu headliners.
  { value: 'toggleElement', label: 'Show/hide an element' },
  { value: 'showElement', label: 'Show an element' },
  { value: 'hideElement', label: 'Hide an element' },
  { value: 'toggleMenu', label: 'Open/close a menu' },
  { value: 'openMenu', label: 'Open a menu' },
  { value: 'closeMenu', label: 'Close a menu' },
  { value: 'toggleDrawer', label: 'Open/close a drawer' },
  { value: 'openDrawer', label: 'Open a drawer' },
  { value: 'closeDrawer', label: 'Close a drawer' },
  { value: 'toggleClass', label: 'Toggle a class' },
  { value: 'addClass', label: 'Append a class' },
  { value: 'removeClass', label: 'Remove a class' },
  // The semantics half of a hand-built disclosure (AGL-2546). Paired with
  // a show/hide step, these are what let a menu announce itself.
  { value: 'setAttribute', label: 'Set an ARIA or data attribute' },
  { value: 'removeAttribute', label: 'Remove an ARIA or data attribute' },
  // One-target steps (AGL-2867), picked like every target above: the author
  // clicks the element, and never invents an id to link to.
  { value: 'scrollTo', label: 'Scroll to element' },
  { value: 'playVideo', label: 'Play a video' },
  // What an element offers in its schema (AGL-4288): a design studio's
  // "Show the next side", say. Picked like every target, then by name.
  { value: 'elementCommand', label: 'Run an element’s command' },
  { value: 'siteAlert', label: 'Show a message' },
  { value: 'redirect', label: 'Go to a URL' },
  { value: 'trackGaEvent', label: 'Track an analytics event' },
]

/**
 * Every step the picker offers: the platform's own, with each step a plugin
 * declares (`interactionSteps` in `plugins.config.json`) listed after the
 * message step, where the steps that act on a site's records have always
 * been. A step only an automation holds (`offered: false`) — an email, a wait,
 * a CRM write — is the automation editor's, and is not offered here. The
 * builder names no plugin step.
 */
const STEP_TYPES: Array<{ value: string; label: string }> = (() => {
  const at =
    PLATFORM_STEP_TYPES.findIndex((entry) => entry.value === 'siteAlert') + 1
  return [
    ...PLATFORM_STEP_TYPES.slice(0, at),
    ...declaredInteractionSteps()
      .filter((declaration) => declaration.offered !== false)
      .map((declaration) => ({
        value: declaration.type,
        label: declaration.label,
      })),
    ...PLATFORM_STEP_TYPES.slice(at),
  ]
})()

/** The declared steps that pick a record, by the step type they are stored under. */
const DECLARED_PICKS = new Map(
  declaredInteractionSteps()
    .filter((declaration) => declaration.picks)
    .map((declaration) => [declaration.type, declaration]),
)

/** Every declared pick field, cleared when a step changes type. */
const DECLARED_PICK_RESET: Record<string, undefined> = Object.fromEntries(
  [...DECLARED_PICKS.values()].flatMap((declaration) =>
    declaration.picks
      ? [
          [declaration.picks.idField, undefined],
          [declaration.picks.nameField, undefined],
        ]
      : [],
  ),
)

/**
 * The record a declared step acts on (AGL-3080), picked from the collection
 * its plugin declares and stored by id, with the name beside it as a display
 * hint (AGL-261). Read only while such a step is on screen.
 */
function DeclaredStepPicker(props: {
  hostId: string
  declaration: InteractionStepDeclaration
  step: StepDraft
  onChange: (patch: Partial<StepDraft>) => void
}) {
  const { hostId, declaration, step, onChange } = props
  const firestore = useFirestore()
  const picks = declaration.picks as NonNullable<InteractionStepDeclaration['picks']>
  const { data: records } = useFirestoreCollection<any>(
    () =>
      query(
        collection(firestore, 'hosts', hostId, picks.collection),
        limit(picks.limit),
      ),
    [firestore, hostId, picks.collection, picks.limit],
    { idField: '$id' },
  )
  const live = (records ?? []).filter((record: any) => !record.deletedAt)
  return (
    <TextField
      label={picks.label}
      value={step[picks.idField] ?? ''}
      onChange={(inputEvent) => {
        const record = live.find(
          (item: any) => item.$id === inputEvent.target.value,
        )
        onChange({
          [picks.idField]: inputEvent.target.value,
          [picks.nameField]: record?.name,
        })
      }}
      size="small"
      select
      sx={{ flex: 1 }}
    >
      {live.map((record: any) => (
        <MenuItem key={record.$id} value={record.$id}>
          {record.name ?? record.$id}
        </MenuItem>
      ))}
    </TextField>
  )
}

/** Human phrasing for the default interaction name per trigger. */
const TRIGGER_PHRASES: Record<string, string> = {
  elementClick: 'clicked',
  elementHoverEnter: 'hovered',
  elementHoverLeave: 'hover ends',
  elementVisible: 'seen',
}

/** Matches the renderer's stable `[data-aglyn="leaf:<id>"]` selector. */
const LEAF_SELECTOR_RE = /^\[data-aglyn="leaf:(.+)"\]$/

/**
 * The chip shown beside "Pick element" (AGL-574). The default target reads
 * "This element"; a picked leaf resolves to its friendly node label; a
 * hand-typed CSS selector shows verbatim so power users still recognize it.
 */
function targetChipLabel(selector: string, defaultNodeId: string): string {
  const defaultSelector = nodeElementSelector(defaultNodeId)
  if (!selector || selector === defaultSelector) return 'This element'
  const match = LEAF_SELECTOR_RE.exec(selector)
  if (match) {
    return match[1] === defaultNodeId
      ? 'This element'
      : Besigner.pick.nodeElementLabel(match[1])
  }
  return selector
}

/**
 * Target selection for element/class steps (AGL-574): "Pick element" clicks
 * the target directly on the canvas (primary), with the raw CSS selector
 * demoted to a collapsed "Advanced" field (secondary, still fully
 * functional). The picked selector is the node's stable `data-aglyn` leaf
 * selector; a typed selector always overrides it.
 */
function TargetPicker(props: {
  selector: string
  defaultNodeId: string
  onPick: () => void
  onSelectorChange: (value: string) => void
}) {
  const { selector, defaultNodeId, onPick, onSelectorChange } = props
  const defaultSelector = nodeElementSelector(defaultNodeId)
  const isDefault = !selector || selector === defaultSelector
  // Land with Advanced open only when a raw (non-leaf) selector is already
  // in play — the power-user path — so the common case stays uncluttered.
  const [advanced, setAdvanced] = useState(
    () => !isDefault && !LEAF_SELECTOR_RE.test(selector),
  )
  return (
    <Stack spacing={0.5} sx={{ flex: 1 }}>
      <Stack
        useFlexGap
        direction="row"
        spacing={1}
        sx={{ alignItems: 'center', flexWrap: 'wrap' }}
      >
        <Button size="small" variant="outlined" onClick={onPick}>
          {'Pick element'}
        </Button>
        <Chip
          size="small"
          label={targetChipLabel(selector, defaultNodeId)}
          variant={isDefault ? 'outlined' : 'filled'}
          color={isDefault ? 'default' : 'primary'}
          sx={{ maxWidth: 260 }}
        />
      </Stack>
      <Link
        component="button"
        type="button"
        variant="caption"
        underline="hover"
        onClick={() => setAdvanced((open) => !open)}
        sx={{ alignSelf: 'flex-start' }}
      >
        {advanced ? 'Hide custom selector' : 'Use a custom selector'}
      </Link>
      <Collapse in={advanced} unmountOnExit>
        <TextField
          label="Custom selector"
          value={selector}
          onChange={(inputEvent) => onSelectorChange(inputEvent.target.value)}
          size="small"
          fullWidth
          placeholder={defaultSelector}
          helperText="Any CSS selector; a typed selector overrides the picked element"
        />
      </Collapse>
    </Stack>
  )
}

/** Whether this site's plan runs a step type, and the plan that carries it. */
interface StepPlanGate {
  entitled: boolean
  /** Cheapest plan whose base features include the step — "Pro". */
  planLabel: string
}

/**
 * Authored analytics parameters for a `trackGaEvent` step (AGL-1587).
 *
 * Nothing is sanitized here, on purpose. Every pair typed into these fields
 * is delivered by `trackAuthoredEvent`, which runs the shared
 * `sanitizeEventParams` over it — the one sanitizing path — and
 * `validateInteraction` re-runs that same function so a parameter the runtime
 * would strip is named to the author instead of vanishing on a visitor's
 * page. A second set of rules here could only drift from those.
 *
 * The copy is part of the safety story rather than decoration. A parameter is
 * the shortest route a visitor's own details have to an analytics property,
 * so both placeholders name a FIXED label and a FIXED value — never a person,
 * never a form field — and the helper text says so where the author is
 * typing, not in a document they will not open.
 */
function EventParamsEditor(props: {
  params: Record<string, string>
  onChange: (params: Record<string, string> | undefined) => void
}) {
  const { params, onChange } = props
  /**
   * Rows, not the record itself. A record cannot hold two blank keys, and two
   * blank rows are the normal intermediate state of adding a second parameter
   * — `Object.fromEntries` would collapse them and delete a row the author is
   * still filling in. A rename that momentarily collides with another key
   * would do the same.
   */
  const [rows, setRows] = useState<Array<[string, string]>>(() =>
    Object.entries(params),
  )
  const write = (next: Array<[string, string]>) => {
    setRows(next)
    // Only named rows are persisted; an unnamed one is reported per-row below
    // rather than written as a key no record can represent.
    const named = next.filter(([key]) => key.trim())
    onChange(named.length ? Object.fromEntries(named) : undefined)
  }
  const full = rows.length >= ACTION_MAX_EVENT_PARAMS
  return (
    <Stack spacing={1} sx={{ pl: 0.5 }}>
      {rows.map(([key, value], row) => (
        <Stack
          key={row}
          direction="row"
          spacing={1}
          sx={{ alignItems: 'flex-start' }}
        >
          <TextField
            label="Parameter"
            value={key}
            onChange={(inputEvent) =>
              write(
                rows.map((entry, index) =>
                  index === row ? [inputEvent.target.value, value] : entry,
                ),
              )
            }
            size="small"
            sx={{ width: 180 }}
            placeholder="plan"
            error={Boolean(value.trim()) && !key.trim()}
            helperText={
              Boolean(value.trim()) && !key.trim()
                ? 'Name it, or it is not sent'
                : undefined
            }
            slotProps={{
              htmlInput: {
                maxLength: ACTION_EVENT_PARAM_NAME_MAX_LENGTH,
              },
            }}
          />
          <TextField
            label="Value"
            value={value}
            onChange={(inputEvent) =>
              write(
                rows.map((entry, index) =>
                  index === row ? [key, inputEvent.target.value] : entry,
                ),
              )
            }
            size="small"
            sx={{ flex: 1 }}
            placeholder="starter"
            slotProps={{
              htmlInput: { maxLength: ANALYTICS_PARAM_MAX_LENGTH },
            }}
          />
          <Button
            size="small"
            color="error"
            sx={{ mt: 0.5 }}
            onClick={() => write(rows.filter((_entry, index) => index !== row))}
          >
            {'✕'}
          </Button>
        </Stack>
      ))}
      <Stack
        useFlexGap
        direction="row"
        spacing={1}
        sx={{ alignItems: 'center', flexWrap: 'wrap' }}
      >
        <Button
          size="small"
          disabled={full}
          onClick={() => write([...rows, ['', '']])}
        >
          {'Add parameter'}
        </Button>
        <Typography variant="caption" color="text.secondary">
          {full
            ? `An event carries at most ${ACTION_MAX_EVENT_PARAMS} parameters.`
            : 'Fixed labels only — a parameter that carries personal ' +
              'details is stripped before the event is sent.'}
        </Typography>
      </Stack>
    </Stack>
  )
}
EventParamsEditor.displayName = 'EventParamsEditor'

/**
 * Fluent interaction builder (AGL-319): the whole trigger + actions +
 * frequency configuration in one dialog on the canvas — replacing the
 * old "create disabled, finish on the Automation page" detour. Record
 * pickers only for the steps plugins declare (id-based, AGL-261); element/class steps
 * pick their target by clicking it on the canvas (AGL-574) and Test runs
 * class steps against the live canvas DOM.
 */
export function InteractionBuilderDialog(props: InteractionBuilderDialogProps) {
  const { hostId, state, existing, existingFromCache, existingListen, onSave, onClose } = props
  const firestore = useFirestore()
  // Action creation is server-owned since AGL-2266 (the cap); every other
  // action write on this surface stays client-direct.
  const createResource = useHostResourceApi()
  const { enqueueSnackbar } = useSnackbar()

  // Screen picker for redirects (AGL-339): stored by id, rename-safe.
  const { data: screenDocs } = useFirestoreCollection<any>(
    () => query(collection(firestore, 'hosts', hostId, 'screens'), limit(200)),
    [firestore, hostId],
    { idField: '$id' },
  )

  /**
   * The plan that will — or will not — RUN what is authored here (AGL-577).
   *
   * `compileClientAutomations` trims a step this org is not entitled to out of
   * the published payload, so a picker that offers every step regardless
   * produces an interaction that saves, publishes, and never fires, with
   * nothing anywhere saying why. The gate below asks the SAME predicates the
   * compiler filters with, off the org that owns this host — one source, so
   * the picker cannot advertise a step the compiler is about to drop.
   */
  const { org, ready: orgReady } = useOrgPlan(hostId)
  const stepEntitlements = useMemo(
    () => ({
      actionsEntitled: checkEntitlement(org as never, 'actions'),
      allowJs: checkEntitlement(org as never, 'webhooks'),
    }),
    [org],
  )
  /**
   * A server step is not a client step, so `isClientStepEntitled` answers
   * false for one whatever the plan; the compiler dispatches it only for an
   * `actions`-entitled org, which is the arm taken here rather than a second
   * rule written out.
   *
   * Never consulted before `orgReady`: `checkEntitlement(undefined)` resolves
   * the FREE tier rather than "unknown", so claiming anything during the org
   * doc's flight would tell a paying site its plan will not run a step it
   * pays for.
   */
  const stepPlanGate = useCallback(
    (type: string): StepPlanGate => {
      const step = { type }
      return {
        entitled: isClientActionStep(step)
          ? isClientStepEntitled(step, stepEntitlements)
          : stepEntitlements.actionsEntitled,
        planLabel:
          planLabelGrantingFeature(
            type === 'runJs' ? 'webhooks' : 'actions',
          ) ?? 'a higher plan',
      }
    },
    [stepEntitlements],
  )
  /** The gate to render by, or null while the plan is still unknown. */
  const readyStepPlanGate = useCallback(
    (type: string): StepPlanGate | null =>
      orgReady ? stepPlanGate(type) : null,
    [orgReady, stepPlanGate],
  )

  const selector = nodeElementSelector(state.nodeId)
  /**
   * The form's fields as the stored action says them, and what was typed as
   * EDITS over that (AGL-4047). They used to be copied from `existing` once,
   * on mount, and the save writes the whole action, so a field left alone
   * carried whatever the cache served at mount even after the server
   * confirmed something newer. Now a field left alone follows the action as
   * the listener holds it, a changed one keeps its value, and Save is held
   * while that read is the cache's.
   */
  const seed = useMemo<{
    name: string
    event: string
    frequency: string
    cooldownMinutes: number
    steps: StepDraft[]
  }>(
    () => ({
      name:
        existing?.name ??
        `When ${TRIGGER_PHRASES[state.event] ?? 'seen'} — ${state.nodeId.slice(0, 8)}`,
      event: existing?.trigger?.event ?? state.event,
      // New interactions default to every occurrence (AGL-562): menu and
      // drawer choreography only makes sense repeatable; existing docs keep
      // their stored frequency.
      frequency: existing
        ? existing.trigger?.oncePerVisitor
          ? 'visitor'
          : existing.trigger?.oncePerSession
            ? 'session'
            : existing.trigger?.cooldownMinutes
              ? 'cooldown'
              : existing.trigger?.everyTime
                ? 'every'
                : 'always'
        : 'every',
      cooldownMinutes: existing?.trigger?.cooldownMinutes ?? 60,
      steps: existing?.steps?.length
        ? existing.steps
        : [{ type: 'toggleClass', selector, className: '' }],
    }),
    [existing, state.event, state.nodeId, selector],
  )
  const form = useSeedEdits(seed)
  const { name, event, frequency, cooldownMinutes, steps } = form.values
  const setName = (value: string) => form.edit({ name: value })
  const setEvent = (value: string) => form.edit({ event: value })
  const setFrequency = (value: string) => form.edit({ frequency: value })
  const setCooldownMinutes = (value: number) =>
    form.edit({ cooldownMinutes: value })
  const setSteps = (update: (prev: StepDraft[]) => StepDraft[]) =>
    form.edit((values) => ({ steps: update(values.steps) }))
  /**
   * Held only where the guard below would wait: editing a stored action in
   * the `actions` collection. A node-scoped save is seeded from the canvas
   * and a new action from nothing, so neither has a read to wait on.
   */
  const checking =
    !onSave && Boolean(existing) && isSeedChecking({ fromCache: existingFromCache })
  // Canvas element-picker (AGL-574): while picking, the dialog minimizes so
  // the canvas underneath is clickable; the draft state stays mounted and the
  // provider's PickModeBanner (driven by the shared pick store) explains how
  // to finish/cancel.
  const [minimized, setMinimized] = useState(false)

  const updateStep = (index: number, patch: Partial<StepDraft> | null) => {
    setSteps((prev) => {
      const next = [...prev]
      if (patch === null) next.splice(index, 1)
      else next[index] = { ...next[index], ...patch }
      return next
    })
  }

  // Hand off to the canvas: minimize, arm the picker, and restore the dialog
  // (with the target filled) once a leaf is clicked — or on cancel/Escape.
  const beginPick = useCallback(
    (onPicked: (nodeId: string) => void, hint: string) => {
      setMinimized(true)
      Besigner.pick.startPick(
        (nodeId) => {
          onPicked(nodeId)
          setMinimized(false)
        },
        { hint, onCancel: () => setMinimized(false) },
      )
    },
    [],
  )

  // Serialize once, pruning the `undefined` step fields the action-type
  // reset leaves behind (AGL-570): this Firestore has no
  // `ignoreUndefinedProperties`, so a raw `undefined` rejects the whole
  // write — the reason element interactions never reached the actions
  // collection. buildInteractionCandidate strips them.
  const candidate = useMemo(
    () =>
      buildInteractionCandidate({
        name,
        event,
        selector,
        frequency,
        cooldownMinutes,
        steps,
      }),
    [name, event, selector, frequency, cooldownMinutes, steps],
  )

  // Canvas element targets for the show/hide + drawer steps (AGL-562):
  // the same live-canvas resolution the props panel's NODE_SELECT uses.
  const canvasNodes = useMemo(
    () => (canvas.toJSON().nodes ?? {}) as Record<string, any>,
    [],
  )
  const elementTargetOptions = useMemo(
    () =>
      Object.entries(canvasNodes)
        .filter(([id]) => Boolean(id))
        .map(([id, node]) => {
          const displayName =
            components.getSchema(node?.componentId)?.displayName ??
            node?.componentId ??
            'Element'
          const text =
            typeof node?.props?.children === 'string'
              ? node.props.children.trim().slice(0, 24)
              : ''
          return {
            value: nodeElementSelector(id),
            nodeId: id,
            componentId: String(node?.componentId ?? ''),
            label: `${displayName}${text ? ` "${text}"` : ''} · ${id.slice(0, 6)}`,
          }
        })
        .sort((a, b) => a.label.localeCompare(b.label)),
    [canvasNodes],
  )
  const drawerTargetOptions = useMemo(
    () =>
      elementTargetOptions.filter(
        (option) => option.componentId === 'muiDrawer',
      ),
    [elementTargetOptions],
  )
  // Menu targets (AGL-568): Dropdown/Mega Menu elements on this canvas.
  const menuTargetOptions = useMemo(
    () =>
      elementTargetOptions.filter(
        (option) =>
          option.componentId === 'muiNavMenu' ||
          option.componentId === 'muiMegaMenu',
      ),
    [elementTargetOptions],
  )
  // Video targets (AGL-2867): what a "Play a video" step can press.
  const videoTargetOptions = useMemo(
    () =>
      elementTargetOptions.filter((option) => option.componentId === 'video'),
    [elementTargetOptions],
  )
  /**
   * Where a new "Play a video" step starts: the target it already has when
   * that is a Video, the one Video on this canvas when there is exactly one,
   * and otherwise the target as it was — with the notice below saying why it
   * will not play. Guessing between two videos would be a pick the author did
   * not make.
   */
  const startingVideoSelector = (current: string): string => {
    const nodeId = LEAF_SELECTOR_RE.exec(current)?.[1]
    if (nodeId && canvasNodes[nodeId]?.componentId === 'video') return current
    return videoTargetOptions.length === 1
      ? videoTargetOptions[0].value
      : current
  }
  /**
   * Why a "Play a video" step will do nothing, when this canvas can tell: its
   * target is an element here that is not a Video. A custom selector, or an
   * element this canvas does not hold, is not second-guessed.
   */
  const playVideoTargetNotice = (current: string): string | null => {
    const nodeId = LEAF_SELECTOR_RE.exec(current)?.[1]
    const node = nodeId ? canvasNodes[nodeId] : undefined
    if (!node || node.componentId === 'video') return null
    const name =
      components.getSchema(node.componentId)?.displayName ??
      node.componentId ??
      'This element'
    return (
      `${name} is not a Video, so this step has nothing to play. Pick the ` +
      'Video element it should play.' +
      (videoTargetOptions.length
        ? ''
        : ' There is no Video on this page yet — add one from the Media group.')
    )
  }

  const problem = validateInteraction(candidate)

  // Test (AGL-314/319): class steps execute against the canvas DOM so
  // the designer sees the result immediately; everything else explains
  // itself via a snackbar.
  const handleTest = useCallback(() => {
    for (const step of steps) {
      if (
        step.type === 'toggleClass' ||
        step.type === 'addClass' ||
        step.type === 'removeClass'
      ) {
        document
          .querySelectorAll(String(step.selector || selector))
          .forEach((element) => {
            if (step.type === 'addClass') element.classList.add(step.className)
            else if (step.type === 'removeClass') {
              element.classList.remove(step.className)
            } else element.classList.toggle(step.className)
          })
      } else if (
        step.type === 'showElement' ||
        step.type === 'hideElement' ||
        step.type === 'toggleElement'
      ) {
        // Element choreography (AGL-562): try the live DOM; the canvas
        // shadow root is closed, so a zero-match run explains itself.
        ensureElementHiddenStyle()
        const touched = applyElementVisibility(
          step.type === 'showElement'
            ? 'show'
            : step.type === 'hideElement'
              ? 'hide'
              : 'toggle',
          String(step.selector || selector),
        )
        if (!touched) {
          enqueueSnackbar(
            `"${STEP_TYPES.find((entry) => entry.value === step.type)?.label}" runs on the live site`,
            { variant: 'info', persist: false },
          )
        }
      } else if (
        step.type === 'openDrawer' ||
        step.type === 'closeDrawer' ||
        step.type === 'toggleDrawer' ||
        step.type === 'openMenu' ||
        step.type === 'closeMenu' ||
        step.type === 'toggleMenu'
      ) {
        // Canvas drawers and menus render inline (not command-driven)
        // while editing, so the command only shows on the live site.
        enqueueSnackbar(
          `"${STEP_TYPES.find((entry) => entry.value === step.type)?.label}" runs on the live site`,
          { variant: 'info', persist: false },
        )
      } else if (step.type === 'siteAlert') {
        enqueueSnackbar(step.message || '(empty message)', {
          variant: (step.severity as any) || 'info',
          persist: false,
        })
      } else {
        enqueueSnackbar(
          `"${STEP_TYPES.find((entry) => entry.value === step.type)?.label ?? step.type}" runs on the live site`,
          { variant: 'info', persist: false },
        )
      }
    }
  }, [steps, selector, enqueueSnackbar])

  const handleSave = useCallback(async () => {
    if (problem) return
    const id = state.id ?? createResourceUid()
    /**
     * Node-scoped save. Takes the whole Firestore path below with
     * it — the server-side create, the staleness guard, the merge-set — and
     * none of that is a loss:
     *
     * - There is no document to create. The interaction is a field on a node
     *   in a document that already exists, so the `ACTIONS_MAX_PER_HOST`
     *   ceiling the create route enforces is not the cap that applies; the
     *   per-element one is, and `upsertNodeInteraction` holds it.
     * - There is nothing stale to guard. `writeGuardedBySeed` exists because
     *   this dialog seeds its fields from a Firestore LISTENER that
     *   `persistentLocalCache` keeps serving after a session goes stale
     *   (AGL-1066). A node interaction is seeded from the canvas — the same
     *   in-memory document the editor is already writing — so the seed and
     *   the target are one object and cannot disagree.
     */
    if (onSave) {
      let ok = false
      try {
        ok = await onSave(candidate, id)
      } catch (error) {
        console.error(error)
      }
      if (!ok) {
        return void enqueueSnackbar('Could not save the interaction', {
          variant: 'error',
        })
      }
      enqueueSnackbar('Interaction saved and enabled', {
        variant: 'success',
        persist: false,
      })
      return void onClose()
    }
    /**
     * Never write an interaction seeded from a read we cannot trust
     * (AGL-1066, AGL-1358). Every field of this dialog is seeded from
     * `existing`, which comes from the provider's `hosts/{h}/actions`
     * LISTENER — and `persistentLocalCache` keeps serving listeners from
     * IndexedDB after a session goes stale. The save writes `{...candidate}`,
     * the whole action: name, trigger and every step. `merge: true` protects
     * nothing here, because the untouched fields are all present in the
     * payload. Editing one step would revert the rest to whatever the cache
     * last saw, over a colleague's newer version.
     *
     * `fromCache` leads: it is the actions listener's own verdict on the doc
     * this dialog was seeded from, whereas the session heuristic needs two
     * distinct LABELLED collections denied inside 60s and is unreachable on
     * most of the routes this dialog opens over. The guard still consults it,
     * as the third signal rather than the second gate.
     *
     * Only meaningful when EDITING: a brand-new action is seeded from the
     * canvas, not from a read, so nothing can be stale about it — and the
     * first snapshot of any listener is `fromCache: true`, so guarding a
     * create would refuse a save that was never unsafe.
     *
     * This was two early returns in front of the write (AGL-1066). The write
     * now sits INSIDE the guard: an early return is a shape you can keep
     * while losing the protection, which is how AGL-1356's page lost it
     * twice.
     */
    /**
     * The action DOCUMENT is created by the server (AGL-2266) — see the
     * actions card for the whole reason. Only the create moves; the merge-set
     * inside the guard below still writes the entire candidate.
     */
    if (!state.id) {
      try {
        await createResource({
          hostId,
          resource: 'action',
          id,
          data: { name: (candidate as any)?.name ?? 'Untitled interaction' },
        })
      } catch (error: any) {
        return void enqueueSnackbar(
          error?.message ?? 'Could not create the interaction',
          { variant: 'error' },
        )
      }
    }
    let verdict: Awaited<ReturnType<typeof writeGuardedBySeed>>
    try {
      // `candidate` is already pruned of `undefined` (AGL-570); wrap the
      // write so any real failure surfaces instead of a silent
      // unhandled rejection that leaves the dialog open with no feedback.
      verdict = await writeGuardedBySeed(
        {
          subject: 'interaction',
          fromCache: Boolean(existing) && existingFromCache,
          listen: existingListen,
        },
        async () => {
          await setDoc(
            doc(firestore, 'hosts', hostId, 'actions', id),
            {
              ...candidate,
              updatedAt: new Date(),
              ...(state.id ? {} : { createdAt: new Date() }),
            },
            { merge: true },
          )
        },
      )
    } catch (error) {
      console.error(error)
      enqueueSnackbar('Could not save the interaction', { variant: 'error' })
      return
    }
    // A refusal leaves the dialog open with every step as configured.
    if (!verdict.ok) {
      return void enqueueSnackbar(verdict.message, {
        variant: 'warning',
        persist: false,
      })
    }
    enqueueSnackbar('Interaction saved and enabled', {
      variant: 'success',
      persist: false,
    })
    onClose()
  }, [
    problem,
    state.id,
    candidate,
    firestore,
    createResource,
    hostId,
    onSave,
    enqueueSnackbar,
    onClose,
    existing,
    existingFromCache,
    existingListen,
  ])

  // A press while Save is held is kept, and saves once confirmed (AGL-4047).
  const held = useHeldSave(handleSave, {
    checking,
    subject: 'interaction',
    onRefused: (message) => enqueueSnackbar(message, { variant: 'warning', persist: false }),
  })

  return (
    <Dialog open={!minimized} onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
        {state.id ? 'Edit interaction' : 'New interaction'}
        <HelpTip
          {...docsHelp('interactions', {
            anchor: '#fluent-interactions',
            excerpt:
              'Interactions run steps (show, hide, toggle, navigate…) when a trigger fires — on click, hover, load, and more. Pick a target by clicking it on the canvas.',
          })}
          sx={{ fontSize: '0.7em' }}
        />
      </DialogTitle>
      <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
        <TextField
          label="Name"
          value={name}
          onChange={(inputEvent) => setName(inputEvent.target.value)}
          size="small"
          sx={{ mt: 1 }}
        />
        <Stack direction="row" spacing={1}>
          <TextField
            label="When"
            value={event}
            onChange={(inputEvent) => setEvent(inputEvent.target.value)}
            size="small"
            select
            sx={{ minWidth: 200 }}
          >
            <MenuItem value="elementClick">{'This element is clicked'}</MenuItem>
            {/* Hover choreography (AGL-562). */}
            <MenuItem value="elementHoverEnter">
              {'This element is hovered'}
            </MenuItem>
            <MenuItem value="elementHoverLeave">
              {'The pointer leaves this element'}
            </MenuItem>
            <MenuItem value="elementVisible">
              {'This element scrolls into view'}
            </MenuItem>
          </TextField>
          <TextField
            label="How often"
            value={frequency}
            onChange={(inputEvent) => setFrequency(inputEvent.target.value)}
            size="small"
            select
            sx={{ minWidth: 170 }}
          >
            {/* Repeatable firing (AGL-562) vs the legacy once-per-view. */}
            <MenuItem value="every">{'Every time'}</MenuItem>
            <MenuItem value="always">{'Once per page view'}</MenuItem>
            <MenuItem value="session">{'Once per session'}</MenuItem>
            <MenuItem value="visitor">{'Once per visitor'}</MenuItem>
            <MenuItem value="cooldown">{'With a cooldown'}</MenuItem>
          </TextField>
          {frequency === 'cooldown' ? (
            <TextField
              label="Minutes"
              value={cooldownMinutes}
              onChange={(inputEvent) =>
                setCooldownMinutes(
                  Math.max(1, Math.round(Number(inputEvent.target.value)) || 1),
                )
              }
              size="small"
              sx={{ width: 100 }}
              slotProps={{ htmlInput: { inputMode: 'numeric' } }}
            />
          ) : null}
        </Stack>

        <Divider textAlign="left">{'Then'}</Divider>
        {steps.map((step, index) => (
          <Stack key={index} spacing={1}>
            <Stack direction="row" spacing={1}>
              <TextField
                label="Action"
                value={step.type}
                onChange={(inputEvent) => {
                  const nextType = inputEvent.target.value
                  updateStep(index, {
                    type: nextType,
                    // Reset type-specific fields, keep the selector.
                    className: undefined,
                    message: undefined,
                    // A declared step's pick belongs to that step alone.
                    ...DECLARED_PICK_RESET,
                    url: undefined,
                    eventName: undefined,
                    // Analytics parameters belong to the event that names
                    // them; carrying them onto another step type would ship
                    // a payload nothing reads.
                    params: undefined,
                    // How a scroll moves belongs to the scroll step alone.
                    behavior: undefined,
                    offsetPx: undefined,
                    // Drawer commands (AGL-572) default to this element
                    // when it is itself a drawer, mirroring the menu
                    // default below; anything else broadcasts to the
                    // page's first drawer — the Menu Button's built-in
                    // zero-config behavior.
                    drawerNodeId:
                      ['openDrawer', 'closeDrawer', 'toggleDrawer'].includes(
                        nextType,
                      ) &&
                      drawerTargetOptions.some(
                        (option) => option.nodeId === state.nodeId,
                      )
                        ? state.nodeId
                        : undefined,
                    // Menu commands (AGL-568) default to this element
                    // when it is itself a menu — "Open menu (this
                    // element)" with zero extra picking.
                    menuNodeId:
                      ['openMenu', 'closeMenu', 'toggleMenu'].includes(
                        nextType,
                      ) &&
                      menuTargetOptions.some(
                        (option) => option.nodeId === state.nodeId,
                      )
                        ? state.nodeId
                        : undefined,
                    selector:
                      nextType === 'playVideo'
                        ? startingVideoSelector(String(step.selector ?? selector))
                        : (step.selector ?? selector),
                  })
                }}
                size="small"
                select
                sx={{ minWidth: 220 }}
              >
                {STEP_TYPES.map((entry) => {
                  // The entitlement state where the author PICKS, not after
                  // they have configured and saved: a plan chip beside the
                  // label names the tier, and the option cannot be chosen by
                  // mistake. An already-authored step of this type still
                  // renders its label as the field's value — a disabled
                  // option is unselectable, not invisible — and explains
                  // itself in the notice below the row.
                  const gate = readyStepPlanGate(entry.value)
                  const blocked = Boolean(gate && !gate.entitled)
                  return (
                    <MenuItem
                      key={entry.value}
                      value={entry.value}
                      disabled={blocked}
                    >
                      <Stack
                        direction="row"
                        spacing={1}
                        sx={{ alignItems: 'center' }}
                      >
                        <span>{entry.label}</span>
                        {blocked ? (
                          <Chip
                            size="small"
                            variant="outlined"
                            label={gate?.planLabel}
                          />
                        ) : null}
                      </Stack>
                    </MenuItem>
                  )
                })}
              </TextField>
              {/* Element/class target now picked on the canvas via the
                  TargetPicker rendered below the row (AGL-574). */}
              {['openDrawer', 'closeDrawer', 'toggleDrawer'].includes(
                step.type,
              ) ? (
                // Drawer target (AGL-562/AGL-572): the dropdown fallback
                // plus "Pick in canvas" (AGL-574) — empty addresses the
                // page's first drawer, and the dropdown pre-selects this
                // element when it is itself a drawer.
                <>
                  <TextField
                    label="Drawer"
                    value={step.drawerNodeId ?? ''}
                    onChange={(inputEvent) =>
                      updateStep(index, {
                        drawerNodeId: inputEvent.target.value || undefined,
                      })
                    }
                    size="small"
                    select
                    sx={{ flex: 1 }}
                    helperText={
                      drawerTargetOptions.length
                        ? undefined
                        : 'No drawer on this page yet — add one from the ' +
                          'Navigation group'
                    }
                  >
                    <MenuItem value="">{'First drawer on the page'}</MenuItem>
                    {drawerTargetOptions.map((option) => (
                      <MenuItem key={option.nodeId} value={option.nodeId}>
                        {option.nodeId === state.nodeId
                          ? `This element · ${option.label}`
                          : option.label}
                      </MenuItem>
                    ))}
                  </TextField>
                  <Button
                    size="small"
                    variant="outlined"
                    sx={{ whiteSpace: 'nowrap', alignSelf: 'center' }}
                    onClick={() =>
                      beginPick(
                        (nodeId) => updateStep(index, { drawerNodeId: nodeId }),
                        'Click a drawer element on the canvas',
                      )
                    }
                  >
                    {'Pick in canvas'}
                  </Button>
                </>
              ) : null}
              {['openMenu', 'closeMenu', 'toggleMenu'].includes(step.type) ? (
                // Menu target (AGL-568): Dropdown/Mega Menu dropdown
                // fallback plus "Pick in canvas" (AGL-574); empty
                // addresses the page's first menu.
                <>
                  <TextField
                    label="Menu"
                    value={step.menuNodeId ?? ''}
                    onChange={(inputEvent) =>
                      updateStep(index, {
                        menuNodeId: inputEvent.target.value || undefined,
                      })
                    }
                    size="small"
                    select
                    sx={{ flex: 1 }}
                    helperText={
                      menuTargetOptions.length
                        ? undefined
                        : 'No menu on this page yet — add one from the ' +
                          'Navigation group'
                    }
                  >
                    <MenuItem value="">{'First menu on the page'}</MenuItem>
                    {menuTargetOptions.map((option) => (
                      <MenuItem key={option.nodeId} value={option.nodeId}>
                        {option.nodeId === state.nodeId
                          ? `This element · ${option.label}`
                          : option.label}
                      </MenuItem>
                    ))}
                  </TextField>
                  <Button
                    size="small"
                    variant="outlined"
                    sx={{ whiteSpace: 'nowrap', alignSelf: 'center' }}
                    onClick={() =>
                      beginPick(
                        (nodeId) => updateStep(index, { menuNodeId: nodeId }),
                        'Click a menu element on the canvas',
                      )
                    }
                  >
                    {'Pick in canvas'}
                  </Button>
                </>
              ) : null}
              {['toggleClass', 'addClass', 'removeClass'].includes(
                step.type,
              ) ? (
                // The class name lives in the row; its target is picked on
                // the canvas via the TargetPicker below the row (AGL-574).
                <TextField
                  label="Class"
                  value={step.className ?? ''}
                  onChange={(inputEvent) =>
                    updateStep(index, { className: inputEvent.target.value })
                  }
                  size="small"
                  sx={{ width: 140 }}
                  placeholder="is-open"
                />
              ) : null}
              {step.type === 'setAttribute' ||
              step.type === 'removeAttribute' ? (
                <>
                  {/*
                    Only `aria-*` and `data-*` (AGL-2546). The runtime
                    enforces this too — this field is the explanation, not
                    the guard. An unrestricted setter would reach `href`,
                    `src`, `onclick` and `style`, which is a self-XSS vector
                    authored through this very dialog, and worse on a site
                    with collaborators.
                  */}
                  <TextField
                    label="Attribute"
                    value={step.name ?? ''}
                    onChange={(inputEvent) =>
                      updateStep(index, { name: inputEvent.target.value })
                    }
                    size="small"
                    sx={{ width: 170 }}
                    placeholder="aria-expanded"
                    error={
                      Boolean(step.name) &&
                      !isInteractionAttributeAllowed(step.name)
                    }
                    helperText={
                      Boolean(step.name) &&
                      !isInteractionAttributeAllowed(step.name)
                        ? 'Must start with aria- or data-'
                        : undefined
                    }
                  />
                  {step.type === 'setAttribute' ? (
                    <TextField
                      label="Value"
                      value={step.value ?? ''}
                      onChange={(inputEvent) =>
                        updateStep(index, { value: inputEvent.target.value })
                      }
                      size="small"
                      sx={{ width: 140 }}
                      placeholder="true"
                    />
                  ) : null}
                </>
              ) : null}
              {step.type === 'siteAlert' ? (
                <TextField
                  label="Message"
                  value={step.message ?? ''}
                  onChange={(inputEvent) =>
                    updateStep(index, { message: inputEvent.target.value })
                  }
                  size="small"
                  sx={{ flex: 1 }}
                />
              ) : null}
              {DECLARED_PICKS.has(step.type) ? (
                <DeclaredStepPicker
                  hostId={hostId}
                  declaration={
                    DECLARED_PICKS.get(step.type) as InteractionStepDeclaration
                  }
                  step={step}
                  onChange={(patch) => updateStep(index, patch)}
                />
              ) : null}
              {step.type === 'redirect' ? (
                <>
                  <TextField
                    label="Page"
                    value={step.screenId ?? ''}
                    onChange={(inputEvent) =>
                      updateStep(index, {
                        screenId: inputEvent.target.value || undefined,
                        ...(inputEvent.target.value ? { url: undefined } : {}),
                      })
                    }
                    size="small"
                    select
                    sx={{ flex: 1 }}
                  >
                    <MenuItem value="">{'Custom URL…'}</MenuItem>
                    {/* A page group (AGL-3463) has no address to send a
                        visitor to, so it is not a redirect target. */}
                    {(screenDocs ?? [])
                      .filter((screen: any) => !isScreenGroup(screen))
                      .map((screen: any) => (
                        <MenuItem key={screen.$id} value={screen.$id}>
                          {screen.displayName ?? screen.slug ?? screen.$id}
                        </MenuItem>
                      ))}
                  </TextField>
                  {!step.screenId ? (
                    <TextField
                      label="URL"
                      value={step.url ?? ''}
                      onChange={(inputEvent) =>
                        updateStep(index, { url: inputEvent.target.value })
                      }
                      size="small"
                      sx={{ flex: 1 }}
                      placeholder="/contact"
                    />
                  ) : null}
                </>
              ) : null}
              {step.type === 'trackGaEvent' ? (
                <TextField
                  label="Event name"
                  value={step.eventName ?? ''}
                  onChange={(inputEvent) =>
                    updateStep(index, { eventName: inputEvent.target.value })
                  }
                  size="small"
                  sx={{ flex: 1 }}
                  placeholder="cta_click"
                />
              ) : null}
              {steps.length > 1 ? (
                <Button
                  size="small"
                  color="error"
                  onClick={() => updateStep(index, null)}
                >
                  {'✕'}
                </Button>
              ) : null}
            </Stack>
            {/* The step is SAVED either way and starts running the moment the
                plan carries it — so the notice says skipped, never lost. It
                is the only place an already-authored step of an unentitled
                type can explain itself, since its option in the picker is
                disabled rather than removed. */}
            {(() => {
              const gate = readyStepPlanGate(step.type)
              if (!gate || gate.entitled) return null
              const label =
                STEP_TYPES.find((entry) => entry.value === step.type)?.label ??
                step.type
              return (
                <Alert severity="info">
                  {`"${label}" is included from ${gate.planLabel}. This site's ` +
                    'plan saves the step but the published page skips it — ' +
                    'see Billing to upgrade.'}
                </Alert>
              )
            })()}
            {step.type === 'trackGaEvent' ? (
              <EventParamsEditor
                params={(step.params ?? {}) as Record<string, string>}
                onChange={(params) => updateStep(index, { params })}
              />
            ) : null}
            {[
              'showElement',
              'hideElement',
              'toggleElement',
              'toggleClass',
              'addClass',
              'removeClass',
              // Same `selector` field as the rest, deliberately (AGL-2546):
              // it is what `regraftStepSelectors` rewrites for a reusable
              // component and what the runtime expands for a composed
              // layout. A bespoke targeting field would inherit neither.
              'setAttribute',
              'removeAttribute',
              'scrollTo',
              'playVideo',
              'elementCommand',
            ].includes(step.type) ? (
              <TargetPicker
                selector={String(step.selector ?? selector)}
                defaultNodeId={state.nodeId}
                onPick={() =>
                  beginPick(
                    (nodeId) =>
                      updateStep(index, {
                        selector: nodeElementSelector(nodeId),
                      }),
                    step.type === 'scrollTo'
                      ? 'Click the element on the canvas to scroll to'
                      : step.type === 'playVideo'
                        ? 'Click the Video element on the canvas to play'
                        : step.type === 'elementCommand'
                          ? 'Click the element on the canvas that should do it'
                          : 'Click an element on the canvas to target it',
                  )
                }
                onSelectorChange={(value) =>
                  updateStep(index, { selector: value })
                }
              />
            ) : null}
            {step.type === 'scrollTo' ? (
              // How the page moves (AGL-2867). A visitor who asks for reduced
              // motion is scrolled instantly whatever is chosen here.
              <Stack
                useFlexGap
                direction="row"
                spacing={2}
                sx={{ alignItems: 'flex-start', flexWrap: 'wrap', pl: 0.5 }}
              >
                <TextField
                  label="Scroll"
                  select
                  size="small"
                  value={step.behavior === 'instant' ? 'instant' : 'smooth'}
                  onChange={(inputEvent) =>
                    updateStep(index, {
                      behavior:
                        inputEvent.target.value === 'instant'
                          ? 'instant'
                          : undefined,
                    })
                  }
                  sx={{ width: 150 }}
                  helperText="Always instant for visitors who ask for less motion"
                >
                  <MenuItem value="smooth">{'Smoothly'}</MenuItem>
                  <MenuItem value="instant">{'Instantly'}</MenuItem>
                </TextField>
                <TextField
                  label="Offset (px)"
                  type="number"
                  size="small"
                  value={step.offsetPx ?? ''}
                  onChange={(inputEvent) => {
                    const raw = inputEvent.target.value
                    updateStep(index, {
                      offsetPx: raw === '' ? undefined : Number(raw),
                    })
                  }}
                  slotProps={{
                    htmlInput: { min: 0, max: SCROLL_TO_MAX_OFFSET_PX, step: 4 },
                  }}
                  sx={{ width: 150 }}
                  placeholder="0"
                  helperText="Room left above it for a sticky header"
                />
              </Stack>
            ) : null}
            {step.type === 'playVideo'
              ? (() => {
                  const notice = playVideoTargetNotice(
                    String(step.selector ?? selector),
                  )
                  return notice ? (
                    <Alert severity="warning">{notice}</Alert>
                  ) : null
                })()
              : null}
            {step.type === 'elementCommand'
              ? (() => {
                  // The commands the picked element's schema declares. A
                  // custom selector, or an element this canvas does not
                  // hold, keeps the command it has.
                  const nodeId = LEAF_SELECTOR_RE.exec(String(step.selector ?? selector))?.[1]
                  const node = nodeId ? canvasNodes[nodeId] : undefined
                  const schema = node ? components.getSchema(node.componentId) : undefined
                  const commands = elementCommandsOf(schema)
                  const current = String(step.command ?? '')
                  if (node && !commands.length) {
                    return (
                      <Alert severity="info">
                        {`${schema?.displayName ?? 'This element'} has no commands to run. Pick an element that offers some, such as a Design Studio piece.`}
                      </Alert>
                    )
                  }
                  const options = commands.some((entry) => entry.id === current) || !current
                    ? commands
                    : [...commands, { id: current, label: current }]
                  return (
                    <TextField
                      label="What it does"
                      select
                      size="small"
                      value={current}
                      onChange={(inputEvent) =>
                        updateStep(index, { command: inputEvent.target.value })
                      }
                      sx={{ minWidth: 260 }}
                      helperText={node ? undefined : 'Pick the element first'}
                    >
                      {options.map((entry) => (
                        <MenuItem key={entry.id} value={entry.id}>
                          {entry.label}
                        </MenuItem>
                      ))}
                    </TextField>
                  )
                })()
              : null}
            {['showElement', 'hideElement', 'toggleElement'].includes(
              step.type,
            ) ? (
              // Choreography options (AGL-589): a grace delay (a later
              // visibility step on the same target cancels a pending one)
              // and, for steps that can SHOW, self-dismissal.
              <Stack
                useFlexGap
                direction="row"
                spacing={2}
                sx={{ alignItems: 'center', flexWrap: 'wrap', pl: 0.5 }}
              >
                <TextField
                  label="Delay (ms)"
                  type="number"
                  size="small"
                  value={(step as { delayMs?: number }).delayMs ?? ''}
                  onChange={(inputEvent) => {
                    const raw = inputEvent.target.value
                    updateStep(index, {
                      delayMs: raw === '' ? undefined : Number(raw),
                    } as Partial<StepDraft>)
                  }}
                  slotProps={{
                    htmlInput: {
                      min: 0,
                      max: ELEMENT_VISIBILITY_MAX_DELAY_MS,
                      step: 50,
                    },
                  }}
                  sx={{ width: 120 }}
                  helperText="Grace period"
                />
                {step.type !== 'hideElement' ? (
                  <>
                    <FormControlLabel
                      control={
                        <Checkbox
                          size="small"
                          checked={Boolean(
                            (
                              step as {
                                dismissOn?: Aglyn.ElementDismissOption[]
                              }
                            ).dismissOn?.includes('escape'),
                          )}
                          onChange={(_e, checked) => {
                            const current = new Set(
                              (
                                step as {
                                  dismissOn?: Aglyn.ElementDismissOption[]
                                }
                              ).dismissOn ?? [],
                            )
                            if (checked) current.add('escape')
                            else current.delete('escape')
                            updateStep(index, {
                              dismissOn: current.size
                                ? [...current]
                                : undefined,
                            } as Partial<StepDraft>)
                          }}
                        />
                      }
                      label="Close on Esc"
                    />
                    <FormControlLabel
                      control={
                        <Checkbox
                          size="small"
                          checked={Boolean(
                            (
                              step as {
                                dismissOn?: Aglyn.ElementDismissOption[]
                              }
                            ).dismissOn?.includes('outsideClick'),
                          )}
                          onChange={(_e, checked) => {
                            const current = new Set(
                              (
                                step as {
                                  dismissOn?: Aglyn.ElementDismissOption[]
                                }
                              ).dismissOn ?? [],
                            )
                            if (checked) current.add('outsideClick')
                            else current.delete('outsideClick')
                            updateStep(index, {
                              dismissOn: current.size
                                ? [...current]
                                : undefined,
                            } as Partial<StepDraft>)
                          }}
                        />
                      }
                      label="Close on outside click"
                    />
                  </>
                ) : null}
              </Stack>
            ) : null}
          </Stack>
        ))}
        <Button
          size="small"
          sx={{ alignSelf: 'flex-start' }}
          onClick={() =>
            setSteps((prev) => [
              ...prev,
              { type: 'siteAlert', message: '', severity: 'info' },
            ])
          }
        >
          {'Add action'}
        </Button>
        {problem && name.trim() ? (
          <Alert severity="warning">{problem}</Alert>
        ) : null}
        <Typography variant="caption" color="text.secondary">
          {'Saved interactions are enabled immediately — no Automation-page ' +
            'detour.'}
        </Typography>
      </DialogContent>
      <DialogActions>
        <Button onClick={handleTest}>{'Test'}</Button>
        <Button onClick={onClose}>{'Cancel'}</Button>
        {checking ? (
          <Typography
            variant="body2"
            color="text.secondary"
            role="status"
            sx={{ mr: 'auto', pl: 1 }}
          >
            {seedCheckingText('interaction')}
          </Typography>
        ) : null}
        <Button
          variant="contained"
          color="primary"
          disabled={Boolean(problem) || !name.trim() || held.saving}
          onClick={held.press}
        >
          {held.saving ? 'Saving…' : state.id ? 'Save' : 'Create'}
        </Button>
      </DialogActions>
    </Dialog>
  )
}
InteractionBuilderDialog.displayName = 'InteractionBuilderDialog'

/**
 * Floating "picking…" banner (AGL-574) rendered by the InteractionsProvider
 * while the builder is picking a canvas element. Driven purely by the shared
 * pick store, so it floats over the minimized dialog and vanishes the instant
 * a leaf is clicked or the pick is cancelled (Cancel button / Escape).
 */
export const PickModeBanner = observer(function PickModeBanner() {
  if (!Besigner.pick.isPicking()) return null
  return (
    <Paper
      elevation={8}
      sx={{
        position: 'fixed',
        bottom: 24,
        left: '50%',
        transform: 'translateX(-50%)',
        zIndex: (theme) => theme.zIndex.modal + 2,
        px: 2,
        py: 1.25,
        display: 'flex',
        gap: 2,
        alignItems: 'center',
        borderRadius: 2,
      }}
    >
      <Typography variant="body2">
        {(Besigner.pick.getHint() ??
          'Click an element on the canvas to pick it') +
          ' — press Esc to cancel'}
      </Typography>
      <Button size="small" onClick={() => Besigner.pick.cancelPick()}>
        {'Cancel'}
      </Button>
    </Paper>
  )
})
PickModeBanner.displayName = 'PickModeBanner'

export default InteractionBuilderDialog
