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

import type { AglynOrgBilling } from '@aglyn/aglyn'
import {
  checkEntitlement,
  contractInfraBilledRatesUsd,
  readOrgContract,
} from '@aglyn/aglyn/app-utils/plan-entitlements'
import { analyticsBandwidthReading } from '@aglyn/aglyn/app-utils/media-bandwidth'
import { ORIGIN_MEDIA_BANDWIDTH_WEIGHT } from '@aglyn/aglyn/app-utils/plan-entitlements'
import {
  billsOrgLibraryStorage,
  estimateMonthlyUsageCost,
  hostMeterReadings,
  type HostUsageSnapshot,
  METERED_BILLED_RATES_USD,
  METERED_MARKUP,
  meteredBands,
  meteredBilledRateUsd,
} from '../../utils/usage-metering'
import { Stack, Typography } from '@mui/material'
import { collection, doc, getDoc, getDocs, query, where } from 'firebase/firestore'
import { documentId } from 'firebase/firestore'
import { Fragment, useEffect, useState } from 'react'
import { useFirestore, useUser } from '@aglyn/tenant-feature-instance'
import { authorizedFetch } from '@aglyn/shared-util-http/authorized-token'

export interface BillingMeteredEstimateProps {
  hosts: any[]
  /**
   * The org, for its included bands. Without it the estimate resolves as
   * free and shows $0 — deliberately, so a loading org can never flash a
   * charge (`feedback_loading_default_answers_a_question`).
   */
  org?: Partial<AglynOrgBilling> | null
}

/**
 * What `/api/billing/usage-config` answered: the raw
 * `BILL_ORG_LIBRARY_STORAGE_FROM` value, or `'unknown'` when the route could
 * not be reached — in which case the card fails HIGH (includes the library),
 * because understating the invoice is the one direction it must never be
 * wrong in.
 */
type UsageConfig = { orgLibraryBilledFrom: string | null } | 'unknown'

/**
 * A rate, at the precision it is actually charged at.
 *
 * `$0.0338/GB-month` reads `$0.03` at two decimal places and a per-unit
 * page view or submission reads `$0.00`, so the currency default would
 * misstate every metered rate on the platform. Four decimals covers all
 * three, and the trailing
 * zeros PAST THE CENT are stripped so `$0.3600` does not read as spurious
 * precision — but a rate is never shorter than the cent, so `$0.8000` reads
 * `$0.80`, the figure `/pricing` states, and not `$0.8`.
 */
function rateText(usd: number): string {
  const [whole, fraction = ''] = usd.toFixed(4).split('.')
  return `$${whole}.${fraction.replace(/0+$/, '').padEnd(2, '0')}`
}

