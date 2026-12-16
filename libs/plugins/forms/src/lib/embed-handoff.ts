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

import {
  isEmbedHandoffFile,
  registerEmbedHandoffAction,
  type EmbedHandoffActionDefinition,
  type EmbedHandoffContext,
  type EmbedHandoffPrepared,
} from '@aglyn/aglyn/plugin-manager/embed-handoff'

/*==========================================
 * `form.submit`: AN EMBED SENDS ONE SAVED FORM, WITH FILES, ONCE THE SHOPPER TAPS.
 *
 * The form must be the one the block allows. Its answers go by field name,
 * and its files by the name of a File upload field the form has. Each file
 * goes up through the form's own visitor upload, exactly as the File upload
 * field sends one: the server takes a file only for a File upload field of
 * that name, only of the kinds and up to the count the author set, and
 * cleans an SVG before keeping it. Then the form is submitted through the
 * ordinary submit route, with its limits, rate limit and checks.
 *
 *   { action: 'form.submit', payload: {
 *       formId: 'f1',
 *       fields: { 'Kit #': '1042', Notes: 'Gloss finish' },
 *       files: { Logos: [file1, file2] } } }
 *=========================================*/

export const FORM_SUBMIT_ACTION = 'form.submit'

/** The submit route's own limits: 20 answers, 2,000 characters each. */
const MAX_FIELDS = 20
const MAX_ANSWER = 2000
const MAX_FIELD_NAME = 64

export interface FormSubmitFile {
  field: string
  file: Blob & { name: string }
}

export interface FormSubmitValue {
  formId: string
  fields: Record<string, string>
  files: FormSubmitFile[]
}

const EXTENSIONS: Record<string, string> = {
  'image/svg+xml': 'svg',
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'application/pdf': 'pdf',
}

/** A Blob the embed made (a canvas export) has no name; it gets a plain one. */
function namedFile(blob: Blob, index: number): Blob & { name: string } {
  const name = (blob as File).name
  if (typeof name === 'string' && name.trim()) return blob as Blob & { name: string }
  const extension = EXTENSIONS[blob.type] ?? 'bin'
  const fallback = `file-${index + 1}.${extension}`
  return typeof File !== 'undefined'
    ? new File([blob], fallback, { type: blob.type })
    : Object.assign(blob, { name: fallback })
}

/** Reads a `form.submit` payload. Pure. */
export function readFormSubmit(
  payload: Record<string, unknown>,
  allowedFormId: string,
): { ok: true; value: FormSubmitValue } | { ok: false; error: 'not-allowed' | 'invalid' } {
  const formId = typeof payload['formId'] === 'string' ? payload['formId'].trim() : ''
  if (!formId) return { ok: false, error: 'invalid' }
  if (formId !== allowedFormId) return { ok: false, error: 'not-allowed' }

  const fields: Record<string, string> = {}
  const rawFields = payload['fields'] ?? {}
  if (!rawFields || typeof rawFields !== 'object' || Array.isArray(rawFields)) return { ok: false, error: 'invalid' }
  for (const [key, value] of Object.entries(rawFields as Record<string, unknown>)) {
    const name = key.trim()
    if (!name || name.length > MAX_FIELD_NAME || name.startsWith('__')) return { ok: false, error: 'invalid' }
    if (typeof value === 'number' && Number.isFinite(value)) fields[name] = String(value)
    else if (typeof value === 'boolean') fields[name] = value ? 'Yes' : 'No'
    else if (typeof value === 'string' && value.length <= MAX_ANSWER) fields[name] = value
    else return { ok: false, error: 'invalid' }
  }

  const files: FormSubmitFile[] = []
  const rawFiles = payload['files'] ?? {}
  if (!rawFiles || typeof rawFiles !== 'object' || Array.isArray(rawFiles)) return { ok: false, error: 'invalid' }
  for (const [key, value] of Object.entries(rawFiles as Record<string, unknown>)) {
    const field = key.trim()
    if (!field || field.length > MAX_FIELD_NAME || field.startsWith('__')) return { ok: false, error: 'invalid' }
    const list = Array.isArray(value) ? value : [value]
    if (!list.length) continue
    for (const entry of list) {
      if (!isEmbedHandoffFile(entry)) return { ok: false, error: 'invalid' }
      files.push({ field, file: namedFile(entry, files.length) })
    }
    // A File upload field answers with its files' names, as the form element posts it.
    fields[field] = list.map((_, index) => files[files.length - list.length + index].file.name).join(', ')
  }

  if (!Object.keys(fields).length) return { ok: false, error: 'invalid' }
  if (Object.keys(fields).length > MAX_FIELDS) return { ok: false, error: 'invalid' }
  return { ok: true, value: { formId, fields, files } }
}

/** The upload-and-submit half is its own chunk: it loads when a hand-off arrives, not with the form. */
const prepareFormSubmit = async (raw: unknown, context: EmbedHandoffContext): Promise<EmbedHandoffPrepared> =>
  (await import('./embed-handoff-prepare')).prepareFormSubmit(raw, context)

export const FORM_SUBMIT_HANDOFF: EmbedHandoffActionDefinition = {
  pluginId: 'forms',
  action: FORM_SUBMIT_ACTION,
  allowKind: 'forms',
  read: readFormSubmit,
  prepare: prepareFormSubmit,
}

/** Called from the site entry, so the action is there wherever the forms site code loads. */
export function registerFormsEmbedHandoff(): void {
  registerEmbedHandoffAction(FORM_SUBMIT_HANDOFF)
}
