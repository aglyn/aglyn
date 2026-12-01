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

import type { PluginApiHandler, PluginApiRequest } from '@aglyn/aglyn/server'
import { CONNECT_RETURN_PARAM } from '../model/payments-setup-status'

/**
 * STRIPE'S ONBOARDING HANDS BACK TO THE APP THAT OPENED IT (AGL-4061).
 *
 * The apps open Stripe's hosted onboarding in the platform's secure browser,
 * which closes by itself the moment a page sends it to the app's own scheme.
 * Stripe only returns to an https address in live mode, so the onboarding
 * link names this console route, and the route sends the browser on to the
 * app. The app asks for it explicitly with `returnTo` on the connect route;
 * the console's web card keeps returning to its own page.
 *
 * Which scheme: an Apple secure browser hears any scheme it is told to
 * (`aglyn://`, both apps), but an Android Custom Tab hands a page over only
 * to an app that claims the address, and both Android apps may be on one
 * device. So Aglyn POS on Android asks for `returnTo: 'pos-app'`, its links
 * carry `app=pos`, and the route answers with its own `aglyn-pos://`.
 *
 * Not an open redirect: the schemes and path are fixed here, chosen from a
 * closed list ({@link CONNECT_APP_RETURNS}); the only things carried over are
 * which of the two apps (`app=pos`, anything else is Aglyn) and the one-word
 * result Stripe returned for (`done` or `refresh`, anything else is `done`).
 */

/** The path Stripe returns an app's onboarding to. */
export const CONNECT_APP_RETURN_PATH = '/api/commerce/connect-return'

/** Where the route sends the app's secure browser: the Aglyn app's own scheme (and both Apple apps'), a fixed path. */
export const CONNECT_APP_CALLBACK = 'aglyn://payments/setup'

/** Aglyn POS on Android: its own scheme, the one address its Custom Tab hands back to it. */
export const CONNECT_POS_APP_CALLBACK = 'aglyn-pos://payments/setup'

/** The query parameter an app's return links name the app by. */
export const CONNECT_RETURN_APP_PARAM = 'app'

/**
 * The connect route's `returnTo` values, each with the `app` value its links
 * carry and where the return route then sends the browser. Nothing outside
 * this list is accepted, and nothing a caller sends becomes an address.
 */
export const CONNECT_APP_RETURNS = {
  app: { app: null, callback: CONNECT_APP_CALLBACK },
  'pos-app': { app: 'pos', callback: CONNECT_POS_APP_CALLBACK },
} as const

export type ConnectAppReturn = keyof typeof CONNECT_APP_RETURNS

/** A `returnTo` the connect route accepts, else null. */
export function connectAppReturn(value: unknown): ConnectAppReturn | null {
  return value === 'app' || value === 'pos-app' ? value : null
}

/** The fixed address the return route sends the browser to for the `app` value its link carried. */
export function connectAppCallback(value: unknown): string {
  const raw = Array.isArray(value) ? value[0] : value
  return raw === CONNECT_APP_RETURNS['pos-app'].app
    ? CONNECT_APP_RETURNS['pos-app'].callback
    : CONNECT_APP_RETURNS.app.callback
}

/** The return parameter's two values, `done` for anything that is not `refresh`. */
export function connectReturnResult(value: unknown): 'done' | 'refresh' {
  const raw = Array.isArray(value) ? value[0] : value
  return raw === 'refresh' ? 'refresh' : 'done'
}

const firstHeader = (value: string | string[] | undefined): string =>
  String((Array.isArray(value) ? value[0] : value) ?? '')
    .split(',')[0]
    .trim()

/**
 * The console origin Stripe's return links name: the page's own origin for
 * the web console, which sends one; for an app, which does not, the host the
 * request was addressed to, over https. Only outside a production build (the
 * local stack an app talks to over http, where Stripe's test mode takes an
 * http return) does the proxy's stated protocol, or plain http, decide.
 */
export function connectRequestOrigin(
  req: Pick<PluginApiRequest, 'headers'>,
  env: Record<string, string | undefined> = process.env,
): string {
  const origin = firstHeader(req.headers.origin)
  if (origin) return origin
  const host = firstHeader(req.headers.host)
  if (env['NODE_ENV'] === 'production') return `https://${host}`
  const proto = firstHeader(req.headers['x-forwarded-proto']).toLowerCase()
  return `${proto === 'https' ? 'https' : 'http'}://${host}`
}

/** The return and refresh links an app's onboarding is minted with. */
export function connectAppReturnUrls(
  origin: string,
  returnTo: ConnectAppReturn = 'app',
): {
  return_url: string
  refresh_url: string
} {
  const app = CONNECT_APP_RETURNS[returnTo].app
  const named = app ? `&${CONNECT_RETURN_APP_PARAM}=${app}` : ''
  const base = `${origin}${CONNECT_APP_RETURN_PATH}?${CONNECT_RETURN_PARAM}=`
  return { return_url: `${base}done${named}`, refresh_url: `${base}refresh${named}` }
}

/** `GET /api/commerce/connect-return`: on to the app, with the one-word result. */
export const connectReturnHandler: PluginApiHandler = async (req, res) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return res.status(405).json({ error: 'Method not allowed' })
  }
  const result = connectReturnResult(req.query[CONNECT_RETURN_PARAM])
  const callback = connectAppCallback(req.query[CONNECT_RETURN_APP_PARAM])
  res.setHeader('Cache-Control', 'no-store')
  return res.redirect(302, `${callback}?${CONNECT_RETURN_PARAM}=${result}`)
}
