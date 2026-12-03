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

import {
  dockingArea,
  isNearSelectionHandle,
  isPressOnNothing,
  isTouchPointer,
  placeDockedToolbar,
  PointerKindTracker,
  readClippingBox,
  readVisibleArea,
  TOUCH_TAP_MAX_MS,
  TOUCH_TAP_SLOP_PX,
  TouchPressTracker,
} from './touch-text-edit'

const pointer = (
  x: number,
  y: number,
  at: number,
  pointerId = 1,
): PointerEvent =>
  ({ pointerId, clientX: x, clientY: y, timeStamp: at }) as PointerEvent

describe('isTouchPointer (AGL-4069)', () => {
  it('reads a finger or a pen as touch, and a mouse as not', () => {
    expect(isTouchPointer({ pointerType: 'touch' } as unknown as Event)).toBe(true)
    expect(isTouchPointer({ pointerType: 'pen' } as unknown as Event)).toBe(true)
    expect(isTouchPointer({ pointerType: 'mouse' } as unknown as Event)).toBe(false)
    expect(isTouchPointer({} as Event)).toBe(false)
  })
})

describe('TouchPressTracker (AGL-4069)', () => {
  it('calls a still, quick press a tap', () => {
    const press = new TouchPressTracker()
    press.down(pointer(100, 100, 0), false)
    expect(press.up(pointer(102, 101, 120))).toBe('tap')
  })

  it('does not call a drag a tap, even one that comes back to where it began', () => {
    const press = new TouchPressTracker()
    press.down(pointer(100, 100, 0), false)
    press.move(pointer(100 + TOUCH_TAP_SLOP_PX * 4, 100, 60))
    expect(press.up(pointer(100, 100, 120))).toBe('not-a-tap')
  })

  it('does not call a long press a tap', () => {
    const press = new TouchPressTracker()
    press.down(pointer(100, 100, 0), false)
    expect(press.up(pointer(100, 100, TOUCH_TAP_MAX_MS + 1))).toBe('not-a-tap')
  })

  it('follows nothing once the browser takes the touch over', () => {
    const press = new TouchPressTracker()
    press.down(pointer(100, 100, 0), false)
    press.cancel(pointer(100, 100, 30))
    expect(press.up(pointer(100, 100, 60))).toBeUndefined()
  })

  it('never calls a press on a selection handle a tap', () => {
    const press = new TouchPressTracker()
    press.down(pointer(100, 100, 0), true)
    expect(press.following).toBe(false)
    expect(press.up(pointer(100, 100, 60))).toBeUndefined()
  })

  it('ignores a second finger', () => {
    const press = new TouchPressTracker()
    press.down(pointer(100, 100, 0, 1), false)
    press.move(pointer(300, 300, 20, 2))
    expect(press.up(pointer(300, 300, 40, 2))).toBeUndefined()
    expect(press.up(pointer(100, 100, 60, 1))).toBe('tap')
  })
})

describe('isNearSelectionHandle (AGL-4069)', () => {
  const ends = [
    { left: 120, top: 200, width: 0, height: 30 },
    { left: 280, top: 200, width: 0, height: 30 },
  ]

  it('reaches a handle that hangs below the end of the selection', () => {
    expect(isNearSelectionHandle({ x: 284, y: 248 }, ends)).toBe(true)
  })

  it('does not reach from across the screen', () => {
    expect(isNearSelectionHandle({ x: 200, y: 600 }, ends)).toBe(false)
  })

  it('has nothing to reach when nothing is selected', () => {
    expect(isNearSelectionHandle({ x: 120, y: 200 }, [])).toBe(false)
  })
})

