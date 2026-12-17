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

/**
 * The native apps name a contact's capture source from
 * `NATIVE_CONTACT_SOURCE_LABELS` in the contracts (AGL-4305): the core's
 * labels and each plugin's declared door. That table must read as the
 * console does: this spec registers every plugin's declarations through the
 * generated manifest, as the console does at boot, and holds the contracts'
 * table to `listContactSourceOptions`, so a plugin that declares a new door
 * without handing it to the apps (`NATIVE_CONTACT_SOURCES`) fails here
 * instead of showing its raw word on a phone.
 *
 * The contracts are read from disk, so this app spec imports no plugin.
 */

import { readFileSync } from 'fs'
import { join, resolve } from 'path'
import { listContactSourceOptions } from '@aglyn/aglyn/plugin-manager/plugin-contact-capture'
import { registerPluginDeclarations } from '../constants/plugins.declarations.generated'

const ROOT = resolve(__dirname, '../../..')
const LABELS = (
  JSON.parse(readFileSync(join(ROOT, 'libs/native/contracts/contracts.generated.json'), 'utf8')) as {
    NATIVE_CONTACT_SOURCE_LABELS: Record<string, string>
  }
).NATIVE_CONTACT_SOURCE_LABELS

beforeAll(async () => {
  await registerPluginDeclarations()
})

describe('the contracts’ capture sources are the console’s', () => {
  it('CONTROL: a plugin’s door is registered in the console', () => {
    expect(listContactSourceOptions()).toContainEqual({ value: 'waiver', label: 'Waiver signed' })
  })

  it('names every source the console names, with the same words', () => {
    expect(LABELS).toEqual(Object.fromEntries(listContactSourceOptions().map(({ value, label }) => [value, label])))
  })
})
