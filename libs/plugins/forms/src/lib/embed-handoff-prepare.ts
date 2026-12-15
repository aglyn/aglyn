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

import type {
  EmbedHandoffContext,
  EmbedHandoffPrepared,
} from '@aglyn/aglyn/plugin-manager/embed-handoff'
import { sendVisitorUpload } from '@aglyn/aglyn/app-utils/visitor-upload-client'
import {
  FORM_FILES_BODY_KEY,
  mintFormUploadKey,
  type FormFileRef,
} from './model/form-request'
import type { FormSubmitValue } from './embed-handoff'

type Posted = Record<string, unknown> & { error?: string }

async function postJson(context: EmbedHandoffContext, path: string, body: Record<string, unknown>): Promise<Posted> {
  const response = await context.siteFetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }).catch(() => null)
  const payload = ((await response?.json().catch(() => ({}))) ?? {}) as Posted
  if (!response?.ok) return { error: typeof payload.error === 'string' && payload.error ? payload.error : 'It couldn’t be sent. Try again.' }
  return payload
}

export async function prepareFormSubmit(raw: unknown, context: EmbedHandoffContext): Promise<EmbedHandoffPrepared> {
  const value = raw as FormSubmitValue
  const fileFields = new Set(value.files.map((entry) => entry.field))
  const lines = Object.entries(value.fields)
    .filter(([name]) => !fileFields.has(name))
    .map(([name, answer]) => `${name}: ${answer.length > 120 ? `${answer.slice(0, 117)}…` : answer}`)
  return {
    ok: true,
    summary: {
      title: 'Send your design to the shop',
      lines,
      files: value.files.map((entry) => ({ name: entry.file.name, size: entry.file.size })),
      confirmLabel: 'Send',
    },
    commit: async () => {
      const key = mintFormUploadKey()
      const refs: FormFileRef[] = []
      for (const entry of value.files) {
        const upload = (body: Record<string, unknown>) =>
          postJson(context, '/api/forms/upload', {
            hostId: context.hostId,
            formId: value.formId,
            key,
            field: entry.field,
            ...body,
          })
        const outcome = await sendVisitorUpload({
          file: entry.file,
          requestTicket: (request) => upload({ action: 'ticket', file: request }) as never,
          finalize: (ticket) => upload({ action: 'finalize', ticket }) as never,
        })
        if ('error' in outcome) return { ok: false, message: `${entry.file.name}: ${outcome.error}` }
        refs.push({ field: entry.field, id: outcome.file.id })
      }
      const sent = await postJson(context, '/api/forms/submit', {
        hostId: context.hostId,
        formId: value.formId,
        formName: 'Form',
        path: typeof window !== 'undefined' ? window.location.pathname : '/',
        fields: value.fields,
        ...(refs.length ? { [FORM_FILES_BODY_KEY]: { key, refs } } : {}),
        website: '',
      })
      if (sent.error) return { ok: false, message: sent.error }
      return { ok: true }
    },
  }
}

