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
  aiAddonName,
  aiCreditBlocksLabel,
  checkDiscountMargin,
  hasAiAddon,
  resolveAiCreditBlocks,
  hasSiteCare,
  MARGIN_SCOPE_NOTE,
  netMarginRating,
  ORG_BILLING_DOC_ID,
  ORG_BILLING_SUBCOLLECTION,
  orgCogsBasisSummary,
  orgCogsPreview,
  netOfProcessorFee,
  orgSiteCount,
  CUSTOM_BILLING_BASE_PLANS,
  PLAN_ENTITLEMENTS,
  PLAN_LABELS,
  type OrgPlan,
  resolveEffectivePlan,
  resolveOrgEntitlements,
  UNLIMITED,
} from '@aglyn/aglyn'
import { pluginOrgCapacities } from '@aglyn/aglyn/plugin-manager/plugin-org-capacity'
import {
  FULL_USE_QUOTE_MULTIPLE,
  describeDiscountFullUse,
  describeFullUseFloor,
  orgDiscountFullUse,
  orgFullUseFloor,
} from '@aglyn/aglyn/app-utils/full-use-cost'
import { ICON_VARIANT_SYMBOL_SECURE } from '@aglyn/shared-data-enums'
import {
  AppLink, CardDisplay, Container } from '@aglyn/shared-ui-jsx'
import { CardColumns } from '@aglyn/shared-ui-jsx/components/card-columns'
import StaffOrgAdminActionsCard from '../../../../../components/staff-org-admin-actions-card.component'
import { ScrollTable } from '@aglyn/shared-ui-jsx/components/scroll-table.component'
import StaffAcquisitionCard from '../../../../../components/staff-acquisition-card.component'
import {
  StaffUsageLevelField,
  timestampMs,
} from '../../../../../components/staff-usage-level.component'
import OrgActivityCard from '../../../../../components/org-activity-card.component'
import { useSnackbar } from '@aglyn/shared-ui-snackstack'
import type { NextPageWithLayout } from '@aglyn/shared-ui-next'
import {
  Alert,
  Button,
  Checkbox,
  Chip,
  FormControlLabel,
  Link as MuiLink,
  MenuItem,
  Stack,
  TableBody,
  TableCell,
  TableRow,
  TextField,
  Typography,
} from '@mui/material'
import {
  collection,
  getCountFromServer,
  limit,
  query,
} from 'firebase/firestore'
import { useParams } from 'next/navigation'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { WORKSPACE_LOGO_HINT } from '../../../../../constants/media-size-hints'
import { useAuth, useFirestore, useUser } from '@aglyn/tenant-feature-instance'
import { authorizedFetch } from '@aglyn/shared-util-http/authorized-token'
import AuthenticatedLayout from '../../../../../components/layouts/authenticated.layout'
import StaffOnly from '../../../../../components/staff-only.component'
import DashboardLayout from '../../../../../components/layouts/dashboard.layout'
import PluginWidgetSlot, {
  useSlotWidgets,
} from '../../../../../components/plugin-widget-slot.component'
import { usePluginListColumns } from '../../../../../components/plugin-list-columns.component'
import MainLayout from '../../../../../components/layouts/main.layout'
import { docsHelp } from '../../../../../constants/docs-links'
import MediaUrlField from '../../../../../components/media-url-field.component'
import { buildRoute, Route } from '../../../../../constants/route-links'
import { CONTENT_MAX_WIDTH } from '../../../../../constants/shared'
import StaffSiteDoorFlags from '../../../../../components/staff-site-door-flags.component'
import StaffEmailDeliveriesCard from '../../../../../components/staff-email-deliveries-card.component'
import StaffMediaLibraryCard from '../../../../../components/staff-media-library-card.component'
import StaffOrgActions from '../../../../../components/staff-org-actions.component'
import StaffOrgOwnershipTransfer from '../../../../../components/staff-org-ownership-transfer.component'
import StaffOrgOwnerHandoff from '../../../../../components/org-owner-handoff.component'
import StaffOrgUpgradeProposal from '../../../../../components/staff-org-upgrade-proposal.component'
import StaffBundleLinkCard, {
  useStaffClientBuild,
} from '../../../../../components/staff-bundle-link.component'
import { isLiveSubscriptionStatus } from '@aglyn/aglyn/app-utils/org-billing-doc'
import { countManagerSeats, isStaffSeat } from '@aglyn/aglyn/app-utils/organizations'
import { StaffSiteRowActions } from '../../../../../components/staff-site-row-actions.component'
import StaffOrgRefundCard from '../../../../../components/staff-org-refund-card.component'
import {
  billingHistoryRows,
  formatBillingMoney,
  invoiceStatusChip,
  refundStatusChip,
  type BillingRefund,
} from '@aglyn/aglyn/app-utils/billing-refunds'
import StaffOrgContractCard from '../../../../../components/staff-org-contract-card.component'
import StaffSiteCareMonthCard from '../../../../../components/site-care/staff-site-care-month-card.component'
import StaffSiteCareProjectsCard from '../../../../../components/site-care/staff-site-care-projects-card.component'
import StaffOrgSubscriptionCard from '../../../../../components/staff-org-subscription-card.component'
import { useImpersonationReason } from '../../../../../components/staff-impersonation-dialog.component'
import StaffOrgUsageTable, {
  type StaffOrgUsageMonth,
} from '../../../../../components/staff-org-usage-table.component'
import StaffOrgSummaryCard, {
  type StaffPerson,
} from '../../../../../components/staff-org-summary-card.component'
import { fetchAllPages } from '../../../../../utils/fetch-all-pages'
import {
  staffBillingCustomerChipLabel,
  staffBillingHistoryEmptyState,
} from '../../../../../utils/stripe-mode-notice'
import { useDeclareDocumentSubject } from '../../../../../components/document-subject'
import { useIsStaff } from '../../../../../hooks/use-is-staff'
import useFirestoreCollection from '../../../../../hooks/use-firestore-collection'
import StaffTableHead from '../../../../../components/staff-table-head.component'
import AccountAvatar from '../../../../../components/account-avatar.component'
import { resolveAccountIdentity } from '@aglyn/shared-util-tools/account-identity'

/**
 * Organization detail for staff (AGL-207/238): the org's sites, member
 * roster, effective entitlements, metered usage and the audit slice for
 * this org. Since AGL-939 it also carries the audited org actions —
 * plan/entitlement override, suspend/unsuspend and erasure request — via
 * the same shared StaffOrgActions the Organizations list uses, so staff
 * no longer bounce back to the list to act.
 */
/**
 * A human label for whatever payment method is on file (AGL-940). Checkout
 * offers Link, Amazon Pay, Cash App and Klarna alongside cards, and the
 * wallet methods identify by email rather than a PAN — the card-shaped
 * label rendered "undefined •••• ---- exp --/--" for those.
 */
function describePaymentMethod(pm: {
  type: string | null
  brand: string | null
  last4: string | null
  expMonth: number | null
  expYear: number | null
  email: string | null
}): string {
  if (pm.brand && pm.last4) {
    const exp =
      pm.expMonth && pm.expYear ? ` exp ${pm.expMonth}/${pm.expYear}` : ''
    return `${pm.brand} •••• ${pm.last4}${exp}`
  }
  const label = pm.type ? pm.type.replace(/_/g, ' ') : 'payment method'
  if (pm.last4) return `${label} •••• ${pm.last4}`
  if (pm.email) return `${label} · ${pm.email}`
  return label
}

