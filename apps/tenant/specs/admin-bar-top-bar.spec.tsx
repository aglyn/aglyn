/**
 * @jest-environment jsdom
 * @jest-environment-options {"url": "https://www.aglyn.com/about"}
 *
 * Pragmas must stay in the FIRST block comment — behind the license header
 * they are silently ignored.
 *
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
 * The ready admin bar as TOP platform chrome (AGL-1829):
 *
 * - fixed to the top, not the bottom, and pushes the page down by its own
 *   height (html margin + scroll-padding), restored when it leaves;
 * - a site header that is itself fixed at `top: 0` is nudged down the same
 *   amount, and restored — as is a header `absolute` against the page top
 *   (the AI site's header over a photo hero), which the html margin never
 *   moves; the live height rides `--aglyn-admin-bar-height` (AGL-3660);
 * - content, left to right: site name linking to the host dashboard, screen
 *   name, draft indicator (only when the server says TRUE), Edit this page,
 *   plugin-gated quick links (Orders absent when its URL is null),
 *   connected-as identity;
 * - Disconnect clears the token, remembers the opt-out, and unmounts;
 * - × dismisses for this pageview only — storage untouched;
 * - following a soft navigation, the bar stays up and the page keeps its
 *   offset while the next page's context resolves (AGL-3064).
 */

import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import AdminBar from '../app/[host]/admin-bar/admin-bar'
import {
  editOptOutStorageKey,
  editTokenStorageKey,
} from '../app/[host]/admin-bar/admin-bar-shared'

const HOST = 'host-1'
const CONSOLE_ORIGIN = 'https://app.aglyn.com'

// Loosely indexed so per-test overrides can null any field the payload
// makes nullable (viewsToday, accountUrl, …) without fighting inference.
const CONTEXT_RESPONSE: Record<string, unknown> = {
  siteName: 'Aglyn Marketing',
  screenId: 'screen-1',
  screenName: 'About',
  versionId: 'v-live',
  draftChanges: true,
  editUrl: `${CONSOLE_ORIGIN}/acme/hosts/www/screens/screen-1/versions/v-live/besigner`,
  consoleUrl: `${CONSOLE_ORIGIN}/acme/hosts/www`,
  screensUrl: `${CONSOLE_ORIGIN}/acme/hosts/www/screens`,
  // One per plugin the SITE runs, already resolved and ordered by the server
  // (AGL-3080). The bar names no plugin, so the fixture is the contract: a
  // list it draws in order, and nothing it draws for a plugin not in it.
  quickLinks: [
    {
      id: 'inbox',
      label: 'Inbox',
      url: `${CONSOLE_ORIGIN}/acme/hosts/www/inbox`,
    },
  ],
  analyticsUrl: `${CONSOLE_ORIGIN}/acme/hosts/www/analytics`,
  viewsToday: 128,
  screenViewsToday: 12,
  faviconUrl: '/api/media/cdn/host-1/fav1',
  accountUrl: `${CONSOLE_ORIGIN}/manage/user`,
}

function storeToken(): void {
  window.localStorage.setItem(
    editTokenStorageKey(HOST),
    JSON.stringify({
      token: 'aglyn-edit-bar-v1.payload.sig',
      expiresAtMs: Date.now() + 60_000,
      siteName: 'Aglyn Marketing',
      userEmail: 'editor@aglyn.com',
    }),
  )
}

function mockContext(overrides: Partial<typeof CONTEXT_RESPONSE> = {}): void {
  global.fetch = jest.fn(async () => ({
    ok: true,
    status: 200,
    json: async () => ({ ...CONTEXT_RESPONSE, ...overrides }),
  })) as unknown as typeof fetch
}

async function renderReadyBar(
  overrides: Partial<typeof CONTEXT_RESPONSE> = {},
) {
  mockContext(overrides)
  storeToken()
  const view = render(
    <AdminBar hostId={HOST} consoleOrigin={CONSOLE_ORIGIN} />,
  )
  await waitFor(() =>
    expect(screen.getByRole('region', { name: 'Aglyn admin bar' })).toBeTruthy(),
  )
  return view
}

function linkByText(text: string): HTMLAnchorElement {
  const link = screen.getByText(text).closest('a')
  expect(link).not.toBeNull()
  return link as HTMLAnchorElement
}

