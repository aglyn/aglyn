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
  useFirestore,
  useFirestoreCollection,
} from '@aglyn/tenant-feature-instance'
import { Autocomplete, TextField } from '@mui/material'
import { collection, limit, orderBy, query } from 'firebase/firestore'
import { useMemo, useState } from 'react'
import {
  CRM_RECORD_COLLECTIONS,
  type CrmRecordKind,
  crmRecordName,
  useCrmRecordNames,
} from '../hooks/use-crm-record-names'
import { crmVisibleToClause } from '../hooks/use-crm-scope'
import { contactPrimaryGroup } from '../model/contact-record'

/**
 * How many records a picker offers. The window is the hundred most recently
 * touched, which is the hundred a person is most likely to be making a task
 * about; the field says so, and the record pages' own "New task" buttons
 * arrive with the record already linked, which is how a task about an older
 * one gets made.
 */
export const CRM_RECORD_PICKER_LIMIT = 100

const PICKER_LABELS: Record<CrmRecordKind, string> = {
  contact: 'Contact',
  company: 'Company',
  deal: 'Deal',
}

const PICKER_PLURALS: Record<CrmRecordKind, string> = {
  contact: 'contacts',
  company: 'companies',
  deal: 'deals',
}

export interface CrmRecordPickerProps {
  kind: CrmRecordKind
  scope: readonly [string, string] | null
  /** The reader's tokens, or `null` at the organization level — no clause (AGL-2630). */
  readTokens: readonly string[] | null
  /**
   * The viewing group, for a contact's facet name — or `null` at the
   * organization level, where each contact is named through its own
   * primary holder (`contactPrimaryGroup`), resolved from {@link org}.
   */
  groupId: string | null
  /** The org document, for the per-contact holder when {@link groupId} is null. */
  org?: Record<string, unknown> | null
  value: string | null
  onChange: (id: string | null) => void
  disabled?: boolean
  /** The field's label; the record kind's name by default. */
  label?: string
  /** A record the picker never offers — the record being edited, say. */
  excludeId?: string
  /**
   * The current value's name, when the caller already resolved it — shown
   * instead of the id while the window does not hold the record.
   */
  valueLabel?: string
  /**
   * Open the listener only once the menu is first opened, for a picker that
   * sits on a page most readers never change it on.
   */
  lazy?: boolean
  helperText?: string
  /**
   * Records offered first, whatever the window holds, under their own
   * {@link pinnedLabel} heading: a deal's contact roles on an activity's
   * **Name** field. Each needs its name already resolved.
   */
  pinned?: ReadonlyArray<{ id: string; label: string }>
  /** The heading over {@link pinned}. */
  pinnedLabel?: string
  /**
   * Empty the text after every pick, for a picker that adds records to a
   * list and keeps its own {@link value} `null`: a call's "Also on the call".
   * Left alone, the field would go on showing the name just added, which
   * reads as a second, unsaved pick (AGL-4258).
   */
  clearOnPick?: boolean
}

/**
 * The hundred most recently updated records of a kind this reader may see,
 * the one window every record picker offers. `enabled` holds the listener
 * shut until the picker needs it.
 */
export function useCrmRecordWindow(
  kind: CrmRecordKind,
  scope: readonly [string, string] | null,
  readTokens: readonly string[] | null,
  enabled = true,
) {
  const firestore = useFirestore()
  return useFirestoreCollection<Record<string, unknown> & { $id: string }>(
    () =>
      scope && enabled
        ? query(
            collection(firestore, scope[0], scope[1], CRM_RECORD_COLLECTIONS[kind]),
            ...crmVisibleToClause(readTokens),
            orderBy('updatedAt', 'desc'),
            limit(CRM_RECORD_PICKER_LIMIT),
          )
        : null,
    [firestore, scope, readTokens, kind, enabled],
    { idField: '$id' },
  )
}