/** "a", "a and b", "a, b and c" — the house style has no serial comma. */
function listInProse(items: readonly string[]): string {
  return items.length < 2
    ? (items[0] ?? '')
    : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`
}

/**
 * A charge, at the precision an INVOICE is denominated in.
 *
 * Two decimals, because that is the unit money settles in — but a real charge
 * below a cent is reported as `<$0.01` rather than as `$0.00`. Printing
 * `$0.00 billable` beside a non-zero total is the contradiction a customer
 * would (correctly) read as a broken number; the meters sum before the total
 * is rounded, so a dimension can genuinely contribute less than a cent.
 */
function chargeText(usd: number): string {
  if (usd > 0 && usd < 0.005) return '<$0.01'
  return `$${usd.toFixed(2)}`
}

/**
 * Month-to-date metered cost estimate (AGL-41): mirrors the report-usage
 * rollup's math (shared `estimateMonthlyUsageCost`) over the same counters
 * so workspaces see the number before it lands on an invoice.
 *
 * Shares the included-band subtraction with the rollup (AGL-1280) rather
 * than reproducing it — the whole point of this card is that it agrees with
 * the invoice, and it could only do that by accident while it priced from
 * unit zero and the published terms promised overage-only.
 *
 * Since AGL-1473's console half it also reads `orgs/{id}/counters/media` —
 * the ORG LIBRARY's stored bytes, which belong to no site and were invisible
 * to a host-only sum. Exactly the rollup's shape: the library is one more
 * `HostUsageSnapshot`, and TWO estimates come out. The truth (with the
 * library) drives every usage figure; what an INVOICE may see excludes the
 * library until `BILL_ORG_LIBRARY_STORAGE_FROM` names a month at or before
 * this one, decided by the same `billsOrgLibraryStorage` the rollup calls
 * over the same raw value (served by `/api/billing/usage-config`).
 */
export function BillingMeteredEstimateComponent(
  props: BillingMeteredEstimateProps,
) {
  const { hosts, org } = props
  const firestore = useFirestore()
  const { data: user } = useUser()
  const [snapshots, setSnapshots] = useState<HostUsageSnapshot[] | null>(null)
  /**
   * The org library's `counters/media.bytes`. `null` until it is KNOWN —
   * a denied read stays null and holds the loading state, because a card
   * that renders a host-only figure after a failed org read has quietly
   * reintroduced the understatement (the billing-usage posture: better
   * "Calculating…" than a number that is low).
   */
  const [orgLibraryBytes, setOrgLibraryBytes] = useState<number | null>(null)
  /**
   * The org library's video and file DELIVERY this month (AGL-3474), which
   * the media CDN counts on the org's own day documents. `null` until known,
   * for the reason `orgLibraryBytes` is.
   */
  const [orgLibraryDelivery, setOrgLibraryDelivery] =
    useState<HostUsageSnapshot | null>(null)
  const [config, setConfig] = useState<UsageConfig | null>(null)
  const month = new Date().toISOString().slice(0, 7)
  const orgId = (org as any)?.$id as string | undefined

  useEffect(() => {
    let active = true
    void Promise.all(
      (hosts ?? []).map(async (host: any): Promise<HostUsageSnapshot> => {
        // Each metered band's per-site counter, beside the platform's two.
        const counterNames = meteredBands().map((band) => band.hostCounter)
        const [media, analytics, ...counters] = await Promise.all([
          getDoc(
            doc(firestore, 'hosts', host.$id, 'counters', 'media'),
          ).catch(() => null),
          getDocs(
            query(
              collection(firestore, 'hosts', host.$id, 'analytics'),
              where(documentId(), '>=', `${month}-01`),
              where(documentId(), '<=', `${month}-31`),
            ),
          ).catch(() => null),
          ...counterNames.map((name) =>
            getDoc(doc(firestore, 'hosts', host.$id, 'counters', name)).catch(
              () => null,
            ),
          ),
        ])
        // Page views plus the site's counted video and file delivery, in
        // views (AGL-3474) — what the rollup reads off the same documents.
        const bandwidth = analyticsBandwidthReading(analytics?.docs ?? [])
        return {
          storageBytes: Number(media?.get('bytes') ?? 0),
          meters: hostMeterReadings((name) =>
            counters[counterNames.indexOf(name)]?.get(month),
          ),
          pageViews: bandwidth.meteredPageViews,
          mediaBandwidthBytes: bandwidth.mediaBytes,
        }
      }),
    ).then((usage) => {
      if (active) setSnapshots(usage)
    })
    return () => {
      active = false
    }
  }, [hosts, firestore, month])

  // The ORG LIBRARY's bytes (AGL-1473). A missing counter is a true zero —
  // the org has never uploaded to its library — but a FAILED read is not,
  // so only the resolved path ever sets a number. An org without an id
  // resolves free and meters nothing, so its library is zero by definition.
  useEffect(() => {
    if (!orgId) {
      setOrgLibraryBytes(0)
      return
    }
    let active = true
    void getDoc(doc(firestore, 'orgs', orgId, 'counters', 'media'))
      .then((counter) => {
        if (active) setOrgLibraryBytes(Number(counter.get('bytes') ?? 0))
      })
      .catch(() => {
        // Held at null: the card keeps "Calculating…" rather than publishing
        // a host-only sum as if it were the org's storage.
      })
    return () => {
      active = false
    }
  }, [firestore, orgId])

  // The org library's delivery (AGL-3474), on the same terms as its bytes:
  // known or held at null. Billed past the band whatever the storage switch
  // says — it is bandwidth, not storage.
  useEffect(() => {
    if (!orgId) {
      setOrgLibraryDelivery({ storageBytes: 0, pageViews: 0 })
      return
    }
    let active = true
    void getDocs(
      query(
        collection(firestore, 'orgs', orgId, 'analytics'),
        where(documentId(), '>=', `${month}-01`),
        where(documentId(), '<=', `${month}-31`),
      ),
    )
      .then((days) => {
        const bandwidth = analyticsBandwidthReading(days.docs)
        if (active) {
          setOrgLibraryDelivery({
            storageBytes: 0,
            pageViews: bandwidth.meteredPageViews,
            mediaBandwidthBytes: bandwidth.mediaBytes,
          })
        }
      })
      .catch(() => {
        // Held at null, as the library's bytes are.
      })
    return () => {
      active = false
    }
  }, [firestore, orgId, month])

  // Whether THIS month's invoice includes the library — a server env var
  // (`BILL_ORG_LIBRARY_STORAGE_FROM`) this client component cannot read, so
  // it is fetched once and evaluated through the same
  // `billsOrgLibraryStorage` the rollup uses. Unreachable ⇒ 'unknown' ⇒ the
  // estimate INCLUDES the library: at worst it overstates, never under.
  useEffect(() => {
    let active = true
    void (async () => {
      try {
        const response = await authorizedFetch(
          user,
          '/api/billing/usage-config',
        )
        if (!response.ok) throw new Error(`usage-config ${response.status}`)
        const payload = await response.json()
        if (active) {
          setConfig({
            orgLibraryBilledFrom:
              typeof payload?.orgLibraryBilledFrom === 'string'
                ? payload.orgLibraryBilledFrom
                : null,
          })
        }
      } catch {
        if (active) setConfig('unknown')
      }
    })()
    return () => {
      active = false
    }
  }, [user])

  const ready =
    snapshots !== null &&
    orgLibraryBytes !== null &&
    orgLibraryDelivery !== null &&
    config !== null
  const orgLibrary: HostUsageSnapshot = {
    storageBytes: orgLibraryBytes ?? 0,
    pageViews: 0,
  }
  // Every site and the org library's delivery: billed on the same terms.
  const deliveredUsage = [
    ...(snapshots ?? []),
    ...(orgLibraryDelivery ? [orgLibraryDelivery] : []),
  ]
  // TWO estimates, the rollup's exact split (AGL-1473): `estimate` is the
  // TRUTH — every byte the org stores — and drives the usage lines.
  // `billedEstimate` is what the INVOICE will see, and it excludes the org
  // library's STORAGE until the switch covers this month.
  const estimate = estimateMonthlyUsageCost([...deliveredUsage, orgLibrary], org)
  const libraryBilled =
    config === 'unknown'
      ? true
      : config
        ? billsOrgLibraryStorage(month, config.orgLibraryBilledFrom)
        : true
  const billedEstimate = libraryBilled
    ? estimate
    : estimateMonthlyUsageCost(deliveredUsage, org)
  const { included } = estimate
  const orgLibraryGb = (orgLibraryBytes ?? 0) / (1024 * 1024 * 1024)
  /**
   * What the org library's share of the "Storage" row means (AGL-3479).
   *
   * The library has no allowance of its own. Since AGL-2075 ingress measures
   * every site's library and the org's against ONE band — the
   * `hostLimit × storagePerHostMb` the row above is "of", resolved by
   * `resolveOrgMediaBand` — so the caption names the library's bytes as part
   * of that pool and never "of" a figure.
   *
   * What happens AT the band is the gate's answer (`mediaStorageGate`), not
   * one sentence for every plan: an unmetered plan refuses past it, a metered
   * plan accepts and bills — and while the library's storage is not yet on
   * the invoice (`libraryBilled` false), uploads into it are refused at the
   * band like Free's, because there is no price to attach. An unlimited band
   * stops nothing.
   */
  const orgLibraryCaption = (() => {
    const share =
      `Includes ${orgLibraryGb.toFixed(2)} GB in your organization library, ` +
      'which shares this allowance with your sites.'
    if (!Number.isFinite(included.storageGb)) return share
    if (!included.metered) {
      return `${share} New uploads stop when your workspace reaches it.`
    }
    return libraryBilled
      ? share
      : `${share} Organization-library storage is measured but not yet ` +
          'billed, so uploads into it stop at the allowance for now.'
  })()
  // `UNLIMITED` is Infinity, and a band derived from it stays Infinity —
  // `Number.isFinite` catches both that and a NaN from bad override data.
  const band = (value: number, digits = 0) =>
    Number.isFinite(value) ? value.toFixed(digits) : '∞'
  // An annual subscription used to carry no metered item at all, and this
  // caption said so: AGL-1340 attached the monthly-only `aglyn_metered_usage`
  // to monthly checkouts, because Stripe forbids mixed intervals on one
  // subscription. AGL-1280 minted `aglyn_metered_usage_yearly` on the same
  // meter, so both intervals now carry one and the caption states CADENCE
  // instead of absence.
  //
  // Cadence, not "billed monthly", because the meter aggregates over the
  // SUBSCRIPTION PERIOD: an annual subscription's overage accrues across the
  // year and settles once, on the renewal invoice. Telling an annual customer
  // their usage is "billed monthly" would be a different wrong answer from
  // the one this replaces.
  //
  // Deliberately keyed off the subscription's own interval rather than off
  // `STRIPE_PRICE_METERED{,_YEARLY}`: this is a client component and cannot
  // read a server env var. The two must therefore be set together — see
  // docs/STRIPE_GO_LIVE.md §5 step 6, which says set both or neither. Setting
  // only the monthly one puts this caption back in the position of promising
  // annual customers a settlement that never arrives.
  const annual = (org as any)?.subscription?.interval === 'year'
  /*
   * A Custom contract's own terms (AGL-4233). A deal that negotiated a
   * page-view, media-storage or form-submission rate is CHARGED that rate, so
   * every label below prints it: a customer must never read a published rate
   * that is not the one on their invoice. And a contract's usage invoices
   * monthly on its own invoice, yearly deal or not, so the annual sentence
   * does not apply to it.
   */
  const contract = readOrgContract(org)
  const negotiated: Readonly<Record<string, number | undefined>> =
    contractInfraBilledRatesUsd(org)
  const negotiatedAny = Object.keys(negotiated).length > 0
  const chargedRate = (rate: string, published: number): number =>
    negotiated[rate] ?? published
  /** Every meter in running prose: "storage, bandwidth and form submissions". */
  // The meters this workspace can run up: a band behind a feature it lacks
  // (AGL-4251, Phone's texts without the Phone add-on) is not its meter.
  const shownMeters = meteredBands().filter(
    (metered) => !metered.feature || checkEntitlement(org as never, metered.feature),
  )
  const meteredNouns = listInProse([
    'storage',
    'bandwidth',
    ...shownMeters.map((metered) => metered.metered.noun),
  ])

  /**
   * One metered dimension: used of included, with any billable excess as its
   * own warning-coloured span (sibling inline spans — two-tone text) so the
   * included portion and the part that costs money read apart at a glance.
   * The excess comes off `billedEstimate`, so what is called "billable" is
   * exactly what the dollars above price.
   */
  const usageRow = (
    label: string,
    used: string,
    includedBand: string,
    billable: number,
    billableText: string,
    /** The published overage price for this meter's unit, already marked up. */
    unitRate: string,
    /** This meter's own share of the charge above, in USD after markup. */
    chargeUsd: number,
  ) => (
    <Typography variant="body2" color="text.secondary">
      {`${label}: ${used} of ${includedBand}`}
      {included.metered && billable > 0 ? (
        <Typography
          component="span"
          variant="body2"
          sx={{ color: 'warning.main' }}
        >
          {` · ${billableText} billable at ${unitRate} ≈ ${chargeText(chargeUsd)}`}
        </Typography>
      ) : included.metered ? (
        // Inside the band. The rate still shows, because the question a
        // customer asks about a meter they are NOT over is "what happens if I
        // go over" — and a price learned only by crossing the line is the
        // learn-your-cap-by-refusal shape one surface over.
        <Typography component="span" variant="body2">
          {` · ${unitRate} past the band`}
        </Typography>
      ) : null}
    </Typography>
  )

  return (
    <Stack spacing={0.5}>
      <Typography variant="h5">
        {ready
          ? `$${(billedEstimate.billedCents / 100).toFixed(2)}`
          : 'Calculating…'}
      </Typography>
      {ready && included.metered && billedEstimate.billedCents === 0 ? (
        // Reassurance is the feature: most orgs live inside their bands, and
        // "no surprise bill" is the whole reason this card exists.
        <Typography variant="body2" sx={{ color: 'success.main' }}>
          {"You're within your plan's included usage — no metered charges " +
            'this period.'}
        </Typography>
      ) : null}
      <Typography variant="caption" color="text.secondary">
        {`Month to date (${month})`}
      </Typography>
      {/* No usage rows until the counters and the billing switch are known —
          a row of zeros during loading is a wrong answer wearing a default
          (`feedback_loading_default_answers_a_question`). */}
      {ready ? (
        <>
          {usageRow(
            'Storage',
            estimate.storageGb.toFixed(2),
            `${band(included.storageGb, 2)} GB`,
            billedEstimate.billableStorageGb,
            `${billedEstimate.billableStorageGb.toFixed(2)} GB`,
            `${rateText(
              chargedRate('storagePerGbMonth', METERED_BILLED_RATES_USD.storagePerGbMonth),
            )}/GB-month`,
            // From `billedEstimate`, not `estimate`: what is called billable
            // must be exactly what the dollars at the top of the card price,
            // and those two differ whenever the org library is measured but
            // not yet invoiced.
            billedEstimate.billableUsdByMeter.storage,
          )}
          {orgLibraryGb > 0 ? (
            <Typography variant="caption" color="text.secondary">
              {orgLibraryCaption}
            </Typography>
          ) : null}
          {usageRow(
            'Page views',
            Math.round(estimate.pageViews).toLocaleString(),
            band(included.pageViews),
            billedEstimate.billablePageViews,
            Math.ceil(billedEstimate.billablePageViews).toLocaleString(),
            // Per 1,000, not per view: the per-view price is $0.00036, which
            // reads as zero at any precision a customer would trust.
            `${rateText(
              chargedRate('perPageView', METERED_BILLED_RATES_USD.perPageView) * 1000,
            )} per 1,000`,
            billedEstimate.billableUsdByMeter.pageViews,
          )}
          {estimate.mediaBandwidthBytes > 0 ? (
            // Video and files are counted in page views at their weight
            // (AGL-3474), so the row above already prices them; this says how
            // much of it they are, as served.
            <Typography variant="caption" color="text.secondary">
              {`Includes ${(
                estimate.mediaBandwidthBytes /
                (1024 * 1024 * 1024)
              ).toFixed(2)} GB of video, audio and files served from your ` +
                `media library, which count ${ORIGIN_MEDIA_BANDWIDTH_WEIGHT}× ` +
                'toward bandwidth because serving them costs more than ' +
                'serving pages.'}
            </Typography>
          ) : null}
          {shownMeters.map((metered) => (
            <Fragment key={metered.id}>
              {usageRow(
                metered.label,
                (estimate.meters[metered.id] ?? 0).toLocaleString(),
                band(included.meters[metered.id] ?? 0),
                billedEstimate.billableMeters[metered.id] ?? 0,
                Math.ceil(
                  billedEstimate.billableMeters[metered.id] ?? 0,
                ).toLocaleString(),
                `${rateText(
                  chargedRate(metered.metered.rate, meteredBilledRateUsd(metered)) *
                    metered.metered.quotedPer,
                )} per ${metered.metered.quotedPer.toLocaleString()}`,
                billedEstimate.billableUsdByMeter[metered.id] ?? 0,
              )}
            </Fragment>
          ))}
        </>
      ) : null}
      <Typography variant="caption" color="text.secondary">
        {included.metered
          ? `Only usage beyond your plan's included ${meteredNouns} is ` +
            (negotiatedAny
              ? 'metered, at the rates in your agreement where it names one ' +
                `and otherwise at our cost + ${Math.round((METERED_MARKUP - 1) * 100)}% ` +
                'after card fees. '
              : `metered, at our cost + ${Math.round((METERED_MARKUP - 1) * 100)}% ` +
                'after card fees. ') +
            (contract
              ? 'Usage past your agreement is invoiced monthly.'
              : annual
              ? 'Your subscription is annual, so usage accrues across the ' +
                'year and settles on your renewal invoice.'
              : 'Metered charges settle on the same invoice as your ' +
                'monthly subscription.')
          : `Your plan's ${meteredNouns} are included caps, not meters — ` +
            'no usage charges.'}
      </Typography>
    </Stack>
  )
}
BillingMeteredEstimateComponent.displayName = 'BillingMeteredEstimateComponent'

export default BillingMeteredEstimateComponent
