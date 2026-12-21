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
 * Static subtrees keep their server HTML through hydration (AGL-3581),
 * asserted through the real renderer, a REAL server render and a REAL
 * `hydrateRoot`. What each case reads is what a visitor could tell apart: is
 * the server's content on screen, and has its component run in the browser.
 */
import * as Aglyn from '@aglyn/aglyn'
import { createTheme, ThemeProvider, useTheme } from '@aglyn/shared-ui-theme'
import { act } from '@testing-library/react'
import { type ReactNode, useEffect, useRef } from 'react'
import { hydrateRoot, type Root } from 'react-dom/client'
import { renderToString } from 'react-dom/server'
import { resetDeferredHydrationForTests } from './deferred-hydration'
import TreeRoot from './tree-root'

/** Records what the observer was given and lets a case say "it is near now". */
class FakeIntersectionObserver {
  static instances: FakeIntersectionObserver[] = []
  readonly observed = new Set<Element>()
  constructor(readonly callback: IntersectionObserverCallback) {
    FakeIntersectionObserver.instances.push(this)
  }
  observe(element: Element): void {
    this.observed.add(element)
  }
  unobserve(element: Element): void {
    this.observed.delete(element)
  }
  disconnect(): void {
    this.observed.clear()
  }
  enter(element: Element): void {
    this.callback(
      [{ target: element, isIntersecting: true } as IntersectionObserverEntry],
      this as unknown as IntersectionObserver,
    )
  }
}

const STATIC = {
  lazyHydration: Aglyn.FEATURE_FLAG.ENABLED,
}
const STATIC_ROOT = {
  lazyHydration: Aglyn.FEATURE_FLAG.ENABLED,
  childrenInRoot: Aglyn.FEATURE_FLAG.ENABLED,
}

/** A plain container: everything it is given lands on its root element. */
function Box({ children, sx: _sx, ...rest }: Record<string, any>): ReactNode {
  return <div {...rest}>{children}</div>
}

/** Marks itself once it has run in the browser, which only a live element does. */
function Copy({ children, sx: _sx, ...rest }: Record<string, any>): ReactNode {
  const ref = useRef<HTMLParagraphElement>(null)
  useEffect(() => {
    if (ref.current) ref.current.dataset['live'] = 'yes'
  }, [])
  return (
    <p {...rest} ref={ref}>
      {'Every page, one place'}
      {children}
    </p>
  )
}

/** Prints the scheme it rendered in, as the colors of a real section would. */
function Scheme({ sx: _sx, ...rest }: Record<string, any>): ReactNode {
  return <span {...rest}>{useTheme().palette.mode}</span>
}

const node = (id: string, componentId: string, children: unknown[] = []) => ({
  $id: id,
  componentId,
  pluginId: 'test',
  props: {},
  children,
})

const PAGE = (inner = 'copy') =>
  node('root', 'box', [node('section', 'box', [node('text', inner)])])

let container: HTMLDivElement
let root: Root | undefined
let recoverable: unknown[]

/** Server render, place the HTML, hydrate — the published page's first load. */
async function load(
  tree: () => ReactNode,
  { belowTheFold = true } = {},
): Promise<void> {
  container.innerHTML = renderToString(tree())
  if (belowTheFold) {
    // jsdom lays nothing out, so every rect is zero-sized at the top, which
    // reads as "in view". The page root stays in view; the rest is far down.
    jest
      .spyOn(Element.prototype, 'getBoundingClientRect')
      .mockImplementation(function (this: Element) {
        return (
          this.getAttribute('data-aglyn') === 'leaf:root'
            ? { top: 0, bottom: 5600 }
            : { top: 5000, bottom: 5600 }
        ) as DOMRect
      })
  }
  await act(async () => {
    root = hydrateRoot(container, tree(), {
      onRecoverableError: (error) => recoverable.push(error),
    })
  })
}

const site = (page = PAGE()) => <TreeRoot node={page as never} deferHydration />
const text = () => container.querySelector<HTMLElement>('[data-aglyn="leaf:text"]')
const section = () =>
  container.querySelector<HTMLElement>('[data-aglyn="leaf:section"]')

beforeEach(() => {
  recoverable = []
  resetDeferredHydrationForTests()
  FakeIntersectionObserver.instances = []
  ;(globalThis as any).IntersectionObserver = FakeIntersectionObserver
  Aglyn.components.registerComponent(Box as never, {
    $id: 'box',
    pluginId: 'test',
    flags: STATIC_ROOT,
  } as never)
  Aglyn.components.registerComponent(Copy as never, {
    $id: 'copy',
    pluginId: 'test',
    flags: STATIC,
  } as never)
  Aglyn.components.registerComponent(Scheme as never, {
    $id: 'scheme',
    pluginId: 'test',
    flags: STATIC,
  } as never)
  // Interactive: declares nothing.
  Aglyn.components.registerComponent(Copy as never, {
    $id: 'toggle',
    pluginId: 'test',
  } as never)
  container = document.createElement('div')
  document.body.appendChild(container)
})

