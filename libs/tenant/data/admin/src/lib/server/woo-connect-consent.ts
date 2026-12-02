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

/**
 * STORE APPS THAT SPEAK WOOCOMMERCE: THE APPROVAL (see `woo-connect.ts`).
 *
 * A store's `/wc-auth/v1/authorize` sends its owner to the console's
 * `/oauth/woocommerce?site=…&app_name=…`, which asks this module to
 * describe the request, then to allow or deny it. Allow is WooCommerce's
 * own sequence: mint the key, post it to the app's `callback_url`, and only
 * when the app accepted it send the owner to `return_url?success=1`. A
 * callback that fails ends the new link at once, as WooCommerce deletes the
 * key, so no key the app never received stays live.
 *
 * Who may approve: the standard every connected app is held to — an org-wide
 * member of the site's workspace holding "Manage API keys", not locked out —
 * because the link acts for that person and ends when they no longer could.
 */
import { isOrgWideMember } from '@aglyn/aglyn/app-utils/organizations'
import { describeRedirectTarget } from './connector-oauth'
import { revokeConnectorGrant } from './connector-oauth-store'
import { firebaseAdmin } from './firebase-admin'
import { getLockdownVerdict } from './lockdown'
import { getOrgForHost, memberHasOrgPermission, resolveOrgMembership } from './organizations'
import {
  buildWooReturnUrl,
  validateWooAuthorizeRequest,
  WOO_AUTHORIZE_PARAMS,
  type WooAuthorizeRequest,
  type WooKeyPermissions,
} from './woo-connect'
import { mintWooConnection, postWooCallback, type WooCallbackDeps } from './woo-connect-store'

/** What the approval page shows, all derived on the server. */
export interface WooConsentDescription {
  app: {
    /** What the app calls itself — anyone can claim any name. */
    name: string
    /** The website that receives the keys: the part a person can check. */
    sentTo: string
    /** Where the owner is sent afterwards. */
    returnsTo: string
  }
  store: { name: string; address: string }
  permissions: WooKeyPermissions
  /** What the link may do, in the store owner's words. */
  abilities: string[]
  /** Why the signed-in person cannot approve, or `null` when they can. */
  blocked: null | { reason: 'not_member' | 'permission' | 'locked'; message: string }
}

export type WooConsentOutcome =
  | { ok: true; description: WooConsentDescription; request: WooAuthorizeRequest; orgId: string; hostId: string }
  | { ok: false; status: number; reason: string; message: string; returnTo?: string }

/** The app's request as the consent page forwards it: `site` and WooCommerce's five parameters. */
export function readWooConsentQuery(query: string): { hostId: string; params: Record<string, string> } {
  const search = new URLSearchParams(query)
  const params: Record<string, string> = {}
  for (const name of WOO_AUTHORIZE_PARAMS) {
    const value = search.get(name)
    if (value !== null) params[name] = value
  }
  return { hostId: String(search.get('site') ?? ''), params }
}

/** The abilities a link's permission grants, as the page lists them. */
export function wooAbilities(permissions: WooKeyPermissions): string[] {
  const read = ['See your store’s products, prices and stock', 'See your orders, including each buyer’s name, email and shipping address']
  const write = [
    'Add products to your store and change them, their prices and their pictures',
    'Mark orders as shipped and add tracking, which emails the buyer',
  ]
  return permissions === 'read' ? read : [...read, ...write]
}

function storeAddressOf(host: Record<string, unknown>): string {
  const cname = typeof host['cname'] === 'string' ? host['cname'] : ''
  if (cname) return cname
  const subdomain = typeof host['subdomain'] === 'string' ? host['subdomain'] : ''
  return subdomain ? `${subdomain}.aglyn.app` : ''
}

/**
 * Read and check an approval request for the signed-in person. A request
 * that is malformed or names no site is refused outright; one the person
 * may not approve is described with `blocked` set, so the page can say why
 * and still offer Cancel back to the app.
 */
