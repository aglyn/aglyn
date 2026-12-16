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

import * as Aglyn from '@aglyn/aglyn'
import {
  registerEmbedHandoffAction,
  resetEmbedHandoffActionsForTests,
} from '@aglyn/aglyn/plugin-manager/embed-handoff'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import CustomHtml, { type CustomHtmlProps } from './custom-html'

/**
 * The embed hand-off on the Custom HTML block: the page reads a message only
 * from the block's own frame, only with the switch on, and runs nothing until
 * the shopper taps the sheet's button.
 */

const commit = jest.fn(async () => ({ ok: true as const, done: { cart: true } }))
const prepare = jest.fn(async () => ({
  ok: true as const,
  summary: { title: 'Custom Kit', lines: ['Name: RIVERA'], priceLabel: '$189.00', confirmLabel: 'Add to cart' },
  commit,
}))

beforeEach(() => {
  resetEmbedHandoffActionsForTests()
  commit.mockClear()
  prepare.mockClear()
  registerEmbedHandoffAction({
    pluginId: 'commerce',
    action: 'cart.add',
    allowKind: 'products',
    read: (payload, allowedId) =>
      payload['productId'] === allowedId ? { ok: true, value: payload } : { ok: false, error: 'not-allowed' },
    prepare,
  })
})

const HANDOFF: CustomHtmlProps = {
  html: '<button>Add</button>',
  embedMode: true,
  handoff: true,
  handoffProductId: 'kit',
}

function renderBlock(props: CustomHtmlProps = HANDOFF) {
  const view = render(
    <Aglyn.SiteContext.Provider value={{ hostId: 'host-1' }}>
      <CustomHtml {...props} />
    </Aglyn.SiteContext.Provider>,
  )
  const frame = view.container.querySelector('iframe') as HTMLIFrameElement
  const frameWindow = frame.contentWindow as Window
  const replies = jest.spyOn(frameWindow, 'postMessage').mockImplementation(() => undefined)
  return { ...view, frame, frameWindow, replies }
}

const message = (productId = 'kit') => ({
  aglyn: 'handoff',
  v: 1,
  id: 'h-1',
  actions: [{ action: 'cart.add', payload: { productId } }],
})

function post(data: unknown, source: MessageEventSource | null) {
  act(() => {
    window.dispatchEvent(new MessageEvent('message', { data, source }))
  })
}

describe('Custom HTML embed hand-off', () => {
  it('keeps the sandbox exactly as it was with the hand-off on', () => {
    const { frame } = renderBlock()
    expect(frame.getAttribute('sandbox')).toBe('allow-scripts allow-popups')
  })

  it('ignores a hand-off from any window but the block’s own frame', async () => {
    const { replies } = renderBlock()
    const stranger = document.createElement('iframe')
    document.body.appendChild(stranger)
    post(message(), stranger.contentWindow)
    post(message(), window)
    post(message(), null)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(prepare).not.toHaveBeenCalled()
    expect(replies).not.toHaveBeenCalled()
  })

  it('does nothing while the switch is off', async () => {
    const { frameWindow, replies } = renderBlock({ ...HANDOFF, handoff: false })
    post(message(), frameWindow)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(prepare).not.toHaveBeenCalled()
    expect(replies).not.toHaveBeenCalled()
  })

  it('does nothing on an editing surface', async () => {
    const view = render(
      <Aglyn.ScreenLinkContext.Provider value={{ suppressNavigation: true }}>
        <Aglyn.SiteContext.Provider value={{ hostId: 'host-1' }}>
          <CustomHtml {...HANDOFF} />
        </Aglyn.SiteContext.Provider>
      </Aglyn.ScreenLinkContext.Provider>,
    )
    const frame = view.container.querySelector('iframe') as HTMLIFrameElement
    post(message(), frame.contentWindow)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(prepare).not.toHaveBeenCalled()
  })

  it('shows the sheet and runs nothing without a tap; Cancel answers cancelled', async () => {
    const { frameWindow, replies } = renderBlock()
    post(message(), frameWindow)
    expect(await screen.findByText('Check your design')).toBeTruthy()
    expect(screen.getByText('Custom Kit')).toBeTruthy()
    expect(screen.getByText('$189.00')).toBeTruthy()
    expect(prepare).toHaveBeenCalledTimes(1)
    expect(commit).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByText('Check your design')).toBeNull())
    expect(commit).not.toHaveBeenCalled()
    expect(replies).toHaveBeenCalledTimes(1)
    expect(replies).toHaveBeenCalledWith(
      { aglyn: 'handoff-result', v: 1, id: 'h-1', ok: false, error: 'cancelled' },
      '*',
    )
  })

  it('runs on the tap, answers ok with no page data, and offers Checkout', async () => {
    const { frameWindow, replies } = renderBlock()
    post(message(), frameWindow)
    fireEvent.click(await screen.findByRole('button', { name: 'Add to cart' }))
    expect(await screen.findByText('Added to your cart')).toBeTruthy()
    expect(commit).toHaveBeenCalledTimes(1)
    expect(replies).toHaveBeenCalledWith({ aglyn: 'handoff-result', v: 1, id: 'h-1', ok: true }, '*')
    expect(screen.getByRole('link', { name: 'Checkout' }).getAttribute('href')).toBe('/cart')
  })

  it('refuses a product the block does not allow, before anything is looked up', async () => {
    const { frameWindow, replies } = renderBlock()
    post(message('another-product'), frameWindow)
    await waitFor(() =>
      expect(replies).toHaveBeenCalledWith(
        { aglyn: 'handoff-result', v: 1, id: 'h-1', ok: false, error: 'not-allowed' },
        '*',
      ),
    )
    expect(prepare).not.toHaveBeenCalled()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('answers bad-message for an envelope it cannot read', async () => {
    const { frameWindow, replies } = renderBlock()
    post({ aglyn: 'handoff', v: 9, id: 'h-2', actions: [] }, frameWindow)
    await waitFor(() =>
      expect(replies).toHaveBeenCalledWith(
        { aglyn: 'handoff-result', v: 1, id: 'h-2', ok: false, error: 'bad-message' },
        '*',
      ),
    )
    expect(prepare).not.toHaveBeenCalled()
  })

  it('answers busy to a second hand-off while one is showing', async () => {
    const { frameWindow, replies } = renderBlock()
    post(message(), frameWindow)
    await screen.findByText('Check your design')
    post({ ...message(), id: 'h-3' }, frameWindow)
    expect(replies).toHaveBeenCalledWith(
      { aglyn: 'handoff-result', v: 1, id: 'h-3', ok: false, error: 'busy' },
      '*',
    )
    expect(prepare).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
  })
})
