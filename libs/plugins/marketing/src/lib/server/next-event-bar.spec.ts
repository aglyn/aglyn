/**
 * @jest-environment node
 *
 * Must stay the FIRST block comment in the file — Jest reads the pragma only
 * from the opening docblock, so a license header above it silently leaves the
 * suite on jsdom.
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

/**
 * An announcement bar that follows "the next event" (AGL-4292).
 *
 * The bar names an event collection; the page fills its text and link from
 * that collection's next upcoming entry and is cached only until it ends, so
 * when a race is over the bar is already on the following one. With nothing
 * ahead it says the owner's fallback text, or is not shown at all.
 */

jest.mock('./get-overlays', () => ({
  __esModule: true,
  default: jest.fn(async () => []),
}))
jest.mock('./get-screen-experiments', () => ({
  __esModule: true,
  getScreenExperiments: jest.fn(async () => []),
}))
jest.mock('@aglyn/tenant-runtime/get-variables', () => ({
  __esModule: true,
  default: jest.fn(async () => ({})),
}))
jest.mock('./get-client-automations', () => ({
  __esModule: true,
  getClientAutomations: jest.fn(async () => []),
}))
const mockSource = jest.fn()
jest.mock('@aglyn/tenant-runtime/get-collection-content', () => ({
  __esModule: true,
  getPublishedCollectionSource: (...args: unknown[]) => mockSource(...args),
}))
const mockCap = jest.fn()
jest.mock('@aglyn/tenant-data-admin/render-cache', () => ({
  __esModule: true,
  capRenderWindow: (...args: unknown[]) => mockCap(...args),
}))

import { marketingSitePageEnricher } from './site-page-enricher'

const DAY = 24 * 60 * 60 * 1000
const eventIn = (slug: string, title: string, days: number) => ({
  $id: slug,
  slug,
  title,
  event: {
    startDate: new Date(Date.now() + days * DAY).toISOString().slice(0, 10),
    timeZone: 'UTC',
  },
})

const ORG = { $id: 'org-1', plan: 'pro', subscriptionStatus: 'active' }
const withBar = (bar: Record<string, unknown>) =>
  ({
    hostId: 'host-1',
    host: {
      $id: 'host-1',
      displayName: 'Test Site',
      timeZone: 'UTC',
      announcementBar: { enabled: true, ...bar },
    },
    org: ORG,
    path: '/',
    slugSegments: [],
    nodes: { root: {} },
  }) as never

beforeEach(() => {
  jest.clearAllMocks()
  mockSource.mockResolvedValue({
    entries: [
      eventIn('finale', 'Finale', 30),
      eventIn('opener', 'Opener', -7),
      eventIn('round-two', 'Round Two', 2),
    ],
    categories: [],
  })
})

describe('an announcement bar following the next event (AGL-4292)', () => {
  it("shows the next event's name and links to its page", async () => {
    const props: any = await marketingSitePageEnricher(
      withBar({
        nextEventCollection: 'races',
        text: 'Next: {{next.races.title}} · {{next.races.eventDates}}',
      }),
    )
    expect(props.announcementBar.text).toMatch(/^Next: Round Two · \S/)
    expect(props.announcementBar.href).toBe('/races/round-two')
    expect(mockSource).toHaveBeenCalledWith({ hostId: 'host-1', collectionSlug: 'races' })
    // Held only until Round Two is over, so the bar moves on by itself.
    expect(mockCap).toHaveBeenCalled()
    expect(mockCap.mock.calls[0][0]).toBeLessThanOrEqual(3 * 86400 + 60)
  })

  it('moves to the following event once that one has passed', async () => {
    const real = Date.now()
    const spy = jest.spyOn(Date, 'now').mockReturnValue(real + 4 * DAY)
    try {
      const props: any = await marketingSitePageEnricher(
        withBar({ nextEventCollection: 'races', text: 'Next: {{next.races.title}}' }),
      )
      expect(props.announcementBar.text).toBe('Next: Finale')
      expect(props.announcementBar.href).toBe('/races/finale')
    } finally {
      spy.mockRestore()
    }
  })

  it('keeps a link the owner set', async () => {
    const props: any = await marketingSitePageEnricher(
      withBar({
        nextEventCollection: 'races',
        text: '{{next.races.title}}',
        href: '/tickets',
      }),
    )
    expect(props.announcementBar.href).toBe('/tickets')
  })

  it("says the owner's fallback text while nothing is coming up", async () => {
    mockSource.mockResolvedValue({ entries: [eventIn('opener', 'Opener', -7)], categories: [] })
    const props: any = await marketingSitePageEnricher(
      withBar({
        nextEventCollection: 'races',
        text: 'Next: {{next.races.title}}',
        noEventText: 'The new season is coming soon',
        noEventHref: '/schedule',
      }),
    )
    expect(props.announcementBar.text).toBe('The new season is coming soon')
    expect(props.announcementBar.href).toBe('/schedule')
  })

  it('is hidden while nothing is coming up and it has no fallback', async () => {
    mockSource.mockResolvedValue({ entries: [], categories: [] })
    const props: any = await marketingSitePageEnricher(
      withBar({ nextEventCollection: 'races', text: 'Next: {{next.races.title}}' }),
    )
    expect(props.announcementBar).toBeNull()
  })

  it('leaves a bar that follows nothing exactly as before', async () => {
    const props: any = await marketingSitePageEnricher(
      withBar({ text: 'Free shipping', href: '/shop' }),
    )
    expect(props.announcementBar).toMatchObject({ text: 'Free shipping', href: '/shop' })
    expect(mockSource).not.toHaveBeenCalled()
  })
})
