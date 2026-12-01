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
 * which closes by itself the moment a page sends it to the app's own scheme
 * (`aglyn://`). Stripe only returns to an https address in live mode, so the
 * onboarding link names this console route, and the route sends the browser
 * on to the app. The app asks for it explicitly (`returnTo: 'app'` on the
 * connect route); the console's web card keeps returning to its own page.
 *
 * Not an open redirect: the scheme and path are fixed here, and the only thing
 * carried over is the one-word result Stripe returned for (`done` or
 * `refresh`); anything else reads as `done`.
 */

/** The path Stripe returns an app's onboarding to. */
export const CONNECT_APP_RETURN_PATH = '/api/commerce/connect-return'

/** Where the route sends the app's secure browser: the apps' own scheme, a fixed path. */
export const CONNECT_APP_CALLBACK = 'aglyn://payments/setup'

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
export function connectAppReturnUrls(origin: string): {
  return_url: string
  refresh_url: string
} {
  const base = `${origin}${CONNECT_APP_RETURN_PATH}?${CONNECT_RETURN_PARAM}=`
  return { return_url: `${base}done`, refresh_url: `${base}refresh` }
}

/** `GET /api/commerce/connect-return`: on to the app, with the one-word result. */
export const connectReturnHandler: PluginApiHandler = async (req, res) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return res.status(405).json({ error: 'Method not allowed' })
  }
  const result = connectReturnResult(req.query[CONNECT_RETURN_PARAM])
  res.setHeader('Cache-Control', 'no-store')
  return res.redirect(302, `${CONNECT_APP_CALLBACK}?${CONNECT_RETURN_PARAM}=${result}`)
}
