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

import { trackEvent } from '@aglyn/aglyn/app-utils/analytics-events'
import * as Aglyn from '@aglyn/aglyn'
import { CardDisplay } from '@aglyn/shared-ui-jsx'
import { useSnackbar } from '@aglyn/shared-ui-snackstack'
import { Alert, Button, Chip, Stack, Typography } from '@mui/material'
import { doc } from 'firebase/firestore'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { useFirestore, useUser } from '@aglyn/tenant-feature-instance'
import { useFirestoreDoc } from '@aglyn/tenant-feature-instance'
import { useOrgPlan } from '@aglyn/tenant-feature-instance'
import {
  merchantPaymentsPlatformMode,
  merchantPaymentsStateFromProfile,
} from '@aglyn/tenant-feature-instance/hooks/merchant-payments-state'
import { pluginDocsHelp } from '@aglyn/aglyn'
import { authorizedFetch } from '@aglyn/shared-util-http/authorized-token'
import { PrerequisiteNotice } from '@aglyn/shared-ui-jsx/components/prerequisite-notice.component'
import { useCommerceEntitlement } from './entitlement-gate.component'
import CheckoutTaxBlockedNotice from './checkout-tax-blocked-notice.component'
import {
  CONNECT_REFRESH_GUARD_MS,
  CONNECT_RETURN_PARAM,
  paymentsRequirementsNotice,
  paymentsReturnResult,
  recheckPayments,
  stripeStillChecking,
  type PaymentsSyncAnswer,
} from '../../model/payments-setup-status'

/** Where the card remembers it already continued an expired Stripe link, so it never loops. */
const REFRESH_GUARD_KEY = 'aglyn.commerce.connectRefreshAt'

/** The connect return this page was opened with, read once and taken off the address. */
function useConnectReturn(): 'done' | 'refresh' | null {
  const searchParams = useSearchParams()
  const [value] = useState<'done' | 'refresh' | null>(() => {
    const raw = searchParams?.get(CONNECT_RETURN_PARAM)
    return raw === 'done' || raw === 'refresh' ? raw : null
  })
  useEffect(() => {
    // Off the address once read, so a reload or a copied link does not show
    // the result again or mint another link.
    if (!value || typeof window === 'undefined') return
    try {
      const url = new URL(window.location.href)
      url.searchParams.delete(CONNECT_RETURN_PARAM)
      window.history.replaceState(window.history.state, '', url.toString())
    } catch {
      // The result still shows; only the address keeps the parameter.
    }
  }, [value])
  return value
}

/** Whether the page is in view: a hidden tab asks Stripe nothing, and asks again when it comes back. */
function usePageVisible(): boolean {
  const [visible, setVisible] = useState(
    () => typeof document === 'undefined' || document.visibilityState !== 'hidden',
  )
  useEffect(() => {
    if (typeof document === 'undefined') return
    const update = () => setVisible(document.visibilityState !== 'hidden')
    document.addEventListener('visibilitychange', update)
    return () => document.removeEventListener('visibilitychange', update)
  }, [])
  return visible
}

/** Whether an expired link was already continued a moment ago (then the owner presses the button). */
function refreshAlreadyContinued(now: number): boolean {
  try {
    const at = Number(window.sessionStorage.getItem(REFRESH_GUARD_KEY))
    if (Number.isFinite(at) && at > 0 && now - at < CONNECT_REFRESH_GUARD_MS) return true
    window.sessionStorage.setItem(REFRESH_GUARD_KEY, String(now))
    return false
  } catch {
    // No storage: the in-page guard still stops a repeat in this page.
    return false
  }
}

export interface PaymentsSettingsCardProps {
  hostId: string
}

/** The element id the Payments card carries, for a link on the same page that lands on it (AGL-3982). */
export const PAYMENTS_SETTINGS_ANCHOR = 'store-payments'

/**
 * Merchant payments card (AGL-284): Stripe setup status for the org
 * owner (the store's own Stripe account for every new setup) + the plan's transaction-fee ladder so the
 * "upgrade to kill fees" motion (AGL-278) is visible where it matters.
 */
