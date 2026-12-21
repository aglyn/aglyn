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

import { releaseClippingAncestors, stickyTopOffset, watchStickyTopOffset } from './sticky-ancestors'

describe('releaseClippingAncestors', () => {
  const originalCss = (window as { CSS?: unknown }).CSS
  beforeEach(() => {
    ;(window as { CSS?: unknown }).CSS = { supports: (property: string, value: string) => property === 'overflow' && value === 'clip' }
    document.body.innerHTML =
      '<div id="card" style="overflow: hidden"><div id="scroller" style="overflow-x: hidden; overflow-y: auto"><div id="plain"><div id="column"></div></div></div></div>'
  })
  afterAll(() => {
    ;(window as { CSS?: unknown }).CSS = originalCss
  })
  const byId = (id: string) => document.getElementById(id) as HTMLElement
  /** What was written to an element's inline overflow (jsdom refuses `clip` itself). */
  const watchOverflow = (id: string) => {
    const writes: string[] = []
    const style = byId(id).style
    const read = Object.getOwnPropertyDescriptor(CSSStyleDeclaration.prototype, 'overflow')
    Object.defineProperty(style, 'overflow', {
      configurable: true,
      get: () => read?.get?.call(style),
      set: (value: string) => {
        writes.push(value)
        read?.set?.call(style, value)
      },
    })
    return writes
  }

  it('switches a clipping card to clip and puts it back', () => {
    const card = watchOverflow('card')
    const scroller = watchOverflow('scroller')
    const plain = watchOverflow('plain')
    const restore = releaseClippingAncestors(byId('column'))
    expect(card).toEqual(['clip'])
    // A real scroller and a plain box are left as they were.
    expect(scroller).toEqual([])
    expect(plain).toEqual([])
    restore()
    expect(card).toEqual(['clip', 'hidden'])
  })

  it('changes nothing where the browser has no clip', () => {
    ;(window as { CSS?: unknown }).CSS = { supports: () => false }
    const card = watchOverflow('card')
    releaseClippingAncestors(byId('column'))()
    expect(card).toEqual([])
  })

  it('stops at the body', () => {
    document.body.style.overflow = 'hidden'
    const card = watchOverflow('card')
    releaseClippingAncestors(byId('column'))
    // The card, never the body above it.
    expect(card).toEqual(['clip'])
    expect(document.body.style.overflow).toBe('hidden')
    document.body.style.overflow = ''
  })
})

describe('stickyTopOffset', () => {
  afterEach(() => {
    document.body.innerHTML = ''
  })

  it('clears a header that stays at the top of the screen', () => {
    document.body.innerHTML = '<header style="position: sticky; top: 0"></header>'
    const header = document.querySelector('header') as HTMLElement
    header.getBoundingClientRect = () => ({ top: 0, bottom: 64, height: 64 }) as DOMRect
    expect(stickyTopOffset(document)).toBe(80)
  })

  const place = (selector: string, top: number, height: number) => {
    const element = document.querySelector(selector) as HTMLElement
    element.getBoundingClientRect = () => ({ top, bottom: top + height, height }) as DOMRect
  }

  it('counts a sticky header where it settles, under an announcement bar', () => {
    // A 37 px bar holds the header down on load; scrolled, it sits at its own top: 0.
    document.body.innerHTML = '<div id="bar"></div><header style="position: sticky; top: 0px"></header>'
    place('header', 37, 81)
    expect(stickyTopOffset(document)).toBe(97)
  })

  it('adds a sticky header’s own top to its height', () => {
    document.body.innerHTML = '<header style="position: sticky; top: 8px"></header>'
    place('header', 120, 60)
    expect(stickyTopOffset(document)).toBe(84)
  })

  it('ignores a sticky header that never sticks to the top, and a bar fixed along the bottom', () => {
    document.body.innerHTML =
      '<header style="position: sticky; top: auto"></header><div role="banner" style="position: fixed; bottom: 0"></div>'
    place('header', 0, 60)
    place('[role="banner"]', window.innerHeight - 50, 50)
    expect(stickyTopOffset(document)).toBe(16)
  })

  it('measures again when the window resizes, and stops when asked', () => {
    document.body.innerHTML = '<header style="position: sticky; top: 0px"></header>'
    place('header', 0, 64)
    const seen: number[] = []
    const stop = watchStickyTopOffset(document, (offset) => seen.push(offset))
    place('header', 0, 100)
    window.dispatchEvent(new Event('resize'))
    // An unchanged offset is not reported twice.
    window.dispatchEvent(new Event('resize'))
    stop()
    place('header', 0, 40)
    window.dispatchEvent(new Event('resize'))
    expect(seen).toEqual([80, 116])
  })

  it('measures again when a script sets the header’s top after the page loads, and on scroll', async () => {
    document.body.innerHTML = '<header style="position: sticky; top: 0px"></header>'
    place('header', 0, 81)
    const seen: number[] = []
    const stop = watchStickyTopOffset(document, (offset) => seen.push(offset))
    // A bar above the header measures itself and pushes the header down: no resize.
    ;(document.querySelector('header') as HTMLElement).style.top = '40px'
    await new Promise((resolve) => setTimeout(resolve, 0))
    // A header added later is picked up on the next scroll.
    const late = document.createElement('div')
    late.setAttribute('role', 'banner')
    late.style.position = 'fixed'
    document.body.appendChild(late)
    place('[role="banner"]', 0, 150)
    window.dispatchEvent(new Event('scroll'))
    await new Promise((resolve) => setTimeout(resolve, 50))
    stop()
    expect(seen).toEqual([97, 137, 166])
  })

  it('ignores a header that scrolls away', () => {
    document.body.innerHTML = '<header style="position: static"></header>'
    expect(stickyTopOffset(document)).toBe(16)
  })
})
