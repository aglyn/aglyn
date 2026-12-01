/**
 * @jest-environment node
 *
 * Pragma must stay in the FIRST block comment — behind the license header it
 * is silently ignored.
 *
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
 * AGL-4061 — a local stack's test account has no mailbox.
 *
 * Against the Auth emulator, signing up with `@example.test` reached the
 * deliverability preflight, which refuses a domain with no mail server, and
 * `/verify-email` said the send failed every time. On the emulator, an
 * address on a reserved test domain answers 200 and the link goes to the
 * log. Everywhere else the refusal is the 502 it always was.
 */

const mockVerifyIdToken = jest.fn()
const mockSendEmail = jest.fn()

jest.mock('@aglyn/tenant-data-admin', () => ({
  __esModule: true,
  firebaseAdmin: {
    app: () => ({ auth: () => ({ verifyIdToken: (...args: unknown[]) => mockVerifyIdToken(...args) }) }),
  },
  consumeRateLimit: async () => ({ allowed: true }),
  consumeVerifyEmailAutoSend: async () => ({ allowed: true, retryAfterSeconds: 0 }),
  meterPlatformEmail: async () => undefined,
}))

jest.mock('@aglyn/shared-util-email', () => ({
  __esModule: true,
  isEmailConfigured: () => true,
  sendEmail: (...args: unknown[]) => mockSendEmail(...args),
}))

jest.mock('@aglyn/aglyn/server', () => ({
  __esModule: true,
  PLATFORM_BRAND_NAME: 'Aglyn',
  pluginRequestFromWeb: (request: Request) =>
    (
      jest.requireActual('@aglyn/aglyn/app-utils/api-adapter') as {
        pluginRequestFromWeb: (r: Request) => Promise<unknown>
      }
    ).pluginRequestFromWeb(request),
}))

jest.mock('../app/api/_lib/auth-action-link', () => ({
  __esModule: true,
  generateAuthActionLink: async () => 'http://localhost:4610/auth/action?mode=verifyEmail&oobCode=x',
}))
jest.mock('../app/api/_lib/render-system-email', () => ({
  __esModule: true,
  renderSystemEmail: async () => null,
}))

import { POST } from '../app/api/auth/send-verification/route'

const post = () =>
  POST(
    new Request('http://localhost:4610/api/auth/send-verification', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', authorization: 'Bearer token' },
      body: JSON.stringify({ auto: true }),
    }),
  )

const emulator = process.env.FIREBASE_AUTH_EMULATOR_HOST
let info: jest.SpyInstance

beforeEach(() => {
  jest.clearAllMocks()
  info = jest.spyOn(console, 'info').mockImplementation(() => undefined)
  mockSendEmail.mockResolvedValue({ sent: false, reason: 'undeliverable', detail: 'no mail server' })
  mockVerifyIdToken.mockResolvedValue({ uid: 'u1', email: 'newstore@example.test', email_verified: false })
})

afterEach(() => {
  info.mockRestore()
  if (emulator === undefined) delete process.env.FIREBASE_AUTH_EMULATOR_HOST
  else process.env.FIREBASE_AUTH_EMULATOR_HOST = emulator
})

describe('send-verification on a local stack (AGL-4061)', () => {
  it('on the emulator, a reserved test address is no failure: 200, and the link is logged', async () => {
    process.env.FIREBASE_AUTH_EMULATOR_HOST = '127.0.0.1:26099'
    const response = await post()
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ ok: true, sink: true })
    expect(info.mock.calls.join(' ')).toContain('oobCode=x')
  })

  it('CONTROL: without the emulator the same refusal is still the 502', async () => {
    delete process.env.FIREBASE_AUTH_EMULATOR_HOST
    const response = await post()
    expect(response.status).toBe(502)
  })

  it('CONTROL: on the emulator, a real domain that cannot take mail is still the 502', async () => {
    process.env.FIREBASE_AUTH_EMULATOR_HOST = '127.0.0.1:26099'
    mockVerifyIdToken.mockResolvedValue({ uid: 'u1', email: 'someone@nomail.com', email_verified: false })
    expect((await post()).status).toBe(502)
  })

  it('CONTROL: on the emulator, a test address the provider refused for another reason is still the 502', async () => {
    process.env.FIREBASE_AUTH_EMULATOR_HOST = '127.0.0.1:26099'
    mockSendEmail.mockResolvedValue({ sent: false, reason: 'network' })
    expect((await post()).status).toBe(502)
  })
})