export async function describeWooConsent(uid: string, query: string): Promise<WooConsentOutcome> {
  const { hostId, params } = readWooConsentQuery(query)
  const validation = validateWooAuthorizeRequest(params)
  if ('reason' in validation) return { ok: false, status: 400, reason: 'request_error', message: validation.reason }
  const request = validation.request
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(hostId)) {
    return { ok: false, status: 400, reason: 'request_error', message: 'This link does not name a store.' }
  }
  const [owner, hostSnap] = await Promise.all([
    getOrgForHost(hostId),
    firebaseAdmin.app().firestore().collection('hosts').doc(hostId).get(),
  ])
  const host = hostSnap.data()
  if (!owner || !host) return { ok: false, status: 404, reason: 'no_store', message: 'This store no longer exists.' }

  let blocked: WooConsentDescription['blocked'] = null
  const membership = await resolveOrgMembership(uid, owner.orgId)
  if (!membership || !isOrgWideMember(membership.member)) {
    blocked = { reason: 'not_member', message: 'You are not a member of the workspace this store belongs to. Sign in with the store owner’s account.' }
  } else if (!(await memberHasOrgPermission(owner.orgId, membership.member, 'org.apiKeys'))) {
    blocked = {
      reason: 'permission',
      message: 'Your role does not include “Manage API keys”. Ask a workspace admin to connect the app, or to give your role that permission.',
    }
  } else if (await getLockdownVerdict({ uid, org: owner.org as Record<string, unknown>, intent: 'write' })) {
    blocked = { reason: 'locked', message: 'This workspace is paused, so no app can be connected to it right now.' }
  }
  return {
    ok: true,
    orgId: owner.orgId,
    hostId,
    request,
    description: {
      app: {
        name: request.appName,
        sentTo: describeRedirectTarget(request.callbackUrl).label,
        returnsTo: new URL(request.returnUrl).host,
      },
      store: { name: String(host['name'] ?? '') || storeAddressOf(host), address: storeAddressOf(host) },
      permissions: request.permissions,
      abilities: wooAbilities(request.permissions),
      blocked,
    },
  }
}

/** Where Cancel sends the owner: back to the app with `success=0`. */
export async function denyWooConsent(uid: string, query: string): Promise<{ redirectTo: string } | { error: string }> {
  const { params } = readWooConsentQuery(query)
  const validation = validateWooAuthorizeRequest(params)
  if ('reason' in validation) return { error: validation.reason }
  return { redirectTo: buildWooReturnUrl(validation.request.returnUrl, false, validation.request.userId) }
}

/**
 * Allow: mint the link, post its key to the app, and answer where to send the
 * owner. Refused when the person may not approve, and when the app's callback
 * does not accept the key (the link is ended at once).
 */
export async function allowWooConsent(
  input: { uid: string; email: string | null; query: string },
  deps?: WooCallbackDeps,
): Promise<
  { redirectTo: string; grantId: string; orgId: string; appName: string } | { status: number; reason: string; error: string }
> {
  const described = await describeWooConsent(input.uid, input.query)
  if ('message' in described) return { status: described.status, reason: described.reason, error: described.message }
  if (described.description.blocked) {
    return { status: 403, reason: described.description.blocked.reason, error: described.description.blocked.message }
  }
  const { request, orgId, hostId } = described
  const minted = await mintWooConnection({
    orgId,
    hostId,
    uid: input.uid,
    email: input.email,
    appName: request.appName,
    permissions: request.permissions,
    callbackUrl: request.callbackUrl,
    appUserId: request.userId,
  })
  const delivered = await postWooCallback(request.callbackUrl, minted.payload, deps)
  if ('reason' in delivered) {
    await revokeConnectorGrant(minted.grantId, 'client_revoked').catch(() => undefined)
    return {
      status: 502,
      reason: 'callback_failed',
      error:
        delivered.reason === 'address'
          ? `${request.appName} gave an address this store cannot send keys to, so nothing was connected.`
          : `${request.appName} did not accept the connection${delivered.status ? ` (it answered ${delivered.status})` : ''}, so nothing was connected. Try again from ${request.appName}.`,
    }
  }
  return {
    redirectTo: buildWooReturnUrl(request.returnUrl, true, request.userId),
    grantId: minted.grantId,
    orgId,
    appName: request.appName,
  }
}
