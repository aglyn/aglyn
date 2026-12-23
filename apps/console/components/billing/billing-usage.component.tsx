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
  type AglynOrgBilling,
  checkApiRequestQuota,
  checkCrmRecordsQuota,
  checkPluginOrgCapacityQuota,
  checkSeatQuota,
  cheapestPlanWithoutApiCeiling,
  CRM_EMAIL_USAGE_COLLECTION,
  crmEmailUsageDayKey,
  emailSendsBillingBand,
  resolveMonthlyEmailCap,
  emailSendsOverage,
  PLAN_LABELS,
  PLAN_PRICING,
  planLabelGrantingFeature,
  priceEmailSendOverage,
  resolveEffectivePlan,
  resolveHostCollaboratorCap,
  resolveOrgEntitlements,
  UNLIMITED,
} from '@aglyn/aglyn'
import { pluginOrgCapacities } from '@aglyn/aglyn/plugin-manager/plugin-org-capacity'
import { planQuotaOf } from '@aglyn/aglyn/plugin-manager/plugin-plan-entitlements'
import {
  countedPluginBands,
  orgCountedPluginBands,
} from '@aglyn/aglyn/plugin-manager/plugin-usage-axes'
import { type HelpTipContent } from '@aglyn/shared-ui-jsx'
import { UsageMeter as SharedUsageMeter } from '@aglyn/shared-ui-jsx/components/usage-meter.component'
import { Alert, Link, LinearProgress, Stack, Typography } from '@mui/material'
import {
  bandwidthCapEngaged,
  bandwidthCapGraceUntil,
  bandwidthGraceOutlastsMonth,
  formatBandwidthGraceDeadline,
} from '@aglyn/aglyn/app-utils/bandwidth-cap'
import {
  collection,
  doc,
  getCountFromServer,
  getDoc,
  query,
  where,
  type CollectionReference,
} from 'firebase/firestore'

/**
 * A collection's count less a new site's sample records (AGL-4285), which
 * never use a plan's room. The sample count is one equality aggregate; if it
 * cannot be read, the whole count stands.
 */
async function countWithoutSamples(ref: CollectionReference): Promise<{ data(): { count: number } }> {
  const [all, samples] = await Promise.all([
    getCountFromServer(ref),
    getCountFromServer(query(ref, where('sample', '==', true))).catch(() => null),
  ])
  const count = Math.max(0, all.data().count - (samples?.data().count ?? 0))
  return { data: () => ({ count }) }
}
import { getLiveCountFromServer } from '@aglyn/aglyn/app-utils/live-document-count.client'
import { useEffect, useState } from 'react'
import {
  useFirestore,
  useLiveArtifactCount,
  useUser,
} from '@aglyn/tenant-feature-instance'
import {
  authorizedFetch,
  type MaybeTokenSource,
} from '@aglyn/shared-util-http/authorized-token'
import { useReleaseFlag } from '../../hooks/use-release-flags'
import fetchSeatCounts from '../../utils/fetch-seat-counts'
import {
  monthlyAllowanceResetsAt,
  parseOrgEmailSendCeiling,
  planExceedsDeliverableMonthly,
  type OrgEmailSendCeiling,
} from '../../utils/email-send-ceiling'
import {
  estimateRunOverage,
  meteredIncludedAllowance,
  orgBandwidthGb,
  runCountsByBand,
} from '../../utils/usage-metering'
import { docsHelp } from '../../constants/docs-links'
import { formatMediaBytes } from '../media/media-storage-copy'
import { useMediaStorageBand } from '../media/use-media-storage-band'

export interface BillingUsageProps {
  org: Partial<AglynOrgBilling> | null | undefined
  hosts: any[]
  /**
   * The org's Billing overview path (`/[orgSlug]/billing`), where the plan
   * grid and the add-ons card live. The meters render on the Usage section,
   * so a bare `#plans` from here resolves to nothing; the "Add … AI" link
   * (AGL-2899) is built on this instead. Optional so a mount without a slug
   * still renders every meter.
   */
  billingHref?: string
}

/**
 * Screens that spend the plan's allowance, from the server (AGL-1177).
 * Null on any failure so the meter shows "—" rather than a number that
 * disagrees with what creation will actually allow.
 */
async function fetchBillableScreens(
  hostId: string,
  user: MaybeTokenSource,
): Promise<number | null> {
  try {
    const response = await authorizedFetch(
      user,
      `/api/hosts/usage?hostId=${encodeURIComponent(hostId)}`,
    )
    if (!response.ok) return null
    const result = await response.json()
    return typeof result?.screens === 'number' ? result.screens : null
  } catch {
    return null
  }
}

/**
 * The platform's meter, on the shared component (AGL-2939): the same bar a
 * plugin's meter draws, with the plan's unlimited sentinel applied here.
 */
export function UsageMeter(props: {
  label: string
  used: number | null
  limit: number
  unit?: string
  help?: HelpTipContent
}) {
  return <SharedUsageMeter {...props} unlimited={props.limit === UNLIMITED} />
}

/**
 * A declared org capacity's label: the plugin's plural, capitalized, with the
 * console's own suffix for an org-scoped meter — the one "Data storage
 * (organization)" beside it already wears. The noun is the plugin's because
 * it is the only side that knows what it sells; the scope word is this
 * page's, because it is about where the meter sits on it.
 */
function capacityMeterLabel(many: string): string {
  return `${many.charAt(0).toUpperCase()}${many.slice(1)} (organization)`
}

/**
 * The plugin bands counted per site each month (`countedPluginBands`), each
 * metered per site from its host counter, under the label its declaration
 * gives — except a band kept on a workspace-wide counter, which is metered
 * once for the organization below.
 */
const COUNTED_BANDS = countedPluginBands().filter((band) => !band.orgCounter)

/**
 * The plugin bands enforced against a workspace-wide counter
 * (`orgCountedPluginBands`) — the workflows plugin's workflow and action runs
 * (AGL-3472). One meter each for the organization, read from the counter the
 * run gates are held to: a per-site meter would show each site its own slice
 * against the whole workspace's band, which is headroom the gate has already
 * spent on the other sites.
 */
const ORG_COUNTED_BANDS = orgCountedPluginBands()

