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
 * Compress images on upload (AGL-4259): the setting's default, and the
 * per-upload opt-out decided by the PERMISSION through the real catalog —
 * role presets, a custom role and a member's own permissions — never a role.
 */

import {
  compressesImagesOnUpload,
  MEDIA_UPLOAD_UNCOMPRESSED_PERMISSION,
  resolveUploadCompression,
} from './media-upload-compression'
import {
  type AglynOrgCustomRole,
  DEFAULT_ROLE_PERMISSIONS,
  orgPermissionDefinition,
  resolveOrgPermissions,
} from './org-permissions'

type Member = Parameters<typeof resolveOrgPermissions>[0]

/** The decision for one upload by `member`, asking the real permission map. */
function decide(options: {
  member: Member
  customRole?: AglynOrgCustomRole | null
  requested: unknown
  org?: { compressImagesOnUpload?: unknown }
}) {
  return resolveUploadCompression({
    org: options.org ?? {},
    requested: options.requested,
    mayUploadUncompressed: async () =>
      resolveOrgPermissions(options.member, options.customRole ?? null)[
        MEDIA_UPLOAD_UNCOMPRESSED_PERMISSION
      ] === true,
  })
}

describe('the workspace setting', () => {
  it('is on by default — an org that never set it compresses', () => {
    expect(compressesImagesOnUpload({})).toBe(true)
    expect(compressesImagesOnUpload(null)).toBe(true)
    expect(compressesImagesOnUpload({ compressImagesOnUpload: true })).toBe(true)
    expect(compressesImagesOnUpload({ compressImagesOnUpload: false })).toBe(false)
  })

  it('stores as uploaded when turned off, and still compresses whoever asks for it', async () => {
    const org = { compressImagesOnUpload: false }
    expect(await decide({ member: { role: 'viewer' }, requested: undefined, org })).toBe(false)
    expect(await decide({ member: { role: 'viewer' }, requested: true, org })).toBe(true)
  })
})

describe('the permission', () => {
  it('is in the catalog, on for the Owner and Admin presets and off for the rest', () => {
    const definition = orgPermissionDefinition(MEDIA_UPLOAD_UNCOMPRESSED_PERMISSION)
    expect(definition?.label).toBe('Upload images without compression')
    expect(DEFAULT_ROLE_PERMISSIONS.owner[MEDIA_UPLOAD_UNCOMPRESSED_PERMISSION]).toBe(true)
    expect(DEFAULT_ROLE_PERMISSIONS.admin[MEDIA_UPLOAD_UNCOMPRESSED_PERMISSION]).toBe(true)
    expect(DEFAULT_ROLE_PERMISSIONS.editor[MEDIA_UPLOAD_UNCOMPRESSED_PERMISSION]).toBe(false)
    expect(DEFAULT_ROLE_PERMISSIONS.viewer[MEDIA_UPLOAD_UNCOMPRESSED_PERMISSION]).toBe(false)
  })
})

describe('a per-upload optimize: false', () => {
  it('is honoured for the owner and admin presets', async () => {
    expect(await decide({ member: { role: 'owner' }, requested: false })).toBe(false)
    expect(await decide({ member: { role: 'admin' }, requested: false })).toBe(false)
  })

  it('is ignored for a default member: the upload is compressed, not refused', async () => {
    expect(await decide({ member: { role: 'editor' }, requested: false })).toBe(true)
    expect(await decide({ member: { role: 'viewer' }, requested: false })).toBe(true)
    expect(await decide({ member: null, requested: false })).toBe(true)
  })

  it('is honoured for an editor whose custom role grants the permission', async () => {
    const customRole = {
      name: 'Photographer',
      baseRole: 'editor',
      permissions: { [MEDIA_UPLOAD_UNCOMPRESSED_PERMISSION]: true },
    } as unknown as AglynOrgCustomRole
    expect(
      await decide({ member: { role: 'editor', roleId: 'photographer' }, customRole, requested: false }),
    ).toBe(false)
  })

  it('is honoured for a member granted it on their own', async () => {
    expect(
      await decide({
        member: { role: 'editor', permissions: { [MEDIA_UPLOAD_UNCOMPRESSED_PERMISSION]: true } },
        requested: false,
      }),
    ).toBe(false)
  })

  it('is ignored for an admin whose permission was removed', async () => {
    expect(
      await decide({
        member: { role: 'admin', permissions: { [MEDIA_UPLOAD_UNCOMPRESSED_PERMISSION]: false } },
        requested: false,
      }),
    ).toBe(true)
    const customRole = {
      name: 'Admin without uncompressed uploads',
      baseRole: 'admin',
      permissions: { [MEDIA_UPLOAD_UNCOMPRESSED_PERMISSION]: false },
    } as unknown as AglynOrgCustomRole
    expect(
      await decide({ member: { role: 'admin', roleId: 'trimmed' }, customRole, requested: false }),
    ).toBe(true)
  })

  it('asks the permission only when the answer depends on it', async () => {
    const asked = jest.fn(async () => true)
    await resolveUploadCompression({ org: {}, requested: undefined, mayUploadUncompressed: asked })
    await resolveUploadCompression({ org: {}, requested: true, mayUploadUncompressed: asked })
    await resolveUploadCompression({
      org: { compressImagesOnUpload: false },
      requested: false,
      mayUploadUncompressed: asked,
    })
    expect(asked).not.toHaveBeenCalled()
  })

  it('compresses when the permission read fails', async () => {
    expect(
      await resolveUploadCompression({
        org: {},
        requested: false,
        mayUploadUncompressed: async () => {
          throw new Error('read failed')
        },
      }),
    ).toBe(true)
  })
})
