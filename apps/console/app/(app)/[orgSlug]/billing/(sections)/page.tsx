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

import {
  buildBeginCheckoutParams,
  readGaClientId,
  trackEvent,
  trackEventBeforeNavigation,
} from '@aglyn/aglyn/app-utils/analytics-events'
import { readInternalTrafficOverride } from '@aglyn/aglyn/app-utils/internal-traffic'
import {
  describeOrgPlan,
  ENTERPRISE_PLAN_LABEL,
  isEnterpriseOrg,
  isLiveSubscriptionStatus,
  mergeOrgBillingOverOrg,
  ORG_BILLING_DOC_ID,
  ORG_BILLING_SUBCOLLECTION,
  parseLockdownRefusal,
  parseOnboardingPlanIntent,
  PLAN_PRICING,
  resolveOrgEntitlements,
  UNLIMITED,
  type AglynOrgBilling,
  type LockdownRefusalNotice,
  type OrgPlan,
} from '@aglyn/aglyn'
import { ICON_VARIANT_APP_SETTINGS } from '@aglyn/shared-data-enums'
import {
  AppLink,
  CardDisplay,
  Container,
  GridItems,
  useLoading,
  useConfirmationContext,
} from '@aglyn/shared-ui-jsx'
import { CardColumns } from '@aglyn/shared-ui-jsx/components/card-columns'
import type { NextPageWithLayout } from '@aglyn/shared-ui-next'
import { useSnackbar } from '@aglyn/shared-ui-snackstack'
import {
  Alert,
  Box,
  Button,
  Chip,
  CircularProgress,
  FormControlLabel,
  Link,
  Stack,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from '@mui/material'
import { useRouter, useSearchParams } from 'next/navigation'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useFirestore, useUser } from '@aglyn/tenant-feature-instance'
import { overLimitSummary as computeOverLimitSummary } from '../../../../../utils/over-limit-summary'
import { stripeOtherModeInvoiceNotice } from '../../../../../utils/stripe-mode-notice'
import BillingAddonsCardComponent, {
  ADDON_LABELS,
  TOGGLE_ADDON_KINDS,
} from '../../../../../components/billing/billing-addons-card.component'
import {
  billingPlanIntent,
  standingUpgradeProposal,
  upgradeProposalIsPriced,
} from '@aglyn/aglyn/app-utils/upgrade-proposal'
import { intentAddons } from '@aglyn/aglyn/app-utils/onboarding-deep-link'
import { buildFeeIsDue } from '@aglyn/aglyn/app-utils/build-fee'
import {
  BILLING_TERMS,
  COMMITMENT_MONTHS,
  billingTermForPlan,
  billingTermLabel,
  commitmentEndMs,
  commitmentPaymentsLeft,
  subscriptionBillingTerm,
  type BillingTerm,
} from '@aglyn/aglyn/app-utils/billing-term'
import {
  bundleAddonLabel,
  bundleAddonsParam,
  bundleDomainLine,
  describeBundle,
  fitBundleAddonsToPlan,
  type AddonKind,
  type BundleAddons,
} from '@aglyn/aglyn/app-utils/bundle-intent'
import OrgUpgradeProposalCard from '../../../../../components/org-upgrade-proposal-card.component'
import BillingPlanCardsComponent, {
  PLAN_LABELS,
} from '../../../../../components/billing/billing-plan-cards.component'
import BillingRegisterAllocationsCardComponent from '../../../../../components/billing/billing-register-allocations-card.component'
import BillingCollaboratorAllocationsCardComponent from '../../../../../components/billing/billing-collaborator-allocations-card.component'
import BillingStorageOverageCardComponent from '../../../../../components/billing/billing-storage-overage-card.component'
import BillingUsageBudgetCardComponent from '../../../../../components/billing/billing-usage-budget-card.component'
import BillingMeteredEstimateComponent from '../../../../../components/billing/billing-metered-estimate.component'
import BillingUsageHistoryComponent from '../../../../../components/billing/billing-usage-history.component'
import { RetentionFunnelDialog } from '../../../../../components/billing/retention-funnel.dialog'
import BillingUsageComponent from '../../../../../components/billing/billing-usage.component'
import BillingEmailCardComponent from '../../../../../components/billing/billing-email-card.component'
import BillingPaymentMethodsCardComponent from '../../../../../components/billing/billing-payment-methods-card.component'
import BillingAddressCardComponent from '../../../../../components/billing/billing-address-card.component'
import BillingTaxIdCardComponent from '../../../../../components/billing/billing-tax-id-card.component'
import BillingOpenInvoicesCardComponent from '../../../../../components/billing/billing-open-invoices-card.component'
import BillingPlanQuoteComponent from '../../../../../components/billing/billing-plan-quote.component'
import BillingUpgradeDialogComponent from '../../../../../components/billing/billing-upgrade.dialog'
import { useBillingProfile } from '../../../../../components/billing/use-billing-profile'
import { getBrowserStripe } from '../../../../../utils/browser-stripe'
import { finishPendingCharge } from '../../../../../utils/finish-pending-charge'
import {
  carriedAiAddonSentence,
  prorationQuote,
  switchCodeSentence,
} from '../../../../../utils/proration-quote'
import {
  commitmentStatement,
  purchaseConfirmQuote,
} from '../../../../../utils/purchase-confirm-quote'
import { subscriptionPeriodNotice } from '../../../../../utils/subscription-period-notice'
import {
  PAYMENT_METHOD_UPDATE_FLOW,
  UPDATE_PAYMENT_METHOD_ANCHOR,
} from '../../../../../utils/update-payment-method-link'
import {
  clearSubscribeCheckoutPending,
  markSubscribeCheckoutPending,
  reportPlatformAdConversion,
  subscribeCheckoutPending,
} from '@aglyn/aglyn/app-utils/platform-ad-conversions'
import { platformAdvertisingAllowed } from '@aglyn/aglyn/app-utils/platform-visitor-consent'
import { authorizedFetch } from '@aglyn/shared-util-http/authorized-token'
import LockdownNotice from '../../../../../components/lockdown-notice.component'
import PluginWidgetSlot, {
  useSlotWidgets,
} from '../../../../../components/plugin-widget-slot.component'
import { useReleaseFlag } from '../../../../../hooks/use-release-flags'
import { docsHelp } from '../../../../../constants/docs-links'
import AuthenticatedLayout from '../../../../../components/layouts/authenticated.layout'
import DashboardLayout from '../../../../../components/layouts/dashboard.layout'
import MainLayout from '../../../../../components/layouts/main.layout'
import { buildRoute, Route } from '../../../../../constants/route-links'
import { useOrgSlug } from '../../../../../hooks/use-org-scope'
import { CONTENT_MAX_WIDTH } from '../../../../../constants/shared'
import { useOrgHosts } from '../../../../../hooks/use-org-hosts'
import useCurrentOrg from '../../../../../hooks/use-current-org'
import SiteCareBillingCard from '../../../../../components/site-care/site-care-billing-card.component'
import SiteCareProjectsBillingCard from '../../../../../components/site-care/site-care-projects-billing-card.component'
import { hasSiteCare } from '@aglyn/aglyn/app-utils/plan-entitlements'
import useConfirmedDoc from '@aglyn/tenant-feature-instance/hooks/use-confirmed-doc'
import useOrgPermissions from '../../../../../hooks/use-org-permissions'