describe('placeDockedToolbar (AGL-4069)', () => {
  // A phone with the keyboard up: 390 wide, 400 tall above the keyboard,
  // panned 120 down the page.
  const area = { left: 0, top: 120, width: 390, height: 400 }

  it('docks just above the keyboard', () => {
    const placed = placeDockedToolbar(
      { left: 20, top: 260, width: 300, height: 40 },
      area,
      48,
      8,
    )
    expect(placed.edge).toBe('bottom')
    expect(placed.top).toBe(120 + 400 - 48 - 8)
    // Wholly inside the visible area, so never behind the keyboard.
    expect(placed.top + 48).toBeLessThanOrEqual(area.top + area.height)
  })

  it('moves to the top when the text is down by the keyboard', () => {
    const placed = placeDockedToolbar(
      { left: 20, top: 440, width: 300, height: 40 },
      area,
      48,
      8,
    )
    expect(placed.edge).toBe('top')
    expect(placed.top).toBe(128)
  })

  it('never covers the text it formats', () => {
    for (const top of [130, 250, 330, 470]) {
      const text = { left: 20, top, width: 300, height: 40 }
      const placed = placeDockedToolbar(text, area, 48, 8)
      const overlaps =
        placed.top < text.top + text.height && placed.top + 48 > text.top
      expect(overlaps).toBe(false)
    }
  })

  it('stays inside the width of the visible area', () => {
    const placed = placeDockedToolbar(
      { left: 0, top: 160, width: 10, height: 10 },
      area,
      48,
      8,
    )
    expect(placed.left).toBe(8)
    expect(placed.maxWidth).toBe(390 - 16)
  })
})

describe('readVisibleArea (AGL-4069)', () => {
  it('is the visual viewport, in fixed-position coordinates', () => {
    const win = {
      innerWidth: 390,
      innerHeight: 844,
      visualViewport: { offsetLeft: 0, offsetTop: 210, width: 390, height: 420 },
    } as unknown as Window
    expect(readVisibleArea(win)).toEqual({
      left: 0,
      top: 210,
      width: 390,
      height: 420,
    })
  })

  it('falls back to the window without one', () => {
    const win = { innerWidth: 1280, innerHeight: 800 } as unknown as Window
    expect(readVisibleArea(win)).toEqual({
      left: 0,
      top: 0,
      width: 1280,
      height: 800,
    })
  })
})

const pressOn = (target: unknown, pointerType?: string): Event =>
  ({ target, pointerType }) as unknown as Event

describe('isPressOnNothing (AGL-4269)', () => {
  it('is the stray press iPad WebKit aims at the page root during a trackpad click', () => {
    expect(isPressOnNothing(pressOn(document.documentElement, 'mouse'))).toBe(true)
    expect(isPressOnNothing(pressOn(document, 'mouse'))).toBe(true)
    expect(isPressOnNothing(pressOn(null, 'mouse'))).toBe(true)
  })

  it('is not a press on anything the page draws', () => {
    expect(isPressOnNothing(pressOn(document.body, 'mouse'))).toBe(false)
    const text = document.createElement('p')
    document.body.appendChild(text)
    expect(isPressOnNothing(pressOn(text, 'touch'))).toBe(false)
    text.remove()
  })
})

describe('PointerKindTracker (AGL-4269)', () => {
  const on = () => document.body

  it('knows nothing before any pointer', () => {
    expect(new PointerKindTracker().lastWasTouch).toBeUndefined()
  })

  it('reads a finger as touch: down and up both say touch', () => {
    const kind = new PointerKindTracker()
    kind.note(pressOn(on(), 'touch'))
    kind.note(pressOn(on(), 'touch'))
    expect(kind.lastWasTouch).toBe(true)
  })

  it('reads an iPad trackpad double-click as a pointer: it ends on a mouse pointerup', () => {
    const kind = new PointerKindTracker()
    // First click: WebKit routes it through the touch pipeline.
    kind.note(pressOn(on(), 'touch'))
    kind.note(pressOn(on(), 'touch'))
    // Second click: no pointerdown, then a mouse pointerup before dblclick.
    kind.note(pressOn(on(), 'mouse'))
    expect(kind.lastWasTouch).toBe(false)
  })

  it('reads a mouse as not touch', () => {
    const kind = new PointerKindTracker()
    kind.note(pressOn(on(), 'mouse'))
    expect(kind.lastWasTouch).toBe(false)
  })

  it('ignores the stray press on the page root, so a finger stays a finger', () => {
    const kind = new PointerKindTracker()
    kind.note(pressOn(on(), 'touch'))
    kind.note(pressOn(document.documentElement, 'mouse'))
    expect(kind.lastWasTouch).toBe(true)
  })

  it('ignores an event that names no pointer type', () => {
    const kind = new PointerKindTracker()
    kind.note(pressOn(on(), 'touch'))
    kind.note(pressOn(on()))
    expect(kind.lastWasTouch).toBe(true)
  })
})

