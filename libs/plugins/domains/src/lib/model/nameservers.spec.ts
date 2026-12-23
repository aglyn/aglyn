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

import { nameserverListProblem, nameserverProblemCopy, normalizeNameservers, sameNameservers } from './nameservers'

/** Another provider's nameservers (AGL-4320). */

const DOMAIN = 'testbakery.com'

describe('nameserver lists', () => {
  it('reads names as the registrar stores them, dropping blanks and repeats', () => {
    expect(normalizeNameservers([' NS1.OtherHost.example. ', '', 'ns1.otherhost.example', 'ns2.otherhost.example'])).toEqual([
      'ns1.otherhost.example',
      'ns2.otherhost.example',
    ])
  })

  it('takes two to thirteen host names outside the domain', () => {
    expect(nameserverListProblem(['ns1.otherhost.example', 'ns2.otherhost.example'], DOMAIN)).toBeNull()
    expect(nameserverListProblem(['ns1.otherhost.example', 'ns1.otherhost.example'], DOMAIN)).toEqual({ problem: 'too-few' })
    expect(nameserverListProblem(Array.from({ length: 14 }, (_, i) => `ns${i}.otherhost.example`), DOMAIN)).toEqual({
      problem: 'too-many',
    })
    expect(nameserverListProblem(['ns1.otherhost.example', '1.2.3.4'], DOMAIN)).toEqual({
      problem: 'not-a-host',
      name: '1.2.3.4',
    })
    expect(nameserverListProblem(['ns1.testbakery.com', 'ns2.otherhost.example'], DOMAIN)).toEqual({
      problem: 'inside-domain',
      name: 'ns1.testbakery.com',
    })
  })

  it('says each problem in a plain sentence', () => {
    expect(nameserverProblemCopy({ problem: 'too-few' })).toMatch(/at least 2/)
    expect(nameserverProblemCopy({ problem: 'not-a-host', name: 'x' })).toMatch(/isn’t a nameserver address/)
  })

  it('compares lists in any order', () => {
    expect(sameNameservers(['b.example.com', 'A.example.com'], ['a.example.com', 'b.example.com'])).toBe(true)
    expect(sameNameservers(['a.example.com'], ['a.example.com', 'b.example.com'])).toBe(false)
  })
})
