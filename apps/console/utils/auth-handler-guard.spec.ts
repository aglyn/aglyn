/**
 * @license
 * Copyright 2027 Aglyn LLC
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
  AUTH_HANDLER_BACKUP_KEY,
  AUTH_HANDLER_BACKUP_TTL_MS,
  AUTH_HANDLER_GUARD_SCRIPT,
  withAuthHandlerGuard,
} from './auth-handler-guard'

const STATE = 'firebase:oauthHelperState'
const START =
  '?apiKey=k&authType=signInViaRedirect&providerId=saml.acme&customParameters=' +
  encodeURIComponent(JSON.stringify({ login_hint: 'ada@example.com' }))

const replace = jest.fn()
const sent: string[] = []
const originalSetItem = Storage.prototype.setItem

class FakeRequest {
  open(): void {}
  send(body: string): void {
    sent.push(body)
  }
}

/** Runs the script as the handler page at `search` would. */
function run(search: string, page: { saml?: boolean; opener?: unknown } = {}) {
  const fakeWindow = { __aglynSaml: page.saml === true, opener: page.opener ?? null }
  new Function('window', 'location', 'XMLHttpRequest', AUTH_HANDLER_GUARD_SCRIPT)(
    fakeWindow,
    { search, replace },
    FakeRequest,
  )
}

function ask(url: string, body: unknown) {
  const request = new FakeRequest() as unknown as XMLHttpRequest
  request.open('POST', url)
  request.send(JSON.stringify(body))
  return JSON.parse(sent[sent.length - 1])
}

describe('the sign-in handler guard (AGL-4355)', () => {
  const prototype = { open: FakeRequest.prototype.open, send: FakeRequest.prototype.send }

  beforeEach(() => {
    Storage.prototype.setItem = originalSetItem
    Object.assign(FakeRequest.prototype, prototype)
    sessionStorage.clear()
    localStorage.clear()
    sent.length = 0
    replace.mockClear()
    document.documentElement.style.display = ''
  })
  afterAll(() => {
    Storage.prototype.setItem = originalSetItem
  })

  it('puts the typed email back on a SAML sign-in request, and on nothing else', () => {
    run(START)
    expect(ask('https://x/createAuthUri?key=k', { providerId: 'saml.acme' })).toEqual({
      providerId: 'saml.acme',
      customParameter: { login_hint: 'ada@example.com' },
    })
    expect(ask('https://x/getProjectConfig', { a: 1 })).toEqual({ a: 1 })
  })

  it('leaves a Google sign-in request as Firebase built it', () => {
    run(START.replace('saml.acme', 'google.com'))
    expect(ask('https://x/createAuthUri', { providerId: 'google.com' })).toEqual({
      providerId: 'google.com',
    })
  })

  it('restores the whole trip when the answer lands in a tab without it', () => {
    sessionStorage.setItem('aglyn.sso.pending', '{"tenantId":"t"}')
    sessionStorage.setItem('unrelated', 'x')
    run(START)
    sessionStorage.setItem(STATE, '{"type":"signInViaRedirect"}')
    sessionStorage.setItem('firebase:sessionId:k', '"s"')
    // The tab the answer lands in: nothing stored, nothing patched.
    Storage.prototype.setItem = originalSetItem
    sessionStorage.clear()

    run('', { saml: true })

    expect(sessionStorage.getItem(STATE)).toBe('{"type":"signInViaRedirect"}')
    expect(sessionStorage.getItem('firebase:sessionId:k')).toBe('"s"')
    expect(sessionStorage.getItem('aglyn.sso.pending')).toBe('{"tenantId":"t"}')
    expect(sessionStorage.getItem('unrelated')).toBeNull()
    expect(localStorage.getItem(AUTH_HANDLER_BACKUP_KEY)).toBeNull()
    expect(replace).not.toHaveBeenCalled()
  })

  it('keeps the tab’s own state and drops the copy on a normal return', () => {
    run(START)
    sessionStorage.setItem(STATE, 'mine')
    run('', { saml: true })
    expect(sessionStorage.getItem(STATE)).toBe('mine')
    expect(localStorage.getItem(AUTH_HANDLER_BACKUP_KEY)).toBeNull()
    expect(replace).not.toHaveBeenCalled()
  })

  it.each([
    [true, '/sso?interrupted=1'],
    [false, '/signin?interrupted=1'],
  ])('goes back to a sign-in page when nothing is left (saml: %s)', (saml, target) => {
    run('', { saml })
    expect(replace).toHaveBeenCalledWith(target)
  })

  it('does not use a copy that is too old', () => {
    localStorage.setItem(
      AUTH_HANDLER_BACKUP_KEY,
      JSON.stringify({
        at: Date.now() - AUTH_HANDLER_BACKUP_TTL_MS,
        entries: { [STATE]: 'old' },
      }),
    )
    run('', { saml: true })
    expect(sessionStorage.getItem(STATE)).toBeNull()
    expect(replace).toHaveBeenCalledWith('/sso?interrupted=1')
  })

  it('leaves Firebase’s error page and a popup alone', () => {
    run('?firebaseError=%7B%7D')
    run('', { opener: {} })
    expect(replace).not.toHaveBeenCalled()
  })

  it('goes ahead of Firebase’s scripts, and leaves a page with no head as it is', () => {
    const html = withAuthHandlerGuard('<html><head><script src="handler.js"></script></head></html>', true)
    expect(html.indexOf('__aglynSaml = true')).toBeGreaterThan(0)
    expect(html.indexOf('__aglynSaml = true')).toBeLessThan(html.indexOf('handler.js'))
    expect(html).toContain(AUTH_HANDLER_GUARD_SCRIPT)
    expect(withAuthHandlerGuard('<p>down</p>', true)).toBe('<p>down</p>')
  })
})
