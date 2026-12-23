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

import { isSampleRecord } from '@aglyn/aglyn/plugin-manager/plugin-sample-data'

/**
 * Whether a form is a new site's sample form (AGL-4285) nobody has made
 * theirs: still marked, and never given a version to draw. Such a form is on
 * no page, so the submit and upload routes refuse it. Opening it in the
 * besigner or publishing it takes the marker off, so a form the owner did
 * place is never refused.
 */
export function isUnclaimedSampleForm(form: { sample?: unknown; versionId?: unknown } | null | undefined): boolean {
  return isSampleRecord(form) && !form?.versionId
}
