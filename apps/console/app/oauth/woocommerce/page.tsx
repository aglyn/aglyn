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

'use client'

import { Suspense } from 'react'
import WooConnectConsent from '../../../components/woo-connect-consent.component'
import AuthenticatedLayout from '../../../components/layouts/authenticated.layout'

/**
 * `/oauth/woocommerce` — where a store's `/wc-auth/v1/authorize` sends its
 * owner when an app (a print-on-demand service, say) links the store through
 * its WooCommerce connector. Signed-out visitors go through sign-in and come
 * back with the whole request intact, as on `/oauth/authorize`.
 */
export default function WooConnectPage() {
  return (
    <AuthenticatedLayout requireEmailVerification>
      <Suspense fallback={null}>
        <WooConnectConsent />
      </Suspense>
    </AuthenticatedLayout>
  )
}
