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
import { firebaseAdmin } from '@aglyn/tenant-data-admin'
import type { SiteCreateAnswerSite } from '@aglyn/aglyn/plugin-manager/plugin-site-create-answers'
import { newStoreTaxSettings } from '../model/commerce-tax-step'

/**
 * Saves the answer to "Do you charge sales tax?" from Create site (AGL-4061)
 * on the site just created: `hosts/{hostId}/settings/store.tax`, as the Taxes
 * editor saves it. Only onto a store that has not decided: a site that
 * already holds an answer (a create resumed after one was saved) keeps it.
 * No answer, or one that is not one, writes nothing, and the store decides
 * later. Returns whether it wrote.
 */
export async function applyNewStoreTaxAnswer(answer: unknown, site: SiteCreateAnswerSite): Promise<boolean> {
  const tax = newStoreTaxSettings(answer)
  if (!tax) return false
  const firestore = firebaseAdmin.app().firestore()
  const ref = firestore.collection('hosts').doc(site.hostId).collection('settings').doc('store')
  return firestore.runTransaction(async (transaction: any) => {
    const current = await transaction.get(ref)
    if (current.exists && typeof current.get('tax')?.mode === 'string') return false
    transaction.set(ref, { tax }, { merge: true })
    return true
  })
}