/**
 * Link a task to a contact, company or deal by name (AGL-2599).
 *
 * One query shape for all three kinds — the most recently updated hundred
 * visible to this site, filtered as the person types — because that is the
 * one shape every CRM collection has an index for (`visibleTo, updatedAt`).
 * A prefix search on the stored name would need `(visibleTo, nameLower)`,
 * which companies have and contacts do not, and a picker that searched two
 * kinds properly and one kind not at all would be worse to explain than a
 * window. The listener opens with the drawer and closes with it.
 */
export function CrmRecordPicker(props: CrmRecordPickerProps) {
  const { kind, scope, readTokens, groupId, org, value, onChange, disabled } = props
  const { label, excludeId, valueLabel, lazy = false, helperText } = props
  const { pinned, pinnedLabel, clearOnPick = false } = props
  const [opened, setOpened] = useState(!lazy)
  // Held only for `clearOnPick`; every other picker leaves the text to MUI.
  const [typed, setTyped] = useState('')
  const { data, status } = useCrmRecordWindow(kind, scope, readTokens, opened)
  const windowOptions = useMemo(
    () =>
      (data ?? [])
        .filter((row) => row.$id !== excludeId)
        .map((row) => ({
          id: row.$id,
          label:
            crmRecordName(
              kind,
              row,
              groupId ?? contactPrimaryGroup(row, org).groupId,
            ) || row.$id,
        }))
        .sort((a, b) => a.label.localeCompare(b.label)),
    [data, kind, groupId, org, excludeId],
  )
  // Pinned first, and each record once: `groupBy` needs a group's rows adjacent.
  const options = useMemo(() => {
    if (!pinned?.length) return windowOptions
    const held = new Set(pinned.map((option) => option.id))
    return [...pinned, ...windowOptions.filter((option) => !held.has(option.id))]
  }, [pinned, windowOptions])
  const pinnedIds = useMemo(() => new Set(pinned?.map((option) => option.id)), [pinned])
  /*
   * The linked record may sit outside the window — an old contact a record
   * page's button linked — so the value is a placeholder until (unless) the
   * window turns out to hold it. Its name is the caller's, or one read of the
   * record itself (AGL-4163); the kind's name stands in while that read is in
   * flight, never the id.
   */
  const held = value ? options.find((option) => option.id === value) : undefined
  const unnamed = value && !held && !valueLabel ? value : null
  const names = useCrmRecordNames({
    orgId: scope?.[1],
    groupId,
    org,
    records: unnamed ? [{ kind, id: unnamed }] : [],
  })
  // Read on every render: the lookup is stable and the read lands as a re-render.
  const placeholder = valueLabel || (unnamed && names(kind, unnamed)) || PICKER_LABELS[kind]
  const selected = useMemo(() => {
    if (!value) return null
    return held ?? { id: value, label: placeholder }
  }, [held, value, placeholder])

  return (
    <Autocomplete
      options={options}
      value={selected}
      onChange={(_event, next) => onChange(next?.id ?? null)}
      {...(clearOnPick
        ? {
            inputValue: typed,
            // What the person types stays; a pick, a reset or a blur empties it.
            onInputChange: (_event: unknown, text: string, reason: string) =>
              setTyped(reason === 'input' ? text : ''),
          }
        : {})}
      onOpen={() => setOpened(true)}
      getOptionLabel={(option) => option.label}
      isOptionEqualToValue={(option, current) => option.id === current.id}
      groupBy={
        pinned?.length
          ? (option) =>
              pinnedIds.has(option.id)
                ? (pinnedLabel ?? PICKER_LABELS[kind])
                : `All ${PICKER_PLURALS[kind]}`
          : undefined
      }
      loading={opened && status === 'loading'}
      disabled={disabled}
      size="small"
      renderInput={(params) => (
        <TextField
          {...params}
          label={label ?? PICKER_LABELS[kind]}
          helperText={
            options.length >= CRM_RECORD_PICKER_LIMIT
              ? `The ${CRM_RECORD_PICKER_LIMIT} most recently updated — type to narrow.`
              : helperText
          }
        />
      )}
    />
  )
}
CrmRecordPicker.displayName = 'CrmRecordPicker'

export default CrmRecordPicker