function HostUsageMeters(props: {
  host: any
  showName: boolean
  org: Partial<AglynOrgBilling> | null | undefined
}) {
  const { host, showName, org } = props
  const firestore = useFirestore()
  const { data: user } = useUser()
  const [counts, setCounts] = useState<{
    screens: number | null
    layouts: number | null
    variables: number | null
    functions: number | null
    members: number | null
    forms: number | null
    storageMb: number | null
    /** Each counted band's month on this site, by band id. */
    counted: Readonly<Record<string, number>> | null
  }>({
    screens: null,
    layouts: null,
    variables: null,
    functions: null,
    members: null,
    forms: null,
    storageMb: null,
    counted: null,
  })
  const entitlements = resolveOrgEntitlements(org)
  // The reusable-component catalog `componentsPerHost` bounds (AGL-3615):
  // Free 1, every paid plan unlimited. LIVE components, as the resources
  // route counts them — a deleted one keeps its document with `deletedAt`.
  const components = useLiveArtifactCount(host.$id, 'components')

  // Aggregation counts instead of full collection reads — one billed read
  // per counter regardless of collection size.
  useEffect(() => {
    let active = true
    void Promise.all([
      // Screens are counted server-side (AGL-1177): soft-deleted, email and
      // collection-template screens don't spend the allowance, and the web
      // SDK cannot express that — live screens have no `deletedAt` field at
      // all, and Firestore cannot query for an absent field. Asking the API
      // keeps this meter and the quota gate on one implementation.
      fetchBillableScreens(host.$id, user).catch(() => null),
      // Layouts, variables and functions soft-delete, and their allowances
      // count LIVE documents (AGL-3918): every one less the tombstones, as
      // `/api/hosts/resources` refuses a create at.
      getLiveCountFromServer(
        collection(firestore, 'hosts', host.$id, 'layouts'),
      ).catch(() => null),
      getLiveCountFromServer(
        collection(firestore, 'hosts', host.$id, 'variables'),
      ).catch(() => null),
      getLiveCountFromServer(
        collection(firestore, 'hosts', host.$id, 'functions'),
      ).catch(() => null),
      // Per-site collaborator seats (AGL-107/119, renamed AGL-888).
      getCountFromServer(
        collection(firestore, 'hosts', host.$id, 'members'),
      ).catch(() => null),
      // The saved-form CATALOG, which is what `formsPerHost` bounds. An
      // aggregation, so it stays one billed read however large the catalog
      // is — and it counts definitions, never submissions, which are metered
      // on their own axis against an org-wide band.
      countWithoutSamples(
        collection(firestore, 'hosts', host.$id, 'forms'),
      ).catch(() => null),
      // Media bytes counter maintained by the media library (AGL-72).
      getDoc(doc(firestore, 'hosts', host.$id, 'counters', 'media')).catch(
        () => null,
      ),
      // Each per-site counted band's month, off the per-site counter it
      // declares.
      Promise.all(
        COUNTED_BANDS.map((band) =>
          getDoc(
            doc(firestore, 'hosts', host.$id, 'counters', band.hostCounter),
          ).catch(() => null),
        ),
      ),
    ]).then(([screens, layouts, variables, functions, members, forms, media, counters]) => {
      if (!active) return
      const bytes = media?.exists() ? (media.data()?.bytes ?? 0) : 0
      const monthKey = new Date().toISOString().slice(0, 7)
      setCounts({
        screens,
        layouts,
        variables,
        functions,
        members: members?.data().count ?? null,
        forms: forms?.data().count ?? null,
        // A read that failed is not an empty library: it stays unmetered.
        storageMb:
          media == null ? null : Math.round((bytes / (1024 * 1024)) * 10) / 10,
        counted: Object.fromEntries(
          COUNTED_BANDS.map((band, index) => {
            const counter = counters[index]
            return [
              band.id,
              counter?.exists() ? Number(counter.data()?.[monthKey] ?? 0) : 0,
            ]
          }),
        ),
      })
    })
    return () => {
      active = false
    }
  }, [firestore, host.$id, user])

  // The effective seat limit for THIS SITE (AGL-112, corrected AGL-2439):
  // the plan's per-site allowance plus the pool seats assigned to this host,
  // clamped to the plan's band. `checkSeatQuota(org, 'members', …)` answers
  // the plan allowance alone now — the purchase is an org POOL, so an
  // org-level number cannot be a per-site cap without handing every site the
  // whole purchase, which is the defect AGL-2439 fixes.
  const memberSeatLimit = resolveHostCollaboratorCap(org, host.$id)

  return (
    <>
      {showName ? (
        <Typography variant="subtitle2" sx={{ mb: 1 }}>
          {host.displayName ?? host.$id}
        </Typography>
      ) : null}
      <UsageMeter
        label="Pages"
        used={counts.screens}
        limit={entitlements.screensPerHost}
      />
      <UsageMeter
        label="Shared layouts"
        used={counts.layouts}
        limit={entitlements.sharedLayoutsPerHost}
      />
      {/* Per-site console collaborators (AGL-888), not end-user member
          accounts — those are unlimited and never metered. */}
      <UsageMeter
        label="Site collaborators"
        used={counts.members}
        limit={memberSeatLimit}
      />
      {/* The form CATALOG. Submissions are not metered here: their band is
          org-wide and monthly, so a per-site meter would show each site its
          own slice against the whole org's allowance. */}
      <UsageMeter
        label="Saved forms"
        used={counts.forms}
        limit={entitlements.formsPerHost}
      />
      <UsageMeter
        label="Reusable components"
        used={components}
        limit={entitlements.componentsPerHost}
      />
      <UsageMeter
        label="Variables"
        used={counts.variables}
        limit={entitlements.variablesPerHost}
      />
      <UsageMeter
        label="Functions"
        used={counts.functions}
        limit={entitlements.functionsPerHost}
      />
      {/* What this site's library stores — a share of the organization's
          storage, not a meter (AGL-3479). Storage is one band for the whole
          workspace (AGL-2075), metered once in `BillingUsageComponent`; this
          site's bytes written "of" a cap would read as room the other
          libraries may already have used. */}
      <Stack
        direction="row"
        sx={{ justifyContent: 'space-between', mb: 2 }}
        data-testid="site-storage-share"
      >
        <Typography variant="body2">{'Storage on this site'}</Typography>
        <Typography variant="body2" color="text.secondary">
          {counts.storageMb == null
            ? 'not yet metered'
            : `${counts.storageMb} MB · counts toward the organization’s storage`}
        </Typography>
      </Stack>
      {COUNTED_BANDS.map((band) => (
        <UsageMeter
          key={band.id}
          label={`${band.label} (this month)`}
          used={counts.counted?.[band.id] ?? null}
          limit={planQuotaOf(entitlements, band.entitlement)}
        />
      ))}
      {/* Campaign emails are NOT a per-site meter either — the entitlement is
          org-wide and the claim is taken against the org's counter, so the
          meter renders once in `BillingUsageComponent`. Rendering it per site
          showed each site its own slice against the whole org's cap, which
          disagreed with the gate on every multi-site org. */}
      {/* Bandwidth is NOT a per-site meter — its limit (`bandwidthGb`) is
          org-wide, so it renders once in `BillingUsageComponent` against an
          org-wide numerator (AGL-1371). Site size moved there too and was then
          removed outright (AGL-1370): unreachable on every plan. */}
    </>
  )
}

/**
 * Usage section of the billing page (AGL-70): the hosts meter plus per-host
 * screens/layouts/members meters and each site's share of storage, and the
 * org-level rows — storage, bandwidth and the rest — whose bands are the
 * workspace's.
 */
