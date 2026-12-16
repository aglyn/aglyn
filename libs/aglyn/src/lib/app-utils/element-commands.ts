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

/*==========================================
 * ELEMENT COMMANDS (AGL-4288): what an element offers the Interactions panel.
 *
 * An element's schema names the commands it answers (`commands`: "Next side",
 * "Save design"). The panel's "Run an element's command" step picks an element
 * on the page and one of its commands; on the page the step sends that command
 * to the element as an event dispatched ON it, the way `playVideo` presses a
 * Video's poster, and the element's component answers it. Any element can
 * offer commands, a marketplace plugin's included: nothing here is specific to
 * one element, and no code runs that the element did not ship.
 *=========================================*/

/** One command an element answers, as its schema declares it. */
export interface ElementCommandDeclaration {
  /** Stable within the element: `next-view`. Stored in the step. */
  id: string
  /** What the Interactions panel calls it: `Show the next side`. */
  label: string
}

/** A command id: short, lower case, one word or hyphenated words. */
export const ELEMENT_COMMAND_ID = /^[a-z][a-z0-9-]{0,47}$/

export const ELEMENT_COMMAND_EVENT = 'aglyn:element-command'

export interface ElementCommandDetail {
  command: string
}

/**
 * Sends a command to an element. Returns whether the element answered: a
 * listener registered through {@link subscribeElementCommands} cancels the
 * event to say so.
 */
export function dispatchElementCommand(element: EventTarget, command: string): boolean {
  return !element.dispatchEvent(
    new CustomEvent<ElementCommandDetail>(ELEMENT_COMMAND_EVENT, { detail: { command }, cancelable: true }),
  )
}

/**
 * Answers the commands sent to `element`. `handler` returns whether it knew
 * the command; the event is marked answered only then. Returns the unsubscriber.
 */
export function subscribeElementCommands(
  element: EventTarget,
  handler: (command: string) => boolean | void,
): () => void {
  const listener = (event: Event) => {
    const command = (event as CustomEvent<ElementCommandDetail>).detail?.command
    if (!command) return
    if (handler(command) !== false) event.preventDefault()
  }
  element.addEventListener(ELEMENT_COMMAND_EVENT, listener)
  return () => element.removeEventListener(ELEMENT_COMMAND_EVENT, listener)
}

/** The commands a schema declares, cleaned: valid ids only, once each, at most 20. */
export function elementCommandsOf(schema: { commands?: unknown } | null | undefined): ElementCommandDeclaration[] {
  const raw = Array.isArray(schema?.commands) ? schema.commands : []
  const seen = new Set<string>()
  const out: ElementCommandDeclaration[] = []
  for (const entry of raw) {
    const id = typeof entry?.id === 'string' ? entry.id : ''
    const label = typeof entry?.label === 'string' ? entry.label.trim().slice(0, 80) : ''
    if (!ELEMENT_COMMAND_ID.test(id) || !label || seen.has(id)) continue
    seen.add(id)
    out.push({ id, label })
    if (out.length === 20) break
  }
  return out
}
