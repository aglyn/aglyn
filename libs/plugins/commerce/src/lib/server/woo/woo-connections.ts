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

import * as Aglyn from '@aglyn/aglyn/server'
import {
  disconnectWooConnection,
  firebaseAdmin,
  getOrgForHost,
  listWooConnections,
  logHostActivity,
  type PublicWooConnection,
} from '@aglyn/tenant-data-admin'
import { commerceSitePermissionRefusal } from '../../model/plugin-permissions'
import { holdsCommerceSiteKey } from '../commerce-site-keys'
import { isRefusedIdToken } from '@aglyn/tenant-data-admin/server/id-token-refusal'

/*
 * THE STORE'S CONNECTED APPS CARD: `commerce/woo-connections`. The apps that
 * linked this store through their WooCommerce connector (`woo-route.ts`),
 * and the way to end one.
 *
 * - GET `?hostId=` → `{ canManage, connections }`, for anyone who reads the
 *   order book ("Manage orders"), because each link reads it too.
 * - POST `{ hostId, grantId }` → ends that link at once; the app's next call
 *   is refused. "Connect shipping apps", the key that already decides who
 *   may hand an outside app this store's orders.
 */

export interface WooConnectionsAnswer {
  canManage: boolean
  connections: PublicWooConnection[]
}

export const wooConnectionsHandler: Aglyn.PluginApiHandler = async (req, res) => {
  if (req.method !== 'GET' && req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const authorization = String(req.headers.authorization ?? '')
  const idToken = authorization.startsWith('Bearer ') ? authorization.slice('Bearer '.length) : ''
  if (!idToken) return res.status(401).json({ error: 'Unauthenticated' })
  let body: Record<string, unknown> = {}
  if (req.method === 'POST') {
    try {
      body = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body ?? {})
    } catch {
      return res.status(400).json({ error: 'The request could not be read' })
    }
  }
  const hostId = String((req.method === 'GET' ? req.query['hostId'] : body['hostId']) ?? '')
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(hostId)) return res.status(400).json({ error: 'Missing hostId' })

  try {
    let decoded: { uid: string; email?: string }
    try {
      decoded = await firebaseAdmin.app().auth().verifyIdToken(idToken)
    } catch (error) {
      // A refused credential is the caller's 401; a failure to check one is
      // ours and keeps a 5xx (AGL-2852).
      if (isRefusedIdToken(error)) return res.status(401).json({ error: 'Unauthenticated' })
      console.error('[commerce] woo connections: the sign-in could not be checked', error)
      return res.status(500).json({ error: 'The sign-in could not be checked. Try again.' })
    }
    const hostSnapshot = await firebaseAdmin.app().firestore().collection('hosts').doc(hostId).get()
    if (!hostSnapshot.exists) return res.status(404).json({ error: 'Unknown site' })
    const canManage = holdsCommerceSiteKey(hostSnapshot, decoded.uid, 'commerce.shippingConnections')
    const changes = req.method === 'POST'
    if (changes ? !canManage : !canManage && !holdsCommerceSiteKey(hostSnapshot, decoded.uid, 'commerce.orders')) {
      return res.status(403).json({
        error: commerceSitePermissionRefusal(changes ? 'commerce.shippingConnections' : 'commerce.orders'),
      })
    }
    const owner = await getOrgForHost(hostId)
    if (!owner) return res.status(404).json({ error: 'Unknown site' })

    if (!changes) {
      const answer: WooConnectionsAnswer = { canManage, connections: await listWooConnections(owner.orgId, hostId) }
      return res.status(200).json(answer)
    }
    const grantId = String(body['grantId'] ?? '')
    const current = (await listWooConnections(owner.orgId, hostId)).find((entry) => entry.grantId === grantId)
    if (!current || !(await disconnectWooConnection(owner.orgId, hostId, grantId))) {
      return res.status(404).json({ error: 'That app is no longer connected' })
    }
    await logHostActivity(hostId, { uid: decoded.uid, email: decoded.email ?? null }, 'Disconnected an app', {
      type: 'commerce:wooConnection',
      id: grantId,
      name: current.appName,
    }).catch(() => undefined)
    return res.status(200).json({ ok: true })
  } catch (error) {
    console.error('[commerce/woo-connections]', error instanceof Error ? error.message : 'unknown')
    return res.status(500).json({ error: 'That did not go through. Try again.' })
  }
}