afterEach(() => {
  act(() => root?.unmount())
  root = undefined
  container.remove()
  jest.restoreAllMocks()
  delete (globalThis as any).IntersectionObserver
  for (const id of ['box', 'copy', 'toggle', 'scheme']) {
    Aglyn.components.unregisterComponent(id)
  }
})

describe('a static subtree far from the viewport', () => {
  it('keeps its server HTML, unhydrated, until the visitor nears it', async () => {
    await load(site)

    // On screen exactly as the server sent it — and not live.
    expect(text()?.textContent).toBe('Every page, one place')
    expect(text()?.dataset['live']).toBeUndefined()
    expect(recoverable).toEqual([])

    const io = FakeIntersectionObserver.instances[0]
    expect(io.observed.has(section()!)).toBe(true)
    await act(async () => io.enter(section()!))

    // Rendered in place: the same content, now live.
    expect(text()?.textContent).toBe('Every page, one place')
    expect(text()?.dataset['live']).toBe('yes')
    expect(recoverable).toEqual([])
  })

  it('hydrates at once when it is already near the viewport', async () => {
    await load(site, { belowTheFold: false })
    expect(text()?.dataset['live']).toBe('yes')
    expect(FakeIntersectionObserver.instances[0]?.observed.size ?? 0).toBe(0)
  })

  it('hydrates at once when anything in it is interactive', async () => {
    await load(() => site(PAGE('toggle')))
    expect(text()?.dataset['live']).toBe('yes')
  })

  it('fails open: no observer in this browser means hydrate now', async () => {
    delete (globalThis as any).IntersectionObserver
    await load(site)
    expect(text()?.dataset['live']).toBe('yes')
  })
})

describe('releasing a subtree the visitor nears', () => {
  // A release renders a whole section on the client. Run inside the
  // observer's callback, a store page's product grid made it one long task
  // per section and froze the scroll; it is a transition now, rendered by
  // the scheduler in slices after the callback has returned.
  it('does not render inside the observer callback or its microtasks', async () => {
    await load(site)
    const io = FakeIntersectionObserver.instances[0]
    const actEnvironment = (globalThis as any).IS_REACT_ACT_ENVIRONMENT
    // Outside `act`, so React schedules the update the way a browser would.
    ;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = false
    try {
      io.enter(section()!)
      // A synchronous update (an external store's) is flushed by now.
      await Promise.resolve()
      await Promise.resolve()
      expect(text()?.dataset['live']).toBeUndefined()

      // The scheduler's tasks run on later turns of the event loop.
      for (let turn = 0; turn < 50 && !text()?.dataset['live']; turn++) {
        await new Promise((resolve) => setTimeout(resolve, 0))
      }
    } finally {
      ;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = actEnvironment
    }
    expect(text()?.textContent).toBe('Every page, one place')
    expect(text()?.dataset['live']).toBe('yes')
    expect(recoverable).toEqual([])
  })

  it('still renders when the observer fired before the leaf was listening', async () => {
    // The hold is taken during the hydration render; the observer can report
    // the section near before the leaf's effect has subscribed.
    const NativeObserver = FakeIntersectionObserver
    ;(globalThis as any).IntersectionObserver = class extends NativeObserver {
      override observe(element: Element): void {
        super.observe(element)
        queueMicrotask(() => this.enter(element))
      }
    }
    await load(site)
    expect(text()?.dataset['live']).toBe('yes')
  })
})

describe('where it never holds', () => {
  it('a tree that did not ask — the editor canvas and the previews', async () => {
    await load(() => <TreeRoot node={PAGE() as never} />)
    expect(text()?.dataset['live']).toBe('yes')
    expect(FakeIntersectionObserver.instances).toHaveLength(0)
  })

  it('a subtree mounted after the hydration, which has no server HTML to keep', async () => {
    await load(() => site(node('root', 'box', []) as never))
    // A client-side navigation brings a page whose content was never sent.
    await act(async () => root!.render(site()))
    expect(text()?.textContent).toBe('Every page, one place')
    expect(text()?.dataset['live']).toBe('yes')
  })
})

describe('a scheme that changes after the hydration', () => {
  const themed = (mode: 'light' | 'dark') => () => (
    <ThemeProvider theme={createTheme({ palette: { mode } })}>
      {site(PAGE('scheme'))}
    </ThemeProvider>
  )

  it('releases the held subtree to render in the new scheme', async () => {
    // A dark device with no color-scheme hint: the server renders light, and
    // the device's preference only resolves once React has hydrated.
    await load(themed('light'))
    expect(text()?.textContent).toBe('light')

    await act(async () => root!.render(themed('dark')()))

    // Still far from the viewport, but no longer the server's light markup.
    expect(text()?.textContent).toBe('dark')
    expect(recoverable).toEqual([])

    // Never held again, even back in the scheme it was hydrated in.
    await act(async () => root!.render(themed('light')()))
    expect(text()?.textContent).toBe('light')
  })
})
