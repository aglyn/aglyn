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
  EMBED_HANDOFF_MAX_ACTIONS,
  EMBED_HANDOFF_MAX_FILE_BYTES,
  EMBED_HANDOFF_MAX_FILES,
  EMBED_HANDOFF_MAX_TEXT_CHARS,
  embedHandoffResult,
  getEmbedHandoffAction,
  isFromFrame,
  planEmbedHandoff,
  readEmbedHandoffMessage,
  registerEmbedHandoffAction,
  resetEmbedHandoffActionsForTests,
  type EmbedHandoffActionDefinition,
} from './embed-handoff'

const envelope = (actions: unknown[], extra: Record<string, unknown> = {}) => ({
  aglyn: 'handoff',
  v: 1,
  id: 'h-1',
  actions,
  ...extra,
})

/** A Blob that claims a size without allocating it. */
const sizedBlob = (size: number) => {
  const blob = new Blob(['x'], { type: 'image/svg+xml' })
  Object.defineProperty(blob, 'size', { value: size })
  return blob
}

describe('readEmbedHandoffMessage: the envelope', () => {
  it('ignores data that is not a hand-off at all, without an answer', () => {
    expect(readEmbedHandoffMessage(null)).toBeNull()
    expect(readEmbedHandoffMessage('handoff')).toBeNull()
    expect(readEmbedHandoffMessage({ type: 'resize', height: 300 })).toBeNull()
    expect(readEmbedHandoffMessage({ aglyn: 'something-else' })).toBeNull()
  })

  it('reads a well-formed hand-off', () => {
    const read = readEmbedHandoffMessage(
      envelope([{ action: 'cart.add', payload: { productId: 'p1', writeIns: { Name: 'RIVERA' } } }]),
    )
    expect(read).toEqual({
      ok: true,
      message: {
        id: 'h-1',
        actions: [{ action: 'cart.add', payload: { productId: 'p1', writeIns: { Name: 'RIVERA' } } }],
      },
    })
  })

  it.each([
    ['a missing version', envelope([{ action: 'cart.add', payload: {} }], { v: undefined })],
    ['another version', envelope([{ action: 'cart.add', payload: {} }], { v: 2 })],
    ['a missing id', envelope([{ action: 'cart.add', payload: {} }], { id: undefined })],
    ['an id with markup', envelope([{ action: 'cart.add', payload: {} }], { id: '<img src=x>' })],
    ['no actions', envelope([])],
    ['actions that are not a list', { aglyn: 'handoff', v: 1, id: 'h-1', actions: { action: 'cart.add' } }],
    ['an action that is not a name', envelope([{ action: 'Cart Add', payload: {} }])],
    ['a payload that is a list', envelope([{ action: 'cart.add', payload: [] }])],
    ['a Date in the payload', envelope([{ action: 'cart.add', payload: { when: new Date() } }])],
    ['a Map in the payload', envelope([{ action: 'cart.add', payload: { m: new Map() } }])],
    ['an ArrayBuffer in the payload', envelope([{ action: 'cart.add', payload: { b: new ArrayBuffer(4) } }])],
    ['a non-finite number', envelope([{ action: 'cart.add', payload: { quantity: Infinity } }])],
    ['nesting past the limit', envelope([{ action: 'cart.add', payload: { a: { b: { c: { d: { e: 1 } } } } } }])],
  ])('refuses %s as bad-message', (_label, data) => {
    expect(readEmbedHandoffMessage(data)).toMatchObject({ ok: false, error: 'bad-message' })
  })

  it('keeps the id it could read on a refusal, so the embed can match the answer', () => {
    expect(readEmbedHandoffMessage(envelope([], { id: 'abc' }))).toEqual({ ok: false, id: 'abc', error: 'bad-message' })
  })
})

describe('readEmbedHandoffMessage: size caps', () => {
  it('refuses more actions than the limit', () => {
    const actions = Array.from({ length: EMBED_HANDOFF_MAX_ACTIONS + 1 }, () => ({ action: 'cart.add', payload: {} }))
    expect(readEmbedHandoffMessage(envelope(actions))).toMatchObject({ ok: false, error: 'too-large' })
  })

  it('refuses a file over the visitor upload size', () => {
    const data = envelope([{ action: 'form.submit', payload: { files: { Logos: sizedBlob(EMBED_HANDOFF_MAX_FILE_BYTES + 1) } } }])
    expect(readEmbedHandoffMessage(data)).toMatchObject({ ok: false, error: 'too-large' })
  })

  it('takes a file at the size limit', () => {
    const data = envelope([{ action: 'form.submit', payload: { files: { Logos: sizedBlob(EMBED_HANDOFF_MAX_FILE_BYTES) } } }])
    expect(readEmbedHandoffMessage(data)).toMatchObject({ ok: true })
  })

  it('refuses more files than the visitor upload takes, counted across actions', () => {
    const half = Math.ceil((EMBED_HANDOFF_MAX_FILES + 1) / 2)
    const files = () => Array.from({ length: half }, () => sizedBlob(10))
    const data = envelope([
      { action: 'form.submit', payload: { files: { A: files() } } },
      { action: 'form.submit', payload: { files: { B: files() } } },
    ])
    expect(readEmbedHandoffMessage(data)).toMatchObject({ ok: false, error: 'too-large' })
  })

  it('refuses text past the limit', () => {
    const data = envelope([{ action: 'form.submit', payload: { fields: { Notes: 'x'.repeat(EMBED_HANDOFF_MAX_TEXT_CHARS) } } }])
    expect(readEmbedHandoffMessage(data)).toMatchObject({ ok: false, error: 'too-large' })
  })
})