export function PaymentsSettingsCard(props: PaymentsSettingsCardProps) {
  const { hostId } = props
  const firestore = useFirestore()
  const { data: user } = useUser()
  const { enqueueSnackbar } = useSnackbar()
  const [busy, setBusy] = useState(false)
  /**
   * A one-time Stripe Express dashboard link, minted by the connect route on
   * request. Not persisted: login links are single-use and short-lived, so a
   * stored one would be a button that fails the second time it is pressed.
   */
  const [dashboardUrl, setDashboardUrl] = useState<string | null>(null)
  /** Back from Stripe (AGL-4245): `done` shows the result, `refresh` continues once. */
  const connectReturn = useConnectReturn()
  const [returnDismissed, setReturnDismissed] = useState(false)
  const refreshHandled = useRef(false)
  const { org, ready: planReady } = useOrgPlan(hostId)
  /** Bumped by Retry to re-subscribe the profile listen (AGL-1380). */
  const [retryNonce, setRetryNonce] = useState(0)
  const { upgradeHref } = useCommerceEntitlement(hostId, 'commerce')
  /**
   * The OWNER's profile: the Stripe account every money route charges
   * against is the one on the workspace owner's profile. Reading the
   * signed-in member's instead told an admin who is not the owner that a
   * connected store was not set up.
   */
  const ownerUid =
    typeof org?.ownerUid === 'string' && org.ownerUid ? org.ownerUid : undefined
  const { data: profile, status: profileStatus } = useFirestoreDoc<any>(
    // Held at null rather than addressed as `profiles/-pending-` — that
    // sentinel issued a guaranteed-denied read on every pre-auth mount, and
    // a denial lands in `status: 'error'`, which now means something.
    () => (ownerUid ? doc(firestore, 'profiles', ownerUid) : null),
    [firestore, ownerUid, retryNonce],
  )
  const isOwner = Boolean(org?.ownerUid && (user as any)?.uid === org.ownerUid)
  /**
   * Three outcomes, not two (AGL-1380). An absent profile doc is the value
   * BEFORE an answer as much as it is the value of a merchant who never
   * connected Stripe, so "Not set up" off a falsy `stripeChargesEnabled` is a
   * claim about this org's payment setup made without having heard back. It
   * is wrong in the direction that provokes action: the same falsy value
   * turns the button into "Set up payments", which sends a merchant who is
   * already taking money into Stripe onboarding.
   */
  const stripeState: 'pending' | 'error' | 'loaded' =
    !planReady || (ownerUid && profileStatus === 'loading')
      ? 'pending'
      : profileStatus === 'error'
        ? 'error'
        : 'loaded'
  /**
   * WHICH STRIPE WORLD THE STORED ACCOUNT BELONGS TO (AGL-2471).
   *
   * `stripeChargesEnabled: true` was the whole readiness claim, and a
   * production profile carrying it named a TEST-mode account: this card said
   * "Charges enabled" about three storefronts that could not take a single
   * payment.
   *
   * The verdict is `merchantPaymentsStateFromProfile`, the console's copy of
   * the server's `merchantAccountReadiness`, against this deployment's mode,
   * so the chip and the checkout cannot disagree. This card used to count
   * ANY recorded mode as verified, so a test account recorded as test on a
   * live deployment read "Charges enabled" and offered only "Refresh status",
   * while every sale was refused.
   */
  const platformMode = merchantPaymentsPlatformMode()
  const liveDeployment = platformMode === 'live'
  const paymentsState =
    stripeState === 'loaded'
      ? merchantPaymentsStateFromProfile(profile, platformMode)
      : null
  /** The account is in the other Stripe mode from this deployment. */
  const modeMismatch = paymentsState === 'mode-mismatch'
  /** Charges on, mode never recorded, on a live deployment. */
  const modeUnverified = paymentsState === 'mode-unverified'
  const chargesEnabled = paymentsState === 'ready'
  /** The store's own Stripe account (direct charges), or none yet: every new setup is one. */
  const ownStripeAccount =
    stripeState === 'loaded' &&
    (profile?.stripeChargeModel === 'direct' || !profile?.stripeAccountId)
  const physicalPct = Aglyn.resolveTransactionFeePct(org, 'physical')
  const digitalPct = Aglyn.resolveTransactionFeePct(org, 'digital')
  const commerceEnabled = Aglyn.checkEntitlement(org, 'commerce')

  /**
   * `continue`: the owner asked to go on with Stripe setup, so a link the
   * route answers with is followed even for an account that can already
   * take payments (Stripe asking for more before a deadline, AGL-4245).
   * Without it this is the status check the button has always been.
   */
  const handleConnect = useCallback(async (intent?: 'continue') => {
    setBusy(true)
    try {
      const response = await authorizedFetch(user, '/api/commerce/connect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ hostId }),
      })
      const payload = await response.json()
      if (response.status === 501) {
        return void enqueueSnackbar(
          'Payments are not configured on this deployment',
          { variant: 'info', persist: false },
        )
      }
      if (!response.ok) {
        return void enqueueSnackbar(payload?.error ?? 'Payment setup failed', {
          variant: 'error',
          allowDuplicate: true,
        })
      }
      if (payload.chargesEnabled) {
        // "% who connect Stripe" — a GTM plan §6 activation metric
        // (AGL-1561). Gated on the TRANSITION, not the state: this handler
        // is a re-entrant create-or-resume, so it answers `chargesEnabled:
        // true` on every subsequent visit to a connected account, and a bare
        // event here would count one merchant once per click forever.
        // `chargesEnabled` is the state read from the profile BEFORE this
        // request, so the event fires only when onboarding actually completed.
        if (!chargesEnabled) trackEvent('stripe_connected', {})
        // CHARGES AND PAYOUTS ARE TWO FLAGS, AND ONLY ONE OF THEM IS THIS
        // SENTENCE (AGL-1997). `chargesEnabled` says Stripe will let the
        // account take money; whether the money can LEAVE is `payoutsEnabled`,
        // which the route answers alongside it. Charges-yes/payouts-no is an
        // ordinary Stripe state — verification pending or lapsed, no payout
        // method — and announcing "Payments are enabled" in it is false in the
        // direction that costs the merchant: they sell believing they are
        // paid, and the funds sit in a Connect account that cannot release
        // them. Read three-valued, so only a literal `false` from Stripe
        // downgrades the claim; an absent flag means unasked, not off.
        const payoutsBlocked = payload.payoutsEnabled === false
        if (intent === 'continue' && typeof payload.url === 'string' && payload.url) {
          return void window.location.assign(payload.url)
        }
        // A WARNING THAT NAMES A PROBLEM MUST OFFER THE FIX.
        //
        // Stripe is the only place payouts can be released — an Express
        // account has no password and no direct login — so telling the
        // merchant their funds are stranded and then keeping them here is half
        // an answer. The route now mints the remediation link for exactly this
        // state; going there is the whole point of pressing the button.
        if (payoutsBlocked && payload.url) {
          return void window.location.assign(payload.url)
        }
        // Payouts are flowing, so the link is the Express dashboard: balance,
        // payout schedule, and the reason a payout failed. Held in state
        // rather than followed, because this click was a status check and
        // navigating away from one nobody asked to leave is its own defect.
        if (!payoutsBlocked && typeof payload.dashboardUrl === 'string') {
          setDashboardUrl(payload.dashboardUrl)
        }
        return void enqueueSnackbar(
          payoutsBlocked
            ? 'Connected — payouts are not released yet'
            : 'Payments are enabled',
          {
            variant: payoutsBlocked ? 'warning' : 'success',
            persist: false,
          },
        )
      }
      if (payload.url) window.location.assign(payload.url)
    } catch (error) {
      console.error(error)
      enqueueSnackbar('An error has occurred', {
        variant: 'error',
        allowDuplicate: true,
      })
    } finally {
      setBusy(false)
    }
  }, [user, hostId, chargesEnabled, enqueueSnackbar])

  /**
   * AN EXPIRED STRIPE LINK CONTINUES BY ITSELF, ONCE (AGL-4245). Stripe sends
   * the owner to `?connect=refresh` when the onboarding link had expired or
   * was already opened; the fix is a new link. Once per page and once per
   * two minutes in this tab, so a link that keeps failing leaves the owner
   * here with the button rather than bouncing between the two forever.
   */
  const ready = planReady && stripeState === 'loaded'
  useEffect(() => {
    if (connectReturn !== 'refresh' || !ready || !isOwner || refreshHandled.current) return
    refreshHandled.current = true
    if (refreshAlreadyContinued(Date.now())) return
    void handleConnect('continue')
  }, [connectReturn, ready, isOwner, handleConnect])

  /**
   * THE RESULT IS READ FROM STRIPE, AND READ AGAIN WHILE STRIPE CHECKS
   * (AGL-4061). The card follows the live profile, which the
   * `account.updated` webhook keeps; a webhook that is late, or missing on a
   * local stack, left it saying Stripe still needed details the owner had
   * just given, or "Not set up" for an account Stripe had enabled. So the
   * owner's card asks Stripe (`sync`, which records what Stripe says now and
   * mints nothing) back from Stripe's form (`?connect=done`) and on opening
   * for a store with an account that is not ready; while Stripe is still
   * checking it asks again (quick at first, then every 30 seconds, for up to
   * 15 minutes) while the page is in view, and after that says Stripe is
   * still checking, with Check again. The profile listen redraws the rest.
   */
  const pageVisible = usePageVisible()
  const [recheckRun, setRecheckRun] = useState(0)
  const [syncing, setSyncing] = useState(false)
  const [syncAnswer, setSyncAnswer] = useState<PaymentsSyncAnswer | null>(null)
  const [recheckWaitedOut, setRecheckWaitedOut] = useState(false)
  const [rechecking, setRechecking] = useState(false)
  /** The store has a Stripe account that is not ready: worth asking Stripe about. */
  const accountNotReady = paymentsState === 'charges-disabled'
  const openSynced = useRef(false)
  useEffect(() => {
    if (!ready || !isOwner || openSynced.current || connectReturn === 'refresh') return
    if (connectReturn !== 'done' && !accountNotReady) return
    openSynced.current = true
    setRecheckRun((run) => run + 1)
  }, [connectReturn, ready, isOwner, accountNotReady])
  // Back in view with the account still not ready: Stripe may have answered meanwhile.
  const wasVisible = useRef(pageVisible)
  useEffect(() => {
    const cameBack = pageVisible && !wasVisible.current
    wasVisible.current = pageVisible
    if (cameBack && ready && isOwner && accountNotReady && openSynced.current) {
      setRecheckRun((run) => run + 1)
    }
  }, [pageVisible, ready, isOwner, accountNotReady])
  // The signed-in person, read when a check is sent: a fresh user object must not restart a run.
  const userRef = useRef(user)
  userRef.current = user
  useEffect(() => {
    if (recheckRun === 0 || !pageVisible) return
    let cancelled = false
    const timers = new Set<ReturnType<typeof setTimeout>>()
    const wakers = new Set<() => void>()
    setRechecking(true)
    setRecheckWaitedOut(false)
    void recheckPayments({
      sync: async () => {
        const response = await authorizedFetch(userRef.current, '/api/commerce/connect', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ hostId, sync: true }),
        })
        if (!response.ok) throw new Error(`Payments status check answered ${response.status}`)
        return (await response.json()) as PaymentsSyncAnswer
      },
      onChecking: (checking) => {
        if (!cancelled) setSyncing(checking)
      },
      onStatus: (answer) => {
        if (!cancelled) setSyncAnswer(answer)
      },
      cancelled: () => cancelled,
      // Leaving ends the wait at once rather than after it.
      sleep: (ms) =>
        new Promise<void>((done) => {
          const timer = setTimeout(() => {
            timers.delete(timer)
            wakers.delete(done)
            done()
          }, ms)
          timers.add(timer)
          wakers.add(done)
        }),
    })
      .then((end) => {
        if (!cancelled && end === 'waited-out') setRecheckWaitedOut(true)
      })
      .catch((error) => console.warn('Payments status check with Stripe failed', error))
      .finally(() => {
        if (!cancelled) setRechecking(false)
      })
    return () => {
      cancelled = true
      timers.forEach(clearTimeout)
      wakers.forEach((wake) => wake())
      setSyncing(false)
      setRechecking(false)
    }
  }, [recheckRun, pageVisible, hostId])
  /** What Stripe last said, while the profile still says not ready: it is checking the owner's details. */
  const stripeVerifying =
    stripeState === 'loaded' &&
    !chargesEnabled &&
    !modeMismatch &&
    !modeUnverified &&
    stripeStillChecking(syncAnswer)
  /** The re-checks ran out while Stripe was still checking, and nothing is asking now. */
  const stripePending = stripeVerifying && recheckWaitedOut && !rechecking
  /** Asking Stripe now, or Stripe still checking within the run: never a stale "Not set up". */
  const checkingStripe =
    stripeState === 'loaded' &&
    !chargesEnabled &&
    !modeMismatch &&
    !modeUnverified &&
    ((syncing && !syncAnswer) || (stripeVerifying && !stripePending))

  /** What Stripe still needs, as a standing notice (AGL-4245). */
  const requirementsNotice =
    stripeState === 'loaded' && !modeMismatch && !modeUnverified
      ? paymentsRequirementsNotice(profile)
      : null
  /** The result of coming back from Stripe, from the live profile; Stripe's own word on checking wins over it. */
  const returnResult =
    !returnDismissed &&
    !stripeVerifying &&
    stripeState === 'loaded' &&
    !modeMismatch &&
    !modeUnverified &&
    !requirementsNotice
      ? connectReturn === 'done'
        ? paymentsReturnResult(profile, chargesEnabled)
        : connectReturn === 'refresh' && !chargesEnabled
          ? {
              severity: 'info' as const,
              text: 'The Stripe page had expired. Continue setup to pick up where you left off.',
              continueSetup: true,
            }
          : null
      : null
  const continueButton = isOwner ? (
    <Button
      color="inherit"
      size="small"
      disabled={busy}
      onClick={() => void handleConnect('continue')}
    >
      {busy ? 'Opening Stripe…' : 'Continue setup'}
    </Button>
  ) : undefined

  return (
    <CardDisplay
      id={PAYMENTS_SETTINGS_ANCHOR}
      header={'Payments'}
      help={pluginDocsHelp('commerceEndToEnd', {
        anchor: '#1-connect-payments',
      })}
      contentGutterX
      contentGutterY
    >
      <Stack spacing={1.5}>
        <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
          <Typography variant="body2" sx={{ flex: 1 }}>
            {'Stripe account'}
          </Typography>
          {/*
            No chip at all on error: both labels it could carry — "Charges
            enabled" and "Not set up" — assert something we failed to find
            out. Whatever Stripe is doing right now it carries on doing.
          */}
          {stripeState === 'error' ? null : (
            <Chip
              size="small"
              label={
                stripeState === 'pending' || checkingStripe
                  ? 'Checking…'
                  : chargesEnabled
                    ? 'Charges enabled'
                    : modeMismatch
                      ? liveDeployment
                        ? 'Test account'
                        : 'Live account'
                      : modeUnverified
                        ? 'Not verified'
                        : stripePending
                          ? 'Pending'
                          : 'Not set up'
              }
              color={
                stripeState === 'pending'
                  ? 'default'
                  : checkingStripe || stripePending
                    ? 'info'
                    : chargesEnabled
                      ? 'success'
                      : modeMismatch || modeUnverified
                        ? 'error'
                        : 'warning'
              }
              variant="outlined"
            />
          )}
        </Stack>
        {stripeState === 'error' ? (
          <Alert
            severity="error"
            action={
              <Button
                color="inherit"
                size="small"
                onClick={() => setRetryNonce((n) => n + 1)}
              >
                {'Retry'}
              </Button>
            }
          >
            {'We couldn’t load your payment setup. This says nothing about ' +
              'whether payments are on — we could not reach the setting to ' +
              'find out. Nothing has changed.'}
          </Alert>
        ) : null}
        {/*
          Every line below reads the plan, and an org doc still in flight
          resolves to the FREE tier (AGL-1064) — which would flash "Selling
          requires a paid plan" and the wrong fee percentages at a paying
          seller, then correct itself. Say nothing until it is known.
        */}
        {!planReady ? (
          <Typography variant="body2" color="text.secondary">
            {'Checking your plan…'}
          </Typography>
        ) : (
          <>
            {!commerceEnabled ? (
              <PrerequisiteNotice href={upgradeHref} actionLabel="See plans">
                {
                  'Selling needs a paid plan. Choose one on Billing, then connect Stripe here.'
                }
              </PrerequisiteNotice>
            ) : null}
            {/*
                THE LEGAL NAME, not the org's resolved `productName`
                (AGL-2351). This sentence says who takes money off the
                merchant's own Stripe account, and the application fee lands in
                the platform Stripe account — held by the operating entity, not
                by a white-label agency reselling the console. Naming the
                agency here would assert a fee relationship that does not
                exist. `PLATFORM_BRAND_LEGAL_NAME` still configures cleanly for
                a self-host operator, who really is the entity collecting it.
            */}
            <Typography variant="body2" color="text.secondary">
              {'Buyers pay on your own Stripe account; ' +
                `${Aglyn.PLATFORM_BRAND_LEGAL_NAME} collects a platform fee ` +
                'per sale based on your plan:'}
            </Typography>
            {/* The DIGITAL rate is not products-only (AGL-2315). A paid
                booking is a service sale and resolves through the same
                `'service'`/digital axis, so a bookings-only merchant pays this
                exact number — and this card was the one place they could read
                their own rate while naming only "products". Stated here rather
                than adding a third figure: it is one rate, not two. */}
            <Typography variant="body2">
              {`Physical products: ${physicalPct}% · Digital products, ` +
                `services & bookings: ${digitalPct}%`}
              {physicalPct > 0 || digitalPct > 0 ? (
                <Typography
                  component="span"
                  variant="caption"
                  color="text.secondary"
                >
                  {' — higher plans reduce fees to 0%'}
                </Typography>
              ) : null}
            </Typography>
            {/* CARD PROCESSING, PASSED THROUGH AT COST (AGL-2152).

                Unconditional, including on the 0% plans, because it is
                exactly those plans where the merchant would otherwise read
                "0%" and be surprised by a deduction. Their PLATFORM fee
                really is zero — the figure below is Stripe's own charge for
                taking the payment, which every storefront sale incurs and
                which used to be absorbed silently out of the platform's
                balance rather than passed through.

                One rate, online and on a card reader (AGL-4198): no checkout
                on a site offers buy-now-pay-later. Stripe's payout charge and
                Stripe Tax come out of the platform fee first; a fee too small
                to cover them is topped up to what Stripe charges, never more. */}
            {/* DIRECT CHARGES: the store's own Stripe account. Stripe bills
                its processing (and Stripe Tax) to that account itself, so
                nothing is passed through and the platform fee above is the
                whole of what the platform takes. Also the wording before
                payments are set up, because every new setup is that kind of
                account; an account that already exists keeps its own shape,
                so a platform-managed one keeps the pass-through paragraph. */}
            {ownStripeAccount ? (
              <Typography variant="body2" color="text.secondary">
                {'Card processing is billed by Stripe straight to your Stripe ' +
                  'account at Stripe’s standard rates, online and on a card ' +
                  'reader, along with Stripe Tax if you use it. It is separate ' +
                  `from the platform fee and is not a ${Aglyn.PLATFORM_BRAND_LEGAL_NAME} ` +
                  'charge. Refunds, disputes and payouts are handled on your ' +
                  'Stripe account.'}
              </Typography>
            ) : (
              <Typography variant="body2" color="text.secondary">
                {'Card processing is passed through at cost on top of that: ' +
                  `${Aglyn.SALE_PROCESSING_PERCENT}% + ${Aglyn.SALE_PROCESSING_FIXED_CENTS}¢ per card sale, ` +
                  'online or on a card reader, what Stripe charges to take the payment. It is not a ' +
                  `${Aglyn.PLATFORM_BRAND_LEGAL_NAME} margin. Where the platform fee is smaller than ` +
                  `what Stripe charges to pay you out (${Aglyn.CONNECT_PAYOUT_PERCENT}% + ` +
                  `${Aglyn.CONNECT_PAYOUT_FIXED_CENTS}¢ a payout, and ${Aglyn.STRIPE_TAX_PERCENT}% where ` +
                  'Stripe Tax works out the tax), the fee is that cost instead.'}
              </Typography>
            )}
            {/* WHICH REGISTER TENDERS CARRY THE FEE, AND HOW EACH IS
                COLLECTED (AGL-2111, AGL-4036).

                Card and room-charge payments at the register carry the fee;
                cash, gift cards and store credit carry none
                (`CommerceModel.paymentCarriesPlatformFee`). A room charge's
                fee leaves by a door the merchant has never seen money leave
                by, their monthly invoice, so it is said here BEFORE it
                appears there.

                Shown only when a rate actually applies: on a 0% plan there is
                nothing to collect either way, and the paragraph would be noise
                on the card of the merchants who upgraded to escape fees. */}
            {physicalPct > 0 || digitalPct > 0 ? (
              <Typography variant="body2" color="text.secondary">
                {'At the register, cash, gift card and store credit payments ' +
                  'carry no fee. On card payments it is deducted from your ' +
                  'Stripe payout; on room-charge payments there is no payout to ' +
                  'deduct from, so it is added to your monthly ' +
                  `${Aglyn.PLATFORM_BRAND_LEGAL_NAME} invoice instead.`}
              </Typography>
            ) : null}
          </>
        )}
        {/*
          AGL-2471: connected, and refused by every money door because the
          account was never verified against this deployment's Stripe mode.
          "Not set up" would be a lie in the other direction — the merchant
          did set something up — so the card names what is actually wrong and
          what to do about it.
        */}
        {modeUnverified ? (
          <Alert severity="error">
            {'Your Stripe account has not been verified for payments on ' +
              'this site, so sales will be refused. Set up payments again ' +
              'to verify it — if it was connected against Stripe test mode, ' +
              'you will need to connect a live account.'}
          </Alert>
        ) : null}
        {/*
          The account is PROVEN to be in the other Stripe mode: on a live
          deployment, a test account, which can never take a real payment and
          which the live key cannot even read. Set up payments creates a new
          account in this deployment's mode (the connect route keeps the old
          id on the profile), so the alert names that as the fix.
        */}
        {modeMismatch ? (
          <Alert severity="error">
            {liveDeployment
              ? 'The connected Stripe account is a test account, so this ' +
                'store can’t take real payments and every sale is refused. ' +
                'Live payments need a live Stripe account: set up payments ' +
                'to connect one.'
              : 'The connected Stripe account is a live account, and this ' +
                'site takes test payments only, so every sale is refused. ' +
                'Set up payments to connect a test account.'}
          </Alert>
        ) : null}
        {/*
          The button's own label is a claim — "Set up payments" tells the
          owner they have none. Withheld until the answer is in, for the same
          reason as the chip (AGL-1380); on error the Retry above is the only
          action offered, because acting on a setup we could not read is how
          a connected merchant gets sent back through onboarding.
        */}
        {/*
          WHERE THE MONEY STOPPED. Mirrored onto this profile by the
          `payout.failed` handler and retired by the next successful payout, so
          it names a live problem rather than a scar. Without it a merchant sold
          into an account that could not release the funds and the card said
          "Payments are enabled" the whole time — the storefront looked healthy
          from every angle available to them.
        */}
        {/*
          BACK FROM STRIPE, AND WHAT IT STILL NEEDS (AGL-4245). The return
          used to land on Catalog with nothing reading it, so finishing (or
          leaving) Stripe's form showed nothing. Both read the live profile,
          so the words change by themselves when Stripe's update lands. The
          standing notice wins over the return result: one message, one
          button.
        */}
        {requirementsNotice ? (
          <Alert
            severity={requirementsNotice.severity}
            variant="outlined"
            action={requirementsNotice.continueSetup ? continueButton : undefined}
          >
            {requirementsNotice.text}
          </Alert>
        ) : null}
        {stripeVerifying && !requirementsNotice ? (
          <Alert
            severity="info"
            action={
              stripePending ? (
                <Button color="inherit" size="small" onClick={() => setRecheckRun((run) => run + 1)}>
                  {'Check again'}
                </Button>
              ) : undefined
            }
          >
            {stripePending
              ? 'Stripe is still checking your details. Check again in a few minutes.'
              : 'Stripe is checking your details. This usually takes a minute.'}
          </Alert>
        ) : null}
        {returnResult ? (
          <Alert
            severity={returnResult.severity}
            onClose={returnResult.continueSetup ? undefined : () => setReturnDismissed(true)}
            action={returnResult.continueSetup ? continueButton : undefined}
          >
            {returnResult.text}
          </Alert>
        ) : null}
        <CheckoutTaxBlockedNotice hostId={hostId} />
        {stripeState === 'loaded' && profile?.lastPayoutFailureAtMs ? (
          <Alert severity="warning" variant="outlined">
            {`A payout of $${(
              Number(profile.lastPayoutFailureCents ?? 0) / 100
            ).toFixed(2)} did not reach your bank on ${new Date(
              Number(profile.lastPayoutFailureAtMs),
            ).toLocaleDateString()} — ${String(
              profile.lastPayoutFailureReason ?? 'Stripe did not say why',
            )} The money is still in your Stripe account. Open Stripe to fix your payout details.`}
          </Alert>
        ) : null}
        {!planReady || stripeState !== 'loaded' ? null : isOwner ? (
          <>
            {/* While Stripe checks what the owner already sent there is nothing to set up: Check again is the action. */}
            {stripeVerifying ? null : (
              <Button
                size="small"
                variant={chargesEnabled ? 'text' : 'contained'}
                color="primary"
                disabled={busy}
                onClick={() => void handleConnect()}
                sx={{ alignSelf: 'flex-start' }}
              >
                {chargesEnabled
                  ? 'Refresh status'
                  : busy
                    ? 'Opening Stripe…'
                    : 'Set up payments'}
              </Button>
            )}
            {/*
            Where the money actually is. Aglyn records none of it —
            no balance, no payout schedule, and no `payout.failed` handling
            anywhere — so a merchant whose payout bounced has no way to learn
            that from this console. An Express account has no direct login
            either, which leaves a link minted by the platform as the only
            route in. `target="_blank"` because it leaves the app entirely.
          */}
            {dashboardUrl ? (
              <Button
                size="small"
                variant="text"
                color="primary"
                href={dashboardUrl}
                target="_blank"
                rel="noopener noreferrer"
                sx={{ alignSelf: 'flex-start' }}
              >
                {'View payouts in Stripe'}
              </Button>
            ) : null}
          </>
        ) : (
          <Typography variant="caption" color="text.secondary">
            {'Only the organization owner can set up payments.'}
          </Typography>
        )}
      </Stack>
    </CardDisplay>
  )
}
PaymentsSettingsCard.displayName = 'PaymentsSettingsCard'

export default PaymentsSettingsCard