describe('readClippingBox (AGL-4269)', () => {
  const box = (
    el: HTMLElement,
    left: number,
    top: number,
    width: number,
    height: number,
  ) => {
    el.getBoundingClientRect = () =>
      ({ left, top, width, height, right: left + width, bottom: top + height }) as DOMRect
  }

  afterEach(() => {
    document.body.innerHTML = ''
  })

  it('is the part of the screen every clipping ancestor leaves showing', () => {
    // The designer: a canvas between a 290-wide left panel and the
    // properties panel, with an element bar under it.
    const page = document.createElement('div')
    page.style.overflowX = 'hidden'
    page.style.overflowY = 'hidden'
    box(page, 0, 0, 1376, 958)
    const canvas = document.createElement('div')
    canvas.style.overflowX = 'auto'
    canvas.style.overflowY = 'auto'
    box(canvas, 290, 87, 710, 844)
    const artboard = document.createElement('div')
    box(artboard, 300, 100, 2000, 2000)
    const overlay = document.createElement('div')
    page.appendChild(canvas)
    canvas.appendChild(artboard)
    artboard.appendChild(overlay)
    document.body.appendChild(page)

    expect(readClippingBox(overlay)).toEqual({
      left: 290,
      top: 87,
      width: 710,
      height: 844,
    })
  })

  it('is undefined when nothing clips', () => {
    const plain = document.createElement('div')
    document.body.appendChild(plain)
    expect(readClippingBox(plain)).toBeUndefined()
    expect(readClippingBox(null)).toBeUndefined()
  })
})

describe('dockingArea (AGL-4269)', () => {
  // An iPad with a hardware keyboard and no strip: the visible area is
  // the whole window, and the designer chrome covers its edges.
  const screen = { left: 0, top: 0, width: 1376, height: 958 }
  const canvas = { left: 290, top: 87, width: 710, height: 844 }

  it('docks inside the canvas, so the element bar and side panels never cover the toolbar', () => {
    const area = dockingArea(screen, canvas, 60)
    expect(area).toEqual(canvas)
    const placed = placeDockedToolbar(
      { left: 340, top: 230, width: 600, height: 28 },
      area,
      44,
      8,
    )
    expect(placed.top + 44).toBeLessThanOrEqual(canvas.top + canvas.height)
    expect(placed.left).toBeGreaterThanOrEqual(canvas.left)
  })

  it('keeps above the keyboard when the keyboard is up', () => {
    const keyboardUp = { left: 0, top: 0, width: 1376, height: 457 }
    expect(dockingArea(keyboardUp, canvas, 60)).toEqual({
      left: 290,
      top: 87,
      width: 710,
      height: 370,
    })
  })

  it('falls back to the visible area when the canvas leaves too little room', () => {
    const sliver = { left: 0, top: 0, width: 1376, height: 120 }
    expect(dockingArea(sliver, canvas, 60)).toEqual(sliver)
  })

  it('is the visible area when there is no canvas box', () => {
    expect(dockingArea(screen, undefined, 60)).toEqual(screen)
  })
})
