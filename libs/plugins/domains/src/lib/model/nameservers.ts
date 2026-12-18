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

/*
 * ANOTHER PROVIDER'S NAMESERVERS (AGL-4320): the list an owner copies from
 * the DNS provider they are moving a name to, one host name per field.
 * Pure, so the dialog and the route read the list with the same rules.
 */

/** Registries take at least two nameservers and at most thirteen. */
export const MIN_NAMESERVERS = 2
export const MAX_NAMESERVERS = 13

const HOST =
  /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/

export type NameserverListProblem =
  /** Fewer than two names once blanks and repeats are dropped. */
  | 'too-few'
  | 'too-many'
  /** A name that isn't a host name, by its place in the list. */
  | 'not-a-host'
  /**
   * A nameserver inside the domain itself (`ns1.yourdomain.com`), which needs
   * glue records at the registry that this page can't set.
   */
  | 'inside-domain'

/** `NS1.Example.com.` → `ns1.example.com`; blanks and repeats dropped. */
export function normalizeNameservers(list: readonly unknown[]): string[] {
  const seen = new Set<string>()
  for (const raw of list) {
    const name = String(raw ?? '').trim().toLowerCase().replace(/\.$/, '')
    if (name) seen.add(name)
  }
  return [...seen]
}

/** What is wrong with a list, or `null` when the registrar can take it. */
export function nameserverListProblem(
  list: readonly unknown[],
  domain: string,
): { problem: NameserverListProblem; name?: string } | null {
  const names = normalizeNameservers(list)
  if (names.length < MIN_NAMESERVERS) return { problem: 'too-few' }
  if (names.length > MAX_NAMESERVERS) return { problem: 'too-many' }
  const apex = domain.trim().toLowerCase()
  for (const name of names) {
    if (!HOST.test(name)) return { problem: 'not-a-host', name }
    if (name === apex || name.endsWith(`.${apex}`)) return { problem: 'inside-domain', name }
  }
  return null
}

/** The sentence the dialog and the route show for a problem. */
export function nameserverProblemCopy(problem: { problem: NameserverListProblem; name?: string }): string {
  switch (problem.problem) {
    case 'too-few':
      return `Enter at least ${MIN_NAMESERVERS} nameservers. Your DNS provider lists them on its setup page.`
    case 'too-many':
      return `A domain can use at most ${MAX_NAMESERVERS} nameservers.`
    case 'not-a-host':
      return `“${problem.name}” isn’t a nameserver address. They look like ns1.provider.com.`
    case 'inside-domain':
      return `“${problem.name}” is inside the domain itself, which needs settings at the registry this page can’t make. Use your DNS provider’s own nameservers.`
  }
}

/** Whether two lists name the same nameservers, in any order. */
export function sameNameservers(a: readonly string[], b: readonly string[]): boolean {
  const left = normalizeNameservers(a).sort()
  const right = normalizeNameservers(b).sort()
  return left.length === right.length && left.every((name, index) => name === right[index])
}
