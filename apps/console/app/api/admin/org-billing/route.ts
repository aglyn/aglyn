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

import { pluginRequestFromWeb } from '@aglyn/aglyn/server'
import {
  emailUnverifiedResponse,
  firebaseAdmin,
  isImpersonationSession,
  readOrgBilling,
} from '@aglyn/tenant-data-admin'
import { invalidIdTokenResponse } from '../../_lib/invalid-id-token-response'
import { describeStripeModeSplit } from '../../_lib/stripe-customer-mode-notice'
import {
  describeStripePaymentMethod,
  selectSubscriptionPaymentMethod,
} from '../../_lib/stripe-payment-method'
import {
  BILLING_HISTORY_STRIPE_VERSION,
  invoiceRefundFields,
  resolveInvoiceCharges,
} from '@aglyn/aglyn/app-utils/billing-refunds'

/**
 * Staff org billing detail (AGL-245): the org's Stripe invoice history
 * and default payment method, straight from Stripe by the mirrored
 * customer id. Read-only; plan/entitlement overrides stay on the audited
 * staff org endpoints. 501 without Stripe env.
 */
async function handler(request: Request): Promise<Response> {
  const { method, query, headers: rawHeaders } = await pluginRequestFromWeb(request)
  const headers = rawHeaders as Partial<Record<string, string>>
  if (method !== 'GET') {
    return Response.json({ error: 'Method not allowed' }, { status: 405 })
  }
  const authorization = headers.authorization ?? ''
  const idToken = authorization.startsWith('Bearer ')
    ? authorization.slice('Bearer '.length)
    : undefined
  if (!idToken) return Response.json({ error: 'Unauthenticated' }, { status: 401 })
  const orgId = String(query.orgId ?? '')
  if (!orgId) return Response.json({ error: 'Missing orgId' }, { status: 400 })
  const stripeKey = process.env.STRIPE_SECRET_KEY
  if (!stripeKey) {
    return Response.json({ error: 'Stripe is not configured' }, { status: 501 })
  }

  try {
    const decoded = await firebaseAdmin.app().auth().verifyIdToken(idToken)
    if (!decoded.email_verified && !isImpersonationSession(decoded)) {
      return emailUnverifiedResponse()
    }
    if (!decoded['staff']) {
      return Response.json({ error: 'Staff only' }, { status: 403 })
    }
    const org = await firebaseAdmin
      .app()
      .firestore()
      .collection('orgs')
      .doc(orgId)
      .get()
    // `stripeCustomerId` moved to `orgs/{orgId}/billing/stripe` (AGL-1028).
    // `readOrgBilling` falls back to the org doc, so this keeps working for orgs
    // the backfill has not reached.
    const customerId = (await readOrgBilling(orgId)).stripeCustomerId
    if (!customerId) {
      // Never subscribed — distinct from "lookup failed" (AGL-940), which the
      // UI has to be able to tell apart. And distinct again from "billed in
      // the OTHER Stripe mode" (AGL-2486): the stored id is mode-scoped, so on
      // a `sk_test` deployment a live-only org lands here with a full invoice
      // history that this key simply cannot see. `hasCustomer: false` alone
      // renders that as "never subscribed", which is the one wrong answer a
      // staff member would act on.
      return Response.json(
        {
          invoices: [],
          paymentMethod: null,
          hasCustomer: false,
          ...(await describeStripeModeSplit(orgId)),
        },
        { status: 200 },
      )
    }
    const headers = { Authorization: `Bearer ${stripeKey}` }
    // The invoice list is pinned and expands each paying charge's refunds
    // (AGL-4330): Stripe leaves a refunded invoice `paid`, and this table was
    // the one an operator read before refunding again. Pinned because a
    // newer default version has no `invoice.charge` to expand.
    const invoiceHeaders = {
      ...headers,
      'Stripe-Version': BILLING_HISTORY_STRIPE_VERSION,
    }
    const [invoicesResponse, customerResponse] = await Promise.all([
      fetch(
        `https://api.stripe.com/v1/invoices?customer=${encodeURIComponent(
          String(customerId),
        )}&limit=24&expand[]=data.charge.refunds`,
        { headers: invoiceHeaders },
      ),
      fetch(
        `https://api.stripe.com/v1/customers/${encodeURIComponent(
          String(customerId),
        )}?expand[]=invoice_settings.default_payment_method`,
        { headers },
      ),
    ])
    const invoicesPayload = await invoicesResponse.json()
    const customerPayload = await customerResponse.json()

    // AGL-940: these used to be read straight through. A Stripe failure —
    // wrong-mode key, deleted customer, restricted key, rate limit — yields
    // `{error}` instead of `{data}`, so `invoices` fell to [] and
    // `paymentMethod` to null and the endpoint returned 200. Staff saw "No
    // invoices yet" for an org with a paid invoice, indistinguishable from an
    // account that had never subscribed. Surface it instead of swallowing it.
    if (!invoicesResponse.ok || !customerResponse.ok) {
      const detail =
        invoicesPayload?.error?.message ?? customerPayload?.error?.message ?? null
      console.error('Stripe billing lookup failed', {
        orgId,
        customerId,
        invoicesStatus: invoicesResponse.status,
        customerStatus: customerResponse.status,
        detail,
      })
      return Response.json(
        { invoices: [], paymentMethod: null, hasCustomer: true, stripeError: detail ?? 'Stripe lookup failed' },
        { status: 200 },
      )
    }

    const listed = Array.isArray(invoicesPayload?.data) ? invoicesPayload.data : []
    const charges = await resolveInvoiceCharges(listed, async (path) => {
      const answer = await fetch(`https://api.stripe.com/v1/${path}`, {
        headers: invoiceHeaders,
      })
      return answer.ok ? await answer.json() : null
    })
    const invoices = listed.length
      ? listed.map((invoice: any) => ({
          id: invoice.id,
          number: invoice.number ?? null,
          status: invoice.status ?? null,
          amountDueCents: invoice.amount_due ?? 0,
          amountPaidCents: invoice.amount_paid ?? 0,
          currency: invoice.currency ?? 'usd',
          periodStart: invoice.period_start
            ? new Date(invoice.period_start * 1000).toISOString()
            : null,
          periodEnd: invoice.period_end
            ? new Date(invoice.period_end * 1000).toISOString()
            : null,
          created: invoice.created
            ? new Date(invoice.created * 1000).toISOString()
            : null,
          hostedInvoiceUrl: invoice.hosted_invoice_url ?? null,
          invoicePdf: invoice.invoice_pdf ?? null,
          ...invoiceRefundFields(charges.get(invoice.id)),
        }))
      : []
    // AGL-940, second pass. The first fix made the DESCRIPTION type-agnostic
    // (Link and the wallets have no `.card`), which was a real bug — but it
    // left the LOOKUP reading only the customer, and Test Org still showed
    // "No payment method" beside a paid invoice.
    //
    // Stripe stores the effective default in more than one place, and
    // Checkout commonly sets it on the SUBSCRIPTION while leaving
    // `customer.invoice_settings` untouched. The dashboard shows the
    // resolved value, which is why it disagreed with this endpoint. Walk the
    // same order Stripe bills in, and stop at the first hit.
    let paymentMethod = describeStripePaymentMethod(
      customerPayload?.invoice_settings?.default_payment_method,
    )
    let paymentMethodSource: 'customer' | 'subscription' | null = paymentMethod
      ? 'customer'
      : null
    if (!paymentMethod) {
      // Only when the customer has none — this is the uncommon path and does
      // not need to cost every staff page view a third round trip.
      const subscriptionsResponse = await fetch(
        `https://api.stripe.com/v1/subscriptions?customer=${encodeURIComponent(
          String(customerId),
        )}&limit=10&expand[]=data.default_payment_method`,
        { headers },
      )
      const subscriptionsPayload = await subscriptionsResponse.json()
      if (!subscriptionsResponse.ok) {
        // Soft-fail: the invoices above are the primary data and they
        // arrived. Degrading to "no payment method" is wrong but survivable;
        // throwing away a good invoice list to report it is worse.
        console.error('Stripe subscription lookup failed', {
          orgId,
          customerId,
          status: subscriptionsResponse.status,
          detail: subscriptionsPayload?.error?.message ?? null,
        })
      } else {
        const described = selectSubscriptionPaymentMethod(
          subscriptionsPayload?.data,
        )
        if (described) {
          paymentMethod = described
          paymentMethodSource = 'subscription'
        }
      }
    }
    return Response.json({
      invoices,
      paymentMethod,
      // Which record answered. Staff-visible debugging: "no payment method"
      // and "we only asked the customer record" are different claims, and
      // the first fix could not tell them apart.
      paymentMethodSource,
      hasCustomer: true,
      delinquent: customerPayload?.delinquent === true,
      // The same explanation the no-customer branch gets, for the case that
      // branch cannot see: an org that transacted live and was then opened in
      // test has BOTH ids, so the customer is not missing — this mode's is
      // simply empty while the other mode holds the history. Attached only on
      // an EMPTY list; beside real invoices it would read as though they were
      // the wrong ones.
      ...(invoices.length === 0 ? await describeStripeModeSplit(orgId) : {}),
    }, { status: 200 })
  } catch (error) {
    // An unverifiable credential is a 401, not a fault of ours
    // (AGL-1993). Null for anything else, so a real failure keeps its 500.
    const unauthenticated = invalidIdTokenResponse(error)
    if (unauthenticated) return unauthenticated
    console.error(error)
    return Response.json({ error: 'Billing lookup failed' }, { status: 500 })
  }
}

export const dynamic = 'force-dynamic'
export { handler as GET }