describe('AdminBar top chrome (AGL-1829)', () => {
  beforeEach(() => {
    window.localStorage.clear()
    window.sessionStorage.clear()
    document.documentElement.style.marginTop = ''
    document.documentElement.style.scrollPaddingTop = ''
    document.body.innerHTML = ''
  })

  it('fixes to the top and pushes the page down while mounted', async () => {
    const { unmount } = await renderReadyBar()
    const bar = screen.getByRole('region', { name: 'Aglyn admin bar' })
    expect(bar.style.position).toBe('fixed')
    expect(bar.style.top).toBe('0px')
    expect(bar.style.bottom).toBe('')
    expect(document.documentElement.style.marginTop).toBe('40px')
    expect(document.documentElement.style.scrollPaddingTop).toBe('40px')
    unmount()
    expect(document.documentElement.style.marginTop).toBe('')
    expect(document.documentElement.style.scrollPaddingTop).toBe('')
  })

  it('nudges a top-anchored fixed site header down, and restores it', async () => {
    const siteHeader = document.createElement('header')
    siteHeader.style.position = 'fixed'
    siteHeader.style.top = '0px'
    document.body.appendChild(siteHeader)
    const staticHeader = document.createElement('nav')
    document.body.appendChild(staticHeader)

    const { unmount } = await renderReadyBar()
    expect(siteHeader.style.top).toBe('40px')
    expect(staticHeader.style.top).toBe('')
    unmount()
    expect(siteHeader.style.top).toBe('0px')
  })

  it('publishes its height as --aglyn-admin-bar-height while up, and clears it (AGL-3660)', async () => {
    // Spied rather than read back: the jsdom this suite runs on drops custom
    // properties from inline styles, which every real browser keeps.
    const html = document.documentElement
    const setProperty = jest.spyOn(html.style, 'setProperty')
    const removeProperty = jest.spyOn(html.style, 'removeProperty')
    try {
      const { unmount } = await renderReadyBar()
      expect(setProperty).toHaveBeenCalledWith('--aglyn-admin-bar-height', '40px')
      expect(removeProperty).not.toHaveBeenCalledWith('--aglyn-admin-bar-height')
      unmount()
      expect(removeProperty).toHaveBeenCalledWith('--aglyn-admin-bar-height')
    } finally {
      setProperty.mockRestore()
      removeProperty.mockRestore()
    }
  })

  it('nudges an overlay header absolute to the page top (a photo hero), not one inside a positioned band (AGL-3660)', async () => {
    // The AI site's header over a full-bleed hero: `position: absolute;
    // top: 0` against the initial containing block, which the <html> margin
    // does not move — so the bar covered it.
    const overlayHeader = document.createElement('header')
    overlayHeader.style.position = 'absolute'
    overlayHeader.style.top = '0px'
    const column = document.createElement('div')
    column.appendChild(overlayHeader)
    document.body.appendChild(column)
    // A header absolute inside a positioned band moves with the page already.
    const band = document.createElement('section')
    band.style.position = 'relative'
    const bandHeader = document.createElement('header')
    bandHeader.style.position = 'absolute'
    bandHeader.style.top = '0px'
    band.appendChild(bandHeader)
    document.body.appendChild(band)

    const { unmount } = await renderReadyBar()
    expect(overlayHeader.style.top).toBe('40px')
    expect(bandHeader.style.top).toBe('0px')
    unmount()
    expect(overlayHeader.style.top).toBe('0px')
  })

  it('leaves the page untouched when the visitor is not an editor', async () => {
    const overlayHeader = document.createElement('header')
    overlayHeader.style.position = 'absolute'
    overlayHeader.style.top = '0px'
    document.body.appendChild(overlayHeader)
    global.fetch = jest.fn() as unknown as typeof fetch
    render(<AdminBar hostId={HOST} consoleOrigin={CONSOLE_ORIGIN} autoConnect />)
    await act(async () => undefined)
    expect(document.documentElement.style.marginTop).toBe('')
    expect(overlayHeader.style.top).toBe('0px')
  })

  it('nudges a pinned header that mounts after the bar is up, as a soft navigation does', async () => {
    const { unmount } = await renderReadyBar()
    const nextPageHeader = document.createElement('header')
    nextPageHeader.style.position = 'sticky'
    nextPageHeader.style.top = '0px'
    document.body.appendChild(nextPageHeader)

    await waitFor(() => expect(nextPageHeader.style.top).toBe('40px'))
    unmount()
    expect(nextPageHeader.style.top).toBe('0px')
  })

  it('brands the bar with the real Aglyn mark, not a placeholder glyph', async () => {
    await renderReadyBar()
    const brandLink = linkByText('Aglyn Marketing')
    const mark = brandLink.querySelector('svg[data-aglyn-mark]')
    expect(mark).not.toBeNull()
    const paths = mark?.querySelectorAll('path') ?? []
    expect(paths.length).toBe(2)
    // Pinned to the canonical path data in
    // libs/shared/ui/jsx/src/lib/const/svg-icons.tsx (AglynLogoMark) — if
    // the brand mark changes there, this duplicate must follow.
    expect(paths[0]?.getAttribute('d')?.startsWith('M5,16.202l-0.267')).toBe(
      true,
    )
    expect(paths[1]?.getAttribute('d')?.startsWith('M15,9.997c0.323')).toBe(
      true,
    )
    // The brand "multi" fills, visible on the dark bar.
    expect(paths[0]?.getAttribute('fill')).toBe('#e040fb')
    expect(paths[1]?.getAttribute('fill')).toBe('#00b0ff')
    // The old placeholder was a literal "A" tile.
    expect(brandLink.textContent).toBe('Aglyn Marketing')
  })

  it("shows the site's favicon beside the site name, after the platform mark", async () => {
    await renderReadyBar()
    const brandLink = linkByText('Aglyn Marketing')
    const favicon = brandLink.querySelector('img[data-aglyn-site-favicon]')
    expect(favicon).not.toBeNull()
    expect(favicon?.getAttribute('src')).toBe(CONTEXT_RESPONSE.faviconUrl)
    // Decorative next to the visible site name — never announced twice.
    expect(favicon?.getAttribute('alt')).toBe('')
    // Platform first, then site: the Aglyn mark precedes the favicon.
    const children = Array.from(brandLink.children)
    expect(children.indexOf(brandLink.querySelector('svg[data-aglyn-mark]')!))
      .toBeLessThan(children.indexOf(favicon as Element))
  })

  it('renders no favicon element at all when the site set none', async () => {
    await renderReadyBar({ faviconUrl: null })
    expect(document.querySelector('img[data-aglyn-site-favicon]')).toBeNull()
  })

  it('lays out the detail: dashboard link, screen, draft flag, quick links, identity', async () => {
    await renderReadyBar()
    expect(linkByText('Aglyn Marketing').href).toBe(CONTEXT_RESPONSE.consoleUrl)
    expect(screen.getByText('About')).toBeTruthy()
    expect(screen.getByText('Draft changes')).toBeTruthy()
    expect(linkByText('Edit this page').href).toBe(CONTEXT_RESPONSE.editUrl)
    expect(linkByText('Pages').href).toBe(CONTEXT_RESPONSE.screensUrl)
    expect(linkByText('Inbox').href).toBe(CONTEXT_RESPONSE.quickLinks[0].url)
    // Commerce is not in this site's links — nothing draws for it at all.
    expect(screen.queryByText('Orders')).toBeNull()
    expect(screen.getByText('editor@aglyn.com')).toBeTruthy()
  })

  it('shows the stat cluster and links it to the console analytics surface', async () => {
    await renderReadyBar()
    const stats = linkByText('128 views today · 12 on this page')
    expect(stats.href).toBe(CONTEXT_RESPONSE.analyticsUrl)
    expect(stats.target).toBe('_blank')
  })

  it('omits the per-screen figure when the server withheld it (not Pro)', async () => {
    await renderReadyBar({ screenViewsToday: null })
    expect(linkByText('128 views today')).toBeTruthy()
    expect(screen.queryByText(/on this page/)).toBeNull()
  })

  it('collapses to a plain Analytics link when the server had no verdict', async () => {
    // null is "the read failed", not zero — the bar must not invent a number.
    await renderReadyBar({ viewsToday: null, screenViewsToday: null })
    expect(linkByText('Analytics').href).toBe(CONTEXT_RESPONSE.analyticsUrl)
    expect(screen.queryByText(/views today/)).toBeNull()
  })

  it('puts the connected-as identity behind a user menu with account, dashboard and Disconnect', async () => {
    await renderReadyBar()
    const trigger = screen.getByRole('button', {
      name: 'Account menu — connected as editor@aglyn.com',
    })
    // Identity-first trigger: avatar initial plus the email itself.
    expect(trigger.textContent).toContain('editor@aglyn.com')
    expect(trigger.getAttribute('aria-haspopup')).toBe('menu')
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
    // Closed means UNMOUNTED — no hidden duplicate links.
    expect(screen.queryByRole('menu', { name: 'Account menu' })).toBeNull()
    expect(screen.queryByText('Disconnect')).toBeNull()

    act(() => {
      trigger.click()
    })
    expect(trigger.getAttribute('aria-expanded')).toBe('true')
    const menu = screen.getByRole('menu', { name: 'Account menu' })
    const account = within(menu).getByText(
      'Account settings',
    ) as HTMLAnchorElement
    expect(account.href).toBe(`${CONSOLE_ORIGIN}/manage/user`)
    expect(account.target).toBe('_blank')
    expect(
      (within(menu).getByText('Site dashboard') as HTMLAnchorElement).href,
    ).toBe(CONTEXT_RESPONSE.consoleUrl)
    expect(within(menu).getByText('Disconnect').tagName).toBe('BUTTON')
  })

  it('omits the Account settings row when the server sends no accountUrl', async () => {
    await renderReadyBar({ accountUrl: null })
    act(() => {
      screen
        .getByRole('button', {
          name: 'Account menu — connected as editor@aglyn.com',
        })
        .click()
    })
    const menu = screen.getByRole('menu', { name: 'Account menu' })
    expect(within(menu).queryByText('Account settings')).toBeNull()
    // Dashboard and Disconnect still stand.
    expect(within(menu).getByText('Site dashboard')).toBeTruthy()
    expect(within(menu).getByText('Disconnect')).toBeTruthy()
  })

  it('Escape closes the user menu and hands focus back to its trigger', async () => {
    await renderReadyBar()
    const trigger = screen.getByRole('button', {
      name: 'Account menu — connected as editor@aglyn.com',
    })
    act(() => {
      trigger.click()
    })
    expect(screen.getByRole('menu', { name: 'Account menu' })).toBeTruthy()
    act(() => {
      fireEvent.keyDown(document, { key: 'Escape' })
    })
    expect(screen.queryByRole('menu', { name: 'Account menu' })).toBeNull()
    expect(document.activeElement).toBe(trigger)
  })

  it('a pointer press outside the bar closes the user menu', async () => {
    await renderReadyBar()
    act(() => {
      screen
        .getByRole('button', {
          name: 'Account menu — connected as editor@aglyn.com',
        })
        .click()
    })
    act(() => {
      fireEvent.pointerDown(document.body)
    })
    expect(screen.queryByRole('menu', { name: 'Account menu' })).toBeNull()
  })

  it('names a composed collection route instead of "Unrouted page" (AGL-1845)', async () => {
    await renderReadyBar({
      screenName: 'Blog entry template',
      collectionName: 'Blog',
      collectionEntry: true,
    })
    expect(screen.getByText('Blog entry · Blog entry template')).toBeTruthy()
    expect(screen.queryByText('Unrouted page')).toBeNull()
  })

  it('links both the entry and its template on an entry page', async () => {
    await renderReadyBar({
      collectionName: 'Blog',
      collectionEntry: true,
      entryEditUrl: 'https://app.aglyn.com/acme/hosts/www/content/blog/entries/e1',
    })
    expect(linkByText('Edit this entry').href).toBe(
      'https://app.aglyn.com/acme/hosts/www/content/blog/entries/e1',
    )
    expect(linkByText('Edit template').href).toBe(CONTEXT_RESPONSE.editUrl)
    expect(screen.queryByText('Edit this page')).toBeNull()
  })

  it('names a product page and links the product beside its template', async () => {
    await renderReadyBar({
      screenName: 'Product detail',
      collectionName: 'Products',
      collectionEntry: true,
      entryNoun: 'product',
      builtInPage: false,
      entryEditUrl: 'https://app.aglyn.com/acme/hosts/www/products/catalog?product=p1',
    })
    expect(screen.getByText('Product · Product detail')).toBeTruthy()
    expect(screen.queryByText('Unrouted page')).toBeNull()
    expect(linkByText('Edit this product').href).toBe(
      'https://app.aglyn.com/acme/hosts/www/products/catalog?product=p1',
    )
    expect(linkByText('Edit template').href).toBe(CONTEXT_RESPONSE.editUrl)
  })

  it('names a dataset record page and links the record beside its template (AGL-4264)', async () => {
    await renderReadyBar({
      screenName: 'Project page template',
      collectionName: 'Portfolio projects',
      collectionEntry: true,
      entryNoun: null,
      builtInPage: false,
      entryEditUrl: 'https://app.aglyn.com/acme/hosts/www/data/ds-1/records/rec-1',
    })
    expect(
      screen.getByText('Portfolio projects entry · Project page template'),
    ).toBeTruthy()
    expect(screen.queryByText('Unrouted page')).toBeNull()
    expect(linkByText('Edit this entry').href).toBe(
      'https://app.aglyn.com/acme/hosts/www/data/ds-1/records/rec-1',
    )
    expect(linkByText('Edit template').href).toBe(CONTEXT_RESPONSE.editUrl)
  })

  it('names a built-in product page and offers the product alone', async () => {
    await renderReadyBar({
      screenId: null,
      screenName: null,
      editUrl: null,
      collectionName: 'Products',
      collectionEntry: true,
      entryNoun: 'product',
      builtInPage: true,
      entryEditUrl: 'https://app.aglyn.com/acme/hosts/www/products/catalog?product=p1',
    })
    expect(screen.getByText('Product · Built-in page')).toBeTruthy()
    expect(screen.queryByText('Edit template')).toBeNull()
    expect(linkByText('Edit this product')).toBeTruthy()
  })

  it('hides the draft flag when the server says false', async () => {
    await renderReadyBar({ draftChanges: false })
    expect(screen.queryByText('Draft changes')).toBeNull()
  })

  it('Disconnect (in the user menu) clears the token, remembers the opt-out, and unmounts', async () => {
    await renderReadyBar()
    act(() => {
      screen
        .getByRole('button', {
          name: 'Account menu — connected as editor@aglyn.com',
        })
        .click()
    })
    act(() => {
      screen.getByText('Disconnect').click()
    })
    expect(screen.queryByRole('region', { name: 'Aglyn admin bar' })).toBeNull()
    expect(window.localStorage.getItem(editTokenStorageKey(HOST))).toBeNull()
    expect(window.localStorage.getItem(editOptOutStorageKey(HOST))).toBe('1')
    // The page gets its room back.
    expect(document.documentElement.style.marginTop).toBe('')
  })

  it(
    'stays up while it follows a soft navigation, so the page never jumps',
    async () => {
      await renderReadyBar()
      expect(screen.getByText('About')).toBeTruthy()

      // The next page's context is held back, so the checks in between run
      // while the bar is re-resolving.
      let answer: (() => void) | undefined
      const nextContext = jest.fn(
        () =>
          new Promise((resolve) => {
            answer = () =>
              resolve({
                ok: true,
                status: 200,
                json: async () => ({ ...CONTEXT_RESPONSE, screenName: 'Pricing' }),
              })
          }),
      )
      global.fetch = nextContext as unknown as typeof fetch
      window.history.pushState({}, '', '/pricing')
      try {
        // The bar notices the new path on its next poll.
        await waitFor(() => expect(nextContext).toHaveBeenCalled(), {
          timeout: 6000,
        })
        expect(
          screen.getByRole('region', { name: 'Aglyn admin bar' }),
        ).toBeTruthy()
        expect(document.documentElement.style.marginTop).toBe('40px')
        expect(screen.queryByText('Checking access…')).toBeNull()

        await act(async () => {
          answer?.()
        })
        await waitFor(() => expect(screen.getByText('Pricing')).toBeTruthy())
        expect(document.documentElement.style.marginTop).toBe('40px')
      } finally {
        window.history.pushState({}, '', '/')
      }
    },
    15_000,
  )

  it('× dismisses for this pageview only — storage untouched', async () => {
    await renderReadyBar()
    act(() => {
      screen.getByLabelText('Hide admin bar').click()
    })
    expect(screen.queryByRole('region', { name: 'Aglyn admin bar' })).toBeNull()
    expect(window.localStorage.getItem(editTokenStorageKey(HOST))).not.toBeNull()
    expect(window.localStorage.getItem(editOptOutStorageKey(HOST))).toBeNull()
  })
})
