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
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  isPlatformMarketingConsentDecision,
  isPlatformMarketingConsoleSourceKind,
} from '@aglyn/aglyn/app-utils/platform-marketing-consent'

/**
 * Every native screen that posts to `/api/auth/marketing-consent` names a door
 * and an answer the route records (AGL-4272).
 *
 * The route refuses a source that is not a console door and a decision that is
 * not `granted` or `declined`, each with a 400. The native account screen sent
 * `account-settings` and `denied`, words the route never knew, so "Send me
 * product updates" and "Stop product updates" both failed on every native app
 * while the definition read as correct.
 *
 * The body is plain JSON in a screen definition, with no type to hold it to
 * the route's lists, so this spec is what holds it.
 */
const ROUTE = '/api/auth/marketing-consent'
const SCREENS = join(__dirname, '../../../libs/native/screens')

interface ConsentPost {
  file: string
  id: string
  body: Record<string, unknown>
}

/** Every object in a screen file that posts a body to the route, wherever it is nested. */
function consentPosts(): ConsentPost[] {
  const found: ConsentPost[] = []
  const visit = (node: unknown, file: string): void => {
    if (Array.isArray(node)) {
      for (const child of node) visit(child, file)
      return
    }
    if (!node || typeof node !== 'object') return
    const record = node as Record<string, unknown>
    if (record['url'] === ROUTE && record['body'] !== undefined) {
      found.push({
        file,
        id: String(record['id'] ?? '(no id)'),
        body: record['body'] as Record<string, unknown>,
      })
    }
    for (const child of Object.values(record)) visit(child, file)
  }
  for (const file of readdirSync(SCREENS)) {
    if (!file.endsWith('.screens.json')) continue
    visit(JSON.parse(readFileSync(join(SCREENS, file), 'utf8')), file)
  }
  return found
}

describe('native screens posting a product-updates decision', () => {
  const posts = consentPosts()

  // A walk that finds nothing passes every check below without testing one.
  it('finds the account screen opting in and opting out', () => {
    const account = posts
      .filter((post) => post.file === 'account.screens.json')
      .map((post) => post.id)
    expect(account).toEqual(expect.arrayContaining(['optIn', 'optOut']))
  })

  it('records the account screen under the account preferences door', () => {
    const account = posts.filter((post) => post.file === 'account.screens.json')
    const byId = Object.fromEntries(account.map((post) => [post.id, post.body]))
    expect(byId['optIn']).toMatchObject({
      decision: 'granted',
      source: 'console-preferences',
    })
    expect(byId['optOut']).toMatchObject({
      decision: 'declined',
      source: 'console-preferences',
    })
  })

  for (const post of posts) {
    describe(`${post.file} "${post.id}"`, () => {
      const { decision, source, textVersion } = post.body

      it('names a console door the route accepts', () => {
        expect(isPlatformMarketingConsoleSourceKind(source)).toBe(true)
      })

      it('sends a decision the route accepts', () => {
        // The prompt's close control is the one answer that is not a decision.
        if (decision === 'dismissed') {
          expect(source).toBe('console-prompt')
          return
        }
        expect(isPlatformMarketingConsentDecision(decision)).toBe(true)
        // The sign-up form records no refusal.
        expect(`${String(source)}:${String(decision)}`).not.toBe(
          'console-signup:declined',
        )
      })

      it('sends the wording version it showed', () => {
        if (decision === 'dismissed') return
        expect(typeof textVersion).toBe('string')
        expect(String(textVersion).trim()).not.toBe('')
      })
    })
  }
})
