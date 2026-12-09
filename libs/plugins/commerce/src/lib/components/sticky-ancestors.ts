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

/*
 * STICKY INSIDE A CARD. `position: sticky` sticks to the nearest ancestor
 * that scrolls, and `overflow: hidden` makes an element a scroller even
 * though it never scrolls. So a product builder dropped into a page card
 * with rounded, clipped corners had a picture and a build bar that rode
 * away with the page. `overflow: clip` clips the same way without making a
 * scroller, so each such ancestor is switched to it while the builder is on
 * the page, and put back when it leaves. A shop owner never has to find
 * the card setting.
 */

/** Clips with `hidden` and scrolls on neither axis. */
function clipsWithoutScrolling(style: CSSStyleDeclaration): boolean {
  const values = [style.overflowX, style.overflowY, ...(style.overflow || '').split(' ')]
  return values.includes('hidden') && !values.includes('auto') && !values.includes('scroll')
}

/**
 * Switches every ancestor of `element` that clips with `overflow: hidden`
 * to `overflow: clip`, up to (not including) the body. A real scroller
 * (`auto`, `scroll`) is left alone: sticking inside it is what it is for.
 * Returns what puts them back. Nothing changes where `clip` is not
 * supported, rather than lose the clipping.
 */
export function releaseClippingAncestors(element: HTMLElement | null): () => void {
  const view = element?.ownerDocument.defaultView
  if (!element || !view || !view.CSS?.supports?.('overflow', 'clip')) return () => undefined
  const body = element.ownerDocument.body
  const changed: Array<{ node: HTMLElement; overflow: string }> = []
  for (let node = element.parentElement; node && node !== body; node = node.parentElement) {
    if (!clipsWithoutScrolling(view.getComputedStyle(node))) continue
    changed.push({ node, overflow: node.style.overflow })
    node.style.overflow = 'clip'
  }
  return () => {
    for (const { node, overflow } of changed) node.style.overflow = overflow
  }
}

/**
 * How far below the top of the screen a sticky column sits: clear of a
 * site header that stays on screen (fixed or sticky at the top), plus a gap.
 */
export function stickyTopOffset(doc: Document, gap = 16): number {
  const view = doc.defaultView
  if (!view) return gap
  let bottom = 0
  for (const header of Array.from(doc.querySelectorAll<HTMLElement>('header, [role="banner"]'))) {
    const style = view.getComputedStyle(header)
    if (style.position !== 'fixed' && style.position !== 'sticky') continue
    const rect = header.getBoundingClientRect()
    // Only a header that sits at the top of the screen.
    if (rect.top <= 1 && rect.height > 0) bottom = Math.max(bottom, rect.bottom)
  }
  return Math.round(bottom) + gap
}
