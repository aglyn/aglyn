/**
 * @jest-environment jsdom
 */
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

import { dispatchElementCommand, elementCommandsOf, subscribeElementCommands } from './element-commands'
import { validateInteraction } from './site-interactions'

describe('element commands (AGL-4288)', () => {
  it('delivers a command to the element, answered only when known', () => {
    const element = document.createElement('div')
    const heard: string[] = []
    const stop = subscribeElementCommands(element, (command) => {
      heard.push(command)
      return command === 'next-view'
    })
    expect(dispatchElementCommand(element, 'next-view')).toBe(true)
    expect(dispatchElementCommand(element, 'unknown')).toBe(false)
    stop()
    expect(dispatchElementCommand(element, 'next-view')).toBe(false)
    expect(heard).toEqual(['next-view', 'unknown'])
  })

  it('reads only well-formed commands from a schema, once each', () => {
    expect(
      elementCommandsOf({
        commands: [
          { id: 'next-view', label: 'Show the next side' },
          { id: 'next-view', label: 'Again' },
          { id: 'Bad Id', label: 'Nope' },
          { id: 'save-design', label: '' },
        ],
      }),
    ).toEqual([{ id: 'next-view', label: 'Show the next side' }])
    expect(elementCommandsOf(null)).toEqual([])
  })

  it('validates the step: an element and a command', () => {
    const base = { name: 'Next', enabled: true, trigger: { event: 'click', selector: '#next' } }
    const missing = validateInteraction({ ...base, steps: [{ type: 'elementCommand', selector: '', command: 'next-view' }] } as never)
    expect(missing).toContain('pick the element')
    const noCommand = validateInteraction({ ...base, steps: [{ type: 'elementCommand', selector: '[data-aglyn="leaf:a"]', command: '' }] } as never)
    expect(noCommand).toContain('pick what it should do')
  })
})
