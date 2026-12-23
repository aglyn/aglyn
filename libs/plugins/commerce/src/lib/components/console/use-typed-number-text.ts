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
'use client'

import { useCallback, useState } from 'react'

type Stored = number | null | undefined

/** A stored number as a box shows it when nothing typed is being kept. */
export function storedNumberText(stored: Stored): string {
  return stored === undefined || stored === null ? '' : String(stored)
}

/** Blank is no number; anything else is `Number(text)`. */
export function numberOrBlank(text: string): number | undefined {
  return text.trim() === '' ? undefined : Number(text)
}

/**
 * What a number box shows: the text typed into it, for as long as that text
 * still reads as the stored number, else the stored number (AGL-4311).
 *
 * A box bound to the stored number alone turns `38.` into `38` on the next
 * render, so the dot vanishes and `38.95` is saved as `3895`. `read` must be
 * the same conversion the box's `onChange` stores, so `38.` and `38` read
 * alike and the typed text stays; when the number changes some other way (a
 * newer save, a removed row), the two differ and the stored number shows.
 */
export function shownNumberText<T extends Stored>(
  typed: string | undefined,
  stored: T,
  read: (text: string) => Stored,
  format: (stored: T) => string = storedNumberText,
): string {
  const shown = format(stored)
  if (typed === undefined || !Object.is(read(typed) ?? null, stored ?? null)) {
    return shown
  }
  // Text the save rounds (a third decimal on a price, part of a gram) shows
  // what was kept, as before. A number that is not one (text still being
  // fixed) has nothing to compare, so the text stays.
  const figure = (text: string) => (text.trim() === '' ? 0 : Number(text))
  return typeof stored === 'number' && Number.isFinite(stored) && figure(typed) !== figure(shown)
    ? shown
    : typed
}

/**
 * Typed text for any number of boxes in one component, keyed by the caller
 * (`price`, `rate-2`). `type` keeps its identity, so a memoised field's
 * handler built on it does too (AGL-3423).
 */
export function useTypedNumberText() {
  const [typed, setTyped] = useState<Readonly<Record<string, string>>>({})
  const type = useCallback(
    (key: string, text: string) =>
      setTyped((was) => (was[key] === text ? was : { ...was, [key]: text })),
    [],
  )
  const show = <T extends Stored>(
    key: string,
    stored: T,
    read: (text: string) => Stored,
    format?: (stored: T) => string,
  ) => shownNumberText(typed[key], stored, read, format)
  return { show, type }
}