const BillingContent: NextPageWithLayout<Record<string, never>> = () => {
  const orgSlug = useOrgSlug()
  const { data: user } = useUser()
  const firestore = useFirestore()
  const { org: orgDoc, orgId, ready: orgReady } = useCurrentOrg()
  // `stripeCustomerId` and `subscription` moved to `orgs/{orgId}/billing/stripe`
  // behind `canManageOrg()` (AGL-1028). This page is billing.manage-gated, so
  // its reader can see that doc; merging it over the org doc keeps every
  // `org.subscription…` reference below working unchanged, and the org doc
  // still supplies `plan`, `entitlements` and `seatAddons`.
  const { data: orgBilling, ready: orgBillingReady } =
    useConfirmedDoc<Partial<AglynOrgBilling>>(
      firestore,
      orgId
        ? ['orgs', orgId, ORG_BILLING_SUBCOLLECTION, ORG_BILLING_DOC_ID]
        : null,
    )
  // NOT a plain spread (AGL-1991). `useConfirmedDoc` stamps the document id
  // into its payload, so `orgBilling.$id` is the literal `'stripe'`; spreading
  // it second made the merged `org.$id` `'stripe'` and every child deriving an
  // org id from this object read `orgs/stripe/…` — denied, which is what left
  // the metered estimate card stuck on "Calculating…" on every org.
  const org = useMemo(
    () => mergeOrgBillingOverOrg(orgDoc as Record<string, unknown>, orgBilling),
    [orgDoc, orgBilling],
  )
  // Whether Site Care is in force (AGL-3959), for its card below the add-ons.
  const siteCareOn = hasSiteCare(org as never)
  const {
    permissions,
    can,
    loaded: permissionsLoaded,
    errored: permissionsErrored,
  } = useOrgPermissions()
  const { enqueueSnackbar } = useSnackbar()
  const { queueLoading } = useLoading()
  const { confirm } = useConfirmationContext()
  // ONE read of the org's Stripe billing identity, shared by the four native
  // settings cards below. Held here rather than fetched per card so
  // a save in any of them refreshes all four — and so the four never render
  // four different copies of the same customer.
  //
  // Gated on the same permission the page itself is gated on, and on that
  // permission having actually LOADED: `useOrgPermissions` fails open while in
  // flight, so firing the read on an unloaded `can()` would send a billing
  // request for every visitor before we know whether they may make one.
  const billingProfile = useBillingProfile(
    orgId,
    permissionsLoaded && can('billing.view'),
  )

  /**
   * What this workspace still has to hand over, or null when it has
   * everything.
   *
   * ⚠️ NOT a reason Upgrade is disabled — it isn't. Subscribing does need a
   * stored payment method and a stored billing address, and
   * `/api/billing/checkout` refuses without either; what changed is who
   * collects them. Upgrade opens a flow that asks for exactly the missing
   * pieces, in the order tax requires, so this sentence tells a customer what
   * the next screen holds instead of sending them off to two cards on another
   * one.
   *
   * Deliberately null while the profile is still loading or could not be read:
   * an unknown is not a promise. Announcing steps off a fetch that has not
   * landed would tell a fully set-up workspace it is about to be asked for
   * details it already gave us.
   */
  const missingBillingPieces = useMemo(() => {
    if (billingProfile.loadState !== 'loaded') return null
    const profile = billingProfile.state
    if (!profile) return null
    return {
      card: (profile.paymentMethods ?? []).length === 0,
      address: !profile.customer?.address?.country,
    }
  }, [billingProfile.loadState, billingProfile.state])

  const subscribeCollectsNotice = useMemo(() => {
    if (!missingBillingPieces) return null
    const { card, address } = missingBillingPieces
    if (card && address) {
      return 'We’ll ask for a payment method and a billing address as you go.'
    }
    if (card) return 'We’ll ask for a payment method as you go.'
    if (address) {
      return 'We’ll ask for a billing address as you go — sales tax is ' +
        'calculated from it.'
    }
    return null
  }, [missingBillingPieces])
  // Annual billing (AGL-269): checkout maps to the *_YEARLY price ids.
  //
  // Annual is the offer, so the toggle opens on it. This is the floor and not
  // the answer: the effect below hands the toggle to a deep link's stated
  // interval first and to the live subscription's interval next, so the only
  // org this decides for is one with no subscription of its own — someone
  // choosing a plan for the first time, who is exactly who the default is for.
  // A monthly org still opens monthly and an annual org still opens annual.
  const [interval, setInterval] = useState<BillingTerm>('year')
  // Non-null while an in-page checkout is open (AGL-1132). Null is both the
  // closed state and the state on every deploy where the route chose the
  // redirect instead, so nothing here has to know which mode is live.
  // A checkout feature lockdown, held as the PARSED notice rather than a
  // flattened string (AGL-1558). This page is the one surface where the toast
  // was the wrong shape: the customer reading it is mid-upgrade and wondering
  // whether they were charged, and the two fields a snackbar cannot carry —
  // the support address and the expected-back line — are exactly the two that
  // answer that. Rendered inline above the plan cards, so it is still there
  // when they look back at the button they just pressed.
  const [checkoutLockdown, setCheckoutLockdown] =
    useState<LockdownRefusalNotice | null>(null)
  /**
   * The plan an upgrade is collecting billing details for, or null.
   *
   * Only ever set for a workspace that is actually missing something — one
   * that has a card and an address never sees this dialog and buys in the
   * clicks it always took.
   */
  const [collectingForPlan, setCollectingForPlan] = useState<OrgPlan | null>(
    null,
  )
  /**
   * The promotion code Stripe RESOLVED against the quote, or '' for none.
   *
   * Held here rather than inside the quote card because the card prices and
   * this page buys. Owned by the card, the code reached the preview and
   * nothing else: the quote re-priced, the card said the total already
   * included it, and `startSubscribe` POSTed a body with no `promotionCode` in
   * it — so the customer read a discounted total and was charged the list
   * price. The server has always accepted the field on the subscribe path;
   * this is the state that lets a caller send it.
   *
   * It holds what the SERVER applied, never what was typed, so a code Stripe
   * declined cannot be carried into a purchase as though it had worked.
   */
  const [appliedPromotionCode, setAppliedPromotionCode] = useState('')
  const subscriptionStatus = org?.subscription?.status
  // One list, in `org-billing-doc.ts` (AGL-1715). This decides whether Upgrade
  // opens a Checkout or a proration preview, and `/api/billing/checkout`
  // decides whether to allow the session — if the two ever disagree in that
  // direction the page sends a subscribed org to checkout and the route lets
  // it through, which is the duplicate subscription AGL-1697 closed.
  const subscriptionActive = isLiveSubscriptionStatus(subscriptionStatus)
  // The plan staff proposed (AGL-3466), while no subscription is live — or a
  // change proposed to a workspace that already subscribes (AGL-4160), until
  // the subscription is on it; `standingUpgradeProposal` decides which. Held
  // on both reads for the reason `planWithoutSubscription` gives below: before
  // the billing doc lands every paying org looks unsubscribed.
  const upgradeProposal =
    orgReady && orgBillingReady ? standingUpgradeProposal(org) : null
  // The plan the visitor picked on the marketing site, if they arrived by a
  // pricing CTA (AGL-1117), else the bundle staff proposed (AGL-4154), so an
  // owner who opens Billing from the menu meets the proposed plan, cadence,
  // add-ons and code just as the proposal's link would show them. It
  // preselects the toggle and emphasizes the matching card, and nothing here
  // submits on its own.
  const searchParams = useSearchParams()
  // `standingUpgradeProposal` builds a fresh object on every render, so the
  // intent is keyed by the proposal as stored.
  const upgradeProposalKey = upgradeProposal ? JSON.stringify(upgradeProposal) : ''
  const planIntent = useMemo(
    () =>
      // A proposal staff changed after its email went out is priced over
      // that email's link (AGL-4278); a staff bundle link still wins.
      billingPlanIntent(parseOnboardingPlanIntent(searchParams), upgradeProposal, {
        staffBundleLink: Boolean(searchParams?.get('bundle')?.trim()),
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [searchParams, upgradeProposalKey],
  )
  /**
   * The add-ons the purchase carries (AGL-3955): preselected from the link
   * (`addons=`, `ai=1`) or the proposal it came from, changed by the quote's
   * switches, fitted to whichever plan is bought. Held here, beside the code,
   * because the quote prices and this page buys.
   */
  const [bundleAddons, setBundleAddons] = useState<BundleAddons>({})
  const intentAddonsKey = bundleAddonsParam(intentAddons(planIntent))
  useEffect(() => {
    setBundleAddons(intentAddons(planIntent))
    // Keyed by the add-ons as written: `planIntent` is a fresh object each
    // time the search params are re-read.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [intentAddonsKey])
  // The add-ons the link named (AGL-4026): the quote offers these and no
  // others, so a link for Site Care alone does not put the Event Calendar in
  // front of the owner too.
  const linkAddonKinds = useMemo(
    () =>
      (Object.keys(intentAddons(planIntent)) as AddonKind[]).filter(
        (kind) => (intentAddons(planIntent)[kind] ?? 0) > 0,
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [intentAddonsKey],
  )
  // `parseOnboardingPlanIntent` defaults a missing interval to 'month', which is
  // the safe reading for checkout but the wrong one for the toggle: some CTAs
  // carry a plan and deliberately no interval (the /pricing scale strip quotes
  // monthly and annual side by side, so it commits to neither). Honoring that
  // default would silently flip an annual org to monthly on arrival, so only an
  // interval the URL actually stated is allowed to move the toggle.
  //
  // ASK THE PARSER, do not re-derive it (AGL-1864). This was
  // `Boolean(searchParams?.get('interval'))`, which reads "the param was
  // present" where the intent means "the param said something we understood".
  // `OnboardingPlanIntent.intervalStated` is the model's own answer and its
  // docblock names this page as the reader that honours it — the two disagree
  // on exactly the links that are broken:
  //
  //   - `?interval=yearly` / `?interval=monthly` / `?interval=decade` — junk
  //     the parser refuses (only `month`, `year`, `annual` are known). It
  //     falls back to the safe 'month' AND flags `intervalStated: false` so a
  //     reader can tell that apart from a real statement. The old expression
  //     saw a non-empty string, called it stated, and pushed the toggle to
  //     monthly — so an ANNUAL org following a mis-serialized link had every
  //     card re-quoted at the monthly price and, because `interval` is what
  //     `handleUpgrade` posts, an Upgrade from that page would have moved them
  //     off the annual billing they were already on.
  //   - `?plan=enterprise&interval=year` — a custom-priced plan, for which the
  //     parser returns `interval: 'month', intervalStated: false` because
  //     Enterprise is quoted rather than bought. The old expression flipped an
  //     annual org to monthly off a link that said the word "year".
  //
  // The console half of AGL-1989: whichever interval the visitor was quoted,
  // the console must not be the hop that loses it. No price moved here — this
  // only decides which of the two already-published prices is on screen.
  const intervalStated = planIntent?.intervalStated === true

  /**
   * The plan the quote prices.
   *
   * The one the visitor arrived intending, or the one staff proposed, which
   * is also the one the grid emphasizes — so the total on screen belongs to
   * the card they are looking at. Null when nothing is being considered, and
   * the quote renders nothing
   * rather than pricing a plan nobody asked about: the preview is a Stripe
   * call, and making it on every billing page view would be a read nobody
   * requested.
   */
  const quotedPlan = planIntent?.plan ?? null

  /**
   * What the link asked for that cannot be bought here, in one line
   * (AGL-3955): add-on names nobody sells, and add-ons the quoted plan does
   * not carry. Left off, never an error page.
   */
  const bundleLinkNotice = useMemo(() => {
    if (!planIntent || planIntent.contactSales) return null
    const notSold = fitBundleAddonsToPlan(intentAddons(planIntent), planIntent.plan).notSold.map(
      (kind) => bundleAddonLabel(kind),
    )
    const unknown = planIntent.droppedAddons ?? []
    const left = [...notSold, ...unknown.map((token) => `“${token}”`)]
    if (!left.length) return null
    return (
      `Not available on the ${PLAN_LABELS[planIntent.plan] ?? planIntent.plan} plan, ` +
      `so left off: ${left.join(', ')}.`
    )
  }, [planIntent])

  /**
   * The domain a staff-minted bundle link carries (AGL-3955), read from the
   * link's record by its id — never from the URL — with whether this
   * deployment sells domains at all. Bought after subscribing, on the site's
   * Custom Domain page.
   */
  const bundleLinkId = searchParams?.get('bundle')?.trim() || null
  // The proposal's build fee, for the quote card's total before a quote
  // lands. A bundle link may carry its own fee, which only the server reads,
  // so none is assumed on a link.
  const proposedFee = upgradeProposal?.buildFee
  const proposalBuildFee =
    !bundleLinkId && buildFeeIsDue(proposedFee)
      ? { amountCents: proposedFee.amountCents, label: proposedFee.label }
      : null
  const [bundleDomain, setBundleDomain] = useState<{
    available: boolean
    domain: {
      name: string
      firstYearCents: number
      renewalCents: number
      host: string
    }
  } | null>(null)
  const router = useRouter()
  const canViewBilling = permissionsLoaded && can('billing.view')
  useEffect(() => {
    if (!bundleLinkId || !user || !orgId || !canViewBilling) return
    let cancelled = false
    void authorizedFetch(
      user,
      `/api/billing/bundle-link?orgId=${encodeURIComponent(orgId)}&id=${encodeURIComponent(bundleLinkId)}`,
      { method: 'GET' },
    )
      .then((response) => (response.ok ? response.json() : null))
      .then((payload) => {
        if (cancelled || !payload?.domain?.name) return
        setBundleDomain({ available: payload.available === true, domain: payload.domain })
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [bundleLinkId, user, orgId, canViewBilling])
  /** The quote's total, for the Pay button: the figure the owner is looking at. */
  const [quotedTotal, setQuotedTotal] = useState<{ totalCents: number; currency: string } | null>(
    null,
  )
  const onQuoted = useCallback(
    (preview: { totalCents: number; currency: string } | null) => setQuotedTotal(preview),
    [],
  )
  // The toggle starts on the live subscription's interval (AGL-532) so
  // annual orgs see their real prices and switches keep their interval.
  //
  // An incoming deep link outranks it: someone who clicked the annual price
  // on /pricing must see that price here, even on a month-to-month org —
  // otherwise the number they were sold changes between the two pages.
  //
  // Only a LIVE subscription hands over its interval. An ended one still
  // carries the `interval` it was billed on, and inheriting that put a
  // workspace whose subscription lapsed back on monthly — the very reader the
  // annual default is for, since re-subscribing is choosing a plan again
  // rather than continuing one. `past_due` IS live (AGL-1715), so a customer
  // mid-dunning keeps the interval they are being dunned for.
  const subscriptionInterval = (org?.subscription as any)?.interval
  const subscriptionIntervalIsLive = isLiveSubscriptionStatus(
    org?.subscription?.status,
  )
  const subscriptionTerm = subscriptionBillingTerm(org?.subscription)
  // Yearly plans paid monthly (AGL-4286), release-gated: the option is
  // offered where the flag is on, and always shown to a workspace already
  // on it so its own term is never missing from its own page.
  const yearlyPaidMonthly = useReleaseFlag('release_yearly_paid_monthly')
  const offersYearMonthly =
    yearlyPaidMonthly.visible ||
    (subscriptionIntervalIsLive && subscriptionTerm === 'yearMonthly')
  useEffect(() => {
    if (planIntent && intervalStated) return void setInterval(planIntent.interval)
    if (!subscriptionIntervalIsLive) return
    if (subscriptionInterval === 'year' || subscriptionInterval === 'month') {
      // The TERM (AGL-4286): a yearly plan paid monthly mirrors `interval:
      // 'month'`, and opening it on plain monthly would offer its own plan
      // back to it at the higher price.
      setInterval(subscriptionTerm)
    }
  }, [planIntent, intervalStated, subscriptionInterval, subscriptionTerm, subscriptionIntervalIsLive])
  // Self-serve add-on purchases (AGL-529), release-gated.
  const addonStore = useReleaseFlag('release_addon_store')

  // Workspace-scoped (AGL-236): meters cover the selected org's sites.
  const { hosts } = useOrgHosts(firestore, user?.uid, orgId)
  // The plan the workspace GETS, not the one stored (AGL-3034). A staff comp
  // grants a plan no subscription pays for, and a dead subscription's stored
  // plan grants nothing — so naming the stored one called a lapsed workspace
  // Pro above Free limits, and a comped one Free above Pro's. Every card
  // below names this plan; the entitlements beside it already resolved it.
  const planState = describeOrgPlan(org)
  const plan = planState.effectivePlan
  // The plugin cards among the plan and add-on cards (AGL-2940); no item
  // at all when nothing survives the slot's gates.
  const { widgets: overviewWidgets } = useSlotWidgets(['orgBillingOverview'])
  // Enterprise is a real plan (AGL-1118); orgs provisioned before that still
  // read as Enterprise off a base plan + custom price / comped marker
  // (AGL-1110). Either way it bills the negotiated amount, not a list price.
  const enterprise = isEnterpriseOrg(org)
  const customMonthlyUsd = org?.subscription?.customMonthlyUsd ?? 0
  // Effective entitlements (plan defaults + per-org overrides), so the summary
  // pills match the Usage meters beside them instead of showing base-plan
  // numbers (AGL-1110 polish).
  const resolved = resolveOrgEntitlements(org)
  const fmtLimit = (n: number) =>
    n === UNLIMITED ? 'Unlimited' : n.toLocaleString()
  /**
   * A PAID PLAN WITH NOTHING BEHIND IT — the state the grid had no word for.
   *
   * A staff override (`/api/admin/org-override` writes `plan` directly), a
   * comped workspace, or a seeded one all look like this: `plan` says Starter
   * and there is no live subscription. Every self-serve route DOWN from such a
   * plan is refused server-side — `plan` is Admin-SDK-only in the Firestore
   * rules for every client including staff (AGL-1795), and
   * `/api/billing/subscription` answers 409 `No billing account yet`, 409 `No
   * active subscription`, or 400 `cancel_required` depending on which wall the
   * request reaches first — so the card cannot offer one. What it can do is
   * say so, which it could not while this state had no name.
   *
   * ⚠️ HELD ON THE SUBSCRIPTION READ, NOT JUST THE ORG READ. `subscription`
   * lives in `orgs/{orgId}/billing/stripe` (AGL-1028) and is merged over the
   * org doc a few lines above; the page holds its render on `orgReady`, which
   * says nothing about THAT document. Before it lands `org.subscription` is
   * undefined and every paying org on the platform looks staff-set — the
   * `loading_default_answers_a_question` shape, on a claim about the customer's
   * own billing. `useConfirmedDoc` reports `ready` for a document that does not
   * exist as readily as for one that does, which is exactly the case here: a
   * genuinely staff-set org has no billing doc at all.
   *
   * ⚠️ `past_due` IS live (`isLiveSubscriptionStatus`, AGL-1715), so a dunning
   * org is never this and keeps the cancel funnel. This must not become a
   * route around an unpaid balance.
   */
  const planWithoutSubscription =
    orgReady && orgBillingReady && plan !== 'free' && !subscriptionActive
  const showUpgradeProposal =
    !!upgradeProposal && permissionsLoaded && can('billing.manage')
  // A subscriber already on the quoted plan and cadence has no change to price.
  const showQuote =
    !!quotedPlan &&
    !(subscriptionActive && quotedPlan === org?.plan && interval === subscriptionTerm)
  /**
   * Report a subscribe conversion whose checkout completed in a tab that is
   * gone (AGL-1152).
   *
   * Stripe's `onComplete` is the only moment in the page that knows a
   * subscription was paid for, and a visitor can close the confirmation on it.
   * The conversion cannot move to the webhook — an Ads website conversion is
   * matched to the ad click through the GCLID the tag holds, which no server
   * has — so the repair is here: the checkout marked itself pending when it
   * opened, and a live subscription on a later visit is the proof it went
   * through.
   *
   * ⚠️ Narrow ON PURPOSE. It fires only for an org that opened checkout IN
   * THIS BROWSER and has since become subscribed. Reporting for any active
   * subscription would attribute a long-standing customer's ordinary visit to
   * whatever ad they happened to click last week.
   *
   * `transaction_id` is the org, so this and `onComplete` both firing counts
   * once — which is what makes a belt-and-braces repair safe at all.
   */
  useEffect(() => {
    if (!orgId || !subscriptionActive) return
    if (!subscribeCheckoutPending(orgId)) return
    reportPlatformAdConversion('subscribe', platformAdvertisingAllowed(), {
      transactionId: orgId,
      // Enhanced conversions (AGL-2683): the signed-in buyer's address, hashed
      // by the tag in the browser, so the subscription can be matched to the
      // click after the cookie is gone.
      userData: { email: user?.email },
    })
    clearSubscribeCheckoutPending()
  }, [orgId, subscriptionActive, user?.email])

  const cancelAtPeriodEnd =
    (org?.subscription as any)?.cancelAtPeriodEnd === true
  // The term a yearly plan paid monthly is inside (AGL-4286), for the
  // cancel funnel: null on every other term and once the term's last
  // payment is made, when a cancel is an ordinary period-end cancel.
  const commitmentStartedAt = (org?.subscription as any)?.commitment?.startedAt
  const funnelCommitment = useMemo(() => {
    if (!subscriptionActive || subscriptionTerm !== 'yearMonthly') return null
    const started = new Date(commitmentStartedAt ?? NaN).getTime()
    if (!Number.isFinite(started)) return null
    const paymentsLeft = commitmentPaymentsLeft(started, Date.now())
    if (paymentsLeft <= 0) return null
    return { endsAt: new Date(commitmentEndMs(started, Date.now())), paymentsLeft }
  }, [subscriptionActive, subscriptionTerm, commitmentStartedAt])
  /**
   * The one sentence the plan card says about the billing period.
   *
   * Derived rather than composed on the card: the old version rendered a
   * "cancels at period end" chip and a hardcoded "Renews {date}" line
   * independently, so a cancelling subscription claimed both at once.
   */
  const periodNotice = useMemo(
    () =>
      subscriptionPeriodNotice({
        status: (org?.subscription as any)?.status,
        cancelAtPeriodEnd: (org?.subscription as any)?.cancelAtPeriodEnd,
        currentPeriodEnd: (org?.subscription as any)?.currentPeriodEnd,
        // A yearly plan paid monthly ends, and renews, at its term end.
        cancelAt: (org?.subscription as any)?.cancelAt,
        billingTerm: (org?.subscription as any)?.billingTerm,
        commitment: (org?.subscription as any)?.commitment,
      }),
    [org?.subscription],
  )
  /**
   * A downgrade waiting for the period end (AGL-1862). The type's doc comment
   * has always claimed this is "the mirror the billing page renders" — it was
   * written by the server and read by nothing, so an org that scheduled a
   * downgrade saw a plan card identical to one that had not. Rendered below,
   * with the undo beside it.
   */
  const pendingDowngrade = (org?.subscription as any)?.pendingDowngrade ?? null
  // The yearly plan paid monthly as a way to stay (AGL-4286), for the cancel
  // funnel. Never pushed: it is one step of the funnel and one choice on the
  // plan grid. A workspace that paid its year up front starts the monthly
  // payments when that year ends (`startsOn`); one paying month to month
  // starts now. Nothing is offered with a change already scheduled.
  const currentPeriodEndRaw = (org?.subscription as any)?.currentPeriodEnd
  const funnelPayMonthly = useMemo(() => {
    const plan = org?.plan as OrgPlan | undefined
    if (!subscriptionActive || !offersYearMonthly || !plan || pendingDowngrade?.plan) return null
    if (subscriptionTerm !== 'year' && subscriptionTerm !== 'month') return null
    if (billingTermForPlan(plan, 'yearMonthly') !== 'yearMonthly') return null
    const monthlyUsd = PLAN_PRICING[plan]?.basePriceAnnualMonthlyUsd
    if (!monthlyUsd) return null
    const planLabel = PLAN_LABELS[plan] ?? plan
    if (subscriptionTerm === 'month') {
      return { planLabel, monthlyUsd, startsOn: null, statement: commitmentStatement({ planLabel }) }
    }
    const periodEnd = new Date(
      typeof currentPeriodEndRaw?.toDate === 'function'
        ? currentPeriodEndRaw.toDate()
        : (currentPeriodEndRaw ?? NaN),
    )
    if (!Number.isFinite(periodEnd.getTime())) return null
    return {
      planLabel,
      monthlyUsd,
      startsOn: periodEnd,
      statement: commitmentStatement({ planLabel, startsAt: periodEnd }),
    }
  }, [
    org?.plan,
    subscriptionActive,
    offersYearMonthly,
    pendingDowngrade?.plan,
    subscriptionTerm,
    currentPeriodEndRaw,
  ])
  // The retention funnel owns the leave path now (AGL-1863).
  const [funnelOpen, setFunnelOpen] = useState(false)
  const [funnelImpact, setFunnelImpact] = useState<string[]>([])

  const subscriptionRequest = useCallback(
    async (body: Record<string, unknown>) => {
      const response = await authorizedFetch(
        user,
        '/api/billing/subscription',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ orgId, ...body }),
        },
      )
      const payload = await response.json().catch(() => ({}))
      if (response.status === 501) {
        enqueueSnackbar('Billing is not configured yet — Stripe keys are pending.', {
          variant: 'info',
          persist: false,
        })
        return null
      }
      if (!response.ok) {
        enqueueSnackbar(payload?.error ?? 'Billing request failed', {
          variant: 'warning',
          persist: false,
        })
        return null
      }
      return payload
    },
    [user, orgId, enqueueSnackbar],
  )

  // Choosing Monthly while on a yearly plan paid monthly is a request to
  // LEAVE the commitment, and the server wants that said outright (AGL-4286):
  // a bare `interval: 'month'` there means "keep the plan's own cadence".
  const leavingCommitment = useCallback(
    (term: BillingTerm) =>
      term === 'month' && subscriptionTerm === 'yearMonthly'
        ? { leaveCommitment: true }
        : {},
    [subscriptionTerm],
  )

  // Pre-downgrade check (AGL-483): resources that would exceed the target
  // plan. Downgrades never delete anything, but the user should know what
  // they'll be over before confirming.
  //
  // The computation moved to `utils/over-limit-summary` (AGL-2154) so the
  // retention funnel's downsell and the org-deletion downsell can state the
  // same thing. It already took the target plan as a parameter — the funnel
  // simply never called it. `siteCount` is passed explicitly here because this
  // page already has the host list loaded; the shared helper counts it itself
  // for callers that do not.
  const overLimitSummary = useCallback(
    (targetPlan: OrgPlan): Promise<string[]> =>
      computeOverLimitSummary({
        firestore,
        user: user as never,
        orgId,
        targetPlan,
        siteCount: hosts?.length ?? 0,
      }),
    [firestore, orgId, hosts, user],
  )

  // Stripe Billing Portal (AGL-275): payment methods, receipts, tax ids.
  const handleOpenPortal = useCallback(async () => {
    const dequeue = queueLoading()
    try {
      const payload = await subscriptionRequest({ action: 'portal' })
      if (payload?.url) window.location.assign(payload.url)
    } finally {
      dequeue()
    }
  }, [subscriptionRequest, queueLoading])

  /**
   * Update payment method (AGL-3442): Stripe's portal, opened straight on its
   * add-a-payment-method step and returning here once the method is saved.
   * The failed-payment email and the past-due banner both say to update the
   * payment method in Billing, and link to this button by its anchor.
   *
   * Offered once the profile read finds a Stripe customer, which is what the
   * route needs to open the flow. A workspace without one has no payment
   * method to update; it adds its first in the Settings section. Read
   * off the profile itself rather than its load state, which goes back to
   * pending on every reload and would take the button away and back.
   */
  const canUpdatePaymentMethod =
    can('billing.manage') && Boolean(billingProfile.state?.customer)
  const handleUpdatePaymentMethod = useCallback(async () => {
    const dequeue = queueLoading()
    try {
      const payload = await subscriptionRequest({
        action: 'portal',
        flow: PAYMENT_METHOD_UPDATE_FLOW,
      })
      if (payload?.url) window.location.assign(payload.url)
    } finally {
      dequeue()
    }
  }, [subscriptionRequest, queueLoading])
  // A link that names the button arrives as `#update-payment-method`. The
  // button renders only after the profile read, so the browser's own jump to
  // the fragment has already happened against a page without it; it is
  // brought into view, and focused, once it exists.
  useEffect(() => {
    if (!canUpdatePaymentMethod || typeof window === 'undefined') return
    if (window.location.hash !== `#${UPDATE_PAYMENT_METHOD_ANCHOR}`) return
    const button = document.getElementById(UPDATE_PAYMENT_METHOD_ANCHOR)
    button?.scrollIntoView?.({ block: 'center' })
    button?.focus({ preventScroll: true })
  }, [canUpdatePaymentMethod])

  /**
   * Cancel/resume (AGL-269), asymmetric by design (AGL-1859).
   *
   * Canceling opens the retention funnel — survey, downsell, winback, and
   * only then the cancel (AGL-1863). RESUMING stays one click: friction
   * belongs on the way out, never on the way back in.
   *
   * The over-limit impact (AGL-483) is computed here, before the funnel
   * opens, and handed to its final step. The single pre-funnel confirm used
   * to carry that warning, and moving the decision without moving the
   * warning would have dropped it silently.
   */
  const openCancelFunnel = useCallback(async () => {
    setFunnelImpact(await overLimitSummary('free'))
    setFunnelOpen(true)
  }, [overLimitSummary])

  const handleCancelToggle = useCallback(async () => {
    if (!cancelAtPeriodEnd) {
      await openCancelFunnel()
      return
    }
    const dequeue = queueLoading()
    try {
      const payload = await subscriptionRequest({ action: 'resume' })
      if (payload) {
        enqueueSnackbar('Subscription resumed', {
          variant: 'success',
          persist: false,
        })
      }
    } finally {
      dequeue()
    }
  }, [
    cancelAtPeriodEnd,
    openCancelFunnel,
    subscriptionRequest,
    queueLoading,
    enqueueSnackbar,
  ])

  /**
   * The funnel ran to the end. The `funnelId` rides along so the cancel is
   * recorded against the survey that was actually answered instead of as a
   * skip.
   */
  const handleFunnelLeave = useCallback(
    async (funnelId: string | null) => {
      const dequeue = queueLoading()
      try {
        const payload = await subscriptionRequest({
          action: 'cancel',
          ...(funnelId ? { funnelId } : {}),
        })
        if (payload) {
          enqueueSnackbar(
            // `endsAt` is when the plan actually stops: the end of the
            // 12-month term for a yearly plan paid monthly (AGL-4286).
            `Subscription cancels ${
              (payload.endsAt ?? payload.currentPeriodEnd)
                ? new Date(payload.endsAt ?? payload.currentPeriodEnd).toLocaleDateString()
                : 'at period end'
            }${
              payload.cancelAt && payload.cancelAt !== payload.currentPeriodEnd
                ? '. It stays on and is billed monthly until then'
                : ''
            }`,
            { variant: 'success', persist: false },
          )
        }
      } finally {
        dequeue()
      }
    },
    [subscriptionRequest, queueLoading, enqueueSnackbar],
  )

  /**
   * The downsell was accepted — a plan switch DOWN, so the server schedules
   * it for the period end (AGL-1862) rather than re-pricing today. Said in
   * those words, because "switched to Starter" would be a lie about a plan
   * that does not change for another three weeks.
   */
  const handleFunnelDownsell = useCallback(
    async (targetPlan: OrgPlan) => {
      // The term this plan is sold on (AGL-4286): the yearly rate paid
      // monthly is Starter and Pro only, and any other plan is bought yearly.
      const term = billingTermForPlan(targetPlan, interval)
      const dequeue = queueLoading()
      try {
        const switched = await subscriptionRequest({
          action: 'switch',
          plan: targetPlan,
          interval: term,
        })
        if (!switched) return false
        enqueueSnackbar(
          switched.scheduled && switched.effectiveAt
            ? `Moving to ${targetPlan} on ${new Date(
                switched.effectiveAt,
              ).toLocaleDateString()} — you keep your current plan until then.`
            : `Plan switched to ${targetPlan}`,
          { variant: 'success', persist: false },
        )
        return true
      } finally {
        dequeue()
      }
    },
    [subscriptionRequest, interval, queueLoading, enqueueSnackbar],
  )

  /**
   * The funnel's "pay monthly" offer, taken (AGL-4286). The customer ticked
   * the commitment statement on that step, so this is the switch itself. From
   * a year paid up front the server schedules it for the period end and
   * charges nothing today; from month to month it applies now.
   */
  const handleFunnelPayMonthly = useCallback(async () => {
    const plan = org?.plan as OrgPlan | undefined
    if (!plan) return false
    const dequeue = queueLoading()
    try {
      const switched = await subscriptionRequest({
        action: 'switch',
        plan,
        interval: 'yearMonthly',
        commitmentAccepted: true,
      })
      if (!switched) return false
      enqueueSnackbar(
        switched.scheduled && switched.effectiveAt
          ? `Monthly payments start on ${new Date(
              switched.effectiveAt,
            ).toLocaleDateString()}. Nothing changes until then.`
          : 'You now pay the yearly price monthly.',
        { variant: 'success', persist: false },
      )
      return true
    } finally {
      dequeue()
    }
  }, [org?.plan, subscriptionRequest, queueLoading, enqueueSnackbar])

  /**
   * "Keep my plan" — the undo for a pending downgrade. Switching to the plan
   * you are already on releases the schedule server-side (AGL-1862); without
   * a visible control for it, the only way back was to notice the chip and
   * guess.
   */
  /**
   * Release a scheduled downgrade by restating the plan the org is ALREADY on.
   *
   * ⚠️ The interval is the SUBSCRIPTION's, never the page's toggle.
   *
   * It used to send `interval` — the monthly/annual switch above the grid,
   * which exists so a customer can compare prices. Flipping it to look at
   * annual and then pressing this button fell through to the instant switch
   * and re-priced the plan, the add-ons and the metered item onto the other
   * interval with prorations, while the snackbar said the plan was staying
   * put. A month→year flip is a year's charge from the one control whose
   * entire job is to change nothing.
   *
   * When the mirrored interval is unknown the field is omitted rather than
   * guessed, so the server keeps whatever the subscription already has:
   * defaulting to either value here would be the same bug with better odds.
   */
  const handleKeepCurrentPlan = useCallback(async () => {
    if (!org?.plan) return
    // The TERM, not Stripe's interval (AGL-4286): a yearly plan paid monthly
    // mirrors `interval: 'month'`, and sending that would ask to leave its
    // commitment for plain monthly.
    const liveInterval = (org?.subscription as any)?.interval
      ? subscriptionTerm
      : undefined
    const dequeue = queueLoading()
    try {
      const payload = await subscriptionRequest({
        action: 'switch',
        plan: org.plan,
        ...(liveInterval ? { interval: liveInterval } : {}),
      })
      if (payload) {
        enqueueSnackbar('Your current plan is staying put.', {
          variant: 'success',
          persist: false,
        })
      }
    } finally {
      dequeue()
    }
  }, [
    org?.plan,
    org?.subscription,
    subscriptionRequest,
    queueLoading,
    enqueueSnackbar,
  ])

  /**
   * One idempotency key per (org, plan, interval) checkout attempt
   * (AGL-1697), marketplace-style: a double-click or a re-submit after a lost
   * response presents the SAME key, so the server replays the one session
   * instead of opening a second subscription checkout. A different plan or
   * interval is a different attempt and gets its own entry; a completed
   * checkout navigates away, so the map's lifetime is the attempt's.
   */
  const checkoutAttempts = useRef(new Map<string, string>())

  /**
   * Price the purchase on the SERVER, immediately before offering to make it.
   *
   * The confirm below has to name the amount that is about to leave the card,
   * and the only trustworthy source of that number is the same
   * `/api/billing/checkout` preview that prices the plan card: Stripe's own
   * invoice preview, with the promotion code resolved and applied and
   * `automatic_tax` computed against the stored address. A total assembled
   * here out of `PLAN_PRICING` would be a figure of ours shown in the one
   * dialog where it must be Stripe's.
   *
   * Re-priced rather than read off the quote card, which is only mounted when
   * the visitor arrived with `?plan=` and quotes whatever plan THAT named.
   * Most purchases are made from the plan grid with no quote card on screen at
   * all, and a confirm that could only speak when the card happened to be
   * showing would be no confirm at all on the common path.
   *
   * The preview costs no idempotency key — the route answers it above the
   * claim, deliberately, so comparing plans cannot burn the key that pays for
   * one — so this cannot consume the attempt it is about to confirm.
   *
   * Returns null when there is no honest total to show, having already said
   * why. Nothing is charged on that path: no quote, no confirm, no purchase.
   */
  const priceSubscribe = useCallback(
    async (targetPlan: OrgPlan, promotionCode: string) => {
      // The term this plan is sold on (AGL-4286): the yearly rate paid
      // monthly is Starter and Pro only, and any other plan is bought yearly.
      const term = billingTermForPlan(targetPlan, interval)
      try {
        const response = await authorizedFetch(user, '/api/billing/checkout', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'preview',
            orgId,
            plan: targetPlan,
            interval: term,
            promotionCode,
            // The add-ons the link or the quote's switches chose (AGL-2897,
            // AGL-3955), fitted to the plan being bought and quoted on the
            // same invoice so the total shown is the total charged. Aglyn AI
            // credits ride as a number of blocks (AGL-4144).
            addons: fitBundleAddonsToPlan(bundleAddons, targetPlan).addons,
            // The link the owner opened (AGL-4244): the server reads its
            // build fee from the record, never a figure from here.
            ...(bundleLinkId ? { bundleLinkId } : {}),
          }),
        })
        const payload = await response.json().catch(() => ({}))
        // The same refusals the subscribe has, answered the same way. They are
        // reachable here first because every guard that produces them —
        // the checkout lockdown, the membership and permission checks, the
        // `subscription_exists` duplicate guard — sits above the preview
        // branch in the route, so this call meets them one step earlier than
        // the purchase would.
        const locked = parseLockdownRefusal(response.status, payload)
        if (locked) {
          setCheckoutLockdown(locked)
          return null
        }
        if (response.status === 501) {
          enqueueSnackbar(
            'Billing is not configured yet — Stripe keys are pending.',
            { variant: 'info', persist: false },
          )
          return null
        }
        if (response.status === 409) {
          enqueueSnackbar(
            payload?.error ?? 'This workspace cannot subscribe yet.',
            { variant: 'warning', persist: false },
          )
          return null
        }
        // The route answers 200 with these instead of a price when Stripe
        // holds no customer or no address. Not a failure and not a total —
        // the two cards that fix it are on this same page, above the grid.
        if (payload?.needsBillingDetails || payload?.needsBillingAddress) {
          enqueueSnackbar(
            'Add a payment method and a billing address above before ' +
              'subscribing — nothing has been charged.',
            { variant: 'warning', persist: false },
          )
          return null
        }
        // A code limited to another plan's base price (AGL-4159): the
        // route's own sentence names the plan it is for, which "could not
        // price" would hide.
        if (response.status === 400 && payload?.promotionCodeRefusal === 'plan') {
          enqueueSnackbar(
            `${payload?.error ?? 'This code is for another plan.'} Nothing has been charged.`,
            { variant: 'warning', persist: false },
          )
          return null
        }
        if (!response.ok || !payload?.preview) {
          enqueueSnackbar(
            'We could not price this plan just now, so nothing has been ' +
              'charged. Try again in a moment.',
            { variant: 'warning', persist: false },
          )
          return null
        }
        return payload
      } catch (error) {
        console.error(error)
        enqueueSnackbar(
          'We could not price this plan just now, so nothing has been ' +
            'charged. Try again in a moment.',
          { variant: 'warning', persist: false },
        )
        return null
      }
    },
    [user, orgId, interval, bundleAddons, bundleLinkId, enqueueSnackbar],
  )

  /**
   * The purchase itself, separated from the button that asks for it.
   *
   * It is its own function because there are now two ways to arrive at it:
   * a workspace that already has a card and an address goes straight here
   * from the plan grid, and one that does not arrives from the collection
   * dialog once it has both. ONE subscribe call either way, so SCA, the
   * declined-card branch, the lockdown notice — and the confirm below —
   * cannot be handled on one path and forgotten on the other.
   *
   * ## The confirm, and why it is HERE
   *
   * A workspace with a stored card and a stored address needs no Stripe
   * screen, no card entry and no address form, so Upgrade on the plan grid was
   * one click from choosing a plan to charging the card — a real charge with
   * no statement of the amount and no last chance to stop. Every other
   * irreversible act on this page asks first; this one now does too, on the
   * priced total the server just quoted rather than on anything computed
   * here.
   *
   * Placed inside this function and not in `handleUpgrade` for the same reason
   * this function exists: the dialog route calls straight in, and a confirm
   * mounted on the grid's caller would guard one path and leave the other
   * charging on a click.
   */
  const startSubscribe = useCallback(
    async (
      targetPlan: OrgPlan,
      /**
       * The total the owner was looking at when they pressed Pay on the
       * quote (AGL-3955). When the server prices the same total, the amount
       * was already in front of them on the button they pressed, so the
       * purchase goes through on that one tap; any difference asks first.
       */
      options: { shownTotalCents?: number | null } = {},
    ) => {
      // The term this plan is sold on (AGL-4286): the yearly rate paid
      // monthly is Starter and Pro only, and any other plan is bought yearly.
      const term = billingTermForPlan(targetPlan, interval)
      // A fresh attempt clears the last refusal: a stale "checkout is paused"
      // sitting above the cards after the lock lifted would be its own lie.
      setCheckoutLockdown(null)
      const promotionCode = appliedPromotionCode.trim()

      const quoteDequeue = queueLoading()
      let quote: any
      try {
        quote = await priceSubscribe(targetPlan, promotionCode)
      } finally {
        quoteDequeue()
      }
      if (!quote) return
      const priced = quote.preview
      // The code the SERVER resolved on this very quote, not the one in state.
      // A code that expired between applying it and pressing Upgrade prices as
      // no discount, and the confirm has to describe the invoice Stripe just
      // quoted rather than the one the page last remembered.
      const pricedCode = String(quote.promotionCodeApplied ?? '')
      const confirmQuote = purchaseConfirmQuote({
        planLabel: PLAN_LABELS[targetPlan] ?? targetPlan,
        interval: term,
        subtotalCents: Number(priced.subtotalCents ?? 0),
        discountCents: Number(priced.discountCents ?? 0),
        totalCents: Number(priced.totalCents ?? 0),
        currency: String(priced.currency ?? 'usd'),
        taxComplete: priced.taxComplete !== false,
        promotionCode: pricedCode,
        promotionDuration: quote.promotionCodeDuration ?? null,
        promotionDurationInMonths: quote.promotionCodeDurationInMonths ?? null,
        // A one-time website build fee on this first invoice (AGL-4244).
        buildFeeCents: Number(quote.buildFee?.amountCents ?? 0),
        buildFeeLabel: String(quote.buildFee?.label ?? ''),
      })
      const alreadyShown =
        // A commitment is agreed to on its own tick-box (AGL-4286), so its
        // confirm is never skipped, whatever the page already showed.
        !confirmQuote.commitment &&
        typeof options.shownTotalCents === 'number' &&
        options.shownTotalCents === Number(priced.totalCents ?? NaN) &&
        pricedCode === promotionCode
      const accepted = alreadyShown
        ? true
        : await confirm({
            title: confirmQuote.title,
            description: confirmQuote.description,
            confirmationText: confirmQuote.confirmationText,
            ...(confirmQuote.commitment
              ? { acknowledgement: confirmQuote.commitment }
              : {}),
          })
            .then(() => true)
            .catch(() => false)
      // Dismissed. Nothing is POSTed, no attempt key is minted and no
      // conversion is marked pending — the customer is exactly where they
      // were, with the plan grid still in front of them.
      if (!accepted) return

      const dequeue = queueLoading()
      try {
        /**
         * The promotion code is PART OF THE ATTEMPT (AGL-1697's scope,
         * corrected).
         *
         * The key is reused per scope so a double-click cannot open two
         * subscriptions, and Stripe honors that by REPLAYING the first
         * response. With the code outside the scope, a subscribe that failed
         * or was retried, followed by applying, changing or removing a code,
         * presented the same key for a materially different purchase — and
         * Stripe answered with the old one, so the new code was silently
         * ignored and the customer was charged under the terms they had just
         * changed. Including the resolved code makes a different code a
         * different attempt, while a repeat of the SAME code still collapses
         * to the one key the double-click guard needs.
         */
        const purchasedAddons = fitBundleAddonsToPlan(bundleAddons, targetPlan).addons
        // The add-ons are part of the attempt too (AGL-3955): a different set
        // is a different purchase and must not replay the last one's answer.
        const attemptScope =
          `${orgId}:${targetPlan}:${term}:${pricedCode}:` +
          bundleAddonsParam(purchasedAddons)
        const attemptKey =
          checkoutAttempts.current.get(attemptScope) ??
          (globalThis.crypto?.randomUUID?.() ??
            `${Date.now()}-${Math.random().toString(36).slice(2)}`)
        checkoutAttempts.current.set(attemptScope, attemptKey)
        const response = await authorizedFetch(user, '/api/billing/checkout', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            // Stable across a retry of THIS attempt (AGL-1697), so a
            // double-click cannot open two subscription checkouts.
            'Idempotency-Key': attemptKey,
          },
          // The browser's GA client id rides along so the SERVER-side
          // `purchase` from the Stripe webhook can be attributed to the
          // session — and therefore the campaign — that produced it
          // (AGL-1561). Resolves to null within 500ms when gtag is absent,
          // so it can never delay a checkout.
          body: JSON.stringify({
            plan: targetPlan,
            interval: term,
            orgId,
            // The tick-box on the confirm above (AGL-4286): the server
            // refuses a commitment without it.
            ...(confirmQuote.commitment ? { commitmentAccepted: true } : {}),
            // The discount, on the request that actually spends the money.
            // The route has always read `promotionCode` on this path and set
            // `discounts[0][promotion_code]` from it; the field was simply
            // never sent, so a code that re-priced the quote reached the
            // preview and no further and the card was charged list price.
            // The value is the one the SERVER resolved a moment ago on the
            // priced quote the customer just confirmed, so the purchase and
            // the confirmed figure describe the same invoice.
            ...(pricedCode ? { promotionCode: pricedCode } : {}),
            // The same add-ons the quote above priced (AGL-2897, AGL-3955),
            // Aglyn AI credit blocks among them (AGL-4144).
            addons: purchasedAddons,
            // The link the quote was priced with (AGL-4244), so the charge
            // carries the same build fee the confirm named.
            ...(bundleLinkId ? { bundleLinkId } : {}),
            gaClientId: await readGaClientId(
              process.env.NEXT_PUBLIC_FIREBASE_MEASUREMENT_ID,
            ),
            // And whether this browser is one of OURS (AGL-1582). The stamp
            // that keeps our own sessions out of the reports rides
            // `setDefaultEventParameters` and a `gtag('set')` snippet — both
            // browser mechanisms — so the server-side `purchase` the webhook
            // sends from a Stripe event, hours later and in another process,
            // was the one hit the internal-traffic filter could never reach.
            // The last week before launch is a scheduled run of REAL paid
            // transactions, and a data filter is not retroactive.
            //
            // Read synchronously from localStorage, so unlike `gaClientId` it
            // cannot be lost to a slow tag.
            internalTraffic: readInternalTrafficOverride(),
          }),
        })
        const payload = await response.json()
        // A checkout feature lockdown (AGL-1510/1532). This branch comes
        // first and it is the one that matters most on this page: "Could
        // not start checkout" tells a customer their PAYMENT failed, and a
        // customer who believes that retries, panics, then emails support.
        // The server's body says the opposite in so many words — render it.
        const locked = parseLockdownRefusal(response.status, payload)
        if (locked) {
          // Inline and persistent rather than a toast (AGL-1558): the whole
          // notice — message, expected-back line, and the `mailto:` support
          // contact the one-line flattener drops — rendered above the plan
          // cards and dismissible only by the reader.
          setCheckoutLockdown(locked)
          return
        }
        if (response.status === 501) {
          return enqueueSnackbar(
            'Billing is not configured yet — Stripe keys are pending.',
            { variant: 'info', persist: false },
          )
        }
        // The workspace is not ready to subscribe yet (AGL-1697's 409 gained
        // two siblings). None of these is a payment failure: they name a card
        // that is missing from the same page, above this grid.
        if (response.status === 409) {
          return void enqueueSnackbar(
            payload?.error ?? 'This workspace cannot subscribe yet.',
            { variant: 'warning', persist: false },
          )
        }
        if (!response.ok) {
          throw new Error(payload?.error ?? 'Subscription failed')
        }
        // GA4 checkout funnel (AGL-1561). Fired after the lockdown/501/refusal
        // branches, so it means "Stripe actually opened the subscription"
        // rather than "somebody clicked Upgrade" — the two differ by exactly
        // the refusals above, which are the interesting failures.
        //
        // Annual is priced per-month-billed-yearly, so the VALUE is twelve of
        // them; `begin_checkout` should carry what the customer is about to be
        // charged, not a monthly rate.
        const pricing = PLAN_PRICING[targetPlan]
        const value =
          term === 'year'
            ? (pricing?.basePriceAnnualMonthlyUsd ?? 0) * 12
            : term === 'yearMonthly'
              ? (pricing?.basePriceAnnualMonthlyUsd ?? 0)
              : (pricing?.basePriceMonthlyUsd ?? 0)
        // Through the shared constructor since AGL-1591, so this payload and
        // the tenant storefront's cart checkout cannot drift into two shapes
        // under one event name.
        void trackEvent(
          'begin_checkout',
          buildBeginCheckoutParams({
            billingInterval: term === 'year' ? 'annual' : 'monthly',
            items: [
              {
                item_id: targetPlan,
                item_name: PLAN_LABELS[targetPlan] ?? targetPlan,
                item_category: 'subscription',
                price: value,
                quantity: 1,
              },
            ],
          }),
        )
        // Remember the attempt: the Ads conversion can only be reported from
        // this browser, and this is the last moment guaranteed to run.
        // `transaction_id` is the org, so this and any later repair count
        // once — unchanged by dropping Checkout, because the de-duplication
        // was always the id and never the container.
        markSubscribeCheckoutPending(orgId ?? '')

        // A card the issuer wants authenticated. The ONLY Stripe-rendered step
        // left in this flow, and it belongs to the bank: `handleNextAction`
        // shows the challenge and returns.
        //
        // That method, and not `confirmPayment`: checkout confirms the
        // subscription's intent server-side and reports `requiresAction` only
        // when Stripe answers `requires_action`, which is the single status
        // `handleNextAction` is defined for. `confirmPayment` confirms an
        // intent from Payment Element data or an explicit
        // `confirmParams.payment_method`, and this flow has neither — the card
        // is the one already on the customer.
        //
        // Handled here rather than left to the webhook because a subscription
        // stuck at `incomplete` is a customer who believes they subscribed and
        // did not — the webhook mirrors whatever Stripe reports, and what
        // Stripe reports until this runs is "not paid".
        if (payload?.requiresAction && payload?.paymentClientSecret) {
          const stripe = await getBrowserStripe()
          if (!stripe) {
            return void enqueueSnackbar(
              'Your bank needs to confirm this payment, but the payment ' +
                'library could not load. Nothing has been charged.',
              { variant: 'warning', persist: false },
            )
          }
          const outcome = await stripe.handleNextAction({
            clientSecret: String(payload.paymentClientSecret),
          })
          if (outcome.error) {
            return void enqueueSnackbar(
              outcome.error.message ??
                'Your bank did not confirm the payment. Nothing has been charged.',
              { variant: 'warning', persist: false },
            )
          }
        }
        if (payload?.declined) {
          return void enqueueSnackbar(
            'Your saved card was declined. Add another payment method and ' +
              'try again — nothing has been charged.',
            { variant: 'warning', persist: false },
          )
        }
        // The purchase is made, so the surfaces that describe an UPCOMING one
        // have to stop describing it.
        //
        // Nothing here cleared either of them, and the quote card is driven by
        // `?plan=` on the URL — which a completed purchase does not remove. So
        // the card went on reading "What you will pay / Total today $0.80"
        // over money that had already left the account, above a promotion code
        // still offering Apply. A single-use code is exhausted by the charge
        // that just succeeded, so that box was inviting a customer to re-apply
        // something that can no longer resolve.
        //
        // It corrected itself on a reload, which is the reason it survived:
        // every check made after refreshing the page shows the right thing,
        // and only the person who actually bought something sees the wrong
        // one.
        setAppliedPromotionCode('')
        // And re-read the commercial record the page renders from. The webhook
        // is what grants the plan, so this is not the source of the new state
        // — it is the read that picks it up without the customer pressing F5.
        billingProfile.reload()
        enqueueSnackbar(
          `You are on ${PLAN_LABELS[targetPlan] ?? targetPlan}. Your ` +
            'workspace updates as soon as Stripe confirms the payment.',
          { variant: 'success', persist: false },
        )
        // The bundle's domain (AGL-3955) is bought next, by the owner, on the
        // site's Custom Domain page with the name filled in: the purchase
        // charges the card just saved, and the registrant details and terms
        // are theirs to give. Only where this deployment sells domains.
        if (bundleDomain?.available && bundleDomain.domain && orgSlug) {
          void router.push(
            `${buildRoute(Route.HOST_ADMIN_DOMAIN, {
              orgSlug,
              host: bundleDomain.domain.host,
            })}?domain=${encodeURIComponent(bundleDomain.domain.name)}`,
          )
        }
      } catch (error) {
        console.error(error)
        enqueueSnackbar('Could not start checkout', {
          variant: 'error',
          allowDuplicate: true,
        })
      } finally {
        dequeue()
      }
    },
    [
      user,
      orgId,
      orgSlug,
      interval,
      bundleAddons,
      bundleDomain,
      bundleLinkId,
      router,
      appliedPromotionCode,
      priceSubscribe,
      confirm,
      queueLoading,
      enqueueSnackbar,
      // The member, not the hook's return value: `useBillingProfile` builds a
      // fresh object every render, so depending on it would rebuild this
      // callback on every one. `reload` is memoized and is what this uses.
      billingProfile.reload,
    ],
  )

  const handleUpgrade = useCallback(
    (targetPlan: OrgPlan, options: { shownTotalCents?: number | null } = {}) => async () => {
      // The term this plan is sold on (AGL-4286): the yearly rate paid
      // monthly is Starter and Pro only, and any other plan is bought yearly.
      const term = billingTermForPlan(targetPlan, interval)
      const dequeue = queueLoading()
      // A fresh attempt clears the last refusal: a stale "checkout is paused"
      // sitting above the cards after the lock lifted would be its own lie.
      setCheckoutLockdown(null)
      try {
        // Moving to Free is a CANCEL, not a switch (AGL-2156). There is no
        // Free price to check out or switch to — the server says so in as many
        // words now — and for a subscriber it is the cheapest save the
        // retention funnel has, so the grid's Free card lands in the funnel
        // rather than on a disabled button that said "No credit card
        // required" to somebody already paying.
        if (targetPlan === 'free' && subscriptionActive) {
          dequeue()
          if (cancelAtPeriodEnd) {
            // Already on the way out: opening the funnel again would ask them
            // to cancel something that is already canceled.
            enqueueSnackbar(
              'Your subscription already ends at the period end — this ' +
                'organization moves to Free then.',
              { variant: 'info', persist: false },
            )
            return
          }
          await openCancelFunnel()
          return
        }
        // Plan switches on a live subscription go through the proration
        // preview + subscription update, never a second Checkout (AGL-269).
        if (subscriptionActive && org?.plan && targetPlan !== 'free') {
          dequeue()
          // The offer's code (AGL-4160): the link's, else the standing
          // proposal's, for the plan it names. The preview prices with it and
          // the switch applies it; one the server refuses — unknown, expired,
          // for another plan, or offered on a move down — is left off with
          // the server's reason in the confirm, as a link's code is on a new
          // subscription (AGL-4157).
          const offeredCode =
            planIntent?.coupon && planIntent.plan === targetPlan ? planIntent.coupon : ''
          let preview: any = null
          let codeLeftOff = ''
          if (offeredCode) {
            const tried = await authorizedFetch(user, '/api/billing/subscription', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                orgId,
                action: 'preview',
                plan: targetPlan,
                interval: term,
                ...leavingCommitment(term),
                promotionCode: offeredCode,
              }),
            })
            const payload = await tried.json().catch(() => ({}))
            if (tried.ok) preview = payload
            else if (tried.status === 400) {
              codeLeftOff =
                ` Code ${offeredCode} was left off: ` +
                `${payload?.error ?? 'it could not be applied to this change.'}`
            } else {
              enqueueSnackbar(payload?.error ?? 'Billing request failed', {
                variant: 'warning',
                persist: false,
              })
              return
            }
          }
          if (!preview) {
            preview = await subscriptionRequest({
              action: 'preview',
              plan: targetPlan,
              interval: term,
              ...leavingCommitment(term),
            })
          }
          if (!preview) return
          const over = await overLimitSummary(targetPlan)
          // A downgrade and an upgrade are not the same sentence (AGL-1862).
          // The server already treats them differently — nothing is charged
          // today and the move lands at the period end — so the confirm has
          // to SAY that, or the customer clicks expecting an immediate
          // change and a refund, and gets neither.
          const effective = preview.periodEnd
            ? new Date(preview.periodEnd).toLocaleDateString()
            : 'the end of your billing period'
          // A year already paid for moving to the yearly plan paid monthly
          // (AGL-4286): scheduled for the period end like a move down, but it
          // is not one, and saying "move down" of the same plan would be wrong.
          const afterPaidYear = Boolean(preview.atPeriodEnd) && !preview.downgrade
          // The plan's name as a person reads it, never its id (AGL-4286).
          const targetLabel = PLAN_LABELS[targetPlan] ?? targetPlan
          const currentLabel =
            (org?.plan && PLAN_LABELS[org.plan as keyof typeof PLAN_LABELS]) ?? org?.plan
          const accepted = await confirm({
            title: afterPaidYear
              ? `Pay for ${targetLabel} monthly from ${effective}?`
              : preview.downgrade
              ? `Move down to ${targetLabel}?`
              : `Switch to ${targetLabel}?`,
            description:
              (afterPaidYear
                ? `Nothing is charged today, and nothing changes yet. The ` +
                  `year you have paid for runs until ${effective}. From then ` +
                  `this organization is on ${targetLabel} at the yearly price, ` +
                  `paid monthly. You can keep your current plan any time ` +
                  `before then.`
                : preview.downgrade
                ? `Nothing is charged today, and nothing changes yet. You ` +
                  `keep ${currentLabel} — and everything you've already paid ` +
                  `for — until ${effective}, when this organization moves ` +
                  `to ${targetLabel}. You can keep your current plan any ` +
                  `time before then.`
                : prorationQuote(preview, effective)) +
              // The code the figure was priced with, and what it replaces
              // (AGL-4160) — or why the offered one was left off.
              switchCodeSentence(preview, targetPlan) +
              codeLeftOff +
              // The add-on the plan carries with it, named (AGL-2899): the
              // proration already prices its move to the target's rate, and
              // the figure alone cannot say a line changed.
              carriedAiAddonSentence(org, targetPlan, preview.droppedAddons) +
              // A pending cancel and a pending plan change cannot both stand
              // (AGL-2151). The server clears the cancellation as part of this
              // operation — a customer picking a smaller plan is trying to
              // STAY — so the confirm has to say so before they click, or the
              // cancellation they scheduled disappears without anyone telling
              // them.
              (cancelAtPeriodEnd
                ? ` This also cancels your scheduled cancellation: the ` +
                  `subscription continues on ${targetPlan} instead of ` +
                  `ending. You can cancel again at any time.`
                : '') +
              (over.length
                ? ` Heads up — you'll be over the ${targetPlan} plan on: ` +
                  `${over.join('; ')}. Nothing is deleted and these keep ` +
                  "working, but you can't add more until you're back under " +
                  'the limit.'
                : ''),
            confirmationText: afterPaidYear
              ? 'Schedule monthly payments'
              : preview.downgrade
              ? 'Schedule the move down'
              : preview.chargesNow
                ? 'Pay and switch'
                : 'Switch plan',
            // Moving ONTO the yearly plan paid monthly starts a 12-month
            // term (AGL-4286): the server says when it would end, and the
            // customer ticks the same statement the subscribe confirm uses.
            ...(preview.commitmentEndsAt
              ? {
                  acknowledgement: commitmentStatement({
                    planLabel: PLAN_LABELS[targetPlan] ?? targetPlan,
                    endsAt: new Date(preview.commitmentEndsAt),
                  }),
                }
              : {}),
          })
            .then(() => true)
            .catch(() => false)
          if (!accepted) return
          const switched = await subscriptionRequest({
            action: 'switch',
            plan: targetPlan,
            interval: term,
            ...leavingCommitment(term),
            ...(preview.commitmentEndsAt ? { commitmentAccepted: true } : {}),
            // The code the confirmed figure was priced with, and only that.
            ...(preview.promotionCodeApplied
              ? { promotionCode: String(preview.promotionCodeApplied) }
              : {}),
          })
          // The upgrade was charged but the charge has not gone through
          // (AGL-3358): the bank wants the customer to confirm it, or the card
          // was declined. Stripe is holding the switch, so the org is still on
          // the plan it paid for, and saying "switched" here would be false.
          // A confirmed challenge pays the invoice and Stripe applies the
          // switch; the webhook moves the plan.
          if (switched?.paymentPending) {
            const finished = await finishPendingCharge(
              switched,
              `you move to ${targetPlan}`,
            )
            if (!finished.confirmed) {
              enqueueSnackbar(finished.message, {
                variant: 'warning',
                persist: false,
              })
              return
            }
            trackEvent('plan_upgraded', {
              from_plan: String(org?.plan ?? ''),
              to_plan: targetPlan,
              interval: term,
            })
            billingProfile.reload()
            enqueueSnackbar(
              `Payment confirmed. You're moving to ${targetPlan} — your ` +
                'workspace updates as soon as Stripe applies it.',
              { variant: 'success', persist: false },
            )
            return
          }
          if (switched) {
            // The plan change, REPORTED (AGL-2235, under AGL-1859 §4).
            //
            // The four retention events all fire from the funnel dialog and
            // from nowhere else, so the identical move made here — Downgrade
            // on the plan card — was invisible, and `downsell_accepted` read
            // as a total while being a fraction. Emitted from the SERVER's
            // answer, never the client's intent: a switch the route refused
            // returns null above and is not counted, and the effective date
            // is the one Stripe actually scheduled.
            //
            // `preview.downgrade` is the classification the same server made
            // a moment ago, rather than a second ladder comparison here that
            // could disagree with it.
            if (preview.downgrade) {
              trackEvent('plan_downgrade_scheduled', {
                from_plan: String(org?.plan ?? ''),
                to_plan: targetPlan,
                interval: term,
                ...(switched.effectiveAt
                  ? { effective_at: String(switched.effectiveAt) }
                  : {}),
              })
            } else if (!afterPaidYear) {
              // A change scheduled for the end of a paid year is neither an
              // upgrade nor a move down, and is counted as neither.
              trackEvent('plan_upgraded', {
                from_plan: String(org?.plan ?? ''),
                to_plan: targetPlan,
                interval: term,
              })
            }
            // A scheduled downgrade has not switched anything yet; saying so
            // is the difference between a customer who understands their
            // bill and one who opens a ticket about it.
            enqueueSnackbar(
              switched.scheduled && switched.effectiveAt
                ? `Moving to ${targetPlan} on ${new Date(
                    switched.effectiveAt,
                  ).toLocaleDateString()} — you keep your current plan until then.`
                : `Plan switched to ${targetPlan}`,
              { variant: 'success', persist: false },
            )
          }
          return
        }
        // ── What the purchase still needs, asked for on the way to it ──
        //
        // The plan grid used to disable this button and name two cards on
        // another screen. It no longer does: a customer who wants to buy is
        // taken through the missing pieces here rather than turned away and
        // asked to come back once they have done some filing.
        //
        // ⚠️ The SERVER still refuses. `/api/billing/checkout` answers 409
        // `payment_method_required` and 409 `billing_address_required`, and
        // that is the enforcement — this branch only decides whether the
        // customer is asked first or sent straight through. Dropping both
        // would have removed the protection rather than moved it.
        //
        // Unknown is NOT missing. `missingBillingPieces` is null while the
        // profile is loading or failed to load, and that falls through to
        // the subscribe, where the server decides on what Stripe actually
        // holds instead of on a fetch that has not landed.
        if (missingBillingPieces?.card || missingBillingPieces?.address) {
          dequeue()
          setCollectingForPlan(targetPlan)
          return
        }
        dequeue()
        await startSubscribe(targetPlan, options)
        return
      } catch (error) {
        console.error(error)
        enqueueSnackbar('Could not start checkout', {
          variant: 'error',
          allowDuplicate: true,
        })
      } finally {
        dequeue()
      }
    },
    [
      interval,
      leavingCommitment,
      subscriptionActive,
      cancelAtPeriodEnd,
      openCancelFunnel,
      org?.plan,
      overLimitSummary,
      subscriptionRequest,
      // The offer's code a live switch carries (AGL-4160), and the request
      // that tries it.
      planIntent?.plan,
      planIntent?.coupon,
      user,
      orgId,
      missingBillingPieces,
      startSubscribe,
      confirm,
      queueLoading,
      enqueueSnackbar,
      billingProfile.reload,
    ],
  )


  // The AGL-1422 hold, kept HERE and not only in the layout.
  //
  // The layout holds on `billing.view` and on the org read for every section.
  // This is the section that reads `org.plan`, and `plan` defaults to `free`
  // while that read is in flight — so rendering early shows a paying
  // workspace its own billing page saying Free, with the upgrade cards
  // emphasized and no subscription under Status.
  //
  // Duplicating a HOLD is safe in a way duplicating a grant never is: the
  // worst case is a spinner that was not needed. The layout's copy protects
  // the sections that do not read the plan; this one protects the invariant
  // where it actually lives, so a future refactor of the layout cannot take
  // it away silently.
  if (!orgReady) {
    return (
      <Box sx={{ p: 2 }}>
        <CircularProgress size={24} />
      </Box>
    )
  }

  return (
    <>
        <GridItems
          spacing={3}
          // Masonry. These cards have wildly different
          // heights — `Usage` runs three times `Current plan` — and in a rigid
          // twelve-column row that meant a screen of dead space under
          // `Current plan` while `Metered usage estimate`, the card sized to
          // fill it, sat on its own row far below. Masonry lets each card
          // occupy only the height it needs and the next one back-fill.
          masonry
          items={[
            // The plan the platform team proposed (AGL-3466), above
            // everything it is about, for the people who can buy it.
            ...(showUpgradeProposal
              ? [{
                  size: { xs: 12 },
                  children: (
                    <OrgUpgradeProposalCard
                      shownBelow={
                        showQuote && upgradeProposalIsPriced(planIntent, upgradeProposal)
                      }
                    />
                  ),
                }]
              : []),
            // The quote, only when there is a plan to quote: `quotedPlan` is
            // null on an ordinary visit — no `?plan=` and no standing
            // proposal — and an empty "What you will pay" box reads as a
            // thing that failed to load.
            //
            // FIRST, under the proposal (AGL-3955): a bundle link is opened on
            // a phone, at a booth, and the bundle with its total and its Pay
            // button is the whole reason the owner is on this page. On a
            // phone the masonry is one column, so first means first.
            // A subscriber is shown a CHANGE (AGL-4160), so a link or proposal
            // naming the plan and cadence it already has quotes nothing.
            ...(showQuote && quotedPlan
              ? [{
                  size: { xs: 12, md: 8 },
                  children: (
                    <CardDisplay
                      header={'What you will pay'}
                      help={docsHelp('billing', {
                        anchor: '#what-you-will-pay',
                      })}
                      subheader={
                        subscriptionActive
                          ? 'A change to the plan you already have: what it costs ' +
                            'today is shown, with tax and any code, before anything is charged.'
                          : 'What the plan you are looking at costs: with tax from ' +
                            'Stripe once your billing address is on file, before tax until then.'
                      }
                      HeaderProps={
                        // A workspace that already subscribes changes plans
                        // (AGL-4160): the switch's own preview and confirm,
                        // carrying the offer's code, from this button.
                        subscriptionActive && can('billing.manage') && permissions.editBilling
                          ? {
                              action: (
                                <Button
                                  size="small"
                                  variant="contained"
                                  onClick={() => void handleUpgrade(quotedPlan)()}
                                >
                                  {`Switch to ${PLAN_LABELS[quotedPlan] ?? quotedPlan}`}
                                </Button>
                              ),
                            }
                          : // Pay, in the card's header, for a workspace with no
                            // live subscription. Labelled with the total on
                            // screen, so the one tap is a tap on the amount.
                            !subscriptionActive && can('billing.manage') && permissions.editBilling
                          ? {
                              action: (
                                <Button
                                  size="small"
                                  variant="contained"
                                  onClick={() =>
                                    void handleUpgrade(quotedPlan, {
                                      shownTotalCents: quotedTotal?.totalCents ?? null,
                                    })()
                                  }
                                >
                                  {quotedTotal
                                    ? `Pay ${new Intl.NumberFormat(undefined, {
                                        style: 'currency',
                                        currency: quotedTotal.currency.toUpperCase(),
                                      }).format(quotedTotal.totalCents / 100)}`
                                    : `Start ${PLAN_LABELS[quotedPlan] ?? quotedPlan}`}
                                </Button>
                              ),
                            }
                          : undefined
                      }
                      contentGutterX
                      contentGutterY
                    >
                      {subscriptionActive ? (
                        // Checkout's quote is for a first subscription and
                        // refuses a live one, so a subscriber is shown the
                        // change and its code, and the switch prices it.
                        <Stack spacing={1}>
                          <Typography variant="body2" sx={{ fontWeight: 500 }}>
                            {describeBundle({
                              plan: quotedPlan,
                              interval,
                              coupon: planIntent?.coupon ?? null,
                            })}
                          </Typography>
                          <Typography variant="body2" color="text.secondary">
                            {`This workspace already subscribes, so this is a plan change. ` +
                              `Switch to ${PLAN_LABELS[quotedPlan] ?? quotedPlan} shows what it costs today` +
                              (planIntent?.coupon
                                ? `, with code ${planIntent.coupon} applied` +
                                  (org?.discount ? ' in place of your current discount,' : ',')
                                : '') +
                              ' before anything is charged.' +
                              // The switch moves the plan; add-ons are bought
                              // on their own card, as they always are.
                              (linkAddonKinds.length
                                ? ' Add-ons are added from Plan add-ons once you have switched.'
                                : '')}
                          </Typography>
                        </Stack>
                      ) : (
                      <BillingPlanQuoteComponent
                        orgId={orgId}
                        plan={quotedPlan}
                        interval={billingTermForPlan(quotedPlan, interval)}
                        canManage={can('billing.manage')}
                        appliedCode={appliedPromotionCode}
                        onAppliedCodeChange={setAppliedPromotionCode}
                        addons={bundleAddons}
                        onAddonsChange={setBundleAddons}
                        offered={linkAddonKinds}
                        onIntervalChange={setInterval}
                        offersYearMonthly={offersYearMonthly}
                        initialCoupon={planIntent?.coupon ?? null}
                        linkNotice={bundleLinkNotice}
                        onQuoted={onQuoted}
                        bundleLinkId={bundleLinkId}
                        expectedBuildFee={proposalBuildFee}
                        footer={
                          bundleDomain ? (
                            bundleDomain.available ? (
                              <Alert severity="info">
                                {`Domain: ${bundleDomainLine(bundleDomain.domain)}. ` +
                                  'After you pay, you buy it on your site’s Custom ' +
                                  'Domain page with the name already filled in.'}
                              </Alert>
                            ) : (
                              <Alert severity="info">
                                {`Domain: ${bundleDomain.domain.name} — buying a domain ` +
                                  'is not available yet, so your site starts on its free ' +
                                  'address and the domain can be connected later.'}
                              </Alert>
                            )
                          ) : null
                        }
                      />
                      )}
                    </CardDisplay>
                  ),
                }]
              : []),
            {
              size: { xs: 12, md: 4 },
              children: (
                <CardDisplay
                  header={'Current plan'}
                  help={docsHelp('billing', { anchor: '#current-plan' })}
                  HeaderProps={
                    canUpdatePaymentMethod
                      ? {
                          action: (
                            // Contained while a payment is failing, when it
                            // is the one thing on the page that matters.
                            <Button
                              id={UPDATE_PAYMENT_METHOD_ANCHOR}
                              size="small"
                              color="primary"
                              variant={
                                subscriptionStatus === 'past_due' ||
                                subscriptionStatus === 'unpaid'
                                  ? 'contained'
                                  : 'outlined'
                              }
                              onClick={() => void handleUpdatePaymentMethod()}
                            >
                              {'Update payment method'}
                            </Button>
                          ),
                        }
                      : undefined
                  }
                  contentGutterX
                  contentGutterY
                >
                  <Stack
                    direction="row"
                    spacing={1}
                    sx={{ alignItems: 'center', mb: 1 }}
                  >
                    <Typography variant="h5">
                      {enterprise ? ENTERPRISE_PLAN_LABEL : PLAN_LABELS[plan]}
                    </Typography>
                    <Chip
                      label={
                        (enterprise && customMonthlyUsd === 0) ||
                        planState.compInForce
                          ? 'comped'
                          : (org?.subscription?.status ?? 'no subscription')
                      }
                      size="small"
                      color={
                        (enterprise && customMonthlyUsd === 0) ||
                        planState.compInForce ||
                        org?.subscription?.status === 'active'
                          ? 'success'
                          : org?.subscription?.status === 'past_due'
                            ? 'warning'
                            : 'default'
                      }
                      variant="outlined"
                    />
                  </Stack>
                  {/* Plan price + headline entitlements (AGL-367). Enterprise
                      shows its negotiated custom price, not the base list
                      price (AGL-1110). */}
                  {enterprise ? (
                    <Typography variant="subtitle2" sx={{ mb: 1 }}>
                      {customMonthlyUsd > 0
                        ? `$${customMonthlyUsd.toLocaleString()}/mo · custom` +
                          `${org?.subscription?.interval === 'year' ? ' (billed yearly)' : ''}`
                        : 'Comped — internal use, no charge'}
                    </Typography>
                  ) : planState.compInForce ? (
                    // A staff comp bills nothing (AGL-3034), so a list price
                    // here would read as what the workspace is charged.
                    <Typography variant="subtitle2" sx={{ mb: 1 }}>
                      {'Comped — no charge'}
                    </Typography>
                  ) : PLAN_PRICING[plan]?.basePriceMonthlyUsd ? (
                    <Typography variant="subtitle2" sx={{ mb: 1 }}>
                      {subscriptionActive && subscriptionTerm === 'yearMonthly'
                        ? `$${PLAN_PRICING[plan].basePriceAnnualMonthlyUsd}/mo · ` +
                          `the yearly price, paid monthly on a ${COMMITMENT_MONTHS}-month commitment`
                        : `$${PLAN_PRICING[plan].basePriceMonthlyUsd}/mo · ` +
                          `$${PLAN_PRICING[plan].basePriceAnnualMonthlyUsd}/mo billed yearly`}
                    </Typography>
                  ) : null}
                  <Stack
                    useFlexGap
                    direction="row"
                    spacing={0.5}
                    sx={{ flexWrap: 'wrap', gap: 0.5, mb: 1 }}
                  >
                    {[
                      `${fmtLimit(resolved.hostLimit)} sites`,
                      `${fmtLimit(resolved.managersPerOrg)} team seats`,
                      // Campaign sends, and only those (AGL-1438) — the cap
                      // does not apply to transactional mail, so the chip must
                      // not read as though it does. A zero band is an absence
                      // rather than a ration of zero, and reads as one.
                      resolved.emailSendsPerMonth > 0
                        ? `${fmtLimit(resolved.emailSendsPerMonth)} campaign emails/mo`
                        : 'No campaign email',
                    ].map((label) => (
                      <Chip
                        key={label}
                        size="small"
                        variant="outlined"
                        label={label}
                      />
                    ))}
                  </Stack>
                  <Typography variant="body2" color="text.secondary">
                    {org?.plan || planState.compInForce
                      ? 'Usage and limits for your plan are shown beside.'
                      : 'No plan assigned yet — this organization resolves ' +
                        'to the Free limits.'}
                  </Typography>
                  {/* A scheduled downgrade (AGL-1862) was invisible here
                      until now, so the plan card looked identical whether or
                      not the org was dropping a tier at renewal. */}
                  {pendingDowngrade?.plan ? (
                    <Chip
                      label={`${
                        pendingDowngrade.plan === org?.plan &&
                        pendingDowngrade.billingTerm === 'yearMonthly'
                          ? 'monthly payments start'
                          : `moves to ${pendingDowngrade.plan}`
                      }${
                        pendingDowngrade.effectiveAt
                          ? ` on ${new Date(
                              pendingDowngrade.effectiveAt,
                            ).toLocaleDateString()}`
                          : ' at period end'
                      }`}
                      size="small"
                      color="warning"
                      sx={{ mt: 1 }}
                    />
                  ) : null}
                  {/* ONE sentence about the billing period (AGL-248).
                      Previously three fragments — a "cancels at period end"
                      chip and a hardcoded "Renews {date}" — which contradicted
                      each other whenever a subscription was set to cancel.
                      The truth table is in `subscriptionPeriodNotice`. */}
                  {periodNotice.sentence ? (
                    <Typography
                      variant="caption"
                      color={
                        periodNotice.kind === 'renewing'
                          ? 'text.secondary'
                          : 'warning.main'
                      }
                      sx={{ display: 'block', mt: 1 }}
                    >
                      {periodNotice.sentence}
                    </Typography>
                  ) : null}
                  {can('billing.manage') ? (
                    <Stack
                      useFlexGap
                      direction="row"
                      spacing={1}
                      sx={{ mt: 1.5, flexWrap: 'wrap', gap: 1 }}
                    >
                      {/*
                        A button that says "manage payment methods" goes to
                        the surface that manages payment methods: the Settings
                        section, which lists, adds, removes and defaults the
                        cards in our own design. Replacing the card that is
                        billed in one step is Update payment method, in this
                        card's header, which opens Stripe's own flow for it.
                      */}
                      <AppLink
                        componentVariant="button"
                        size="small"
                        variant="outlined"
                        color="primary"
                        href={buildRoute(Route.MANAGE_BILLING_SETTINGS, {
                          orgSlug,
                        })}
                      >
                        {'Manage payment methods'}
                      </AppLink>
                      {/* The undo for a scheduled downgrade (AGL-1862):
                          switching to the plan you are already on releases
                          the schedule. Prominent and one click, because it
                          is the RETAINING action. */}
                      {pendingDowngrade?.plan ? (
                        <Button
                          size="small"
                          variant="contained"
                          color="primary"
                          onClick={() => void handleKeepCurrentPlan()}
                        >
                          {'Keep my current plan'}
                        </Button>
                      ) : null}
                      {subscriptionActive ? (
                        // Cancel opens the retention funnel (AGL-1863);
                        // resume stays one click.
                        <Button
                          size="small"
                          color={cancelAtPeriodEnd ? 'primary' : 'error'}
                          variant={cancelAtPeriodEnd ? 'contained' : 'text'}
                          onClick={() => void handleCancelToggle()}
                        >
                          {cancelAtPeriodEnd
                            ? 'Resume subscription'
                            : 'Cancel subscription'}
                        </Button>
                      ) : null}
                    </Stack>
                  ) : null}
                  {org?.seatAddons &&
                  Object.values(org.seatAddons).some(Boolean) ? (
                    <Typography
                      variant="caption"
                      color="text.secondary"
                      sx={{ display: 'block' }}
                    >
                      {`Plan add-ons: ${Object.entries(org.seatAddons)
                        .filter(([, count]) => Number(count) > 0)
                        .map(([kind, count]) =>
                          TOGGLE_ADDON_KINDS.has(kind)
                            ? ADDON_LABELS[kind]
                            : `${count} ${ADDON_LABELS[kind] ?? kind}`)
                        .join(', ')}`}
                    </Typography>
                  ) : null}
                </CardDisplay>
              ),
            },
            {
              // `md: 8` beside `Current plan`'s `md: 4`, which is what makes
              // the top band tile. It was inside the full-width `CardColumns`
              // band below, so `Current plan` sat alone in a band of its own
              // with two thirds of the row dead beside it — the exact hole
              // masonry was added to close.
              size: { xs: 12, md: 8 },
              children: (
                      
                            // ALSO on the Invoices section, deliberately. A
                            // customer arriving from a dunning email is signed
                            // out, lands on the org-agnostic entry and is dropped
                            // HERE — making them find a tab before they can pay is
                            // the hunting this split exists to remove. Safe to
                            // duplicate: the route re-reads the invoice from
                            // Stripe and answers `alreadyPaid` if it has been
                            // settled, whichever copy the button was pressed on.
                            <CardDisplay
                              header={'Outstanding'}
                              subheader={
                                'Anything unpaid, and the button that settles it.'
                              }
                              help={docsHelp('billing', {
                                anchor: '#outstanding',
                              })}
                              contentGutterX
                              contentGutterY
                            >
                              <BillingOpenInvoicesCardComponent
                                orgId={orgId}
                                canManage={can('billing.manage')}
                                onOpenPortal={
                                  can('billing.manage')
                                    ? () => void handleOpenPortal()
                                    : undefined
                                }
                              />
                            </CardDisplay>
                      
              ),
            },
            // BUY, then ASSIGN — as two bands in that order, not as three
            // cards the masonry flow may separate.
            //
            // `Plan add-ons` sells collaborator seats and POS registers as
            // ORG-LEVEL POOLS; the two cards under it put those seats on a
            // site. That is genuinely two acts with different permissions and
            // different consequences, so they stay two cards — but read as
            // unrelated neighbours they look like the same thing listed twice,
            // which is what the owner saw. A full-width purchase card with its
            // two assignment cards directly beneath is the shape that says
            // "these belong together" without merging them.
            ...(addonStore.visible
              ? [
                  {
                    size: { xs: 12 },
                    children: (

                            // Self-serve add-ons (AGL-529); #addons anchors the
                            // point-of-need upsell links (AGL-530).
                            <Box id="addons">
                              <CardDisplay
                                header={'Plan add-ons — buy capacity'}
                                subheader={
                                  'Everything here is bought for the whole ' +
                                  'workspace. Manager seats, datasets and ' +
                                  'extra sites apply straight away; ' +
                                  'collaborator seats and POS registers are ' +
                                  'pools you then assign to a site in the two ' +
                                  'cards below.'
                                }
                                help={docsHelp('addOns', {
                                  anchor: '#what-you-can-add',
                                })}
                                contentGutterX
                                contentGutterY
                              >
                                <BillingAddonsCardComponent
                                  orgId={orgId}
                                  canManage={can('billing.manage')}
                                />
                              </CardDisplay>
                            </Box>
                    ),
                  },
                  // Site Care's month (AGL-3959): requests, minutes of the
                  // included hour, extra time billed, and what was recorded.
                  ...(orgId && siteCareOn && can('billing.view')
                    ? [
                        {
                          size: { xs: 12 },
                          children: <SiteCareBillingCard orgId={orgId} />,
                        },
                      ]
                    : []),
                  // Flat-quoted projects (AGL-3970), with or without Site
                  // Care: the card draws nothing until there is one.
                  ...(orgId && can('billing.view')
                    ? [
                        {
                          size: { xs: 12 },
                          children: <SiteCareProjectsBillingCard orgId={orgId} />,
                        },
                      ]
                    : []),
                  {
                    size: { xs: 12 },
                    children: (
                      <CardColumns
                        spacing={3}
                        items={[
                          {
                            key: 'register-seats',
                            children: (

                            // Where purchased register seats get DEPLOYED (AGL-1947).
                            // Buying the add-on above is only half the transaction:
                            // `posRegisters` is an org-level pool since AGL-1775, and
                            // until this card existed a merchant could pay $89/mo for
                            // a seat with nowhere to put it. Directly beneath the
                            // add-on that sells it, and under the same `#addons`
                            // region the registers card and the route's own 409 both
                            // point at ("Billing → Add-ons").
                            <Box id="register-seats">
                              <CardDisplay
                                header={'POS register seats — assign to a site'}
                                subheader={
                                  'Each purchased seat lets one site run one more ' +
                                  'register. Bought under Plan add-ons above; ' +
                                  'move them between sites here at any time.'
                                }
                                help={docsHelp('addOns', {
                                  anchor: '#assigning-register-seats',
                                })}
                                contentGutterX
                                contentGutterY
                              >
                                <BillingRegisterAllocationsCardComponent
                                  orgId={orgId}
                                  canManage={can('billing.manage')}
                                />
                              </CardDisplay>
                            </Box>
                            ),
                          },
                          {
                            key: 'collaborator-seats',
                            children: (

                            // Where purchased COLLABORATOR seats get deployed
                            // (AGL-2439) — the register card's twin, on the key that
                            // never got the AGL-1775 fix. `seatAddons.members` is an
                            // org-level pool now, so buying the add-on above is again
                            // only half the transaction. Shipped in the SAME pass as
                            // the pool for exactly the reason AGL-1947 exists: a pool
                            // whose seats have nowhere to go is money taken for
                            // capacity the product gives no way to use.
                            <Box id="collaborator-seats">
                              <CardDisplay
                                header={'Site collaborator seats — assign to a site'}
                                subheader={
                                  'Each purchased seat lets one site have one more ' +
                                  'collaborator. Bought under Plan add-ons ' +
                                  'above; move them between sites here at any ' +
                                  'time.'
                                }
                                help={docsHelp('addOns', {
                                  anchor: '#assigning-collaborator-seats',
                                })}
                                contentGutterX
                                contentGutterY
                              >
                                <BillingCollaboratorAllocationsCardComponent
                                  orgId={orgId}
                                  canManage={can('billing.manage')}
                                />
                              </CardDisplay>
                            </Box>
                            ),
                          },
                        ]}
                      />
                    ),
                  },
                ]
              : []),
            {
              size: { xs: 12 },
              children: (
                // Annual billing toggle (AGL-269). The saving is stated the
                // way /pricing states it, because a customer reads both: the
                // annual price is 19.2% (Agency) to 36.0% (Starter) below
                // twelve months at the monthly price, so "two months free"
                // — 16.7% — understated every plan on the grid (AGL-3155).
                // Where yearly plans paid monthly are offered (AGL-4286) the
                // choice is one of three, which a switch cannot hold.
                offersYearMonthly ? (
                  <Stack spacing={0.5}>
                    <ToggleButtonGroup
                      exclusive
                      size="small"
                      color="primary"
                      aria-label="How to pay"
                      value={interval}
                      onChange={(_event, value) => {
                        if (value) setInterval(value as BillingTerm)
                      }}
                    >
                      {BILLING_TERMS.map((term) => (
                        <ToggleButton key={term} value={term}>
                          {billingTermLabel(term)}
                        </ToggleButton>
                      ))}
                    </ToggleButtonGroup>
                    <Typography variant="caption" color="text.secondary">
                      {interval === 'yearMonthly'
                        ? `The yearly price, charged each month. A ${COMMITMENT_MONTHS}-month commitment: ` +
                          'if you cancel, the plan stays on and is billed until the term ends.'
                        : interval === 'year'
                          ? 'One payment for the year. Save up to 35%.'
                          : 'Pay month to month, cancel any time. Yearly saves up to 35%.'}
                    </Typography>
                  </Stack>
                ) : (
                <FormControlLabel
                  control={
                    <Switch
                      checked={interval === 'year'}
                      onChange={(event) =>
                        setInterval(event.target.checked ? 'year' : 'month')
                      }
                    />
                  }
                  label={
                    interval === 'year'
                      ? 'Annual billing — save up to 35%'
                      : 'Monthly billing (switch and save up to 35%)'
                  }
                />
                )
              ),
            },
            // The checkout lockdown notice sits directly above the cards
            // whose buttons produced it (AGL-1558) — the one place a customer
            // who just pressed Upgrade is already looking.
            ...(checkoutLockdown
              ? [{
                  size: { xs: 12 },
                  children: (
                    <LockdownNotice
                      notice={checkoutLockdown}
                      onClose={() => setCheckoutLockdown(null)}
                    />
                  ),
                }]
              : []),
            {
              size: { xs: 12 },
              children: (
                <BillingPlanCardsComponent
                  subscribeCollectsNotice={subscribeCollectsNotice}
                  // The page's own defaulted value (AGL-1422), not the raw
                  // field (AGL-2156): a pre-billing workspace with no `plan`
                  // handed the grid `undefined`, which is `currentIndex = -1` —
                  // no "Current plan" chip, NO tier recommended at all, and
                  // every button reading "Upgrade", while the rest of this
                  // page said they were on Free.
                  plan={plan}
                  interval={interval}
                  // Offered, never pushed (AGL-4286): the current plan's card
                  // gains this control only while the toggle sits on "Yearly,
                  // paid monthly" and the subscription could move to it.
                  changeTermLabel={
                    funnelPayMonthly && interval === 'yearMonthly'
                      ? funnelPayMonthly.startsOn
                        ? `Pay monthly from ${funnelPayMonthly.startsOn.toLocaleDateString()}`
                        : 'Pay monthly at the yearly price'
                      : null
                  }
                  enterprise={enterprise}
                  // `enterprise` says the org READS as Enterprise; the doc
                  // says what it actually holds (AGL-2297). Two of the three
                  // ways to read as Enterprise are display overlays on a lower
                  // base plan, so without this the card ticked entitlements the
                  // org does not have.
                  org={org}
                  subscriptionActive={subscriptionActive}
                  planWithoutSubscription={planWithoutSubscription}
                  // The deep link's plan, else the plan the platform team
                  // proposed (AGL-3466) — either may be the comped tier,
                  // whose card then offers to start its subscription.
                  highlight={planIntent?.plan ?? upgradeProposal?.plan}
                  onSelect={(tier) =>
                    permissions.editBilling
                      ? void handleUpgrade(tier)()
                      : void enqueueSnackbar(
                          'Your team role does not allow billing changes',
                          { variant: 'warning', persist: false },
                        )
                  }
                />
              ),
            },
            ...(overviewWidgets.length
              ? [
                  {
                    size: { xs: 12 },
                    children: (
                      <PluginWidgetSlot
                        slot="orgBillingOverview"
                        orgId={orgId}
                        org={org}
                        plan={plan}
                        canManage={can('billing.manage')}
                      />
                    ),
                  },
                ]
              : []),
          ]}
        />

        {/* The leave path (AGL-1863): survey, downsell, winback, and only
            then the cancel. */}
        <RetentionFunnelDialog
          open={funnelOpen}
          surface="subscription_cancel"
          orgId={orgId ?? ''}
          subscriptionActive={subscriptionActive}
          impact={funnelImpact}
          // The downsell warns about the TARGET tier the same way the plan
          // grid's confirm does (AGL-2154) — the server names the plan, so the
          // summary has to be computed for it on the spot.
          downsellImpact={overLimitSummary}
          currentPlan={org?.plan as OrgPlan | undefined}
          commitment={funnelCommitment}
          onClose={() => setFunnelOpen(false)}
          payMonthly={funnelPayMonthly}
          onDownsell={handleFunnelDownsell}
          onPayMonthly={handleFunnelPayMonthly}
          onLeave={handleFunnelLeave}
        />

        {/*
          The buy path's counterpart to the funnel: everything a subscribe
          needs, asked for on the way to the subscribe instead of on a
          different screen the customer has to find first.

          Opened only for a workspace that is missing something — the same
          `missingBillingPieces` the plan grid's caption reads — so the
          already-set-up case never meets it. It collects; `startSubscribe` is
          still the one thing that buys.
        */}
        <BillingUpgradeDialogComponent
          plan={collectingForPlan}
          interval={billingTermForPlan(collectingForPlan, interval)}
          addons={bundleAddons}
          orgId={orgId}
          profile={billingProfile}
          canManage={can('billing.manage')}
          appliedCode={appliedPromotionCode}
          onAppliedCodeChange={setAppliedPromotionCode}
          onClose={() => setCollectingForPlan(null)}
          onConfirm={async () => {
            const targetPlan = collectingForPlan
            if (!targetPlan) return
            setCollectingForPlan(null)
            await startSubscribe(targetPlan)
          }}
        />
    </>
  )
}

const Billing: NextPageWithLayout<Record<string, never>> = () => {
  return <BillingContent />
}
Billing.displayName = 'Page:Billing'

export default Billing
