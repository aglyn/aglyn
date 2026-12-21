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

import { resolveUploadCompression } from '@aglyn/aglyn/app-utils/media-upload-compression'
import type { MediaScope } from './media-scope'

/**
 * Whether this upload's image is stored compressed (AGL-4259), for the
 * console's upload doors: the workspace's "Compress images on upload"
 * setting, and the request's `optimize` flag when the caller holds "Upload
 * images without compression" (`org.uploadUncompressedMedia`). A caller
 * without it who sends `optimize: false` is compressed anyway — ignored,
 * never refused, so an upload cannot fail over it.
 */
export function uploadCompresses(
  scope: Pick<MediaScope, 'billing' | 'mayUploadUncompressed'>,
  requested: unknown,
): Promise<boolean> {
  return resolveUploadCompression({
    org: scope.billing,
    requested,
    mayUploadUncompressed: scope.mayUploadUncompressed ?? (async () => false),
  })
}
