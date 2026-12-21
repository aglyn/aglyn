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

/*==========================================
 * COLOR FILLS ON SVG ARTWORK (AGL-4288).
 *
 * A color zone names parts of its view's SVG artwork by id (the layer names
 * a designer gives them). The shopper's color is written onto those parts as
 * a fill, as text, so the preview, the cart picture and the print file all
 * show the same thing. Nothing in the SVG is run.
 *=========================================*/

const escapeId = (id: string) => id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * The SVG with each named part filled: `fills` maps a part's id to `#rrggbb`.
 * A part's own `fill` attribute and any `fill:` in its `style` are replaced.
 */
export function recolorSvg(svg: string, fills: Readonly<Record<string, string>>): string {
  let out = svg
  for (const [id, hex] of Object.entries(fills)) {
    if (!/^#[0-9a-fA-F]{6}$/.test(hex) || !/^[A-Za-z][A-Za-z0-9_:.-]*$/.test(id)) continue
    const tag = new RegExp(`<([a-zA-Z][\\w:-]*)([^>]*?\\sid=["']${escapeId(id)}["'][^>]*?)(/?)>`, 'g')
    out = out.replace(tag, (_match, name: string, attrs: string, selfClose: string) => {
      const cleaned = attrs
        .replace(/\sfill=["'][^"']*["']/g, '')
        .replace(/(\sstyle=["'][^"']*?)fill\s*:\s*[^;"']+;?/g, '$1')
      return `<${name}${cleaned} fill="${hex}"${selfClose}>`
    })
  }
  return out
}
