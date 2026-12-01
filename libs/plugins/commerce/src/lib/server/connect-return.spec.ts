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
 *
 * @jest-environment node
 */

import {
  CONNECT_APP_RETURNS,
  connectAppCallback,
  connectAppReturn,
  connectAppReturnUrls,
  connectRequestOrigin,
  connectReturnHandler,
  connectReturnResult,
} from './connect-return'

function makeRes() {
  const res: any = {
    statusCode: 0,
    headers: {} as Record<string, unknown>,
    location: undefined as string | undefined,
    status(code: number) {
      res.statusCode = code
      return res
    },
    json(body: unknown) {
      res.body = body
    },
    setHeader(name: string, value: unknown) {
      res.headers[name] = value
    },
    redirect(status: number, url: string) {
      res.statusCode = status
      res.location = url
    },
  }
  return res
}

describe("Stripe's onboarding hands back to the app (AGL-4061)", () => {
  it('sends the secure browser on to the app with the result', async () => {
    for (const [connect, expected] of [
      ['done', 'aglyn://payments/setup?connect=done'],
      ['refresh', 'aglyn://payments/setup?connect=refresh'],
    ]) {
      const res = makeRes()
      await connectReturnHandler({ method: 'GET', query: { connect }, headers: {} } as any, res)
      expect(res.statusCode).toBe(302)
      expect(res.location).toBe(expected)
      expect(res.headers['Cache-Control']).toBe('no-store')
    }
  })

  it('is never an open redirect: anything else is the fixed done return', async () => {
    for (const connect of ['https://evil.example', 'javascript:alert(1)', undefined, ['refresh', 'x']]) {
      const res = makeRes()
      await connectReturnHandler({ method: 'GET', query: { connect }, headers: {} } as any, res)
      expect(res.location).toMatch(/^aglyn:\/\/payments\/setup\?connect=(done|refresh)$/)
    }
    expect(connectReturnResult('https://evil.example')).toBe('done')
  })

  it('sends Aglyn POS on Android to its own scheme, which its Custom Tab hands over to', async () => {
    for (const [connect, expected] of [
      ['done', 'aglyn-pos://payments/setup?connect=done'],
      ['refresh', 'aglyn-pos://payments/setup?connect=refresh'],
    ]) {
      const res = makeRes()
      await connectReturnHandler(
        { method: 'GET', query: { connect, app: 'pos' }, headers: {} } as any,
        res,
      )
      expect(res.statusCode).toBe(302)
      expect(res.location).toBe(expected)
    }
  })

  it('redirects to the two fixed addresses only, whatever app value is sent', async () => {
    const seen = new Set<string>()
    for (const app of [
      undefined,
      '',
      'pos',
      ['pos', 'x'],
      'POS',
      'pos-app',
      'aglyn-pos',
      'https://evil.example',
      'evil://payments/setup',
      'javascript:alert(1)',
      ['https://evil.example'],
      { pos: true },
    ]) {
      const res = makeRes()
      await connectReturnHandler(
        { method: 'GET', query: { connect: 'done', app }, headers: {} } as any,
        res,
      )
      expect(res.statusCode).toBe(302)
      seen.add(String(res.location).split('?')[0])
    }
    expect([...seen].sort()).toEqual(['aglyn-pos://payments/setup', 'aglyn://payments/setup'])
    expect(connectAppCallback('https://evil.example')).toBe('aglyn://payments/setup')
  })

  it('accepts exactly the two returnTo values, and mints links only from them', () => {
    expect(Object.keys(CONNECT_APP_RETURNS).sort()).toEqual(['app', 'pos-app'])
    for (const value of ['app', 'pos-app']) expect(connectAppReturn(value)).toBe(value)
    for (const value of [undefined, null, '', 'pos', 'APP', 'https://evil.example', ['app'], true]) {
      expect(connectAppReturn(value)).toBeNull()
    }
    expect(connectAppReturnUrls('https://c.example')).toEqual({
      return_url: 'https://c.example/api/commerce/connect-return?connect=done',
      refresh_url: 'https://c.example/api/commerce/connect-return?connect=refresh',
    })
    expect(connectAppReturnUrls('https://c.example', 'pos-app')).toEqual({
      return_url: 'https://c.example/api/commerce/connect-return?connect=done&app=pos',
      refresh_url: 'https://c.example/api/commerce/connect-return?connect=refresh&app=pos',
    })
  })

  it('answers GET only', async () => {
    const res = makeRes()
    await connectReturnHandler({ method: 'POST', query: {}, headers: {} } as any, res)
    expect(res.statusCode).toBe(405)
  })

  it('names the origin: the page own, else https on a production build', () => {
    expect(connectRequestOrigin({ headers: { origin: 'https://app.aglyn.com' } })).toBe(
      'https://app.aglyn.com',
    )
    expect(
      connectRequestOrigin(
        { headers: { host: 'app.aglyn.com', 'x-forwarded-proto': 'http' } },
        { NODE_ENV: 'production' },
      ),
    ).toBe('https://app.aglyn.com')
    expect(
      connectRequestOrigin({ headers: { host: 'mac.local:4610' } }, { NODE_ENV: 'development' }),
    ).toBe('http://mac.local:4610')
    expect(
      connectRequestOrigin(
        { headers: { host: 'preview.example', 'x-forwarded-proto': 'https, http' } },
        { NODE_ENV: 'development' },
      ),
    ).toBe('https://preview.example')
  })
})