export function BillingUsageComponent(props: BillingUsageProps) {
  const { org, hosts, billingHref = '' } = props
  const entitlements = resolveOrgEntitlements(org)
  /*
   * The AI add-on's share of the one AI pool (AGL-2899). The meter's
   * limit is the RESOLVED band — the plan's credits plus the add-on's, folded
   * by `resolveOrgEntitlements` — so the caption under it says how much of
   * that figure the add-on is, and a plan that sells the add-on but has not
   * bought it gets the link to where it is bought.
   */
  const plan = resolveEffectivePlan(org)
  // Team seats (AGL-119, org roster since AGL-238). "The roster is
  // member-readable so the count is a client aggregate query" stopped being
  // true in AGL-1026 and the count moved to the server in AGL-1255 — the
  // client list was denied for readers the rules do not call org-wide.
  const firestore = useFirestore()
  const { data: user } = useUser()
  const orgId = (org as any)?.$id as string | undefined
  const [teamSeats, setTeamSeats] = useState<number | null>(null)
  /**
   * How many of `teamSeats` are invites sent but not yet accepted (AGL-2304).
   *
   * Kept separate purely to LABEL the meter. The total already includes them —
   * it has to, because the invite gate counts them — but a number silently
   * larger than the visible team list is its own kind of confusing, and the
   * question an admin asks at that moment is "why does it say 5 when I see 3".
   */
  const [pendingSeats, setPendingSeats] = useState(0)
  /*
   * Org capacities a PLUGIN backs, keyed by kind — the datasets meter
   * (AGL-239/240) generalized, because the collection it counts is the data
   * plugin's and not core's to name (AGL-3080).
   *
   * COMPILED declarations, never a registry: this page loads no plugin code,
   * so a registry nothing had filled would simply drop the meters, and a
   * missing meter on the page a customer reads before deciding to stay is
   * indistinguishable from a workspace that uses none of it.
   *
   * A kind stays absent until its count answers, and the meter renders `null`
   * — "not yet metered" — rather than 0, which would read as unused.
   */
  const orgCapacities = pluginOrgCapacities()
  const [capacityCounts, setCapacityCounts] = useState<
    Readonly<Record<string, number>>
  >({})
  // Dataset storage is metered against a core entitlement in megabytes, not
  // by counting a collection, so it is not one of the declarations above.
  const [dataStorageMb, setDataStorageMb] = useState<number | null>(null)
  // API requests this month (AGL-635): the live per-request counter, so the
  // current month is authoritative (not the monthly rollup).
  const [apiRequests, setApiRequests] = useState<number | null>(null)
  /*
   * The CRM records band (AGL-890/891, widened in AGL-2611): three org-scoped
   * aggregate counts, one per collection the band sums. Each stays `null`
   * until its read answers, and the meter shows nothing until all three have
   * — a total assembled from two of three parts would read LOW against a
   * band the customer is enforced against right now, which is the partial-sum
   * defect the bandwidth meter below already refuses.
   */
  const [contactsCount, setContactsCount] = useState<number | null>(null)
  const [companiesCount, setCompaniesCount] = useState<number | null>(null)
  const [dealsCount, setDealsCount] = useState<number | null>(null)
  // The leads a capture filed (AGL-4227): on a plan that sells no records
  // past its band they share it, so the meter counts them too. A refused
  // read counts none rather than holding the meter back.
  const [leadsCount, setLeadsCount] = useState<number | null>(null)
  /*
   * One-to-one CRM emails sent today, ORG-WIDE (AGL-2611) — read from the
   * per-UTC-day document the send route increments and `checkCrmEmailQuota`
   * refuses against, so the meter and the refusal cannot disagree. Rules make
   * it member-readable, like `apiUsage` beside it.
   */
  const [crmEmailsToday, setCrmEmailsToday] = useState<number | null>(null)
  // A primitive for the effect below to depend on, so a plan change re-reads
  // the counter and an object identity change does not.
  const crmEmailCap = entitlements.crmEmailsPerDay
  // Month bandwidth (AGL-1106/1371): org-wide, summed across the org's sites
  // below — `entitlements.bandwidthGb` is an org-wide band, and the invoice
  // and the cron both compare it against the org-wide total.
  const [bandwidthGb, setBandwidthGb] = useState<number | null>(null)
  /*
   * Campaign email sends this month, ORG-WIDE.
   *
   * `emailSendsPerMonth` is an org entitlement and `reserveCampaignEmailSends`
   * claims against `orgs/{orgId}/counters/campaignEmailSends`, so this is the
   * counter the gate actually decides on. It used to render per site off
   * `hosts/{hostId}/counters/campaignEmailSends`, which disagreed with the
   * gate on every multi-site org: three sites at 100 each showed `100/5,000`
   * three times while the org stood at 300 and the next campaign was refused.
   *
   * `campaignEmailSends`, NOT the `emailSends` counter beside it. Those are
   * two meters on purpose — `emailSends` is the COST meter and counts every
   * receipt, booking reminder and password reset, while the cap is checked
   * against campaign volume alone. Metering the cap against the cost counter
   * would show a busy store most of its allowance spent on order
   * confirmations.
   */
  const [campaignEmails, setCampaignEmails] = useState<number | null>(null)
  /*
   * TOTAL email sends this month, org-wide — the COST meter beside the one
   * above, and the one the invoice is computed from.
   *
   * The two meters answer different questions and this surface needs both.
   * The cap refuses campaigns, so campaign volume can never pass the band;
   * transactional mail cannot be refused at any tier, so the band is passed by
   * receipts, invites, booking reminders and password resets, and that excess
   * is what bills. Priced off `campaignEmails` the overage would read as
   * permanently zero, which is the wrong answer stated confidently.
   *
   * `null` until read: an unread counter has no honest overage to quote.
   */
  const [totalEmails, setTotalEmails] = useState<number | null>(null)
  // Emails a sending limit refused this month (AGL-4227) — the daily ceiling
  // on every plan, Free's monthly cap — so a dropped email is shown, not hidden.
  const [refusedEmails, setRefusedEmails] = useState<number | null>(null)
  // The month's count Free's cap is held to (AGL-4227): its own field on the
  // ceiling's counter, every email but account and security mail.
  const [cappedMonthEmails, setCappedMonthEmails] = useState<number | null>(null)
  // Whether this month's rollup bills email past the band (AGL-4227): the
  // server's verdict, which the console cannot read off the environment.
  const [emailOverageBilledThisMonth, setEmailOverageBilledThisMonth] = useState<
    boolean | null
  >(null)
  /*
   * Each workspace-counted band's month (AGL-3472), by band id, off
   * `orgs/{orgId}/counters/{orgCounter}`. A band stays absent until its read
   * answers, and its meter shows "not yet metered" rather than 0.
   */
  const [orgCounted, setOrgCounted] = useState<
    Readonly<Record<string, number>>
  >({})
  /*
   * The HOURLY campaign ceiling, and how much of this hour is already spent.
   *
   * A second, independent limit on the same unit. `claimOrgEmailSendBudget`
   * refuses a campaign that would take the org past its share of the platform
   * hour, and until now that number appeared in exactly one place: the
   * deferral notice a merchant reads after pressing Send. A customer throttled
   * at 500 an hour had no surface anywhere that said 500, or said hour.
   *
   * Its counter lives in `rateLimits`, which is deny-all to every client, so
   * it arrives from `/api/billing/email-ceiling` rather than from Firestore.
   * `null` is the unmetered state — never a zero-filled default, which would
   * invent a denominator for a meter that has not been read.
   */
  const [sendCeiling, setSendCeiling] = useState<OrgEmailSendCeiling | null>(
    null,
  )
  useEffect(() => {
    if (!orgId) return
    let active = true
    // Team seats meter MANAGERS only (AGL-1113). The roster also holds
    // site-scoped collaborators, whose seats meter per host against
    // membersPerHost — an aggregate count of the collection billed them here
    // too. The server does that counting now (AGL-1255).
    // Counted SERVER-side (AGL-1255). The client list here was the same
    // unconstrained `orgs/{orgId}/members` read AGL-1253 removed from the
    // quota banner: denied for any reader the RULES do not call org-wide,
    // which is not the same set the client thinks it is.
    void fetchSeatCounts(user, orgId).then((counts) => {
      // `null` means unanswerable, and the meter keeps its "not yet metered"
      // state — deliberately not 0, which reads as "no seats used".
      if (active && counts) {
        setTeamSeats(counts.managerSeats)
        setPendingSeats(counts.pendingManagerSeats)
      }
    })
    void countWithoutSamples(collection(firestore, 'orgs', orgId, 'contacts'))
      .then((snapshot) => {
        if (active) setContactsCount(snapshot.data().count)
      })
      .catch(() => {
        // Meter keeps its "not yet metered" state on failure.
      })
    // The band's other two parts (AGL-2611): the same one-billed-read
    // aggregate each, never a listing — a deals list is small, a company
    // list can be tens of thousands, and the band is enforced on the sum.
    void countWithoutSamples(collection(firestore, 'orgs', orgId, 'companies'))
      .then((snapshot) => {
        if (active) setCompaniesCount(snapshot.data().count)
      })
      .catch(() => {
        // Meter keeps its "not yet metered" state on failure.
      })
    void countWithoutSamples(collection(firestore, 'orgs', orgId, 'leads'))
      .then((snapshot) => {
        if (active) setLeadsCount(snapshot.data().count)
      })
      .catch(() => {
        if (active) setLeadsCount(0)
      })
    void countWithoutSamples(collection(firestore, 'orgs', orgId, 'deals'))
      .then((snapshot) => {
        if (active) setDealsCount(snapshot.data().count)
      })
      .catch(() => {
        // Meter keeps its "not yet metered" state on failure.
      })
    for (const capacity of orgCapacities) {
      void countWithoutSamples(
        collection(firestore, 'orgs', orgId, capacity.collection),
      )
        .then((snapshot) => {
          if (active) {
            setCapacityCounts((previous) => ({
              ...previous,
              [capacity.kind]: snapshot.data().count,
            }))
          }
        })
        .catch(() => {
          // Meter keeps its "not yet metered" state on failure.
        })
    }
    void getDoc(
      doc(
        firestore,
        'orgs',
        orgId,
        'apiUsage',
        new Date().toISOString().slice(0, 7),
      ),
    )
      .then((snapshot) => {
        if (active) {
          setApiRequests(
            snapshot.exists() ? Number(snapshot.data()?.count ?? 0) : 0,
          )
        }
      })
      .catch(() => {
        // Meter keeps its "not yet metered" state on failure.
      })
    // Today's one-to-one email counter (AGL-2611), keyed by UTC day exactly
    // as the send route keys the write. Read only where a cap is sold: Free
    // carries `crmEmailsPerDay: 0` and no CRM suite, so the document never
    // exists there and the meter it would feed is not rendered.
    if (crmEmailCap > 0) {
      void getDoc(
        doc(
          firestore,
          'orgs',
          orgId,
          CRM_EMAIL_USAGE_COLLECTION,
          crmEmailUsageDayKey(),
        ),
      )
        .then((snapshot) => {
          if (active) {
            setCrmEmailsToday(
              snapshot.exists() ? Number(snapshot.data()?.count ?? 0) : 0,
            )
          }
        })
        .catch(() => {
          // Meter keeps its "not yet metered" state on failure.
        })
    }
    void getDoc(
      doc(firestore, 'orgs', orgId, 'counters', 'campaignEmailSends'),
    )
      .then((snapshot) => {
        if (active) {
          // An org that has never sent a campaign has no counter document;
          // that is a settled zero — the same zero the server resolves it to
          // — not an unmetered "—".
          const monthKey = new Date().toISOString().slice(0, 7)
          setCampaignEmails(
            snapshot.exists() ? Number(snapshot.data()?.[monthKey] ?? 0) : 0,
          )
        }
      })
      .catch(() => {
        // Meter keeps its "not yet metered" state on failure.
      })
    // The workspace's run counters, in the same subcollection: one
    // single-document read per band, whatever the site count.
    for (const band of ORG_COUNTED_BANDS) {
      void getDoc(doc(firestore, 'orgs', orgId, 'counters', band.orgCounter))
        .then((snapshot) => {
          if (!active) return
          // No document is a workspace that has not run one: a settled zero.
          const monthKey = new Date().toISOString().slice(0, 7)
          const used = snapshot.exists()
            ? Number(snapshot.data()?.[monthKey] ?? 0)
            : 0
          setOrgCounted((previous) => ({ ...previous, [band.id]: used }))
        })
        .catch(() => {
          // Meter keeps its "not yet metered" state on failure.
        })
    }
    // The sibling counter in the same subcollection: one more single-document
    // read, on a path this component already reads.
    void getDoc(doc(firestore, 'orgs', orgId, 'counters', 'emailSends'))
      .then((snapshot) => {
        if (active) {
          const monthKey = new Date().toISOString().slice(0, 7)
          setTotalEmails(
            snapshot.exists() ? Number(snapshot.data()?.[monthKey] ?? 0) : 0,
          )
        }
      })
      .catch(() => {
        // The overage caption stays hidden rather than quoting a charge off a
        // reading that never arrived.
      })
    void getDoc(doc(firestore, 'orgs', orgId, 'counters', 'transactionalEmailSends'))
      .then((snapshot) => {
        if (active) {
          const monthKey = new Date().toISOString().slice(0, 7)
          setCappedMonthEmails(snapshot.exists() ? Number(snapshot.data()?.[monthKey] ?? 0) : 0)
        }
      })
      .catch(() => {
        // The cap caption stays hidden rather than showing a count that never arrived.
      })
    void getDoc(doc(firestore, 'orgs', orgId, 'counters', 'transactionalEmailsRefused'))
      .then((snapshot) => {
        if (active) {
          const monthKey = new Date().toISOString().slice(0, 7)
          setRefusedEmails(snapshot.exists() ? Number(snapshot.data()?.[monthKey] ?? 0) : 0)
        }
      })
      .catch(() => {
        // No line is shown rather than a count that never arrived.
      })
    // Dataset storage comes from the monthly rollup (report-usage); the
    // current month may not exist yet, so fall back to the previous one. The
    // rollup's `siteSizeMb` was read here too until AGL-1370 removed the site
    // size meter — the field is still written, as an internal signal, but no
    // console surface renders it.
    void (async () => {
      const now = new Date()
      const month = now.toISOString().slice(0, 7)
      const previous = new Date(now.getFullYear(), now.getMonth() - 1, 1)
        .toISOString()
        .slice(0, 7)
      let storage: number | null = null
      for (const key of [month, previous]) {
        if (storage != null) break
        try {
          const rollup = await getDoc(
            doc(firestore, 'orgs', orgId, 'usage', key),
          )
          const data = rollup.exists() ? (rollup.data() ?? {}) : {}
          if (typeof data['dataStorageMb'] === 'number') {
            storage = data['dataStorageMb']
          }
          if (key === month && typeof data['emailSendsOverageBilled'] === 'boolean') {
            setEmailOverageBilledThisMonth(data['emailSendsOverageBilled'])
          }
        } catch {
          // Meter keeps its "not yet metered" state on failure.
        }
      }
      if (!active) return
      if (storage != null) setDataStorageMb(storage)
    })()
    return () => {
      active = false
    }
  }, [crmEmailCap, firestore, orgCapacities, orgId, user])

  /*
   * The hourly ceiling, from the server.
   *
   * ONE request for the whole org, not one per site: the ceiling is a share of
   * the platform hour granted to the ORGANIZATION, and the counter it is read
   * against (`rateLimits/sendRateOrg_{window}_{orgId}`) is keyed by org id.
   * Fanning this out per host would be the AGL-2113 shape a second time — a
   * per-site reading against an org-wide denominator — at N times the cost.
   *
   * Costs at most two document reads server-side, neither of them a scan: the
   * platform ramp (cached 15s in-process, because it already sits on every
   * outbound message's path) and the org's own hourly window.
   */
  useEffect(() => {
    if (!orgId) return
    let active = true
    void (async () => {
      try {
        const response = await authorizedFetch(
          user,
          `/api/billing/email-ceiling?orgId=${encodeURIComponent(orgId)}`,
        )
        if (!response.ok) return
        const reading = parseOrgEmailSendCeiling(await response.json())
        // A partial or unparseable answer holds the unmetered state. The
        // parse is what enforces that every ceiling is a finite number, so a
        // serialized sentinel cannot land here as a cap of zero.
        if (active && reading) setSendCeiling(reading)
      } catch {
        // The row keeps its "not yet metered" state on failure.
      }
    })()
    return () => {
      active = false
    }
  }, [orgId, user])

  // Month bandwidth, summed ACROSS THE ORG'S SITES (AGL-1371). The band is
  // org-wide and so is the figure the invoice is computed from — the meter
  // used to render one site's reading against it, understating by up to
  // `hostLimit`×. `host-usage` stays per-site (its authorization is per-site
  // membership); the summing moved here, where the denominator lives.
  //
  // Plus the ORG LIBRARY's video and file delivery (AGL-3474), which the media
  // CDN counts on the org's own day documents and no site's reading includes:
  // one more reading from the same route, asked once for the org rather than
  // once per site.
  const hostKey = hosts.map((host) => host?.$id).filter(Boolean).join(',')
  useEffect(() => {
    const hostIds = hostKey ? hostKey.split(',') : []
    if (!hostIds.length) return
    let active = true
    void (async () => {
      try {
        const scopes = [
          ...hostIds.map((hostId) => `hostId=${encodeURIComponent(hostId)}`),
          ...(orgId ? [`orgId=${encodeURIComponent(orgId)}`] : []),
        ]
        const readings = await Promise.all(
          scopes.map(async (scope) => {
            try {
              const response = await authorizedFetch(
                user,
                `/api/billing/host-usage?${scope}`,
              )
              if (!response.ok) return null
              const payload = await response.json()
              return typeof payload?.monthPageViews === 'number'
                ? payload.monthPageViews
                : null
            } catch {
              return null
            }
          }),
        )
        // A partial sum is the SAME defect in a smaller size: one unreadable
        // site and the meter would quietly understate again. Better to keep
        // the "not yet metered" state than to publish a number that is low.
        if (!active || readings.some((views) => views == null)) return
        setBandwidthGb(Math.round(orgBandwidthGb(readings) * 100) / 100)
      } catch {
        // Meter keeps its "not yet metered" state on failure.
      }
    })()
    return () => {
      active = false
    }
  }, [hostKey, orgId, user])
  const teamSeatLimit = checkSeatQuota(org, 'managers', 0).limit
  /*
   * The records band's live figure: `null` until every part has answered —
   * see the three states above — and otherwise the sum the band is enforced
   * on. Past the band on a paid plan is billing, not blocking (AGL-890) — the
   * caption under the meter says so with the estimate.
   */
  const recordsParts =
    contactsCount == null || companiesCount == null || dealsCount == null
      ? null
      : { contacts: contactsCount, companies: companiesCount, deals: dealsCount }
  const crmRecordsCount = recordsParts
    ? recordsParts.contacts + recordsParts.companies + recordsParts.deals
    : null
  const recordsQuota = checkCrmRecordsQuota(org, crmRecordsCount ?? 0)
  /*
   * The people a capture is held to (AGL-4227, `captureAdmitsPerson`): the
   * band's records, plus the filed leads where the plan sells nothing past
   * it. `null` until every part has answered.
   */
  const leadsShareBand = recordsQuota.overageRateUsd === null
  const capturedPeople =
    crmRecordsCount == null || (leadsShareBand && leadsCount == null)
      ? null
      : crmRecordsCount + (leadsShareBand ? (leadsCount ?? 0) : 0)
  const capturedPeopleFull =
    capturedPeople != null &&
    Number.isFinite(entitlements.contactsPerHost) &&
    capturedPeople >= entitlements.contactsPerHost
  /** Whether the plan carries the CRM, which decides what the band is called. */
  const crmIncluded = entitlements.features.crm
  // The free plan's bandwidth pause (AGL-4232), read from the org doc the
  // tenant enforces it from: the grace deadline while one runs, else whether
  // the sites are paused now.
  const bandwidthGraceUntil = bandwidthCapGraceUntil(org)
  const bandwidthPaused = bandwidthCapEngaged(org)
  const bandwidthGraceOutlasts =
    bandwidthGraceUntil !== null &&
    bandwidthGraceOutlastsMonth(bandwidthGraceUntil, String(org?.bandwidthCap?.month ?? ''))
  /*
   * API requests past the plan's included band, priced.
   *
   * The same shape as the audience band beside it, and the same reason for
   * existing: `apiQuota.overageMonthlyUsd` is one of the five terms
   * `report-usage` adds into `billedCents`, so a customer past the band is
   * already being invoiced for it while the meter above said only how many
   * requests they had made. `checkApiRequestQuota` is the ONE place that
   * arithmetic lives — the caption reads its answer rather than multiplying a
   * rate by a count a second time.
   *
   * `overageRateUsd` is null on every plan that sells no API overage (Free and
   * the two lower tiers include no requests at all; Enterprise is negotiated),
   * and the caption is suppressed there rather than quoting a rate that plan
   * cannot be charged.
   */
  const apiQuota = checkApiRequestQuota(org, apiRequests ?? 0)
  // The plan the ceiling caption names as the way past it (AGL-4226).
  const uncappedApiPlan = cheapestPlanWithoutApiCeiling()
  // Free's hard monthly email limit (AGL-4227); UNLIMITED on every other plan.
  const monthlyEmailCap = resolveMonthlyEmailCap(org)
  // The run overage (pricing v4) from the workspace-counted run bands,
  // matched by the entitlement each band is held to. A band still loading
  // reads 0, which is never over a band, so no figure appears early.
  const runOverage = estimateRunOverage(
    org,
    runCountsByBand(ORG_COUNTED_BANDS, (band) => orgCounted[band.id] ?? 0),
  )
  /*
   * Email past the plan's included band, and what it costs.
   *
   * Two calls rather than one because the two answer different questions and
   * the SERVER splits them the same way: `emailSendsOverage` is the count
   * `report-usage` records, and `priceEmailSendOverage` is the money it adds
   * into `billedCents`. Both are the shared implementations — a caption that
   * subtracted and multiplied for itself would be a second billing model on
   * the page whose whole job is to agree with the invoice.
   *
   * `totalEmails` is `null` until the counter is read, and `?? 0` then yields
   * an overage of 0, which suppresses the caption. That is the right default:
   * an unread meter must not print a charge.
   */
  // The plan's email BILLING band (AGL-4227) — the band `report-usage`
  // bills against, which on Starter is 1,000 emails of everything.
  const emailOverage = emailSendsOverage(
    totalEmails ?? 0,
    emailSendsBillingBand(org),
  )
  const emailOveragePrice = priceEmailSendOverage(org, emailOverage)
  // ...unless the invoice is withholding it (AGL-1658). AGL-1604 stopped the
  // usage cron putting `contactsOverageUsd` into `billedCents` while
  // `release_crm` is off for the org, and this caption kept quoting the
  // dollar figure — the same defect with the sign reversed, on the page a
  // customer reads before deciding to stay.
  //
  // THE SAME VERDICT, not an approximation of it. `released` is
  // `isReleaseFlagOnForOrg` over the Remote Config value, bucketed by the org
  // id, with `parseOrgReleaseFlagOverrides` applied — the identical expression
  // and the identical inputs `report-usage` resolves from `orgData`. So an org
  // staff granted Contacts early (AGL-1635) IS billed and is told so, and an
  // org forced off is not billed and is not told it owes anything.
  //
  // `released`, deliberately NOT `visible`: `visible` adds the staff bypass,
  // and staff seeing a page does not put a line on the customer's invoice.
  // Billing text must follow what is billed, not who is looking.
  //
  // Gated on `ready` — before Remote Config activation every flag reads its
  // registry default, which is no org's verdict, so an unguarded caption
  // would make a claim about money for one paint that the org's own verdict
  // may contradict.
  // A billing claim is not made until the verdict that decides it has settled;
  // the head-count meter above renders throughout.
  const { released: contactsBilled, ready: releaseFlagsReady } =
    useReleaseFlag('release_crm')
  // The overage caption is confined to a plan that can be charged for the
  // excess (`overageRateUsd` non-null) and to a settled flag verdict; the
  // breakdown caption above it renders regardless, because the parts are a
  // fact and not a claim about money.
  const showRecordsOverage =
    recordsQuota.overageRecords > 0 &&
    recordsQuota.overageRateUsd != null &&
    releaseFlagsReady
  /*
   * Media storage, metered ONCE for the organization (AGL-3479).
   *
   * One band for the whole workspace since AGL-2075 — every site's library and
   * the org's shared one, against `hostLimit × storagePerHostMb` — and that
   * band is what ingress refuses at, what the invoice subtracts and what the
   * usage alerts warn on. So the meter reads `/api/media/storage`, the route
   * that answers with `resolveOrgMediaBand`, the function the upload gate
   * itself calls: the pool and the band arrive in one request (one `getAll`
   * server-side), whatever the site count, and the figure on this meter is the
   * figure an upload is gated on. Summing counters here instead would be a
   * second pooled sum, and a low one wherever this viewer cannot read a site.
   *
   * Until it answers — or if it cannot — the meter is "not yet metered"
   * against the band the invoice subtracts, `meteredIncludedAllowance`: the
   * same arithmetic, so the limit does not move when the reading lands.
   */
  const storageBand = useMediaStorageBand({ orgId, user })
  const includedStorage = meteredIncludedAllowance(org)
  const storageLimitMb = storageBand
    ? storageBand.allowanceMb
    : includedStorage.storageGb * 1024
  const storageUnlimited = !Number.isFinite(storageLimitMb)
  const storageUsedMb =
    storageBand && !storageUnlimited
      ? Math.round((storageBand.usedBytes / (1024 * 1024)) * 10) / 10
      : null
  /*
   * What the band is, and what happens at it — the gate's answer
   * (`mediaStorageGate`), never one sentence for every plan. An unmetered
   * plan (Free, a staff comp) refuses past the band; a metered plan accepts
   * and bills, and only a cap the customer sets stops it. The org library
   * is refused at the band on a metered plan too while its storage is not
   * on the invoice yet — the route's `hardBand` for the org scope says so.
   */
  const storageCaption = [
    // Quote proofs and the files customers send with quotes and forms count
    // toward the same allowance (AGL-4096).
    'Every site’s media library, the organization library, and the proofs ' +
      'and customer files on quotes and forms share this one allowance.',
    storageBand && storageBand.scopeBytes > 0
      ? `${formatMediaBytes(storageBand.scopeBytes)} of it is in the ` +
        'organization library.'
      : '',
    storageUnlimited
      ? ''
      : !includedStorage.metered
        ? 'Uploads stop when your workspace reaches it — free up space or ' +
          'upgrade to add more.'
        : 'Past it, extra storage is billed on your invoice unless you set ' +
          'a storage cap.' +
          (storageBand?.hardBand
            ? ' Uploads to the organization library stop at it for now, ' +
              'because its storage is not billed yet.'
            : ''),
  ]
    .filter(Boolean)
    .join(' ')
  return (
    <>
      <UsageMeter
        label="Sites"
        used={hosts.length}
        limit={entitlements.hostLimit}
      />
      <UsageMeter
        label={
          pendingSeats > 0
            ? `Team seats (incl. you + ${pendingSeats} invited)`
            : 'Team seats (incl. you)'
        }
        used={teamSeats}
        limit={teamSeatLimit}
      />
      {/*
        One meter per declared capacity, in the order core sorts them — the
        same sequence the downgrade warning and the add-on refusal list, so a
        customer reading this page and then changing plan meets the capacities
        in one order. The plugin supplies the noun; core supplies the limit a
        create is refused at.
      */}
      {orgCapacities.map((capacity) => (
        <UsageMeter
          key={capacity.kind}
          label={capacityMeterLabel(capacity.nouns.many)}
          used={capacityCounts[capacity.kind] ?? null}
          limit={checkPluginOrgCapacityQuota(org, capacity.kind, 0).limit}
        />
      ))}
      {storageUnlimited ? (
        // No figure "of" a band that caps nothing — and the route reads no
        // counter for one, so a used figure here would be an invented zero.
        <Stack
          direction="row"
          sx={{ justifyContent: 'space-between', mb: 2 }}
        >
          <Typography variant="body2">{'Storage (organization)'}</Typography>
          <Typography variant="body2" color="text.secondary">
            {'Unlimited'}
          </Typography>
        </Stack>
      ) : (
        <UsageMeter
          label="Storage (organization)"
          used={storageUsedMb}
          limit={storageLimitMb}
          unit="MB"
          help={docsHelp('billing', { anchor: '#storage-overage' })}
        />
      )}
      <Typography
        variant="caption"
        color="text.secondary"
        sx={{ display: 'block', mt: -1.5, mb: 2 }}
      >
        {storageCaption}
      </Typography>
      <UsageMeter
        label="Data storage (organization)"
        used={dataStorageMb}
        limit={entitlements.dataStorageMbPerOrg}
        unit="MB"
      />
      {/*
        THE BAND, NAMED FOR WHAT THE PLAN HAS (AGL-2851). With the CRM it is
        the CRM's records band. Without it — Free — the same count still
        caps capture: past it a site adds no new person. Free has no CRM, so
        the meter names the stored records the cap counts rather than a CRM
        the plan cannot open, and the caption says what the cap stops and
        where working those people is sold.
      */}
      <UsageMeter
        label={crmIncluded ? 'CRM records (organization)' : 'Stored records (organization)'}
        used={leadsShareBand ? capturedPeople : crmRecordsCount}
        limit={entitlements.contactsPerHost}
        help={docsHelp('billing', { anchor: '#crm-records' })}
      />
      {/*
        The three parts under the total (AGL-2611), so the one number the
        band is enforced on is legible rather than opaque: a customer at the
        band needs to know whether it is the audience or the pipeline that
        filled it, because the remedy differs. Rendered only once the total
        is, and from the same three reads, so the parts always sum to it.
      */}
      {recordsParts ? (
        <Typography
          variant="caption"
          color="text.secondary"
          sx={{ display: 'block', mt: -1.5, mb: showRecordsOverage ? 0.5 : 2 }}
        >
          {crmIncluded
            ? `Contacts ${recordsParts.contacts.toLocaleString()} · ` +
              `Companies ${recordsParts.companies.toLocaleString()} · ` +
              `Deals ${recordsParts.deals.toLocaleString()}`
            : capturedPeopleFull
              ? // FULL (AGL-4227): what stops, what is still kept, and the
                // way on. No back-fill is promised: entries saved meanwhile
                // are not turned into contacts later.
                'Your workspace holds the most people your plan keeps, so new ' +
                'people from forms, bookings and sign-ups are not being added. ' +
                'Every form entry is still saved under Forms, but no contact is ' +
                'made from it, now or later. Everyone already held is kept for ' +
                `the CRM, included from ${
                  planLabelGrantingFeature('crm') ?? 'a paid plan'
                } — upgrade in Billing to keep adding people.`
              : 'The people your sites meet through forms, bookings and ' +
                'sign-ups are kept here, ready for the CRM, included from ' +
                `${planLabelGrantingFeature('crm') ?? 'a paid plan'}. At this ` +
                'limit no new people are added; form entries are still saved ' +
                'under Forms.'}
        </Typography>
      ) : null}
      {showRecordsOverage ? (
        <Typography
          variant="caption"
          color="text.secondary"
          sx={{ display: 'block', mb: 2 }}
        >
          {contactsBilled
            ? // "if your CRM ends the month at this size" is the basis, not a
              // hedge (AGL-2399). The meter above is a LIVE count — the right
              // thing for a band you are enforced against right now — while
              // the invoice charges the last reading taken before the month
              // closes. So this total is a projection of a figure that is not
              // fixed until the month is, and a bare "this month" claimed a
              // certainty the meter cannot have on the 3rd.
              `Records overage: ${recordsQuota.overageRecords.toLocaleString()} ` +
              `over the included band at $${recordsQuota.overageRateUsd}/1,000 ` +
              `— ≈$${recordsQuota.overageMonthlyUsd.toFixed(2)} if your CRM ` +
              `ends the month at this size.`
            : // Worded to `billing-and-plans/overview.md` (AGL-1601/1603),
              // which tells the same customer that the CRM isn't available
              // yet, that paid records overage is not billed while it is
              // unavailable, and that the published rates are what will apply
              // once it opens. The count stays — it is real, it is what
              // ingestion has captured, and it is why the band matters — while
              // the monthly dollar total goes, because that total is the part
              // no invoice will carry.
              `Records overage: ${recordsQuota.overageRecords.toLocaleString()} ` +
              `over the included band — not billed while the CRM is ` +
              `unavailable. The $${recordsQuota.overageRateUsd}/1,000 rate ` +
              `applies once the CRM opens.`}
        </Typography>
      ) : null}
      {/*
        The one-to-one email cap is a PACE, not a meter that bills
        (AGL-2611): at the cap the send is refused until the UTC day turns
        over, and no overage rate exists on any tier. Rendered only where a
        cap is sold — Free carries `crmEmailsPerDay: 0` and no CRM suite, and
        "0 of 0" is not a readout of anything — and read from the document
        the send route refuses against, so the number here is the number a
        rep is enforced on rather than a second opinion about it.
      */}
      {entitlements.crmEmailsPerDay > 0 ? (
        <UsageMeter
          label="One-to-one emails (today)"
          used={crmEmailsToday}
          limit={entitlements.crmEmailsPerDay}
          help={docsHelp('billing', { anchor: '#one-to-one-email' })}
        />
      ) : null}
      {entitlements.apiRequestsPerMonth > 0 ? (
        <UsageMeter
          label="API requests (this month)"
          used={apiRequests}
          limit={entitlements.apiRequestsPerMonth}
        />
      ) : null}
      {/* No caption while the counter is still loading, and no separate guard
          for it: the quota is computed from `apiRequests ?? 0`, and zero is
          never over a positive band — so the loading default cannot produce a
          dollar figure that the settled read then contradicts. That property
          is what makes the fallback safe, and it is the fallback that has to
          stay 0 for it to hold.
          `overageRateUsd` non-null is what confines this to a plan that can
          actually be charged for the excess. */}
      {apiQuota.overageRequests > 0 && apiQuota.overageRateUsd != null ? (
        <Typography
          variant="caption"
          color="text.secondary"
          sx={{ display: 'block', mt: -1.5, mb: 2 }}
        >
          {/* `toFixed(2)` on the rate as well as the total: Pro bills
              $0.5/1,000, and a bare interpolation prints that as
              "$0.5" — a price missing its cents column reads as a typo on the one line that is about money. */}
          {`API overage: ${apiQuota.overageRequests.toLocaleString()} requests ` +
            `over the included band at $${apiQuota.overageRateUsd.toFixed(2)}` +
            `/1,000 — ≈$${apiQuota.overageMonthlyUsd.toFixed(2)} on this ` +
            "month's invoice."}
        </Typography>
      ) : null}
      {/* The month's hard stop (AGL-4226), on a plan that has one and bills
          up to it: Starter, at 20,000. Read off `checkApiRequestQuota`'s own
          `ceiling`, so it says what the pipeline refuses at. Shown once the
          counter has read, and never on Pro and up, which have none. */}
      {apiRequests != null &&
      apiQuota.overageRateUsd != null &&
      Number.isFinite(apiQuota.ceiling) ? (
        <Typography
          variant="caption"
          color="text.secondary"
          sx={{ display: 'block', mt: -1.5, mb: 2 }}
          data-testid="api-ceiling-caption"
        >
          {`API requests stop at ${apiQuota.ceiling.toLocaleString()} this month ` +
            `(${Math.max(0, apiQuota.ceiling - apiQuota.used).toLocaleString()} left), ` +
            'overage included, until the month turns.' +
            (uncappedApiPlan && uncappedApiPlan !== resolveEffectivePlan(org)
              ? ` ${PLAN_LABELS[uncappedApiPlan]} has no monthly ceiling.`
              : '')}
        </Typography>
      ) : null}
      {/* Workflow and action runs, once for the organization (AGL-3472):
          the bands are the workspace's and the run gates are held to the
          workspace's count. Rendered only where a band is sold — Free
          includes no runs, and "0 / 0" is not a readout of anything. */}
      {ORG_COUNTED_BANDS.map((band) =>
        planQuotaOf(entitlements, band.entitlement) > 0 ? (
          <UsageMeter
            key={band.id}
            label={`${band.label} (this month, organization)`}
            used={orgCounted[band.id] ?? null}
            limit={planQuotaOf(entitlements, band.entitlement)}
          />
        ) : null,
      )}
      {/* The run rate (pricing v4, AGL-4126), on a plan that sells runs past
          its bands: stated before anything is over, so a workspace reading
          its meters knows the band is not a wall, and the running figure
          once it is. The same `estimateRunOverage` call the invoice sweep
          makes, so the page and the bill cannot disagree. */}
      {runOverage.overageRateUsd != null ? (
        <Typography
          variant="caption"
          color="text.secondary"
          sx={{ display: 'block', mt: -1.5, mb: 2 }}
        >
          {runOverage.overageRuns > 0
            ? `Run overage: ${runOverage.overageRuns.toLocaleString()} runs ` +
              `over the included bands at $${runOverage.overageRateUsd.toFixed(2)}` +
              `/1,000 — ≈$${runOverage.overageMonthlyUsd.toFixed(2)} on this ` +
              "month's invoice."
            : 'Workflow and action runs past the included amounts keep ' +
              `running and bill at $${runOverage.overageRateUsd.toFixed(2)}` +
              '/1,000 runs.'}
        </Typography>
      ) : null}
      {/* Org-wide by definition (AGL-1371): `bandwidthGb` is an org limit, not
          a per-site one, and the invoice and the usage-alerts cron both
          measure the org-wide total against it. Rendered here, once, rather
          than once per site.

          A "Total site size (organization)" row sat beside it until AGL-1370.
          It metered `totalSiteSizeMb`, which no plan can reach — the 900 KB
          node-map wall (AGL-678) bounds the measurable total to a few percent
          of the cap — so the meter could only ever read near zero. The
          entitlement and the rollup measurement stay as an internal signal. */}
      <UsageMeter
        label="Bandwidth (this month, organization)"
        used={bandwidthGb}
        limit={entitlements.bandwidthGb}
        unit="GB"
        help={docsHelp('bandwidth', { anchor: '#where-to-see-it' })}
      />
      {/* THE FREE PLAN'S PAUSE, said to the owner (AGL-4232): the one-time
          grace's deadline while it runs, or that the sites are paused. The
          visitor's notice says neither; this is where the upgrade is. */}
      {bandwidthGraceOutlasts ? (
        <Alert severity="warning" sx={{ mb: 2 }} data-testid="bandwidth-grace-alert">
          {"Your sites are past this month's included bandwidth and stay online: the " +
            'month ends before their extra time would. This extra time is given once and ' +
            'is now used, so next time they pause at the limit. Upgrade to keep them ' +
            'online whatever their traffic.'}
        </Alert>
      ) : bandwidthGraceUntil !== null ? (
        <Alert severity="warning" sx={{ mb: 2 }} data-testid="bandwidth-grace-alert">
          {`Upgrade or your sites pause on ${formatBandwidthGraceDeadline(bandwidthGraceUntil)}. ` +
            'They are past this month\'s included bandwidth and stay online until then; ' +
            'after that, visitors see a "temporarily unavailable" notice until the 1st. ' +
            'An unusually large surge of traffic can still pause them before then. ' +
            'This extra time is given once.'}
        </Alert>
      ) : bandwidthPaused ? (
        <Alert severity="error" sx={{ mb: 2 }} data-testid="bandwidth-paused-alert">
          {'Your sites are paused for visitors until the 1st: they have used this ' +
            'month\'s included bandwidth. Upgrade to bring them back within about a minute.'}
        </Alert>
      ) : null}
      {/* Campaign emails, the one operating quota that reached the customer
          only as a refusal. The label says CAMPAIGN because that is what the
          cap governs: transactional mail — receipts, booking reminders,
          password resets — is counted for cost and never refused at any tier
          (AGL-1438), so a meter labelled "Emails" would promise a limit the
          product does not enforce and alarm a merchant whose receipts are
          fine. Org-wide, matching the entitlement and the counter the claim
          is taken against.

          Rendered only where a band is sold, the same test the one-to-one
          pace above uses: Free and Starter carry `emailSendsPerMonth: 0`, no
          campaign can leave them, and "0 / 0" is not a readout of anything —
          it is a meter for a quantity that has no permitted values. */}
      {entitlements.emailSendsPerMonth > 0 ? (
        <UsageMeter
          label="Campaign emails (this month, organization)"
          used={campaignEmails}
          limit={entitlements.emailSendsPerMonth}
          /* The section that says what this cap does and does NOT govern —
             not the topic root, and not `#recipient-count`, which is about
             the audience size of one send. A meter whose help lands on the
             wrong heading is the presence-not-correctness failure. */
          help={docsHelp('emailCampaigns', { anchor: '#monthly-send-cap' })}
        />
      ) : null}
      {/* WHEN the meter above goes back to zero. The counter is keyed
          `YYYY-MM` in UTC, so the allowance returns at midnight UTC on the
          1st — not at midnight wherever the reader is, which is a different
          instant for most of the planet and the one a merchant plans a send
          around. Stated for a FINITE allowance only: an unlimited plan has
          nothing to wait for. */}
      {entitlements.emailSendsPerMonth !== UNLIMITED &&
      entitlements.emailSendsPerMonth > 0 ? (
        <Typography
          variant="caption"
          color="text.secondary"
          sx={{ display: 'block', mt: -1.5, mb: 2 }}
        >
          {`Resets ${monthlyAllowanceResetsAt().toLocaleDateString(undefined, {
            day: 'numeric',
            month: 'short',
            timeZone: 'UTC',
          })} at 00:00 UTC. Unused allowance does not roll over.`}
        </Typography>
      ) : null}
      {/* WHAT PASSING THE BAND COSTS, and why passing it is possible at all
          on a quota that refuses.

          Measured on the TOTAL email meter, not the campaign one above. The
          cap refuses campaigns at the band, so campaign volume cannot pass
          it; transactional mail cannot be refused at any tier, so receipts,
          invites, booking reminders and password resets are what carry an org
          over — and a merchant reading a charge needs the sentence that says
          so, or the meter above looks like it is lying.

          Rendered only once the counter has been read and only when there is
          both an overage and a rate to price it at, which is the same pair
          the API overage caption below the meters requires. */}
      {emailOverage > 0 && emailOveragePrice.overageRateUsd != null ? (
        <Typography
          variant="caption"
          color="text.secondary"
          sx={{ display: 'block', mt: -1.5, mb: 2 }}
        >
          {/* `toFixed(2)` on the rate for the reason the API caption records:
              a rate of 2.5 interpolates as "$2.5", a price missing its cents
              column on the one line that is about money. */}
          {`${emailOverage.toLocaleString()} emails over your included ` +
            `${emailSendsBillingBand(org).toLocaleString()} this month ` +
            `at $${emailOveragePrice.overageRateUsd.toFixed(2)}/1,000 — ` +
            // The rollup's own verdict (AGL-4227): a month the email switch
            // does not reach yet — Starter before its start month — is
            // measured and not charged, and the caption says so.
            (emailOverageBilledThisMonth === false
              ? 'not charged for this month. '
              : `≈$${emailOveragePrice.overageMonthlyUsd.toFixed(2)} on this ` +
                "month's invoice. ") +
            'Transactional mail — receipts, invites, password resets — is ' +
            'never refused by the included amount, so it is what takes an ' +
            'organization past it.'}
        </Typography>
      ) : null}
      {/* FREE'S HARD MONTHLY EMAIL LIMIT (AGL-4227), on the meter's own
          page: what it is, what stops at it, what still goes out, and the
          way past it. Shown once the counter has read. */}
      {Number.isFinite(monthlyEmailCap) && cappedMonthEmails != null ? (
        <Typography
          variant="caption"
          color="text.secondary"
          sx={{ display: 'block', mb: 2 }}
          data-testid="email-monthly-cap-caption"
        >
          {`${cappedMonthEmails.toLocaleString()} of ${monthlyEmailCap.toLocaleString()} ` +
            'emails this month. Your plan sends up to ' +
            `${monthlyEmailCap.toLocaleString()} emails a month; past that, ` +
            'emails from your site stop until the 1st (UTC). Sign-in links, ' +
            'invitations and password resets always go out. Upgrade in ' +
            'Billing to send more.'}
        </Typography>
      ) : null}
      {/* A DROPPED EMAIL IS SAID (AGL-4227): the count a sending limit
          refused this month, on any plan. It promises no retry — most
          refused messages are not sent again. */}
      {refusedEmails != null && refusedEmails > 0 ? (
        <Typography
          variant="caption"
          color="warning.main"
          sx={{ display: 'block', mb: 2 }}
          data-testid="email-refused-caption"
        >
          {`${refusedEmails.toLocaleString()} ${refusedEmails === 1 ? 'email was' : 'emails were'} ` +
            'not sent this month because a sending limit was reached. ' +
            (Number.isFinite(monthlyEmailCap)
              ? 'Upgrade in Billing to send more.'
              : 'Contact support if your site needs to send more.')}
        </Typography>
      ) : null}
      {/*
        THE SECOND CEILING, and the one a throttled customer actually hits.

        Rendered only once the reading is KNOWN. Every other meter here can
        fall back to "not yet metered · limit N" because the limit comes from
        the plan and is always in hand; this limit is a share of a live
        platform ramp that only the server can see, so an unread row has no
        honest denominator to show and is omitted rather than guessed at.

        A separate row from the monthly one, never a combined fraction. The
        two count the same unit over windows three orders of magnitude apart,
        and dividing one into the other would manufacture a rate neither
        counter measures — the shape this surface exists to stop.
      */}
      {sendCeiling ? (
        <>
          <UsageMeter
            label="Campaign emails (this hour, organization)"
            used={sendCeiling.hourUsed}
            limit={sendCeiling.hourLimit}
            help={docsHelp('billing', { anchor: '#campaign-sending-pace' })}
          />
          <Typography
            variant="caption"
            color="text.secondary"
            sx={{ display: 'block', mt: -1.5, mb: 2 }}
          >
            {`Resets ${new Date(sendCeiling.hourResetMs).toLocaleTimeString(
              undefined,
              { hour: 'numeric', minute: '2-digit' },
            )}. This paces how fast campaigns leave; the allowance above is ` +
              `how many you get for the month. One send reaches at most ` +
              `${sendCeiling.perSend.toLocaleString()} addresses. ` +
              // Transactional mail is never refused at any tier (AGL-1438),
              // and a merchant reading a throttle needs to know their receipts
              // are not in it — the same clause the monthly cap's label earns
              // by saying CAMPAIGN.
              'Transactional mail is not paced by this.'}
            {sendCeiling.paced ? null : (
              // The operator kill switch is off, so nothing is enforcing the
              // number above. Saying so beats drawing a ceiling a customer
              // would plan around for no reason.
              <>
                {' '}
                {'Hourly pacing is switched off platform-wide right now, so ' +
                  'this ceiling is not being enforced.'}
              </>
            )}
          </Typography>
          {/* The plan sells more than the pace can deliver. Reported rather
              than repaired: the hourly ceiling DEFERS a campaign, it does not
              refuse it, so the allowance is real — it just cannot all be spent
              in one month at this pace. A customer on an unlimited plan is
              entitled to know that before they plan around it. */}
          {planExceedsDeliverableMonthly(
            entitlements.emailSendsPerMonth,
            sendCeiling.deliverableMonthly,
          ) ? (
            <Typography
              variant="caption"
              color="text.secondary"
              sx={{ display: 'block', mt: -1.5, mb: 2 }}
            >
              {`Your plan includes more campaign email a month than this pace ` +
                `can deliver — at most ` +
                `${sendCeiling.deliverableMonthly.toLocaleString()} can ` +
                'actually leave this organization in a month. Campaigns past ' +
                'the hourly ceiling are deferred to the next hour, not ' +
                'refused.'}
            </Typography>
          ) : null}
        </>
      ) : null}
      {hosts.map((host) => (
        <HostUsageMeters
          key={host.$id}
          host={host}
          showName={hosts.length > 1}
          org={org}
        />
      ))}
    </>
  )
}
BillingUsageComponent.displayName = 'BillingUsageComponent'

export default BillingUsageComponent
