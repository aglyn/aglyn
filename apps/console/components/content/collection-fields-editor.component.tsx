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
  COLLECTION_FIELD_TYPE_OPTIONS,
  COLLECTION_FIELDS_MAX,
  type CollectionFieldDefinition,
  type CollectionFieldType,
  collectionFieldNameFromLabel,
  collectionFieldNameProblem,
  normalizeCollectionFieldDefinitions,
} from '@aglyn/aglyn/app-utils/collection-fields'
import { mdiDeleteOutline, mdiPlus } from '@aglyn/shared-data-mdi'
import { MdiIcon } from '@aglyn/shared-ui-jsx'
import {
  Button,
  IconButton,
  MenuItem,
  Stack,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material'
import { useEffect, useMemo, useState } from 'react'

/** One row while it is being edited; `saved` rows keep the name entries are keyed by. */
interface FieldRow {
  key: string
  label: string
  name: string
  type: CollectionFieldType
  saved: boolean
  /** The owner typed the name, so a label edit stops rewriting it. */
  nameEdited?: boolean
}

let rowSeq = 0
const nextKey = () => `field-${(rowSeq += 1)}`

function toRows(value: unknown): FieldRow[] {
  return normalizeCollectionFieldDefinitions(value).map((field) => ({
    key: nextKey(),
    label: field.label,
    name: field.name,
    type: field.type,
    saved: true,
  }))
}

/** Why the row cannot be saved, or `undefined`. Exported for the spec. */
export function collectionFieldRowProblem(
  row: Pick<FieldRow, 'name' | 'label'>,
  others: readonly Pick<FieldRow, 'name'>[],
): string | undefined {
  if (!row.label.trim()) return 'Give the field a label.'
  return collectionFieldNameProblem(
    row.name,
    others.map((other) => other.name),
  )
}

export interface CollectionFieldsEditorProps {
  /** The collection doc's stored `fields`. */
  value: unknown
  /** The collection's URL segment, for the token examples. */
  collectionSlug?: string
  disabled?: boolean
  onSave: (fields: CollectionFieldDefinition[]) => Promise<void> | void
}

/**
 * A collection's own entry fields (AGL-4292 follow-up): a label, a name and
 * a type each. Every entry of the collection fills them in, and a page shows
 * one with `{{entry.<name>}}`.
 *
 * A saved field's name is fixed, because entries store their values under
 * it; to rename one, an owner adds a new field and removes the old.
 */
export function CollectionFieldsEditor(props: CollectionFieldsEditorProps) {
  const { value, collectionSlug, disabled, onSave } = props
  const stored = useMemo(() => JSON.stringify(value ?? []), [value])
  const [rows, setRows] = useState<FieldRow[]>(() => toRows(value))
  const [saving, setSaving] = useState(false)
  // A save elsewhere (another tab, the app) replaces an untouched list.
  useEffect(() => {
    setRows(toRows(JSON.parse(stored)))
  }, [stored])

  const problems = rows.map((row, index) =>
    collectionFieldRowProblem(
      row,
      rows.filter((_, other) => other !== index),
    ),
  )
  const dirty =
    JSON.stringify(
      rows.map(({ name, label, type }) => ({ name, label: label.trim(), type })),
    ) !==
    JSON.stringify(
      normalizeCollectionFieldDefinitions(JSON.parse(stored)).map(
        ({ name, label, type }) => ({ name, label, type }),
      ),
    )

  const update = (key: string, patch: Partial<FieldRow>) =>
    setRows((current) =>
      current.map((row) => (row.key === key ? { ...row, ...patch } : row)),
    )

  const save = async () => {
    setSaving(true)
    try {
      await onSave(
        rows.map(({ name, label, type }) => ({ name, label: label.trim(), type })),
      )
    } finally {
      setSaving(false)
    }
  }

  const example = rows.find((row) => row.name && !problems[rows.indexOf(row)])

  return (
    <Stack spacing={1.25} data-testid="collection-fields-editor">
      <Stack spacing={0.25}>
        <Typography variant="subtitle2">{'Entry fields'}</Typography>
        <Typography variant="caption" color="text.secondary">
          {'Your own fields for every entry in this collection, like a ' +
            'class, a distance or a sponsor logo. Fill them in on each ' +
            'entry, then show one on a page with its token' +
            (example
              ? ` (${'{{'}entry.${example.name}${'}}'}` +
                (collectionSlug
                  ? `, or ${'{{'}next.${collectionSlug}.${example.name}${'}}'} for the next event`
                  : '') +
                ').'
              : '.') +
            ' A Collection Entries block can sort by any of them.'}
        </Typography>
      </Stack>
      {rows.map((row, index) => (
        <Stack
          key={row.key}
          direction={{ xs: 'column', sm: 'row' }}
          spacing={1}
          sx={{ alignItems: { sm: 'flex-start' } }}
        >
          <TextField
            size="small"
            label="Label"
            value={row.label}
            disabled={disabled}
            onChange={(event) => {
              const label = event.target.value
              update(row.key, {
                label,
                ...(!row.saved && !row.nameEdited
                  ? { name: collectionFieldNameFromLabel(label) }
                  : {}),
              })
            }}
            sx={{ flex: 2 }}
            slotProps={{ htmlInput: { maxLength: 80 } }}
          />
          <TextField
            size="small"
            label="Name"
            value={row.name}
            disabled={disabled || row.saved}
            error={Boolean(problems[index]) && Boolean(row.label || row.name)}
            helperText={
              problems[index] && (row.label || row.name)
                ? problems[index]
                : row.saved
                  ? 'Fixed once saved: entries store values under it'
                  : `Token: {{entry.${row.name || '…'}}}`
            }
            onChange={(event) =>
              update(row.key, {
                name: event.target.value.trim(),
                nameEdited: true,
              })
            }
            sx={{ flex: 2 }}
          />
          <TextField
            select
            size="small"
            label="Type"
            value={row.type}
            disabled={disabled}
            onChange={(event) =>
              update(row.key, { type: event.target.value as CollectionFieldType })
            }
            sx={{ flex: 1, minWidth: 120 }}
          >
            {COLLECTION_FIELD_TYPE_OPTIONS.map((option) => (
              <MenuItem key={option.value} value={option.value}>
                {option.label}
              </MenuItem>
            ))}
          </TextField>
          <Tooltip
            title={
              row.saved
                ? 'Remove the field. Entries keep their values, which come back if a field with this name is added again.'
                : 'Remove'
            }
          >
            <span>
              <IconButton
                aria-label={`Remove ${row.label || 'field'}`}
                disabled={disabled}
                onClick={() =>
                  setRows((current) => current.filter((other) => other.key !== row.key))
                }
              >
                <MdiIcon path={mdiDeleteOutline.path} size={0.9} />
              </IconButton>
            </span>
          </Tooltip>
        </Stack>
      ))}
      <Stack direction="row" spacing={1}>
        <Button
          size="small"
          variant="outlined"
          disabled={disabled || rows.length >= COLLECTION_FIELDS_MAX}
          startIcon={<MdiIcon path={mdiPlus.path} size={0.8} />}
          onClick={() =>
            setRows((current) => [
              ...current,
              { key: nextKey(), label: '', name: '', type: 'text', saved: false },
            ])
          }
        >
          {'Add field'}
        </Button>
        <Button
          size="small"
          variant="contained"
          disabled={disabled || saving || !dirty || problems.some(Boolean)}
          onClick={() => void save()}
        >
          {saving ? 'Saving…' : 'Save fields'}
        </Button>
      </Stack>
    </Stack>
  )
}

export default CollectionFieldsEditor
