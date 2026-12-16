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
  type CollectionFieldDefinition,
  normalizeCollectionEntryFieldValue,
  normalizeCollectionEntryFields,
} from '@aglyn/aglyn/app-utils/collection-fields'
import { Button, Stack, TextField, Typography } from '@mui/material'

/** The editor's copy of an entry's own fields: every value as the text box holds it. */
export type EntryCustomFieldsEditorState = Record<string, string>

/** The editor's values for a stored `fields` map. */
export function customFieldsEditorStateFor(
  value: unknown,
): EntryCustomFieldsEditorState {
  const out: EntryCustomFieldsEditorState = {}
  for (const [name, item] of Object.entries(normalizeCollectionEntryFields(value))) {
    out[name] = String(item)
  }
  return out
}

/**
 * What a save writes under `fields`, one key per declared field: the value
 * as its type stores it, or `null` where the entry leaves it empty (the
 * caller turns `null` into a field delete). Values of fields the collection
 * no longer declares are left alone, so they come back if it declares one
 * of that name again.
 */
export function customFieldsPayloadFrom(
  state: EntryCustomFieldsEditorState,
  definitions: readonly CollectionFieldDefinition[],
): Record<string, string | number | null> {
  const out: Record<string, string | number | null> = {}
  for (const field of definitions) {
    out[field.name] =
      normalizeCollectionEntryFieldValue(field.type, state[field.name]) ?? null
  }
  return out
}

/** Why the typed value will not be stored, or `undefined`. */
export function customFieldValueProblem(
  field: CollectionFieldDefinition,
  value: string | undefined,
): string | undefined {
  const text = (value ?? '').trim()
  if (!text) return undefined
  if (normalizeCollectionEntryFieldValue(field.type, text) !== undefined) {
    return undefined
  }
  return field.type === 'number'
    ? 'Enter a number, like 12 or 4.5.'
    : field.type === 'date'
      ? 'Enter a date.'
      : undefined
}

export interface EntryCustomFieldsProps {
  definitions: readonly CollectionFieldDefinition[]
  value: EntryCustomFieldsEditorState
  onChange: (next: EntryCustomFieldsEditorState) => void
  /** Opens the media library for an image field. */
  onChooseImage?: (name: string) => void
}

/**
 * The collection's own fields on one entry (AGL-4292 follow-up), in the
 * order its settings declare them. Each shows the token that prints it.
 */
export function EntryCustomFields(props: EntryCustomFieldsProps) {
  const { definitions, value, onChange, onChooseImage } = props
  const set = (name: string, text: string) => onChange({ ...value, [name]: text })
  return (
    <Stack spacing={2} data-testid="entry-custom-fields">
      <Typography variant="body2" color="text.secondary">
        {'This collection’s own fields. Show one on a page with its token.'}
      </Typography>
      {definitions.map((field) => {
        const text = value[field.name] ?? ''
        const problem = customFieldValueProblem(field, text)
        const helperText = problem ?? `{{entry.${field.name}}}`
        if (field.type === 'image') {
          return (
            <Stack
              key={field.name}
              direction="row"
              spacing={1}
              sx={{ alignItems: 'flex-start' }}
            >
              <TextField
                size="small"
                fullWidth
                label={field.label}
                value={text}
                placeholder="Choose from the library or paste a link"
                helperText={helperText}
                onChange={(event) => set(field.name, event.target.value)}
              />
              {onChooseImage ? (
                <Button
                  size="small"
                  variant="outlined"
                  sx={{ flexShrink: 0, mt: 0.25 }}
                  onClick={() => onChooseImage(field.name)}
                >
                  {text ? 'Replace' : 'Choose'}
                </Button>
              ) : null}
            </Stack>
          )
        }
        return (
          <TextField
            key={field.name}
            size="small"
            fullWidth
            label={field.label}
            value={text}
            error={Boolean(problem)}
            helperText={helperText}
            type={
              field.type === 'number'
                ? 'number'
                : field.type === 'date'
                  ? 'date'
                  : field.type === 'link'
                    ? 'url'
                    : 'text'
            }
            multiline={field.type === 'text'}
            maxRows={field.type === 'text' ? 4 : undefined}
            placeholder={field.type === 'link' ? 'https:// or /a-page' : undefined}
            slotProps={field.type === 'date' ? { inputLabel: { shrink: true } } : undefined}
            onChange={(event) => set(field.name, event.target.value)}
          />
        )
      })}
    </Stack>
  )
}

export default EntryCustomFields