const AdminOrgDetail: NextPageWithLayout<Record<string, never>> = () => {
  const params = useParams<{ orgId?: string }>()
  const orgId = params?.orgId ?? ''
  const { data: user } = useUser()
  const firestore = useFirestore()
  const auth = useAuth()
  const { enqueueSnackbar } = useSnackbar()
  const isStaff = useIsStaff()

  /**
   * The org, served by the Admin SDK (AGL-937).
   *
   * This used to be a rule-gated CLIENT read (`isStaff() || isOrgMember()`),
   * which was wrong on a staff surface twice over. A `noDocument` tombstone in
   * the local cache painted every field below as absent — plan, slug, owner,
   * Stripe customer, created date, entitlements and the whole edit form —
   * indistinguishable from a real empty org, and it survived reloads.
   * `useConfirmedDoc` (AGL-928) made that state honest rather than silent, but
   * it could not remove it. And a staff page must not depend on a rule the
   * staff user's own membership can flip.
   *
   * `/api/admin/org-detail` bypasses both the cache and the rule, and merges
   * the billing subcollection server-side, so a 404 here is a real absence.
   */
  const [orgDoc, setOrgDoc] = useState<any>(null)
  const [orgReady, setOrgReady] = useState(false)
  const [orgError, setOrgError] = useState(false)
  const [orgNonce, setOrgNonce] = useState(0)
  /**
   * The audit slice and the uid → person map, joined by the same endpoint
   * (AGL-938). `orgAudit === null` means "the slice could not be read",
   * which the card renders as a failure — never as an empty history.
   */
  const [orgAudit, setOrgAudit] = useState<any[] | null>(null)
  const [people, setPeople] = useState<Record<string, StaffPerson>>({})
  useEffect(() => {
    if (!isStaff || !orgId) return undefined
    let active = true
    setOrgReady(false)
    setOrgError(false)
    void (async () => {
      try {
        const response = await authorizedFetch(
          user,
          `/api/admin/org-detail?orgId=${encodeURIComponent(orgId)}`,
        )
        if (!active) return
        if (response.status === 404) {
          // A confirmed absence, which is the whole point of reading here.
          setOrgDoc(null)
          return
        }
        if (!response.ok) throw new Error(String(response.status))
        const payload = await response.json()
        if (active) {
          setOrgDoc(payload?.org ?? null)
          setOrgAudit(payload?.audit ?? null)
          setPeople(payload?.people ?? {})
        }
      } catch {
        // Failure is reported as failure, never as an empty org — the alert
        // below tells staff not to act on what they are looking at.
        if (active) {
          setOrgDoc(null)
          setOrgError(true)
        }
      } finally {
        if (active) setOrgReady(true)
      }
    })()
    return () => {
      active = false
    }
  }, [isStaff, orgId, user, orgNonce])
  // Billing is merged server-side now, so there is one source and one shape.
  const orgBilling = null
  /**
   * Whether staff have paused this workspace's AI (AGL-2927): the
   * `ai-assist` feature lock scoped to the org, read through the lockdown
   * probe rather than the collection so the answer is the route's own.
   * `null` until read (and on a failed read), so the pause control is not
   * offered on a state nobody has confirmed; re-read with the org.
   */
  const [aiPaused, setAiPaused] = useState<boolean | null>(null)
  useEffect(() => {
    if (!isStaff || !orgId) return undefined
    let active = true
    setAiPaused(null)
    void (async () => {
      try {
        const response = await authorizedFetch(
          user,
          `/api/admin/lockdown?scope=feature&targetId=ai-assist&orgId=${encodeURIComponent(orgId)}`,
        )
        if (!active || !response.ok) return
        const payload = await response.json()
        if (active) setAiPaused(payload?.state?.locked === true)
      } catch {
        // Unread stays unread: the control is withheld, never mislabeled.
      }
    })()
    return () => {
      active = false
    }
  }, [isStaff, orgId, user, orgNonce])

  const org = useMemo(
    () => (orgDoc ? { ...orgDoc, ...(orgBilling ?? {}) } : orgDoc),
    [orgDoc, orgBilling],
  )
  /*
   * The tab, upgraded from the id to the org's name (AGL-2486).
   *
   * `generateMetadata` runs on the server, where the only thing known about
   * the org is the id in the URL, so it titles the tab `{orgId} · Staff
   * organization` — right for the first paint and useless once four of them
   * are open. The swap happens here because this is where the document
   * arrives, and it costs no read the page was not already making.
   */
  useDeclareDocumentSubject(orgId, org?.name ?? undefined)
  // Off the client (AGL-929). This was a LIST over `hosts`, whose rule is
  // evaluated PER DOCUMENT (`isStaff() || memberRoles[uid] != null`). When a
  // document drops out of a query target — a rule re-evaluating, or an App
  // Check token failing to mint (AGL-1143, live on this deployment) — the SDK
  // cannot tell "denied" from "deleted", resolves it with a single-doc listen,
  // and on another denial records a DELETION at the path. `remoteDocumentsV14`
  // is keyed by path, so that tombstone is then served to every other reader
  // of `hosts/{hostId}`.
  //
  // AGL-878 moved the staff ORG list off the client for exactly this reason
  // and this list, one page deeper, kept the shape. Reading with the Admin SDK
  // sidesteps rules and App Check, so nothing can be tombstoned.
  //
  // The endpoint projects `$id`, `displayName`, `subdomain`, `orgId` — checked
  // against what this card renders before switching, since a projection that
  // drops a field the UI reads fails silently as a blank.
  const [hostDocs, setHostDocs] = useState<any[] | null>(null)
  /** True when the page ceiling stopped the walk (AGL-2083). */
  const [hostsTruncated, setHostsTruncated] = useState(false)
  useEffect(() => {
    if (!isStaff || !orgId) return undefined
    let active = true
    void (async () => {
      // The route serves 200 per page and returns `nextCursor`; this read
      // took the first page and stopped (AGL-2083). `hostLimit` is
      // UNLIMITED on the top tier, so an org past 200 sites showed a
      // truncated Sites card with no indication it was short.
      const result = await fetchAllPages<any>({
        path: `/api/admin/hosts?orgId=${encodeURIComponent(orgId)}`,
        key: 'hosts',
        user,
        active: () => active,
      })
      if (!active) return
      setHostDocs(result.items)
      setHostsTruncated(result.truncated)
    })().catch(() => undefined)
    return () => {
      active = false
    }
  }, [isStaff, orgId, user])
  // A workspace built for a client hands off on its build's intent (AGL-3958),
  // read once for both the hand-off and the bundle link card (AGL-3995).
  const clientBuild = useStaffClientBuild(isStaff ? orgId : null)
  // The sites a bundle link's domain can be for (AGL-3955).
  const bundleSites = useMemo(
    () =>
      (hostDocs ?? []).map((host: any) => ({
        hostId: String(host.$id),
        name: String(host.displayName ?? host.subdomain ?? host.$id),
      })),
    [hostDocs],
  )
  // Site names by id, for the tables that name the site a row came from.
  const siteNames = useMemo(
    () =>
      Object.fromEntries(
        (hostDocs ?? []).map((host: any) => [
          String(host.$id),
          String(host.displayName ?? host.subdomain ?? host.$id),
        ]),
      ),
    [hostDocs],
  )
  const { data: memberDocs } = useFirestoreCollection<any>(
    () =>
      query(
        collection(firestore, 'orgs', orgId || 'missing', 'members'),
        limit(100),
      ),
    [firestore, orgId],
    { idField: '$id' },
  )
  // The audit slice used to be a rule-gated client listener over
  // `adminAudit` here; it now arrives joined onto `/api/admin/org-detail`
  // with each actor uid resolved to a person (AGL-938) — the same move off
  // the client that AGL-929/937 made for hosts and the org itself.

  // Stripe billing detail (AGL-245): invoices + payment method.
  const [billing, setBilling] = useState<{
    invoices: Array<{
      id: string
      number: string | null
      status: string | null
      amountDueCents: number
      currency: string
      created?: string | null
      periodEnd: string | null
      hostedInvoiceUrl: string | null
      invoicePdf?: string | null
      receiptUrl?: string | null
      /** What the paying charge took and what went back (AGL-4330). */
      paidCents?: number
      refundedCents?: number
      refunds?: BillingRefund[]
    }>
    paymentMethod: {
      type: string | null
      brand: string | null
      last4: string | null
      expMonth: number | null
      expYear: number | null
      email: string | null
    } | null
    delinquent?: boolean
    /** False when the org never subscribed — distinct from a failed lookup. */
    hasCustomer?: boolean
    /**
     * True when the org DOES have a Stripe customer, but in the mode this
     * deployment is not running in (AGL-2486). `hasCustomer` is false in that
     * case too, so without this the panel claims "never subscribed" about a
     * workspace with a paid invoice history.
     */
    otherModeOnly?: boolean
    /** Which Stripe world this deployment spends in. */
    deploymentMode?: 'live' | 'test'
    /** Set when Stripe itself errored; the lists above are then meaningless. */
    stripeError?: string
  } | null>(null)
  const [billingError, setBillingError] = useState<string | null>(null)
  // Bumped by the refund card (AGL-2486): a settled refund changes the
  // invoice history beside it, and a panel still showing the pre-refund
  // figures is exactly the readout an operator would use to decide whether
  // to refund again.
  const [billingNonce, setBillingNonce] = useState(0)
  const [portalBusy, setPortalBusy] = useState(false)
  /**
   * Open this organization's Stripe Billing Portal, for support.
   *
   * The portal is not a customer surface: the console owns payment methods,
   * invoices and the plan switch in its own design, and sending a customer
   * out to a second product to do what this app already does is the wart it
   * exists here to avoid. What the portal still holds is Stripe's own view of
   * a customer — the raw payment-method state, the dunning attempts, the tax
   * ids as Stripe recorded them — which is exactly what someone diagnosing a
   * billing complaint needs and cannot reconstruct from our mirrors.
   *
   * So it lives HERE, on the staff org page, behind `StaffOnly`. The route's
   * `portal` action already admits staff on any org without an org membership
   * (`isStaff` short-circuits the `billing.manage` check), so this needs no
   * new authority — only somewhere to press.
   *
   * A new tab, not `location.assign`: this page is the operator's place in an
   * investigation, and navigating it away to Stripe loses the org they were
   * reading.
   */
  const handleOpenStripePortal = useCallback(async () => {
    if (portalBusy) return
    setPortalBusy(true)
    try {
      const response = await authorizedFetch(
        user,
        '/api/billing/subscription',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ orgId, action: 'portal' }),
        },
      )
      const payload = await response.json().catch(() => ({}))
      if (!response.ok || !payload?.url) {
        enqueueSnackbar(
          payload?.error ?? 'Could not open the Stripe billing portal.',
          { variant: 'warning', persist: false },
        )
        return
      }
      window.open(String(payload.url), '_blank', 'noopener,noreferrer')
    } finally {
      setPortalBusy(false)
    }
  }, [orgId, user, portalBusy, enqueueSnackbar])
  useEffect(() => {
    if (!isStaff || !orgId || !user) return
    let active = true
    void (async () => {
      try {
        const response = await authorizedFetch(
          user,
          `/api/admin/org-billing?orgId=${encodeURIComponent(orgId)}`,
        )
        const payload = await response.json()
        if (!active) return
        if (response.status === 501) {
          setBillingError('Stripe is not configured on this deployment')
          return
        }
        if (!response.ok) {
          setBillingError(payload?.error ?? 'Billing lookup failed')
          return
        }
        setBilling(payload)
      } catch {
        if (active) setBillingError('Billing lookup failed')
      }
    })()
    return () => {
      active = false
    }
  }, [isStaff, orgId, user, billingNonce])

  // Metered usage (AGL-939): the last 12 monthly rollups from
  // /api/admin/org-usage — the endpoint the list page's Usage dialog already
  // calls, rendered here so the plan, its limits and actual consumption are
  // visible together. `null` months = the read failed (rendered as a
  // failure, never as "no usage").
  const [usageMonths, setUsageMonths] = useState<StaffOrgUsageMonth[] | null>(
    null,
  )
  const [usageReady, setUsageReady] = useState(false)
  /**
   * The newest rollup and its measured cost, from the same response
   * (AGL-1134) — the cost model's inputs, for the two pricing previews below.
   *
   * Served rather than read from the browser, because the page used to read
   * `orgs/{id}/usage/{CURRENT month}` itself and the metering cron writes
   * `previousMonth()`, the CLOSED month. Checked against production on
   * 2026-08-12: every org's newest rollup was `2026-07` and no org had a
   * `2026-08` document, so that read missed for every org on the platform.
   * This endpoint takes the newest rollup through the same
   * `orgCogsInputFrom` + `orgMonthlyCogsUsd` pair `/api/admin/org-discount`
   * uses, so the previews and the route that applies cannot disagree.
   */
  const [usageLatest, setUsageLatest] = useState<{
    month: string
    measuredCogsUsd: number
    rollup: Record<string, number | null | undefined>
  } | null>(null)
  useEffect(() => {
    if (!isStaff || !orgId || !user) return undefined
    let active = true
    setUsageReady(false)
    void (async () => {
      try {
        const response = await authorizedFetch(
          user,
          `/api/admin/org-usage?orgId=${encodeURIComponent(orgId)}`,
        )
        if (!response.ok) throw new Error(String(response.status))
        const payload = await response.json()
        if (active) {
          setUsageMonths(payload.months ?? [])
          setUsageLatest(payload.latest ?? null)
        }
      } catch {
        if (active) {
          setUsageMonths(null)
          setUsageLatest(null)
        }
      } finally {
        if (active) setUsageReady(true)
      }
    })()
    return () => {
      active = false
    }
  }, [isStaff, orgId, user])
  /**
   * Whether the cost previews may answer at all (AGL-1134).
   *
   * `usageReady` alone is not enough: this effect sets it in a `finally`, so
   * it is true after a FAILED read too, and `usageMonths === null` is this
   * page's existing "the read failed" signal. A failed read does not know
   * that an org has no usage — it knows nothing — and pricing on it would
   * present the per-site floor as a measurement, which is the AGL-1380 /
   * AGL-1422 defect with money attached.
   */
  const cogsReady = usageReady && usageMonths !== null

  /**
   * The org's named success manager (AGL-2332).
   *
   * `support-tiers.md` promises Enterprise a named success manager, and the
   * customer's own ticket page says they are copied on every ticket. Behind
   * that was `namedManager: true` and nothing else — no field naming anyone,
   * no way for staff to name them, nothing reading it when a ticket opened.
   * The mechanism is real now, and this is where a human is appointed. A
   * capability with no console surface would leave the sentence exactly as
   * unbacked as it was, with a schema implying otherwise.
   */
  const [manager, setManager] = useState<{
    name: string
    email: string
  } | null>(null)
  /** Whether this org's TIER owes it a manager — distinct from having one. */
  const [managerPromised, setManagerPromised] = useState(false)
  const [managerDraft, setManagerDraft] = useState({ name: '', email: '' })
  const [managerBusy, setManagerBusy] = useState(false)
  const [managerError, setManagerError] = useState<string | null>(null)
  const loadManager = useCallback(async () => {
    const response = await authorizedFetch(
      user,
      `/api/admin/org-success-manager?orgId=${encodeURIComponent(orgId)}`,
    )
    if (!response.ok) return
    const payload = await response.json().catch(() => ({}))
    setManager(payload.manager ?? null)
    setManagerPromised(Boolean(payload.promised))
    setManagerDraft({
      name: payload.manager?.name ?? '',
      email: payload.manager?.email ?? '',
    })
  }, [user, orgId])
  useEffect(() => {
    if (isStaff && orgId && user) void loadManager().catch(() => undefined)
  }, [isStaff, orgId, user, loadManager])
  const handleSaveManager = async () => {
    if (managerBusy) return
    setManagerBusy(true)
    setManagerError(null)
    try {
      const response = await authorizedFetch(
        user,
        '/api/admin/org-success-manager',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            orgId,
            name: managerDraft.name.trim(),
            email: managerDraft.email.trim(),
          }),
        },
      )
      const payload = await response.json().catch(() => ({}))
      if (!response.ok) {
        setManagerError(payload?.error ?? 'Could not save')
        return
      }
      await loadManager()
    } catch (error) {
      console.error(error)
      setManagerError('Could not save')
    } finally {
      setManagerBusy(false)
    }
  }

  // Staff notes (wave v5): support context that never reaches workspaces.
  const [notes, setNotes] = useState<
    Array<{
      $id: string
      text: string
      actorEmail: string | null
      createdAt: number | null
    }>
  >([])
  const [noteDraft, setNoteDraft] = useState('')
  const [noteBusy, setNoteBusy] = useState(false)
  const loadNotes = useCallback(async () => {
    const response = await authorizedFetch(
      user,
      `/api/admin/org-notes?orgId=${encodeURIComponent(orgId)}`,
    )
    if (!response.ok) return
    const payload = await response.json().catch(() => ({}))
    setNotes(payload.notes ?? [])
  }, [user, orgId])
  useEffect(() => {
    if (isStaff && orgId && user) void loadNotes().catch(() => undefined)
  }, [isStaff, orgId, user, loadNotes])
  const handleAddNote = async () => {
    if (!noteDraft.trim() || noteBusy) return
    setNoteBusy(true)
    try {
      const response = await authorizedFetch(user, '/api/admin/org-notes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orgId, text: noteDraft.trim() }),
      })
      if (response.ok) {
        setNoteDraft('')
        await loadNotes()
      }
    } catch (error) {
      console.error(error)
    } finally {
      setNoteBusy(false)
    }
  }

  /*
   * Entitlement utilization (AGL-391): actual counts against the caps.
   *
   * Sites and seats are the platform's own. Every other org capacity is one a
   * plugin declares (`plugin-org-capacity`), and each is counted from the
   * collection its declaration names and shown against both entitlement
   * fields it names — what the plan includes and how far buying raises it.
   * A count that could not be read is left out, so the row shows a dash
   * rather than a zero that reads as "none held".
   */
  const [capacityCounts, setCapacityCounts] = useState<
    Record<string, number>
  >({})
  useEffect(() => {
    if (!orgId) return
    let active = true
    setCapacityCounts({})
    for (const capacity of pluginOrgCapacities()) {
      void getCountFromServer(
        collection(firestore, 'orgs', orgId, capacity.collection),
      )
        .then((snap) => {
          if (!active) return
          const count = snap.data().count
          setCapacityCounts((held) => ({
            ...held,
            [capacity.includedEntitlement]: count,
            [capacity.purchaseCeilingEntitlement]: count,
          }))
        })
        .catch(() => undefined)
    }
    return () => {
      active = false
    }
  }, [firestore, orgId])
  // Manager seats as the gates count them (AGL-3466): org-wide members only,
  // and never platform staff. The raw roster length billed every site
  // collaborator and every staff helper as a manager seat.
  const managerSeatsUsed = useMemo(
    () => countManagerSeats(memberDocs ?? []),
    [memberDocs],
  )
  const usageByKey = useMemo<Record<string, number>>(
    () => ({
      hostLimit: (hostDocs ?? []).length,
      managersPerOrg: managerSeatsUsed,
      maxManagersPerOrg: managerSeatsUsed,
      ...capacityCounts,
    }),
    [hostDocs, managerSeatsUsed, capacityCounts],
  )

  // Direct org editing (AGL-358): name/logo/contacts through the same
  // audited settings API org admins use (staff passes its guard).
  const [orgEdit, setOrgEdit] = useState({
    name: '',
    logoUrl: '',
    logoDarkUrl: '',
    contactEmail: '',
    contactPhone: '',
    contactWebsite: '',
  })
  const [orgEditBusy, setOrgEditBusy] = useState(false)
  useEffect(() => {
    if (!org) return
    setOrgEdit({
      name: String(org.name ?? ''),
      logoUrl: String(org.logoUrl ?? ''),
      logoDarkUrl: String(org.logoDarkUrl ?? ''),
      contactEmail: String(org.contact?.email ?? ''),
      contactPhone: String(org.contact?.phone ?? ''),
      contactWebsite: String(org.contact?.website ?? ''),
    })
  }, [org])
  /**
   * The platform billing address, shown to staff and not editable here.
   *
   * It is the input `automatic_tax` computes from, and its single editor is
   * the customer's own Billing → Settings, which writes Stripe first and
   * refuses the save when Stripe rejects the address. `update-profile` — the
   * action this panel posts — no longer carries an address at all, so leaving
   * the fields would have been worse than removing them: staff would type a
   * correction, be told the organization was saved, and change nothing.
   *
   * Staff keep the READ, because "what address are we billing them at" is a
   * support question asked constantly.
   */
  const billingAddressLines = (() => {
    const address = (org?.contact?.address ?? {}) as Record<
      string,
      string | undefined
    >
    return [
      address.line1,
      address.line2,
      [address.city, address.state, address.postalCode]
        .filter(Boolean)
        .join(' '),
      address.country,
    ]
      .map((line) => String(line ?? '').trim())
      .filter(Boolean)
  })()
  const handleOrgEditSave = async () => {
    if (orgEditBusy) return
    setOrgEditBusy(true)
    try {
      const headers = { 'Content-Type': 'application/json' }
      if (orgEdit.name.trim() && orgEdit.name.trim() !== org?.name) {
        const renamed = await authorizedFetch(user, '/api/orgs/settings', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            orgId,
            action: 'rename',
            name: orgEdit.name.trim(),
          }),
        })
        if (!renamed.ok) throw new Error('Rename failed')
      }
      const response = await authorizedFetch(user, '/api/orgs/settings', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          orgId,
          action: 'update-profile',
          logoUrl: orgEdit.logoUrl,
          logoDarkUrl: orgEdit.logoDarkUrl,
          contactEmail: orgEdit.contactEmail,
          contactPhone: orgEdit.contactPhone,
          contactWebsite: orgEdit.contactWebsite,
        }),
      })
      if (!response.ok) {
        const payload = await response.json().catch(() => ({}))
        throw new Error(payload?.error ?? 'Save failed')
      }
      // The org is read once from the server now, not through a live listener
      // (AGL-937), so a successful write has to ask for it again — otherwise
      // the card above keeps showing what staff just changed away from.
      setOrgNonce((nonce) => nonce + 1)
    } catch (error) {
      console.error(error)
    } finally {
      setOrgEditBusy(false)
    }
  }

  // Org impersonation (AGL-357): staff enters the workspace as its owner
  // through the audited user-impersonation endpoint. The mint, the reason
  // dialog and the sign-in all live in `useImpersonationReason` (AGL-2125) —
  // the route requires a reason and this page must not be able to reach it
  // around the dialog that collects one.
  const { widgets: staffOrgWidgets } = useSlotWidgets(['staffOrg'])
  // Columns a plugin contributes to the metered usage table (AGL-2984).
  const { columns: usageColumns } = usePluginListColumns('staffOrgUsageColumn')
  const impersonation = useImpersonationReason({ auth, user })

  // Per-org discount (AGL-1105): staff attaches a Stripe coupon to this org's
  // subscription. Coupons come from the audited /api/admin/coupons list; the
  // net-margin rating runs for THIS org before applying.
  const [coupons, setCoupons] = useState<
    Array<{
      id: string
      name: string | null
      percentOff: number | null
      amountOffUsd: number | null
      duration: string | null
      durationInMonths: number | null
      /** What it reaches (AGL-4159): null for the whole subscription. */
      appliesTo?: { products: string[]; plans: OrgPlan[] } | null
    }>
  >([])
  const [selectedCoupon, setSelectedCoupon] = useState('')
  const [discountReason, setDiscountReason] = useState('')
  const [confirmBelowFloor, setConfirmBelowFloor] = useState(false)
  const [discountBusy, setDiscountBusy] = useState(false)
  useEffect(() => {
    if (!isStaff || !user) return
    let active = true
    void (async () => {
      try {
        const response = await authorizedFetch(user, '/api/admin/coupons')
        if (!response.ok) return
        const payload = await response.json().catch(() => ({}))
        if (active) setCoupons(payload.coupons ?? [])
      } catch {
        /* non-fatal — the card degrades to "no coupons" */
      }
    })()
    return () => {
      active = false
    }
  }, [isStaff, user])

  const selectedCouponObj = useMemo(
    () => coupons.find((coupon) => coupon.id === selectedCoupon) ?? null,
    [coupons, selectedCoupon],
  )
  // A base-price coupon (AGL-4159) is rated on the base line it reaches, as
  // the apply route rates it and net MRR counts it (AGL-4161).
  const selectedCouponReach = selectedCouponObj?.appliesTo
    ? { basePriceOnly: true, appliesToPlans: selectedCouponObj.appliesTo.plans }
    : {}
  /**
   * What the Apply button will be told, computed here (AGL-1134).
   *
   * This used to call `checkDiscountMargin` with no `measuredCogsUsd` at all,
   * so it rated against the flat $2/site floor while `/api/admin/org-discount`
   * rated the same coupon against the org's measured cost. The badge could
   * read OK next to a button that gets refused — and the refusal is the
   * correct answer, which is what made the disagreement so easy to leave
   * alone. Now both sides price the same rollup with the same function.
   *
   * `null` while the usage read is outstanding: rating a discount on a cost
   * we have not fetched is exactly the "answers a question it has not asked"
   * defect, and here it answers in the direction that approves.
   */
  const discountRating = useMemo(() => {
    if (!org || !selectedCouponObj || !cogsReady) return null
    return checkDiscountMargin(
      org,
      {
        percentOff: selectedCouponObj.percentOff ?? undefined,
        amountOffUsd: selectedCouponObj.amountOffUsd ?? undefined,
        ...selectedCouponReach,
      },
      { measuredCogsUsd: usageLatest?.measuredCogsUsd ?? null },
    )
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [org, selectedCouponObj, cogsReady, usageLatest])
  /**
   * The same coupon against this org's full-use cost (AGL-3473) — the org
   * using every band it resolves to, on the charges the coupon's duration
   * reaches, net of Stripe. A warning beside the rating, never a gate: the
   * apply route returns the same verdict and applies the coupon all the same.
   */
  const discountFullUse = useMemo(() => {
    if (!org || !selectedCouponObj) return null
    return orgDiscountFullUse(
      org as never,
      {
        percentOff: selectedCouponObj.percentOff ?? undefined,
        amountOffUsd: selectedCouponObj.amountOffUsd ?? undefined,
        ...selectedCouponReach,
      },
      {
        duration: selectedCouponObj.duration,
        durationInMonths: selectedCouponObj.durationInMonths,
      },
    )
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [org, selectedCouponObj])

  const handleApplyDiscount = async () => {
    if (!selectedCoupon || discountBusy) return
    setDiscountBusy(true)
    try {
      const response = await authorizedFetch(user, '/api/admin/org-discount', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orgId,
          action: 'apply',
          couponId: selectedCoupon,
          reason: discountReason.trim() || undefined,
          confirmBelowFloor,
        }),
      })
      const payload = await response.json().catch(() => ({}))
      if (!response.ok) {
        return void enqueueSnackbar(payload?.error ?? 'Applying the discount failed', {
          variant: 'warning',
        })
      }
      enqueueSnackbar('Discount applied', { variant: 'success' })
      if (payload?.fullUse?.warning) {
        enqueueSnackbar(`Under full-use cost. ${payload.fullUse.warning}`, {
          variant: 'warning',
          autoHideDuration: 15000,
        })
      }
      setSelectedCoupon('')
      setDiscountReason('')
      setConfirmBelowFloor(false)
    } catch (error) {
      console.error(error)
      enqueueSnackbar('Applying the discount failed', { variant: 'error' })
    } finally {
      setDiscountBusy(false)
    }
  }

  const handleRemoveDiscount = async () => {
    if (discountBusy) return
    setDiscountBusy(true)
    try {
      const response = await authorizedFetch(user, '/api/admin/org-discount', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orgId, action: 'remove' }),
      })
      const payload = await response.json().catch(() => ({}))
      if (!response.ok) {
        return void enqueueSnackbar(payload?.error ?? 'Removing the discount failed', {
          variant: 'warning',
        })
      }
      enqueueSnackbar('Discount removed', { variant: 'success' })
    } catch (error) {
      console.error(error)
      enqueueSnackbar('Removing the discount failed', { variant: 'error' })
    } finally {
      setDiscountBusy(false)
    }
  }

  // Enterprise custom billing (AGL-1110): staff sets a negotiated monthly
  // amount + base plan and provisions a Stripe subscription (net-30 invoice)
  // or a Checkout link — entirely in Aglyn, no Stripe dashboard. The webhook
  // mirrors the price onto `subscription.customMonthlyUsd` so MRR is truthful.
  // `enterprise` (Custom) leads the list and is the default (AGL-1118); the
  // paid self-serve plans follow for a custom-priced deal genuinely scoped
  // to that plan's capability. `CUSTOM_BILLING_BASE_PLANS` is built from
  // `SELF_SERVE_PLANS` (AGL-4158).
  const paidPlans = CUSTOM_BILLING_BASE_PLANS
  const [entAmount, setEntAmount] = useState('')
  const [entInterval, setEntInterval] = useState<'month' | 'year'>('month')
  const [entPlan, setEntPlan] = useState<string>('enterprise')
  const [entMode, setEntMode] = useState<'invoice' | 'checkout'>('invoice')
  const [entBusy, setEntBusy] = useState(false)
  /**
   * Idempotency key for ONE provisioning attempt (AGL-1714).
   *
   * `entBusy` is React state read out of this handler's closure, so a second
   * click arriving before the re-render sees the pre-click `false` — and on
   * `mode: 'invoice'` that second call creates a second net-30 subscription
   * outright, because there is no Checkout session for anyone to abandon.
   * Nothing client-side survives a reload or a lost response either.
   *
   * Minted lazily and held in a ref, NOT per click: per-click would defeat the
   * point entirely, since two clicks would mint two keys and the server would
   * see two deals. It retires when the QUOTE changes — amount, interval, plan
   * or mode — which is the honest boundary: a retry of the same quote is the
   * same attempt, and a renegotiated figure is a genuinely new one that must
   * not be swallowed. The server's live-subscription check is what covers the
   * staff member who comes back tomorrow.
   */
  const entAttemptKey = useRef('')
  const [entResult, setEntResult] = useState<{
    checkoutUrl?: string | null
    hostedInvoiceUrl?: string | null
    subscriptionId?: string | null
  } | null>(null)
  const entMargin = useMemo(() => {
    const amount = Number(entAmount)
    if (!(amount > 0) || !org) return null
    const net = netOfProcessorFee(amount, entInterval === 'year')
    // Measured cost, not the $2/site placeholder (AGL-1134). The flat figure
    // prices storage, page views and form submissions at nothing, and an
    // enterprise org is exactly the shape where dataset storage, API requests
    // and contacts dominate — so the margin shown here could be comfortably
    // green on a deal that loses money.
    //
    // Gated behind `cogsReady` rather than on the rollup being truthy: a
    // read still in flight and an org with no rollup are the same falsy
    // value, and only the second is "no usage recorded yet". Reporting the
    // first as the second put a measurement-shaped sentence under a number
    // that measured nothing.
    const preview = orgCogsPreview(
      cogsReady,
      usageLatest?.rollup,
      orgSiteCount(org),
    )
    if (preview.status === 'pending') {
      return { amount, net, infra: null, marginPct: null, basis: null } as const
    }
    const infra = preview.cogs.cogsUsd
    const marginPct = net > 0 ? (net - infra) / net : -1
    return {
      amount,
      net,
      infra,
      marginPct,
      basis: preview.cogs.basis,
      // The sentence naming which arm produced `infra` (AGL-1930). Built in
      // the library, not here, because "floor" does not mean "no usage" —
      // every real org's usage prices UNDER the floor today, and the card
      // used to report all of them as unmeasured.
      basisNote: orgCogsBasisSummary(preview.cogs, usageLatest?.month ?? null),
      month: usageLatest?.month ?? null,
    } as const
  }, [entAmount, entInterval, org, cogsReady, usageLatest])

  /**
   * The quote against cost + 30% at full use (AGL-3473): the org as it would
   * bill once provisioned — the chosen plan, its overrides and add-ons, the
   * amount as its price — every band at 100%, net of Stripe. The route
   * refuses under it with the same figures.
   */
  const entFullUse = useMemo(() => {
    const amount = Number(entAmount)
    if (!(amount > 0) || !org) return null
    return orgFullUseFloor(
      {
        ...org,
        plan: entPlan,
        subscription: {
          ...(org.subscription ?? {}),
          status: 'active',
          interval: entInterval,
          customMonthlyUsd: amount,
        },
      } as never,
      { multiple: FULL_USE_QUOTE_MULTIPLE },
    )
  }, [entAmount, entInterval, entPlan, org])

  useEffect(() => {
    // A different quote is a different deal, so it gets a different attempt.
    entAttemptKey.current = ''
  }, [entAmount, entInterval, entPlan, entMode])

  const handleProvisionEnterprise = async () => {
    const amount = Number(entAmount)
    if (!(amount > 0) || entBusy) return
    setEntBusy(true)
    setEntResult(null)
    // Reuse the key across retries of this quote; mint one if this is the first
    // attempt (AGL-1714). `randomUUID` needs a secure context, which the console
    // always is, but fall back rather than throw on a provisioning click.
    if (!entAttemptKey.current) {
      entAttemptKey.current =
        globalThis.crypto?.randomUUID?.() ??
        `${Date.now()}-${Math.random().toString(36).slice(2)}`
    }
    try {
      const response = await authorizedFetch(
        user,
        '/api/admin/enterprise-billing',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Idempotency-Key': entAttemptKey.current,
          },
          body: JSON.stringify({
            orgId,
            amountMonthlyUsd: amount,
            interval: entInterval,
            plan: entPlan,
            mode: entMode,
          }),
        },
      )
      const payload = await response.json().catch(() => ({}))
      if (!response.ok) {
        return void enqueueSnackbar(payload?.error ?? 'Provisioning failed', {
          variant: 'warning',
        })
      }
      setEntResult(payload)
      enqueueSnackbar(
        entMode === 'checkout'
          ? 'Checkout link ready to send'
          : 'Enterprise subscription provisioned',
        { variant: 'success' },
      )
    } catch (error) {
      console.error(error)
      enqueueSnackbar('Provisioning failed', { variant: 'error' })
    } finally {
      setEntBusy(false)
    }
  }

  const resolved = org ? resolveOrgEntitlements(org) : null
  // The defaults of the plan the org GETS (AGL-3034), which is what the
  // Effective column resolved from — a staff comp's plan, or Free for a
  // stored plan whose subscription died. The stored plan's defaults made
  // every row of a comped org differ with no override to explain why.
  const planDefaults = org
    ? PLAN_ENTITLEMENTS[resolveEffectivePlan(org as never)]
    : null
  /*
   * Whether the org's AI add-on is on (AGL-2899), read off the EFFECTIVE plan
   * through `hasAiAddon`, so a dead subscription's add-on reads as off here
   * exactly as it does on the customer's own meter. The add-on widens the
   * credit band, and the entitlements table names it beside that key.
   */
  const aiAddon = hasAiAddon(org)
  // How many credit blocks (AGL-4144), named on the chip beside the band.
  const aiBlocks = resolveAiCreditBlocks(org)
  /*
   * Whether the org has Site Care in force (AGL-3954), through the same
   * dead-subscription rule as the AI add-on. It raises no quota, so it has no
   * row in the table below; the chip above the table is where staff picking up
   * a change request see that the workspace is paying for the work.
   */
  const siteCare = hasSiteCare(org)
  const formatLimit = (value: number) =>
    value === UNLIMITED ? '∞' : value.toLocaleString()

  return (
    <DashboardLayout
      breadcrumbItems={[
        { children: 'Staff', href: buildRoute(Route.ADMIN_OVERVIEW) },
        { children: 'Organizations', href: buildRoute(Route.ADMIN_ORGS) },
        { children: org?.name ?? orgId },
      ]}
      // The ORG, the way every other detail page in the console names its
      // record. `Organization Detail` is the page's category, which the
      // breadcrumb above already says, and it reads the same on every org an
      // operator has open — which is the one thing a heading has to
      // distinguish. The id stands in until the document lands.
      header={{
        children: org?.name ?? orgId,
        icon: { path: ICON_VARIANT_SYMBOL_SECURE.path },
      }}
      help={{ topic: 'staffConsole', anchor: '#organization-detail' }}
    >
      <Container gutterY maxWidth={CONTENT_MAX_WIDTH}>
        <StaffOnly>
          <>
            {orgReady && !orgDoc ? (
              <Alert severity="warning" sx={{ mb: 3 }}>
                {orgError
                  ? 'Could not read this organization. Everything below is ' +
                    'blank because the read failed, not because the org is ' +
                    'empty — do not act on it.'
                  : `No organization document exists at orgs/${orgId}. ` +
                    'Confirmed against the server, so this is a real absence ' +
                    'rather than a stale local cache (AGL-937).'}
              </Alert>
            ) : null}
            <Alert severity="info" sx={{ mb: 3 }}>
              {'Every action here is audited — overrides, suspension and ' +
                'erasure to adminAudit; profile edits to the org activity ' +
                'log (AGL-358).'}
            </Alert>
            {/* The audited org actions (AGL-939), shared with the
                Organizations list. Status chips make the current state
                visible before staff act on it. */}
            <CardDisplay
              header={'Staff actions'}
              help={docsHelp('staffConsole', {
                anchor: '#org-staff-actions',
              })}
              contentGutterX
              contentGutterY
              sx={{ mb: 3 }}
            >
              <Stack
                useFlexGap
                direction="row"
                spacing={1}
                sx={{ alignItems: 'center', flexWrap: 'wrap' }}
              >
                {org?.suspendedAt ? (
                  <Chip label="suspended" size="small" color="error" />
                ) : null}
                {org?.erasureRequestedAt ? (
                  <Chip
                    label="erasure requested"
                    size="small"
                    color="error"
                    variant="outlined"
                  />
                ) : null}
                {aiPaused ? (
                  <Chip label="AI paused" size="small" color="warning" />
                ) : null}
                <StaffOrgActions
                  org={org}
                  onChanged={() => setOrgNonce((nonce) => nonce + 1)}
                  aiPaused={aiPaused ?? undefined}
                />
              </Stack>
            </CardDisplay>
            {/* Balanced columns, not six rigid rows of two (AGL-2486):
                `Effective entitlements` is a long table and used to leave the
                whole area beside it dead. */}
            <CardColumns
              items={[
                {
                  children: (
                    // Labelled + grouped, owner resolved to a person, org id
                    // copyable (AGL-938).
                    <StaffOrgSummaryCard
                      orgId={orgId}
                      org={org}
                      owner={
                        org?.ownerUid ? (people[org.ownerUid] ?? null) : null
                      }
                      onImpersonateOwner={() =>
                        impersonation.request(
                          org?.ownerUid ?? '',
                          org?.name ?? undefined,
                        )
                      }
                    />
                  ),
                },
                {
                  // Where the workspace came from: its creator's record,
                  // copied at creation (AGL-3289).
                  children: <StaffAcquisitionCard orgId={orgId} />,
                },
                {
                  // The bundle checkout link and its QR, for an owner in
                  // front of you (AGL-3955).
                  children: (
                    <StaffBundleLinkCard
                      orgId={orgId}
                      sites={bundleSites}
                      subscriptionLive={isLiveSubscriptionStatus(
                        (org as { billingStatus?: unknown } | null | undefined)?.billingStatus,
                      )}
                      build={clientBuild}
                    />
                  ),
                },
                {
                  children: (
                    /*
                     * The staff usage level (AGL-4228): how much this
                     * workspace uses the platform, as staff judged it.
                     * Carries to the owner unless unticked; a carry never
                     * lowers a higher level.
                     */
                    <CardDisplay
                      header={'Usage level'}
                      help={docsHelp('staffConsole', { anchor: '#usage-level-organization' })}
                      contentGutterX
                      contentGutterY
                    >
                      <StaffUsageLevelField
                        key={orgId}
                        target="org"
                        id={orgId}
                        level={orgDoc?.usageLevel}
                        setAtMs={timestampMs(orgDoc?.usageLevelAt)}
                        carries={['owner']}
                        // Patched in place: a full re-read would blank the page.
                        onChanged={(level) =>
                          setOrgDoc((current: any) =>
                            current ? { ...current, usageLevel: level, usageLevelAt: Date.now() } : current,
                          )
                        }
                      />
                    </CardDisplay>
                  ),
                },
                {
                  children: (
                    // Direct editing (AGL-358).
                    <CardDisplay
                      header={'Edit organization'}
                      help={docsHelp('staffConsole', {
                        anchor: '#org-edit',
                      })}
                      contentGutterX
                      contentGutterY
                    >
                      <Stack spacing={1.5}>
                        <TextField
                          size="small"
                          label="Name"
                          value={orgEdit.name}
                          onChange={(event) =>
                            setOrgEdit((prev) => ({
                              ...prev,
                              name: event.target.value,
                            }))
                          }
                        />
                        <MediaUrlField
                          label="Logo URL"
                          helperText={WORKSPACE_LOGO_HINT}
                          orgId={orgId}
                          value={orgEdit.logoUrl}
                          onChange={(logoUrl) =>
                            setOrgEdit((prev) => ({ ...prev, logoUrl }))
                          }
                        />
                        <MediaUrlField
                          label="Dark mode logo URL"
                          helperText="Blank uses the logo above in both modes."
                          orgId={orgId}
                          value={orgEdit.logoDarkUrl}
                          onChange={(logoDarkUrl) =>
                            setOrgEdit((prev) => ({ ...prev, logoDarkUrl }))
                          }
                        />
                        <TextField
                          size="small"
                          label="Contact email"
                          value={orgEdit.contactEmail}
                          onChange={(event) =>
                            setOrgEdit((prev) => ({
                              ...prev,
                              contactEmail: event.target.value,
                            }))
                          }
                        />
                        <TextField
                          size="small"
                          label="Phone"
                          value={orgEdit.contactPhone}
                          onChange={(event) =>
                            setOrgEdit((prev) => ({
                              ...prev,
                              contactPhone: event.target.value,
                            }))
                          }
                        />
                        <TextField
                          size="small"
                          label="Website"
                          value={orgEdit.contactWebsite}
                          onChange={(event) =>
                            setOrgEdit((prev) => ({
                              ...prev,
                              contactWebsite: event.target.value,
                            }))
                          }
                        />
                        {/* Read-only: the customer's Billing → Settings is
                            the single writer of this address, because it is
                            a tax input and two writers meant the last save
                            won. Named as the PLATFORM billing address so it
                            is not read as the seller payout identity (Stripe
                            Connect) or a storefront's tax origin. */}
                        <Stack spacing={0.5}>
                          <Typography variant="overline" color="text.secondary">
                            {'Platform billing address'}
                          </Typography>
                          {billingAddressLines.length ? (
                            billingAddressLines.map((line) => (
                              <Typography key={line} variant="body2">
                                {line}
                              </Typography>
                            ))
                          ) : (
                            <Typography variant="body2" color="text.secondary">
                              {'None on file.'}
                            </Typography>
                          )}
                          <Typography variant="caption" color="text.secondary">
                            {'What Aglyn invoices this organization at, and ' +
                              'the tax input on their subscription. Edited ' +
                              'by the customer in Billing → Settings; not ' +
                              'their payout identity and not a storefront ' +
                              'tax origin.'}
                          </Typography>
                        </Stack>
                        <Button
                          size="small"
                          variant="outlined"
                          disabled={orgEditBusy}
                          sx={{ alignSelf: 'flex-start' }}
                          onClick={() => void handleOrgEditSave()}
                        >
                          {orgEditBusy ? 'Saving…' : 'Save organization'}
                        </Button>
                        {/* Ownership transfer (AGL-390): staff hand the
                            org to another member, after a confirmation, and
                            a refusal is shown rather than logged. */}
                        <StaffOrgOwnershipTransfer
                          orgId={orgId}
                          orgName={org?.name}
                          ownerUid={org?.ownerUid}
                          onTransferred={() => setOrgNonce((nonce) => nonce + 1)}
                        />
                        {/* A client the workspace was built for usually has
                            no account yet, so the handoff is an invitation
                            (AGL-3466). Staff take no seat, so no override. */}
                        <StaffOrgOwnerHandoff
                          orgId={orgId}
                          orgName={org?.name}
                          org={org as never}
                          sites={bundleSites}
                          build={clientBuild}
                          onSent={() => setOrgNonce((nonce) => nonce + 1)}
                        />
                        {/* The separate step after the evaluation: ask the
                            owner to buy the plan (AGL-3466). */}
                        <StaffOrgUpgradeProposal
                          orgId={orgId}
                          org={org as never}
                          onChanged={() => setOrgNonce((nonce) => nonce + 1)}
                        />
                      </Stack>
                    </CardDisplay>
                  ),
                },
                {
                  children: (
                    <CardDisplay
                      header={`Sites (${(hostDocs ?? []).length})`}
                      help={docsHelp('staffConsole', {
                        anchor: '#org-sites',
                      })}
                      contentGutterX
                      contentGutterY
                    >
                      <Stack spacing={1}>
                        {/* Say so when the walk was cut short (AGL-2083).
                            This count also feeds `usageByKey.hostLimit`
                            below, so a silently short list did not just
                            hide sites — it under-reported the org's host
                            usage against its plan. */}
                        {hostsTruncated ? (
                          <Alert severity="warning">
                            {'This list stopped before the route ran out of ' +
                              'sites, so both it and the host count above ' +
                              'are incomplete.'}
                          </Alert>
                        ) : null}
                        {(hostDocs ?? []).length === 0 ? (
                          <Typography
                            variant="body2"
                            color="text.secondary"
                          >
                            {'No sites.'}
                          </Typography>
                        ) : (
                          (hostDocs ?? []).map((host: any) => (
                            <Stack
                              key={host.$id}
                              direction="row"
                              spacing={1}
                              sx={{
                                justifyContent: 'space-between',
                                alignItems: 'center',
                              }}
                            >
                              {/* The site's staff page (AGL-392, moved
                                  to /admin/sites by AGL-3378). */}
                              <AppLink
                                href={buildRoute(Route.ADMIN_SITE_DETAIL, {
                                  hostId: host.$id,
                                })}
                                color="primary"
                                underline="hover"
                                variant="body2"
                                noWrap
                              >
                                {host.displayName ??
                                  host.subdomain ??
                                  host.$id}
                              </AppLink>
                              <Stack
                                direction="row"
                                spacing={1}
                                sx={{ alignItems: 'center' }}
                              >
                                {/* Door-abuse flags (AGL-1681): a refusing
                                    site is visible here, without opening
                                    each host or the Firebase console. */}
                                <StaffSiteDoorFlags doors={host.doors} />
                                <Typography
                                  variant="caption"
                                  color="text.secondary"
                                  sx={{ fontFamily: 'monospace' }}
                                >
                                  {host.subdomain ?? host.$id}
                                </Typography>
                                {/* The Sites list's own row menu, so the
                                    two lists offer the same ways out. */}
                                <StaffSiteRowActions
                                  site={{
                                    ...host,
                                    ownerUid: org?.ownerUid ?? null,
                                  }}
                                />
                              </Stack>
                            </Stack>
                          ))
                        )}
                      </Stack>
                    </CardDisplay>
                  ),
                },
                {
                  children: (
                    <CardDisplay
                      header={`Members (${(memberDocs ?? []).length})`}
                      help={docsHelp('staffConsole', {
                        anchor: '#org-members',
                      })}
                      contentGutterX
                      contentGutterY
                    >
                      <Stack spacing={1}>
                        {(memberDocs ?? []).length === 0 ? (
                          <Typography
                            variant="body2"
                            color="text.secondary"
                          >
                            {'No members.'}
                          </Typography>
                        ) : (
                          (memberDocs ?? []).map((member: any) => (
                            <Stack
                              key={member.$id}
                              direction="row"
                              spacing={1}
                              sx={{
                                alignItems: 'center',
                                justifyContent: 'space-between',
                              }}
                            >
                              {/* Member docs are keyed by uid, so the
                                  roster links straight to the account. The
                                  name and face through the one
                                  account-identity resolver (AGL-3721). */}
                              {(() => {
                                const identity = resolveAccountIdentity({
                                  idp: {
                                    displayName: member.displayName,
                                    photoURL: member.photoURL,
                                  },
                                  email: member.email,
                                })
                                return (
                                  <Stack
                                    direction="row"
                                    spacing={1}
                                    sx={{ alignItems: 'center', minWidth: 0 }}
                                  >
                                    <AccountAvatar
                                      photoUrl={identity.photoUrl}
                                      name={identity.displayName}
                                      email={member.email}
                                      size={24}
                                    />
                                    <AppLink
                                      variant="body2"
                                      color="inherit"
                                      underline="hover"
                                      noWrap
                                      href={buildRoute(Route.ADMIN_USER_DETAIL, {
                                        uid: member.$id,
                                      })}
                                    >
                                      {identity.displayName && member.email
                                        ? `${identity.displayName} · ${member.email}`
                                        : (identity.label ?? member.$id)}
                                    </AppLink>
                                  </Stack>
                                )
                              })()}
                              <Stack direction="row" spacing={1}>
                                <Chip
                                  label={member.role ?? 'viewer'}
                                  size="small"
                                  variant="outlined"
                                />
                                {member.allHosts ? (
                                  <Chip
                                    label="all sites"
                                    size="small"
                                  />
                                ) : null}
                                {/* Platform staff hold no seat (AGL-3466). */}
                                {isStaffSeat(member) ? (
                                  <Chip
                                    label="staff · no seat"
                                    size="small"
                                    variant="outlined"
                                  />
                                ) : null}
                              </Stack>
                            </Stack>
                          ))
                        )}
                      </Stack>
                    </CardDisplay>
                  ),
                },
                {
                  children: (
                    <CardDisplay
                      header={'Effective entitlements'}
                      help={docsHelp('staffConsole', {
                        anchor: '#org-effective-entitlements',
                      })}
                      contentGutterX
                      contentGutterY
                    >
                      {siteCare ? (
                        <Stack
                          direction="row"
                          spacing={1}
                          sx={{ alignItems: 'center', mb: 1.5 }}
                        >
                          <Chip
                            label="Site Care"
                            size="small"
                            variant="outlined"
                            color="primary"
                          />
                          <Typography variant="caption" color="text.secondary">
                            {'Managed-website add-on in force: staff make this ' +
                              'workspace’s small site changes.'}
                          </Typography>
                        </Stack>
                      ) : null}
                      {resolved ? (
                        <ScrollTable size="small">
                          <StaffTableHead>
                            <TableRow>
                              <TableCell>{'Key'}</TableCell>
                              <TableCell align="right">{'Used'}</TableCell>
                              <TableCell align="right">
                                {'Effective'}
                              </TableCell>
                              <TableCell align="right">
                                {'Plan default'}
                              </TableCell>
                            </TableRow>
                          </StaffTableHead>
                          <TableBody>
                            {Object.entries(resolved)
                              .filter(
                                ([key, value]) =>
                                  key !== 'features' &&
                                  typeof value === 'number',
                              )
                              .map(([key, value]) => {
                                const fallback = (planDefaults as any)?.[
                                  key
                                ]
                                const overridden =
                                  org?.entitlements?.[key] != null
                                return (
                                  <TableRow key={key}>
                                    <TableCell>
                                      {key}
                                      {overridden ? (
                                        <Chip
                                          label="override"
                                          size="small"
                                          variant="outlined"
                                          sx={{ ml: 1 }}
                                        />
                                      ) : null}
                                      {/* The one key an add-on widens
                                          (AGL-2899): without the chip the
                                          effective band differs from the
                                          plan default with no override to
                                          explain it. */}
                                      {key === 'assistCreditsPerMonth' &&
                                      aiAddon ? (
                                        <Chip
                                          label={
                                            aiBlocks
                                              ? `${aiAddonName()} credits, ${aiCreditBlocksLabel(aiBlocks)}`
                                              : `${aiAddonName()} add-on`
                                          }
                                          size="small"
                                          variant="outlined"
                                          color="primary"
                                          sx={{ ml: 1 }}
                                        />
                                      ) : null}
                                    </TableCell>
                                    <TableCell align="right">
                                      {usageByKey[key] != null
                                        ? usageByKey[key].toLocaleString()
                                        : '—'}
                                    </TableCell>
                                    <TableCell align="right">
                                      {formatLimit(value as number)}
                                    </TableCell>
                                    <TableCell align="right">
                                      {fallback != null
                                        ? formatLimit(fallback)
                                        : '—'}
                                    </TableCell>
                                  </TableRow>
                                )
                              })}
                          </TableBody>
                        </ScrollTable>
                      ) : null}
                    </CardDisplay>
                  ),
                },
                // Plugin cards among the staff cards (AGL-2940), where a
                // plugin's own staff view of the org sits beside the
                // platform's. No column at all when nothing registered.
                // Short until opened: the AI requests list draws nothing
                // until staff ask for it (AGL-3660).
                ...(staffOrgWidgets.length
                  ? [
                      {
                        children: (
                          <PluginWidgetSlot slot="staffOrg" orgId={orgId} />
                        ),
                      },
                    ]
                  : []),
                {
                  children: (
                    // Metered usage (AGL-939): consumption alongside the
                    // plan and its limits — the thing staff open this page
                    // to see.
                    <CardDisplay
                      header={'Metered usage'}
                      help={docsHelp('staffConsole', {
                        anchor: '#org-metered-usage',
                      })}
                      contentGutterX
                      contentGutterY
                    >
                      {!usageReady ? (
                        <Typography variant="body2" color="text.secondary">
                          {'Loading…'}
                        </Typography>
                      ) : usageMonths == null ? (
                        <Alert severity="warning">
                          {'Could not read the usage rollups — a failed ' +
                            'read, not zero usage.'}
                        </Alert>
                      ) : (
                        <>
                          {/* A plugin's line about the table (AGL-2984),
                              above the rows and the empty state alike. */}
                          <PluginWidgetSlot slot="staffOrgUsageColumn" orgId={orgId} org={org ?? undefined} />
                          <StaffOrgUsageTable
                            months={usageMonths}
                            columns={usageColumns}
                            orgId={orgId}
                          />
                        </>
                      )}
                    </CardDisplay>
                  ),
                },
                {
                  children: (
                    <CardDisplay
                      header={'Billing history & payment method'}
                      help={docsHelp('staffConsole', {
                        anchor: '#billing-insight',
                      })}
                      contentGutterX
                      contentGutterY
                    >
                      {billingError ? (
                        <Alert severity="info">{billingError}</Alert>
                      ) : !billing ? (
                        <Typography variant="body2" color="text.secondary">
                          {'Loading…'}
                        </Typography>
                      ) : (
                        <Stack spacing={1.5}>
                          <Stack direction="row" spacing={1}>
                            {billing.paymentMethod ? (
                              <Chip
                                size="small"
                                label={describePaymentMethod(
                                  billing.paymentMethod,
                                )}
                              />
                            ) : (
                              <Chip
                                size="small"
                                // "Never subscribed" is a claim about the
                                // customer, and a mode-invisible customer is
                                // not evidence for it (AGL-2486).
                                label={staffBillingCustomerChipLabel(billing)}
                              />
                            )}
                            {billing.delinquent ? (
                              <Chip
                                size="small"
                                color="error"
                                label="Delinquent"
                              />
                            ) : null}
                          </Stack>
                          {billing.stripeError ? (
                            <Alert severity="warning">
                              {`Couldn't reach Stripe — this is not "no invoices". ${billing.stripeError}`}
                            </Alert>
                          ) : billing.invoices.length === 0 ? (
                            // An empty list has a THIRD meaning alongside
                            // "never subscribed" and "Stripe errored"
                            // (AGL-2486): the customer is real and this
                            // deployment's key cannot see it.
                            staffBillingHistoryEmptyState(billing).tone ===
                            'notice' ? (
                              <Alert severity="info">
                                {staffBillingHistoryEmptyState(billing).message}
                              </Alert>
                            ) : (
                              <Typography
                                variant="body2"
                                color="text.secondary"
                              >
                                {staffBillingHistoryEmptyState(billing).message}
                              </Typography>
                            )
                          ) : (
                            <ScrollTable size="small">
                              <StaffTableHead>
                                <TableRow>
                                  <TableCell>{'Invoice'}</TableCell>
                                  <TableCell>{'Date'}</TableCell>
                                  <TableCell>{'Status'}</TableCell>
                                  <TableCell>{'Amount'}</TableCell>
                                  <TableCell>{'Period end'}</TableCell>
                                  <TableCell>{'Documents'}</TableCell>
                                </TableRow>
                              </StaffTableHead>
                              <TableBody>
                                {/*
                                  Each refund is its own row under the
                                  invoice it returned (AGL-4330): Stripe
                                  leaves a refunded invoice `paid`, and this
                                  is the table read before refunding again.
                                */}
                                {billingHistoryRows(
                                  billing.invoices.map((invoice) => ({
                                    ...invoice,
                                    created: invoice.created ?? null,
                                  })),
                                ).map((row) => {
                                  const chip =
                                    row.kind === 'refund'
                                      ? refundStatusChip(row)
                                      : invoiceStatusChip(row)
                                  return (
                                    <TableRow key={row.id}>
                                      <TableCell>
                                        {row.kind === 'refund' ? (
                                          `${row.number ?? row.invoiceId} refund`
                                        ) : row.hostedInvoiceUrl ? (
                                          <MuiLink
                                            href={row.hostedInvoiceUrl}
                                            target="_blank"
                                            rel="noreferrer"
                                          >
                                            {row.number ?? row.id}
                                          </MuiLink>
                                        ) : (
                                          (row.number ?? row.id)
                                        )}
                                      </TableCell>
                                      <TableCell>
                                        {row.created
                                          ? new Date(
                                              row.created,
                                            ).toLocaleDateString()
                                          : '—'}
                                      </TableCell>
                                      <TableCell>
                                        <Chip
                                          size="small"
                                          variant="outlined"
                                          color={chip.color}
                                          label={chip.label}
                                        />
                                      </TableCell>
                                      <TableCell>
                                        {formatBillingMoney(
                                          row.kind === 'refund'
                                            ? row.totalCents
                                            : row.amountDueCents,
                                          row.currency,
                                        )}
                                      </TableCell>
                                      <TableCell>
                                        {row.kind === 'invoice' && row.periodEnd
                                          ? new Date(
                                              row.periodEnd,
                                            ).toLocaleDateString()
                                          : '—'}
                                      </TableCell>
                                      <TableCell>
                                        <Stack direction="row" spacing={1.5}>
                                          {row.kind === 'refund' ? (
                                            row.receiptUrl ? (
                                              <MuiLink
                                                href={row.receiptUrl}
                                                target="_blank"
                                                rel="noreferrer"
                                                variant="body2"
                                              >
                                                {'Refund receipt'}
                                              </MuiLink>
                                            ) : null
                                          ) : (
                                            <>
                                              {row.invoicePdf ? (
                                                <MuiLink
                                                  href={row.invoicePdf}
                                                  variant="body2"
                                                >
                                                  {'PDF'}
                                                </MuiLink>
                                              ) : null}
                                              {row.receiptUrl ? (
                                                <MuiLink
                                                  href={row.receiptUrl}
                                                  target="_blank"
                                                  rel="noreferrer"
                                                  variant="body2"
                                                >
                                                  {'Receipt'}
                                                </MuiLink>
                                              ) : null}
                                            </>
                                          )}
                                        </Stack>
                                      </TableCell>
                                    </TableRow>
                                  )
                                })}
                              </TableBody>
                            </ScrollTable>
                          )}
                        </Stack>
                      )}
                      {/*
                        Outside the load conditional on purpose. The states
                        that hide the table — Stripe unreachable, the customer
                        invisible to this deployment's key — are the states an
                        operator most needs Stripe's own view to explain, so a
                        button that disappears exactly then is a button that is
                        missing when it counts.
                      */}
                      <Button
                        size="small"
                        variant="outlined"
                        disabled={portalBusy}
                        sx={{ mt: 1.5 }}
                        onClick={() => void handleOpenStripePortal()}
                      >
                        {'Open Stripe billing portal'}
                      </Button>
                    </CardDisplay>
                  ),
                },
                {
                  children: (
                    // Refunds from the org page (AGL-2486). Sits directly
                    // after the invoice history on purpose: the charge an
                    // operator is about to refund is the one they were just
                    // reading about, and until now the next step was to leave
                    // for the Stripe dashboard — where nothing recorded why.
                    <StaffOrgRefundCard
                      orgId={orgId}
                      onRefunded={() => setBillingNonce((nonce) => nonce + 1)}
                    />
                  ),
                },
                {
                  children: (
                    // Cancelling billing (AGL-3359), beside the refund it is
                    // NOT: a cancellation never returns money, and the card
                    // says so before the dialog does.
                    <StaffOrgSubscriptionCard
                      orgId={orgId}
                      orgSlug={org?.slug ?? null}
                      onCanceled={() => {
                        setBillingNonce((nonce) => nonce + 1)
                        setOrgNonce((nonce) => nonce + 1)
                      }}
                    />
                  ),
                },
                {
                  children: (
                    // Per-org discount (AGL-1105).
                    <CardDisplay
                      header={'Subscription discount'}
                      help={docsHelp('staffConsole', {
                        anchor: '#discount-floors',
                      })}
                      contentGutterX
                      contentGutterY
                    >
                      <Stack spacing={1.5}>
                        {org?.discount ? (
                          <Alert
                            severity="success"
                            action={
                              <Button
                                size="small"
                                color="inherit"
                                disabled={discountBusy}
                                onClick={() => void handleRemoveDiscount()}
                              >
                                {'Remove'}
                              </Button>
                            }
                          >
                            <Stack spacing={0.25}>
                              <Typography variant="body2">
                                {org.discount.percentOff != null
                                  ? `${org.discount.percentOff}% off`
                                  : org.discount.amountOffUsd != null
                                    ? `$${org.discount.amountOffUsd} off`
                                    : 'Discount applied'}
                                {org.discount.code
                                  ? ` · ${org.discount.code}`
                                  : ''}
                                {/* AGL-4161: off the base plan line only. */}
                                {org.discount.basePriceOnly ? ' · base price only' : ''}
                              </Typography>
                              {org.discount.reason ? (
                                <Typography
                                  variant="caption"
                                  color="text.secondary"
                                >
                                  {org.discount.reason}
                                </Typography>
                              ) : null}
                            </Stack>
                          </Alert>
                        ) : (
                          <Typography variant="body2" color="text.secondary">
                            {'No discount on this subscription.'}
                          </Typography>
                        )}
                        <TextField
                          select
                          size="small"
                          label="Coupon"
                          value={selectedCoupon}
                          onChange={(event) =>
                            setSelectedCoupon(event.target.value)
                          }
                        >
                          <MenuItem value="">{'Select a coupon…'}</MenuItem>
                          {coupons.map((coupon) => (
                            <MenuItem key={coupon.id} value={coupon.id}>
                              {`${coupon.name ?? coupon.id} · ${
                                coupon.percentOff != null
                                  ? `${coupon.percentOff}%`
                                  : `$${coupon.amountOffUsd}`
                              } · ${
                                coupon.duration === 'repeating'
                                  ? `${coupon.durationInMonths ?? '?'} mo`
                                  : (coupon.duration ?? 'duration unknown')
                              }`}
                            </MenuItem>
                          ))}
                        </TextField>
                        <TextField
                          size="small"
                          label="Reason (e.g. the enterprise deal)"
                          value={discountReason}
                          onChange={(event) =>
                            setDiscountReason(event.target.value)
                          }
                        />
                        {selectedCouponObj && !discountRating ? (
                          // The usage read has not landed (AGL-1134). Rating
                          // the coupon now would rate it against the flat
                          // floor, which is the disagreement with the apply
                          // route this change exists to remove.
                          <Alert severity="info">
                            {'Checking this org’s measured cost…'}
                          </Alert>
                        ) : null}
                        {discountRating ? (
                          <Alert
                            severity={
                              discountRating.rating === 'ok'
                                ? 'success'
                                : discountRating.rating === 'warn'
                                  ? 'warning'
                                  : 'error'
                            }
                          >
                            {/* Lead with the test that bound (AGL-1120) —
                                a deep discount used to be reported purely as
                                a healthy net margin, which is true and beside
                                the point. The apply route re-rates this from
                                the same rollup through the same function
                                (AGL-1134), so this badge and that route now
                                reach the same verdict rather than this one
                                approving what the route refuses. */}
                            <Stack spacing={0.5}>
                              <Typography variant="body2">
                                {`Rating ${discountRating.rating.toUpperCase()} — ` +
                                  (discountRating.reason === 'depth'
                                    ? `${(discountRating.depthPct * 100).toFixed(0)}% off list price. `
                                    : discountRating.reason === 'underwater'
                                      ? 'nothing left after fees. '
                                      : `net margin ${(discountRating.marginPct * 100).toFixed(1)}% vs a ` +
                                        `${(discountRating.floorPct * 100).toFixed(0)}% floor. `) +
                                  `$${discountRating.grossUsd}/mo list → keeps ` +
                                  `$${discountRating.netUsd} net, less ` +
                                  `$${discountRating.infraCogsUsd} infra.`}
                              </Typography>
                              {/* AGL-1930 — the floor this is rated against
                                  covers infrastructure and nothing else. */}
                              <Typography
                                variant="caption"
                                color="text.secondary"
                              >
                                {MARGIN_SCOPE_NOTE}
                              </Typography>
                            </Stack>
                          </Alert>
                        ) : null}
                        {discountFullUse ? (
                          <Alert
                            severity={discountFullUse.ok ? 'success' : 'warning'}
                          >
                            {/* A warning, not a gate (AGL-3473): applying
                                is staff's call, and this is what it spends
                                if the org uses everything it bought. */}
                            {(discountFullUse.ok
                              ? 'Covers full-use cost. '
                              : 'Under full-use cost — the discount can still ' +
                                'be applied. ') +
                              describeDiscountFullUse(discountFullUse, 'On this org')}
                          </Alert>
                        ) : null}
                        {discountRating?.rating === 'block' ? (
                          <FormControlLabel
                            control={
                              <Checkbox
                                checked={confirmBelowFloor}
                                onChange={(event) =>
                                  setConfirmBelowFloor(event.target.checked)
                                }
                              />
                            }
                            label="Override the margin floor for this org"
                          />
                        ) : null}
                        <Button
                          size="small"
                          variant="contained"
                          color="primary"
                          disabled={
                            discountBusy ||
                            !selectedCoupon ||
                            // Unrated is not approved (AGL-1134). While the
                            // usage read is outstanding there is no verdict,
                            // and an enabled button with no badge beside it
                            // is the same "act before the answer arrives"
                            // failure one layer up.
                            !discountRating ||
                            (discountRating.rating === 'block' &&
                              !confirmBelowFloor)
                          }
                          onClick={() => void handleApplyDiscount()}
                          sx={{ alignSelf: 'flex-start' }}
                        >
                          {discountBusy ? 'Applying…' : 'Apply to subscription'}
                        </Button>
                      </Stack>
                    </CardDisplay>
                  ),
                },
                {
                  children: (
                    // Enterprise custom billing (AGL-1110).
                    <CardDisplay
                      header={'Enterprise custom billing'}
                      help={docsHelp('staffConsole', {
                        anchor: '#enterprise-custom-billing',
                      })}
                      contentGutterX
                      contentGutterY
                    >
                      <Stack spacing={1.5}>
                        {org?.subscription?.customMonthlyUsd ? (
                          <Alert severity="info">
                            {`Custom price: $${org.subscription.customMonthlyUsd}/mo` +
                              ` · billed ${
                                org.subscription.interval === 'year'
                                  ? 'annually'
                                  : 'monthly'
                              } · plan ${org.plan ?? '—'}`}
                          </Alert>
                        ) : (
                          <Typography variant="body2" color="text.secondary">
                            {'No custom price — this org bills at plan rates.'}
                          </Typography>
                        )}
                        <TextField
                          size="small"
                          type="number"
                          label="Custom price (USD / month)"
                          value={entAmount}
                          onChange={(event) => setEntAmount(event.target.value)}
                        />
                        <Stack direction="row" spacing={1.5}>
                          <TextField
                            select
                            size="small"
                            label="Billed"
                            value={entInterval}
                            onChange={(event) =>
                              setEntInterval(
                                event.target.value as 'month' | 'year',
                              )
                            }
                            sx={{ flex: 1 }}
                          >
                            <MenuItem value="month">{'Monthly'}</MenuItem>
                            <MenuItem value="year">{'Annually (×12)'}</MenuItem>
                          </TextField>
                          <TextField
                            select
                            size="small"
                            label="Base plan"
                            value={entPlan}
                            onChange={(event) => setEntPlan(event.target.value)}
                            sx={{ flex: 1 }}
                          >
                            {paidPlans.map((plan) => (
                              <MenuItem key={plan} value={plan}>
                                {PLAN_LABELS[plan]}
                              </MenuItem>
                            ))}
                          </TextField>
                        </Stack>
                        <TextField
                          select
                          size="small"
                          label="Provision via"
                          value={entMode}
                          onChange={(event) =>
                            setEntMode(
                              event.target.value as 'invoice' | 'checkout',
                            )
                          }
                        >
                          <MenuItem value="invoice">
                            {'Invoice now (net-30, no card)'}
                          </MenuItem>
                          <MenuItem value="checkout">
                            {'Send a Checkout link'}
                          </MenuItem>
                        </TextField>
                        {entMargin && entMargin.marginPct == null ? (
                          // No margin until the cost is known (AGL-1134).
                          // Showing one built on the floor, then silently
                          // replacing it a moment later, is how a staff
                          // member reads a number that was never true.
                          <Alert severity="info">
                            {'Checking this org’s measured cost…'}
                          </Alert>
                        ) : entMargin && entMargin.marginPct != null ? (
                          <Alert
                            // The guardrail's own bands (AGL-1930). These were
                            // `0.75` / `0.65` written out here, so re-tuning
                            // `NET_MARGIN_FLOOR_PCT` would have moved the
                            // discount guardrail and left this card rating
                            // enterprise quotes against the old floor.
                            severity={
                              netMarginRating(entMargin.marginPct) === 'ok'
                                ? 'success'
                                : netMarginRating(entMargin.marginPct) === 'warn'
                                  ? 'warning'
                                  : 'error'
                            }
                          >
                            <Stack spacing={0.5}>
                              <Typography variant="body2">
                                {`Net margin ${(entMargin.marginPct * 100).toFixed(1)}% — ` +
                                  `$${entMargin.amount}/mo` +
                                  `${
                                    entInterval === 'year'
                                      ? ` ($${entMargin.amount * 12}/yr)`
                                      : ''
                                  } keeps $${entMargin.net} net of processor fees, ` +
                                  // Name which cost model produced the figure
                                  // (AGL-1134). "$2 infra" and "$2 measured
                                  // across storage, requests and contacts" are
                                  // very different grounds for signing a deal,
                                  // and they can print the same number. The
                                  // month, and whether the meters found
                                  // anything at all, come from
                                  // `orgCogsBasisSummary` (AGL-1930).
                                  `less $${(entMargin.infra ?? 0).toFixed(2)} cost ` +
                                  `(${entMargin.basisNote}).`}
                              </Typography>
                              {/* What the percentage above leaves out
                                  (AGL-1930). Nothing in this app has ever
                                  costed support, acquisition or overhead, so
                                  a staff member signing an enterprise deal on
                                  "net margin 78%" is reading a ceiling. */}
                              <Typography
                                variant="caption"
                                color="text.secondary"
                              >
                                {MARGIN_SCOPE_NOTE}
                              </Typography>
                            </Stack>
                          </Alert>
                        ) : null}
                        {entFullUse ? (
                          <Alert severity={entFullUse.ok ? 'success' : 'error'}>
                            {`Full-use floor (${FULL_USE_QUOTE_MULTIPLE.toFixed(2)}× cost): ` +
                              (entFullUse.ok
                                ? 'clears. '
                                : 'under it — provisioning is refused. ') +
                              `On ${PLAN_LABELS[entPlan as OrgPlan] ?? entPlan}, it ` +
                              describeFullUseFloor(entFullUse)}
                          </Alert>
                        ) : null}
                        {entResult?.checkoutUrl ? (
                          <Alert severity="success">
                            <MuiLink
                              href={entResult.checkoutUrl}
                              target="_blank"
                              rel="noopener"
                            >
                              {'Checkout link — send to the customer'}
                            </MuiLink>
                          </Alert>
                        ) : null}
                        {entResult?.hostedInvoiceUrl ? (
                          <Alert severity="success">
                            <MuiLink
                              href={entResult.hostedInvoiceUrl}
                              target="_blank"
                              rel="noopener"
                            >
                              {'View the first invoice'}
                            </MuiLink>
                          </Alert>
                        ) : null}
                        <Button
                          size="small"
                          variant="contained"
                          color="primary"
                          disabled={
                            entBusy ||
                            !(Number(entAmount) > 0) ||
                            entFullUse?.ok === false
                          }
                          onClick={() => void handleProvisionEnterprise()}
                          sx={{ alignSelf: 'flex-start' }}
                        >
                          {entBusy
                            ? 'Provisioning…'
                            : entMode === 'checkout'
                              ? 'Create Checkout link'
                              : 'Provision subscription'}
                        </Button>
                      </Stack>
                    </CardDisplay>
                  ),
                },
                {
                  // A Custom contract's rate card (AGL-4233): what its
                  // additions and its usage past the contract sell at.
                  children: <StaffOrgContractCard orgId={orgId} />,
                },
                {
                  children: (
                    <CardDisplay
                      header={'Success manager'}
                      help={docsHelp('staffConsole', {
                        anchor: '#success-manager',
                      })}
                      contentGutterX
                      contentGutterY
                    >
                      <Stack spacing={1.5}>
                        {/*
                          AGL-2332. The customer's ticket page names this
                          person and says they are copied on every ticket, so
                          the two states have to be told apart here: a tier
                          that owes a manager with nobody appointed is an
                          outstanding promise, and staff are the only people
                          who can close it.
                        */}
                        <Typography variant="body2" color="text.secondary">
                          {managerPromised
                            ? 'This plan includes a named success manager, ' +
                              'copied by email on every ticket and reply. ' +
                              'The customer sees their name.'
                            : 'This plan does not include a named success ' +
                              'manager. Setting one still works and still ' +
                              'copies them, but the customer is not told.'}
                        </Typography>
                        {managerPromised && !manager ? (
                          <Alert severity="warning">
                            {'Owed a named manager and none is assigned — ' +
                              'the customer is being told one is on the way.'}
                          </Alert>
                        ) : null}
                        <TextField
                          size="small"
                          label="Name"
                          value={managerDraft.name}
                          onChange={(event) =>
                            setManagerDraft((draft) => ({
                              ...draft,
                              name: event.target.value,
                            }))
                          }
                        />
                        <TextField
                          size="small"
                          label="Email"
                          value={managerDraft.email}
                          helperText={
                            'Clearing the email un-assigns the manager and ' +
                            'takes the claim back down.'
                          }
                          onChange={(event) =>
                            setManagerDraft((draft) => ({
                              ...draft,
                              email: event.target.value,
                            }))
                          }
                        />
                        {managerError ? (
                          <Alert severity="error">{managerError}</Alert>
                        ) : null}
                        <Stack
                          direction="row"
                          spacing={1}
                          sx={{ alignItems: 'center' }}
                        >
                          <Button
                            variant="contained"
                            size="small"
                            disabled={managerBusy}
                            onClick={() => void handleSaveManager()}
                          >
                            {'Save'}
                          </Button>
                          <Typography variant="caption" color="text.secondary">
                            {manager
                              ? `Assigned: ${manager.name} (${manager.email})`
                              : 'Nobody assigned.'}
                          </Typography>
                        </Stack>
                      </Stack>
                    </CardDisplay>
                  ),
                },
                {
                  children: (
                    <CardDisplay
                      header={'Staff notes'}
                      help={docsHelp('staffConsole', {
                        anchor: '#staff-notes',
                      })}
                      contentGutterX
                      contentGutterY
                    >
                      <Stack spacing={1.5}>
                        <Typography variant="body2" color="text.secondary">
                          {'Visible to staff only — support and billing ' +
                            'context that stays out of tenant data.'}
                        </Typography>
                        <Stack
                          direction="row"
                          spacing={1}
                          sx={{ alignItems: 'flex-start' }}
                        >
                          <TextField
                            size="small"
                            label="Add a note"
                            multiline
                            maxRows={4}
                            value={noteDraft}
                            onChange={(event) =>
                              setNoteDraft(event.target.value)
                            }
                            sx={{ flex: 1 }}
                          />
                          <Button
                            variant="contained"
                            color="primary"
                            size="small"
                            disabled={noteBusy || !noteDraft.trim()}
                            onClick={() => void handleAddNote()}
                          >
                            {'Save'}
                          </Button>
                        </Stack>
                        {notes.length === 0 ? (
                          <Typography
                            variant="body2"
                            color="text.secondary"
                          >
                            {'No notes yet.'}
                          </Typography>
                        ) : (
                          notes.map((note) => (
                            <Stack key={note.$id} spacing={0.25}>
                              <Typography
                                variant="body2"
                                sx={{ whiteSpace: 'pre-wrap' }}
                              >
                                {note.text}
                              </Typography>
                              <Typography
                                variant="caption"
                                color="text.secondary"
                              >
                                {`${note.actorEmail ?? 'staff'} · ${
                                  note.createdAt
                                    ? new Date(
                                        note.createdAt,
                                      ).toLocaleString()
                                    : '—'
                                }`}
                              </Typography>
                            </Stack>
                          ))
                        )}
                      </Stack>
                    </CardDisplay>
                  ),
                },
              ]}
            />
            {/*
              FULL WIDTH BELOW THE COLUMNS (AGL-3660): the wide tables.
              Multicol cannot break a card, so one card much taller than its
              share of the flow — the organization's activity, a page of it,
              at the end of the run — took a column to itself and ended the
              other one early over a screen of empty space. Each of these is a
              table a reader scans across, and full width is its shape.
            */}
            <Stack spacing={3} sx={{ mt: 3 }}>
              {/*
                Site Care's month (AGL-3959): every request with its minutes,
                approvals, charges, corrections and emails, and Send
                statement. Full width: one line per request, read across.
              */}
              <StaffSiteCareMonthCard orgId={orgId} siteCare={siteCare} />
              {/*
                "Charge for work" (AGL-3970): flat-quoted projects, the owner's
                recorded yes, and the one-off invoices with their pay links.
              */}
              <StaffSiteCareProjectsCard orgId={orgId} />
              <StaffOrgAdminActionsCard
                entries={orgAudit}
                ready={orgReady}
                people={people}
                help={docsHelp('staffConsole', {
                  anchor: '#org-recent-admin-actions',
                })}
              />
              {/*
                The organization's own activity log. Staff had the audit of
                what STAFF did to this org and no view of what the org itself
                did — the invites, the role changes, the billing edits its own
                members made. `/api/orgs/activity` already answers a staff
                caller, so this is the same feed the owner reads.
              */}
              <OrgActivityCard
                orgId={orgId}
                header={'Organization activity'}
                // The org's SITES too. Without it a
                // brand-new organization reads as having done nothing
                // on the day it published three pages, because the org
                // collection holds only invites, roles and billing.
                orgWide
                staff
                help={docsHelp('staffConsole', { anchor: '#org-activity' })}
              />
              <StaffEmailDeliveriesCard orgId={orgId} siteNames={siteNames} />
            </Stack>
            {/* The workspace's shared media library, read-only and audited. */}
            <Stack sx={{ mt: 3 }}>
              <StaffMediaLibraryCard orgId={orgId} />
            </Stack>
          </>
        </StaffOnly>
        {/* Plugin zone (AGL-433): staff adminOrgDetail widgets. */}
        <PluginWidgetSlot slot="adminOrgDetail" orgId={orgId} />
      </Container>
      {impersonation.dialog}
    </DashboardLayout>
  )
}
AdminOrgDetail.displayName = 'Page:AdminOrgDetail'

export default AdminOrgDetail
