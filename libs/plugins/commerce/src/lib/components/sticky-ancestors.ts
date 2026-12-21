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

/** The site headers that stay on screen: fixed, or sticky to the top. */
function stayingHeaders(doc: Document): Array<{ header: HTMLElement; style: CSSStyleDeclaration }> {
  const view = doc.defaultView
  if (!view) return []
  return Array.from(doc.querySelectorAll<HTMLElement>('header, [role="banner"]'))
    .map((header) => ({ header, style: view.getComputedStyle(header) }))
    .filter(({ style }) => style.position === 'fixed' || style.position === 'sticky')
}

/**
 * How far below the top of the screen a sticky column sits: clear of every
 * site header that stays on screen, plus a gap. A header is counted where it
 * SETTLES, not where it is now: an announcement bar above a sticky header
 * holds it lower on load, and the header slides up to its own `top` once the
 * bar scrolls away. So a sticky header counts as its CSS `top` plus its
 * height, and a fixed one where it sits (it never moves).
 */
export function stickyTopOffset(doc: Document, gap = 16): number {
  const view = doc.defaultView
  if (!view) return gap
  let bottom = 0
  for (const { header, style } of stayingHeaders(doc)) {
    const rect = header.getBoundingClientRect()
    if (rect.height <= 0) continue
    if (style.position === 'sticky') {
      // `top: auto` never sticks to the top of the screen.
      const top = parseFloat(style.top)
      if (Number.isFinite(top)) bottom = Math.max(bottom, top + rect.height)
      continue
    }
    // Fixed: only a bar along the top of the screen, not one along the bottom.
    if (rect.top < view.innerHeight / 2) bottom = Math.max(bottom, rect.bottom)
  }
  return Math.round(bottom) + gap
}

/**
 * Calls `onChange` with {@link stickyTopOffset} now and whenever it can
 * change: the window resizes, a staying header changes height (a menu
 * that wraps, a header that shrinks once the page scrolls), a header's
 * style or class changes (a script that sets its `top` after the page
 * loads), or the page scrolls. Returns what stops it.
 */
export function watchStickyTopOffset(doc: Document, onChange: (offset: number) => void, gap = 16): () => void {
  const view = doc.defaultView
  if (!view) return () => undefined
  let last = -1
  const measure = () => {
    const next = stickyTopOffset(doc, gap)
    if (next !== last) {
      last = next
      onChange(next)
    }
  }
  measure()
  // A header can move without changing size: a script that sets its `top`
  // once a bar above it has measured itself, a bar that is closed, a header
  // added after the page. So besides resizes, the headers' own style and
  // class changes and the page's scroll (at most once a frame) re-measure.
  let frame = 0
  const soon = () => {
    if (frame) return
    if (!view.requestAnimationFrame) return measure()
    frame = view.requestAnimationFrame(() => {
      frame = 0
      measure()
    })
  }
  view.addEventListener('resize', measure)
  view.addEventListener('scroll', soon, { passive: true })
  const Observer = (view as Window & { ResizeObserver?: typeof ResizeObserver }).ResizeObserver
  const observer = Observer ? new Observer(measure) : null
  const Mutations = (view as Window & { MutationObserver?: typeof MutationObserver }).MutationObserver
  const mutations = Mutations ? new Mutations(measure) : null
  for (const { header } of stayingHeaders(doc)) {
    observer?.observe(header)
    mutations?.observe(header, { attributes: true, attributeFilter: ['style', 'class'] })
  }
  return () => {
    view.removeEventListener('resize', measure)
    view.removeEventListener('scroll', soon)
    if (frame) view.cancelAnimationFrame?.(frame)
    observer?.disconnect()
    mutations?.disconnect()
  }
}