describe('isFromFrame: the source check', () => {
  const own = {} as Window
  const frame = { contentWindow: own } as unknown as HTMLIFrameElement

  it('accepts only the block’s own frame window', () => {
    expect(isFromFrame({ source: own as MessageEventSource }, frame)).toBe(true)
  })

  it('refuses another frame, the page itself, and no source', () => {
    expect(isFromFrame({ source: {} as MessageEventSource }, frame)).toBe(false)
    const page = {} as Window
    expect(isFromFrame({ source: page as MessageEventSource }, frame)).toBe(false)
    expect(isFromFrame({ source: null }, frame)).toBe(false)
  })

  it('refuses everything while the frame has no window', () => {
    expect(isFromFrame({ source: null }, { contentWindow: null } as HTMLIFrameElement)).toBe(false)
    expect(isFromFrame({ source: own as MessageEventSource }, null)).toBe(false)
  })
})

describe('planEmbedHandoff: what the block allows', () => {
  const prepare = jest.fn()
  const definition = (action: string, allowKind: string): EmbedHandoffActionDefinition => ({
    pluginId: 'test',
    action,
    allowKind,
    read: (payload, allowedId) =>
      payload['id'] === allowedId ? { ok: true, value: payload['id'] } : { ok: false, error: 'not-allowed' },
    prepare,
  })

  beforeEach(() => {
    resetEmbedHandoffActionsForTests()
    prepare.mockReset()
    registerEmbedHandoffAction(definition('cart.add', 'products'))
    registerEmbedHandoffAction(definition('form.submit', 'forms'))
  })

  const message = (actions: Array<[string, string]>) => ({
    id: 'h-1',
    actions: actions.map(([action, id]) => ({ action, payload: { id } })),
  })

  it('plans the actions the block allows, preparing nothing', () => {
    const plan = planEmbedHandoff(message([['form.submit', 'f1'], ['cart.add', 'p1']]), { products: 'p1', forms: 'f1' })
    expect(plan).toMatchObject({ ok: true })
    expect(prepare).not.toHaveBeenCalled()
  })

  it('refuses a product the block does not allow', () => {
    expect(planEmbedHandoff(message([['cart.add', 'p2']]), { products: 'p1' })).toEqual({ ok: false, error: 'not-allowed' })
  })

  it('refuses a form the block does not allow', () => {
    expect(planEmbedHandoff(message([['form.submit', 'f2']]), { forms: 'f1' })).toEqual({ ok: false, error: 'not-allowed' })
  })

  it('refuses an action whose kind the block names no record for', () => {
    expect(planEmbedHandoff(message([['form.submit', 'f1']]), { products: 'p1' })).toEqual({ ok: false, error: 'not-allowed' })
  })

  it('refuses an action no plugin registered', () => {
    expect(planEmbedHandoff(message([['booking.make', 'b1']]), { products: 'p1' })).toEqual({ ok: false, error: 'unknown-action' })
  })

  it('refuses the whole hand-off when one action is refused', () => {
    const plan = planEmbedHandoff(message([['form.submit', 'f1'], ['cart.add', 'p2']]), { products: 'p1', forms: 'f1' })
    expect(plan).toEqual({ ok: false, error: 'not-allowed' })
  })

  it('keeps the first registration of a name', () => {
    const first = getEmbedHandoffAction('cart.add')
    registerEmbedHandoffAction(definition('cart.add', 'forms'))
    expect(getEmbedHandoffAction('cart.add')).toBe(first)
  })

  it('refuses to register an action that is not a name', () => {
    expect(() => registerEmbedHandoffAction(definition('Cart', 'products'))).toThrow()
  })
})

describe('embedHandoffResult', () => {
  it('carries ok or a code, and nothing else', () => {
    expect(embedHandoffResult('h-1')).toEqual({ aglyn: 'handoff-result', v: 1, id: 'h-1', ok: true })
    expect(embedHandoffResult('h-1', 'cancelled')).toEqual({
      aglyn: 'handoff-result',
      v: 1,
      id: 'h-1',
      ok: false,
      error: 'cancelled',
    })
  })
})
