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

import * as CommerceModel from '../model'

/**
 * Whether the store behind `hostRef` has paused online orders
 * (`settings/store.onlineOrdersPaused`). Every online sale door asks it
 * before it holds stock, a coupon or a payment, and answers
 * {@link CommerceModel.ONLINE_ORDERS_PAUSED_BODY} with a 409 when it is on.
 */
export async function storeOnlineOrdersPaused(
  hostRef: FirebaseFirestore.DocumentReference,
): Promise<boolean> {
  const snapshot = await hostRef.collection('settings').doc('store').get()
  return CommerceModel.onlineOrdersPaused(snapshot.data?.() ?? null)
}
