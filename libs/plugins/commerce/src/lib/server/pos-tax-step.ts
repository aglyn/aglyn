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

import { holdsSiteKey } from '@aglyn/aglyn/app-utils/host-permissions'
import { firebaseAdmin } from '@aglyn/tenant-data-admin'
import { registerTaxRefusal, STORE_TAX_DECIDE_PERMISSION, storeTaxDecided } from '../model/commerce-tax-step'
import type { PosStaff } from './pos-auth'

/** Whether the store has decided how it handles sales tax, and whether this person may decide it (AGL-4061). */
export interface PosTaxStep {
  taxDecided: boolean
  canDecideTax: boolean
  /**
   * Decided, but the register refuses every sale anyway (AGL-2145: Stripe
   * Tax, or Manual with no store address), in the refusal's own words; null
   * when it can take one.
   */
  taxRefusal: string | null
}

/**
 * The one answer the register, Card readers and the web register read: from
 * `hosts/{hostId}/settings/store.tax`, through the same two checks an
 * in-person sale is refused by (`storefrontTaxDecision`, then
 * `storefrontTaxMisconfiguration` with `inPerson`), and whether the person
 * may write that setting. A read that fails says decided, so nothing is drawn
 * on a guess; the sale's own refusal still stands behind it.
 *
 * "Edit the site" is a SITE key: it is on the site document (its
 * `memberPermissions` stamp, else the preset of the member's `memberRoles`
 * entry), as the rules read it for `settings/store`, and never among the
 * workspace permissions the POS gate resolves, so a workspace owner read as
 * one who may not decide until it was read from here.
 */
export async function posTaxStep(staff: PosStaff): Promise<PosTaxStep> {
  const host = firebaseAdmin.app().firestore().collection('hosts').doc(staff.hostId)
  try {
    const [site, store] = await Promise.all([host.get(), host.collection('settings').doc('store').get()])
    const tax = store.exists ? store.get('tax') : undefined
    return {
      taxDecided: storeTaxDecided(tax),
      canDecideTax: site.exists ? holdsSiteKey(site, staff.uid, STORE_TAX_DECIDE_PERMISSION) : false,
      taxRefusal: registerTaxRefusal(tax),
    }
  } catch (error) {
    console.error('[pos-tax-step]', staff.hostId, error)
    return { taxDecided: true, canDecideTax: false, taxRefusal: null }
  }
}
