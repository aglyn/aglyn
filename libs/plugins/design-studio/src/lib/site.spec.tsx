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
 * The studio's elements in the Besigner (AGL-4310): Start Over and Undo, the
 * commands they answer, and the ready-made layouts, built only from the
 * site's standard elements and the studio's own pieces.
 */

import { fireEvent, render, screen } from '@testing-library/react'
import { DesignStartOver, DesignUndo } from './components/pieces'
import { STUDIO_COMMANDS, StudioContext, studioCommandHandlers, type StudioState } from './components/studio-context'
import { DESIGN_STUDIO_BUNDLE, ROLES } from './site'

type Node = { componentId: string; pluginId: string; props: Record<string, unknown>; nodes?: Node[] }
const flat = (node: Node): Node[] => [node, ...(node.nodes ?? []).flatMap(flat)]
const known = new Set<string>(Object.values(ROLES))

function studio(overrides: Partial<StudioState> = {}): StudioState {
  return {
    status: 'ready',
    sample: false,
    storage: null,
    product: null,
    templateRecord: null,
    template: null,
    views: [],
    view: null,
    setView: jest.fn(),
    showingAll: true,
    showAll: jest.fn(),
    design: null,
    setZoneValue: jest.fn(),
    setLogoRights: jest.fn(),
    setTitle: jest.fn(),
    files: {},
    upload: jest.fn(),
    removeFile: jest.fn(),
    problems: [],
    save: jest.fn(),
    saving: false,
    savedAt: null,
    unsaved: false,
    recordId: null,
    open: jest.fn(),
    rename: jest.fn(),
    remove: jest.fn(),
    designsVersion: 0,
    signedIn: false,
    keepNow: jest.fn(),
    registerSnapshot: jest.fn(),
    canUndo: false,
    undo: jest.fn(),
    started: false,
    startOver: jest.fn(),
    ...overrides,
  }
}

describe('presets', () => {
  const presets = DESIGN_STUDIO_BUNDLE.flatMap((entry) => entry.presets ?? [])

  it('offers every element, the three studio layouts and the buttons row', () => {
    const names = presets.map((preset) => preset.displayName)
    expect(names).toEqual(
      expect.arrayContaining([
        'Undo',
        'Start Over',
        'Design Studio: side by side',
        'Design Studio: one column',
        'Product designer with Add to cart',
        'Design buttons: Undo, Start over, Save',
      ]),
    )
    expect(new Set(presets.map((preset) => preset.$id)).size).toBe(presets.length)
  })

  it('builds layouts only from standard elements and the studio’s own pieces', () => {
    for (const preset of presets) {
      for (const node of flat(preset.data as unknown as Node)) {
        if (node.pluginId === 'mui') expect(node.componentId).toMatch(/^mui(Grid|Stack|Typography)$/)
        else if (node.pluginId === 'commerce') expect(node.componentId).toMatch(/^(commerce-product|product-[a-z-]+)$/)
        else expect(known.has(node.componentId)).toBe(true)
        // The theme decides how it looks: no fixed styles in a preset.
        expect(node).not.toHaveProperty('sx')
      }
    }
  })

  it('puts Undo and Start over in every studio layout', () => {
    for (const preset of presets.filter((entry) => /Design Studio|Product designer/.test(entry.displayName))) {
      const ids = flat(preset.data as unknown as Node).map((node) => node.componentId)
      expect(ids).toEqual(expect.arrayContaining([ROLES.undo, ROLES.startOver, ROLES.save]))
    }
  })

  it('lists the undo and start-over commands in the Interactions panel', () => {
    const schema = (role: string) => DESIGN_STUDIO_BUNDLE.find((entry) => entry.schema.$id === role)?.schema as unknown as { commands?: readonly { id: string }[] }
    expect(schema(ROLES.studio).commands?.map((command) => command.id)).toEqual(
      expect.arrayContaining([STUDIO_COMMANDS.undo.id, STUDIO_COMMANDS.startOver.id]),
    )
    expect(schema(ROLES.undo).commands?.map((command) => command.id)).toEqual([STUDIO_COMMANDS.undo.id])
    expect(schema(ROLES.startOver).commands?.map((command) => command.id)).toEqual([STUDIO_COMMANDS.startOver.id])
  })
})

describe('commands', () => {
  it('runs undo and start over on the studio', () => {
    const state = studio()
    const handlers = studioCommandHandlers(state)
    handlers[STUDIO_COMMANDS.undo.id]()
    handlers[STUDIO_COMMANDS.startOver.id]()
    expect(state.undo).toHaveBeenCalledTimes(1)
    expect(state.startOver).toHaveBeenCalledTimes(1)
  })
})

describe('Undo', () => {
  it('is greyed out until there is a change, then steps back', () => {
    const quiet = studio()
    const { rerender } = render(
      <StudioContext.Provider value={quiet}>
        <DesignUndo label="Step back" />
      </StudioContext.Provider>,
    )
    expect(screen.getByRole('button', { name: 'Step back' })).toHaveProperty('disabled', true)
    const changed = studio({ canUndo: true })
    rerender(
      <StudioContext.Provider value={changed}>
        <DesignUndo label="Step back" />
      </StudioContext.Provider>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Step back' }))
    expect(changed.undo).toHaveBeenCalledTimes(1)
  })
})

describe('Start Over', () => {
  it('asks first, and keeps the design when the shopper says no', () => {
    const state = studio({ started: true })
    render(
      <StudioContext.Provider value={state}>
        <DesignStartOver />
      </StudioContext.Provider>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Start over' }))
    expect(screen.getByText('Clear your design and start over?')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Keep it' }))
    expect(state.startOver).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Start over' }))
    fireEvent.click(screen.getByRole('button', { name: 'Start over' }))
    expect(state.startOver).toHaveBeenCalledTimes(1)
  })

  it('clears at once when the store turns asking off, in the store’s words', () => {
    const state = studio({ started: true })
    render(
      <StudioContext.Provider value={state}>
        <DesignStartOver confirm={false} label="Reset" />
      </StudioContext.Provider>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Reset' }))
    expect(state.startOver).toHaveBeenCalledTimes(1)
  })

  it('waits for a change before it can be pressed on the site', () => {
    render(
      <StudioContext.Provider value={studio()}>
        <DesignStartOver />
      </StudioContext.Provider>,
    )
    expect(screen.getByRole('button', { name: 'Start over' })).toHaveProperty('disabled', true)
  })
})
