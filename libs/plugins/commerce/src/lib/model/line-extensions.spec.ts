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

import { cartLineKey, upsertCartLine } from './commerce-cart'
import {
  cleanLineExtensionView,
  decodeLineExtensions,
  encodeLineExtensions,
  isLineExtensionPreviewUrl,
  lineExtensionsFrom,
  lineExtensionsOnOrder,
  lineExtensionText,
} from './line-extensions'

const REF_A = 'dsgn_AAAAAAAAAAAAAAAAAAAA'
const REF_B = 'dsgn_BBBBBBBBBBBBBBBBBBBB'

describe('line extensions (AGL-4289)', () => {
  it('keeps well-formed references, one per plugin, sorted', () => {
    expect(
      lineExtensionsFrom([
        { pluginId: 'zeta.plugin', ref: REF_A },
        { pluginId: 'aglyn.design-studio', ref: REF_B },
        { pluginId: 'aglyn.design-studio', ref: REF_A },
        { pluginId: 'bad id', ref: REF_A },
        { pluginId: 'short', ref: 'tooShort' },
        { pluginId: 'paths', ref: '../../etc' },
      ]),
    ).toEqual([
      { pluginId: 'aglyn.design-studio', ref: REF_B },
      { pluginId: 'zeta.plugin', ref: REF_A },
    ])
    expect(lineExtensionsFrom(undefined)).toEqual([])
    expect(lineExtensionsFrom({ pluginId: 'one.plugin', ref: REF_A })).toEqual([
      { pluginId: 'one.plugin', ref: REF_A },
    ])
  })

  it('makes two designs of one product two lines, and leaves a plain line its old key', () => {
    const plain = { productId: 'p1', variantId: 'v1', quantity: 1 }
    expect(cartLineKey(plain)).toBe('p1:v1:')
    const a = { ...plain, extensions: [{ pluginId: 'aglyn.design-studio', ref: REF_A }] }
    const b = { ...plain, extensions: [{ pluginId: 'aglyn.design-studio', ref: REF_B }] }
    expect(cartLineKey(a)).not.toBe(cartLineKey(b))
    let lines = upsertCartLine({ lines: [] }, a)
    lines = upsertCartLine({ lines }, b)
    lines = upsertCartLine({ lines }, a)
    expect(lines).toHaveLength(2)
    expect(lines[0].quantity).toBe(2)
  })

  it('cleans what a resolver answers and never takes its reference', () => {
    const view = cleanLineExtensionView(
      { pluginId: 'aglyn.design-studio', ref: REF_A },
      {
        pluginId: 'someone.else',
        ref: REF_B,
        title: '  Custom\n design ',
        summary: ['Name: RILEY', '', 7, 'Number:\u0000 27'],
        previewUrl: 'javascript:alert(1)',
        files: [{ name: 'front.svg', contentType: 'image/svg+xml', size: 120 }, { name: '' }],
      },
    )
    expect(view).toEqual({
      pluginId: 'aglyn.design-studio',
      ref: REF_A,
      title: 'Custom design',
      summary: ['Name: RILEY', 'Number: 27'],
      files: [{ name: 'front.svg', contentType: 'image/svg+xml', size: 120 }],
    })
    expect(cleanLineExtensionView({ pluginId: 'a.b', ref: REF_A }, null)).toBeNull()
  })

  it('draws a preview only from https or the site itself', () => {
    expect(isLineExtensionPreviewUrl('/api/plugin-storage/file?id=1')).toBe(true)
    expect(isLineExtensionPreviewUrl('https://cdn.example.com/a.png')).toBe(true)
    expect(isLineExtensionPreviewUrl('//evil.example.com/a.png')).toBe(false)
    expect(isLineExtensionPreviewUrl('http://example.com/a.png')).toBe(false)
    expect(isLineExtensionPreviewUrl('data:image/png;base64,AA')).toBe(false)
  })

  it('round-trips references through payment metadata', () => {
    const refs = [{ pluginId: 'aglyn.design-studio', ref: REF_A }]
    const encoded = encodeLineExtensions(refs)
    expect(encoded.length).toBeLessThanOrEqual(500)
    expect(decodeLineExtensions(encoded)).toEqual(refs)
    expect(decodeLineExtensions('garbage')).toEqual([])
  })

  it('keeps a bare reference on the order when a record no longer resolves', () => {
    const refs = [{ pluginId: 'aglyn.design-studio', ref: REF_A }]
    expect(lineExtensionsOnOrder(refs, null)).toEqual({
      extensions: [{ pluginId: 'aglyn.design-studio', ref: REF_A, title: 'Details', summary: [], files: [] }],
    })
    expect(lineExtensionsOnOrder(undefined, null)).toEqual({})
  })

  it('reads as text under a line', () => {
    expect(
      lineExtensionText([
        { pluginId: 'a.b', ref: REF_A, title: 'Custom design', summary: ['Name: RILEY'], files: [] },
      ]),
    ).toEqual(['Custom design', '  Name: RILEY'])
  })
})
