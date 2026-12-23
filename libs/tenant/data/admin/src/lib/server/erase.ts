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

import { FieldValue } from 'firebase-admin/firestore'
import { firebaseAdmin } from './firebase-admin'
import { eraseMediaDeliveryScope } from './media-delivery'
import { sweepScopeSharingAfterSiteChange } from './scope-sharing-sweep'
import {
  deleteHostProjectionForAllMembers,
  deleteHostProjectionForUids,
} from './host-memberships'
import { detachWorkspaceDomain } from './workspace-domains'
import {
  CONSOLE_DOMAINS_COLLECTION,
  releaseConsoleDomain,
} from './console-domains'
import { authForPool, findUserByUidAcrossPools } from './auth-pools'
import { eraseEmailDeliveriesForAddresses } from './email-delivery-log'
import {
  type AccountAddressSet,
  type AccountAddressSource,
  resolveAccountAddresses,
} from './account-addresses'
import { EMAIL_IDENTITY_INDEX_COLLECTION } from './account-emails'
import { removeOrgMember } from './organizations'
import { CONNECTOR_ORG_KEYED_COLLECTIONS } from './connector-oauth-store'
import {
  runPluginUserErasers,
  type PluginUserErasureReport,
} from '@aglyn/aglyn/plugin-manager/plugin-user-erasure'
import {
  PLUGIN_ORG_KEYED_COLLECTIONS,
  runPluginOrgErasers,
  type PluginOrgErasureReport,
} from '@aglyn/aglyn/plugin-manager/plugin-org-erasure'
import { isBillingSubscription } from '@aglyn/aglyn/server'
// The module path rather than the barrel: this module's specs substitute the
// barrel, and which sites a consent group still needs is the rule itself.
import {
  type ConsentGroupSiteHold,
  consentGroupSiteHold,
} from '@aglyn/aglyn/app-utils/consent-groups'
import { listPluginOrgCollections } from '@aglyn/aglyn/plugin-manager/plugin-host-collections'
import { declaredTransferResource } from '@aglyn/aglyn/plugin-manager/plugin-transfer-resources'
import { parseTransferResourceKey } from '@aglyn/aglyn/data-transfer'
import {
  PLUGIN_HOST_KEYED_COLLECTIONS,
  erasePluginSiteResources,
  previewPluginSiteResources,
  type PluginSiteResourcePreviewRow,
} from '@aglyn/aglyn/plugin-manager/plugin-site-resources'
import { runPluginEventHandlers } from '@aglyn/aglyn/plugin-manager/plugin-events'
import { releasedHostNames } from './host-released-names'
import { readOrgBilling } from './org-billing'
import {
  disposeHostSendingDomain,
  readSendingDomainTeardownByLabel,
  type SendingDomainDisposition,
  type TeardownSendingDomainDriver,
} from './sending-domain-debt'
import { addAdminAudit } from './admin-audit-write'
import { retryTransientFirestore } from './firestore-transient'

/** The reversible hold before a requested erasure is executed (AGL-485). */
export const ERASURE_HOLD_MS = 7 * 24 * 60 * 60 * 1000

/**
 * The admin app is initialized without a default storageBucket, so every
 * bucket access must name it explicitly (same as the media routes). Falls
 * through to the admin default if the env is somehow unset.
 */
function storageBucket() {
  const name = process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET
  return firebaseAdmin.app().storage().bucket(name || undefined)
}

/**
 * `supplierDeliveries` — the dropship outbox, keyed by `hostId` as a FIELD.
 *
 * The literal rather than an import: the collection belongs to
 * `libs/plugins/commerce/src/lib/server/supplier-outbox.ts`
 * (`SUPPLIER_DELIVERY_COLLECTION`), which is tagged `aglyn:addons`, and this
 * library is `scope:data` — the nx boundary forbids the edge, and reaching
 * for a dynamic import to dodge it would poison the lint graph instead. The
 * emulator spec asserts the two spellings still agree by reading that file,
 * so a rename fails a test rather than silently un-wiring this sweep.
 */
const SUPPLIER_DELIVERY_COLLECTION = 'supplierDeliveries'

/**
 * Destroy the site's DEAD-LETTERED supplier deliveries (AGL-1448).
 *
 * `supplierDeliveries/{id}` is TOP-LEVEL and carries `hostId` as a field, so
 * neither `recursiveDelete(hosts/{hostId})` here nor
 * `recursiveDelete(orgs/{orgId})` in `eraseOrg` can see it. That placement is
 * deliberate and correct — a subcollection would be editor-writable under the
 * permissive host catch-all, and the row carries the exact JSON body we sign
 * and POST to the supplier — so the fix is a sweep, not a move.
 *
 * **The gap is the dead letter, and the module that created it named it.**
 * `supplier-outbox.ts` DELETES a row the moment delivery succeeds, and its
 * docblock says why in terms: the body holds the buyer's email and name, and
 * a top-level document is outside the recursive delete an erasure runs. The
 * happy path was solved by that deletion. The failure path was not: after
 * `SUPPLIER_DELIVERY_MAX_ATTEMPTS` the row is left standing as `failed`,
 * because a human is supposed to act on it and the merchant has been told.
 * Nothing ever collects it afterwards — no TTL policy keys on it, no cron
 * reaps it, and the erasure could not reach it. So the one class of row that
 * survives is the one holding a THIRD PARTY's name, email and shipping
 * address, against a site whose owner has since asked to be erased and whom
 * nobody can ask to act on the dead letter any more.
 *
 * Bounded by the `hostId` field, never a collection sweep: this collection
 * holds every other merchant's orders. Chunked, because a batch caps at 500
 * and nothing bounds a dead-letter backlog below that.
 *
 * In `eraseHost` rather than `eraseOrg` on purpose — it is host-scoped data,
 * so the self-serve "delete this site" path gets the same cleanup as a full
 * org erasure instead of leaving the residue behind for the smaller action.
 *
 * Best-effort, like every other trailing cleanup in `eraseHost`: a site
 * delete must not fail because an outbox query did.
 */
async function eraseHostSupplierDeliveries(hostId: string): Promise<number> {
  if (!hostId) return 0
  try {
    const firestore = firebaseAdmin.app().firestore()
    const rows = await firestore
      .collection(SUPPLIER_DELIVERY_COLLECTION)
      .where('hostId', '==', hostId)
      .get()
    for (let index = 0; index < rows.docs.length; index += 400) {
      const batch = firestore.batch()
      for (const doc of rows.docs.slice(index, index + 400)) {
        batch.delete(doc.ref)
      }
      await batch.commit()
    }
    return rows.size
  } catch (error) {
    console.error(`eraseHost: supplier outbox cleanup failed for ${hostId}`, error)
    return 0
  }
}

/**
 * Every in-app notification about the site, in every inbox (AGL-3719).
 *
 * `users/{uid}/notifications/{id}` names the site in `hostId` — "Your site is
 * live", "Your site job needs you", the staff operator alerts — and links into
 * it (`/{hostId}/ai-jobs/…`). Nothing else collects them: they carry no TTL,
 * the `recursiveDelete(hosts/{hostId})` below cannot see a user's tree, and
 * the inbox outlives the site, so every one became a link to a 404 that stood
 * forever. A 2026-10-09 audit found 14 of them against deleted test sites.
 *
 * A collection-group query rather than a walk of the org's members, because
 * the staff alerts land in inboxes that are not members of the org. That
 * query needs the `notifications.hostId` COLLECTION_GROUP override in
 * `cloud/firebase-firestore.indexes.json`.
 *
 * Best-effort, like every other trailing cleanup in `eraseHost`.
 */
async function eraseHostNotifications(hostId: string): Promise<number> {
  if (!hostId) return 0
  try {
    const firestore = firebaseAdmin.app().firestore()
    const rows = await firestore
      .collectionGroup('notifications')
      .where('hostId', '==', hostId)
      .get()
    for (let index = 0; index < rows.docs.length; index += 400) {
      const batch = firestore.batch()
      for (const doc of rows.docs.slice(index, index + 400)) {
        batch.delete(doc.ref)
      }
      await batch.commit()
    }
    return rows.size
  } catch (error) {
    console.error(`eraseHost: notification cleanup failed for ${hostId}`, error)
    return 0
  }
}

/**
 * Every in-app notification about the WORKSPACE, in every inbox (AGL-4336).
 *
 * The workspace twin of {@link eraseHostNotifications}. A workspace notice —
 * "Invited … to <workspace>", "… took over <workspace>" — names it in `orgId`
 * and links into it (`/{slug}/team`), and carries no `hostId`, so the site
 * sweep never sees it and the inbox outlives the workspace with a link to a
 * 404. The 2026-12-21 orphan audit found two, both for a workspace
 * `run-erasures` had erased. A collection-group query for the same reason as
 * the site's: the handoff notice lands in a former owner's inbox, and a
 * former member is on no roster this erasure can walk.
 *
 * Needs the `notifications.orgId` COLLECTION_GROUP override in
 * `cloud/firebase-firestore.indexes.json`. `null` when the query could not
 * run (that index missing), so an audit row never reads "none found" for a
 * sweep that never looked.
 */
async function eraseOrgNotifications(
  orgId: string,
  dryRun = false,
): Promise<number | null> {
  if (!orgId) return 0
  try {
    const firestore = firebaseAdmin.app().firestore()
    const rows = await firestore
      .collectionGroup('notifications')
      .where('orgId', '==', orgId)
      .get()
    if (dryRun) return rows.size
    for (let index = 0; index < rows.docs.length; index += 400) {
      const batch = firestore.batch()
      for (const doc of rows.docs.slice(index, index + 400)) {
        batch.delete(doc.ref)
      }
      await batch.commit()
    }
    return rows.size
  } catch (error) {
    console.error(`eraseOrg: notification cleanup failed for ${orgId}`, error)
    return null
  }
}

/**
 * Destroy the org documents that belong to the site (AGL-3273).
 *
 * Some plugin storage is the organization's and names the site each document
 * belongs to — Marketing's email sends, `orgs/{orgId}/campaigns`, each naming
 * the site it was sent as. The `recursiveDelete(hosts/{hostId})` below does
 * not reach them, and they are still the site's: a send's sender, unsubscribe
 * page and the consent it relied on were that site's, and a send addressed to
 * a hand-typed list carries those addresses.
 *
 * Which collections, and which field names the site, is each plugin's own
 * declaration (`orgCollections` in `plugins.config.json`, read through
 * `listPluginOrgCollections`): a declaration with a `siteField` is a
 * collection whose documents belong to one site. One without — a campaign
 * container, placed on sites rather than owned by one — is left alone. Each
 * document goes with its subcollections, which is why this is a recursive
 * delete per document.
 *
 * Best-effort, like every other trailing cleanup in `eraseHost`, and per
 * collection, so one failed query leaves the others' cleanup standing.
 */
async function eraseHostOwnedOrgDocuments(orgId: string, hostId: string): Promise<number> {
  if (!orgId || !hostId) return 0
  const firestore = firebaseAdmin.app().firestore()
  let erased = 0
  for (const declared of listPluginOrgCollections()) {
    if (!declared.siteField) continue
    try {
      const rows = await firestore
        .collection('orgs')
        .doc(orgId)
        .collection(declared.name)
        .where(declared.siteField, '==', hostId)
        .get()
      for (const doc of rows.docs) await firestore.recursiveDelete(doc.ref)
      erased += rows.size
    } catch (error) {
      console.error(
        `eraseHost: ${declared.name} cleanup failed for ${hostId}`,
        error,
      )
    }
  }
  return erased
}

/**
 * Destroy the site's own import jobs (AGL-4236).
 *
 * `orgs/{orgId}/transferJobs/{jobId}` lives under the workspace and names the
 * site in `hostId`, so neither the site's tree nor a plugin's `orgCollections`
 * declaration reaches it. A trimmed job is kept for good — its file name,
 * columns, mapping, summary and per-row `results` — so a job for a deleted
 * site would describe records that went with it, forever.
 *
 * Only a job whose resource is declared `scope: 'host'` goes: its records
 * lived in the site's tree and are gone. A workspace resource imported
 * through one site (the CRM's contacts, AGL-3541) also carries `hostId`, but
 * its records are the workspace's and outlive the site, and so does its undo.
 * A resource no plugin declares any more is left alone: nothing says whose
 * records it wrote. Each job goes with its subcollections and its uploaded
 * file. Best-effort, like every other trailing cleanup in `eraseHost`.
 */
export async function eraseHostTransferJobs(orgId: string, hostId: string): Promise<number> {
  if (!orgId || !hostId) return 0
  const firestore = firebaseAdmin.app().firestore()
  let erased = 0
  try {
    const rows = await firestore
      .collection('orgs')
      .doc(orgId)
      .collection('transferJobs')
      .where('hostId', '==', hostId)
      .get()
    for (const doc of rows.docs) {
      const resource = String(doc.get('resource') ?? '')
      const declared = declaredTransferResource(parseTransferResourceKey(resource).key)
      if (declared?.scope !== 'host') continue
      await storageBucket()
        .deleteFiles({ prefix: `orgs/${orgId}/transfers/${doc.id}/` })
        .catch((error: unknown) => {
          console.error(`eraseHost: transfer file cleanup failed for ${doc.id}`, error)
        })
      await firestore.recursiveDelete(doc.ref)
      erased += 1
    }
  } catch (error) {
    console.error(`eraseHost: transferJobs cleanup failed for ${hostId}`, error)
  }
  return erased
}

/**
 * Destroy the site's rows in every top-level plugin collection keyed by it
 * (AGL-4214): a register's customer-display state, pairing codes and tokens.
 *
 * Bounded by the declared field, like every top-level sweep here, because each
 * of these collections holds every other site's rows too. Best-effort and per
 * collection, like every other trailing cleanup in `eraseHost`, so one failed
 * query leaves the others' cleanup standing.
 */
async function erasePluginHostKeyedCollections(hostId: string): Promise<number> {
  let erased = 0
  for (const { name, siteField } of PLUGIN_HOST_KEYED_COLLECTIONS) {
    try {
      erased += await deleteDocsByOrgId(name, hostId, false, siteField)
    } catch (error) {
      console.error(`eraseHost: ${name} cleanup failed for ${hostId}`, error)
    }
  }
  return erased
}

/** What deleting a site takes with it, plugin by plugin (AGL-4003). */
export interface HostErasePreview {
  /**
   * Each plugin's resources shared with the site: the ones that go, with how
   * many items each holds, and how many stay. `preview: null` is a plugin
   * that could not answer, so the list is incomplete.
   */
  resources: PluginSiteResourcePreviewRow[]
}

/**
 * What the Delete site card shows before it asks (AGL-4003): the resources
 * plugins share with the site alone, which go with it — a dataset and its
 * records — and how many shared ones stay. Asked of the same erasers
 * {@link eraseHost} runs, so the list is what the delete does. Reads only.
 */
export async function previewHostErase(
  orgId: string,
  hostId: string,
): Promise<HostErasePreview> {
  return { resources: await previewPluginSiteResources({ orgId, hostId }) }
}

/**
 * Permanently erase a single site and everything it owns (AGL-488).
 * Unlike deleting the host doc alone (which orphans data), this cleans up
 * every trailing reference:
 *   - Storage objects under `hosts/{hostId}/` (media, CDN variants),
 *   - the `hostIndex/{hostId}` routing entry (subdomain/cname resolution),
 *   - the owning org's `hosts` routing-map entry, and
 *   - the host's Firestore tree (screens, layouts, versions, counters, …)
 *     via `recursiveDelete`.
 *
 * Shared by the self-serve delete-site route and the org-erasure pipeline
 * (AGL-487). Fail-soft on Storage/index cleanup so a partial failure never
 * blocks the Firestore delete; safe to re-run.
 */
export interface EraseHostOptions {
  /**
   * The console-side sending-domain teardown, injected because this library
   * may not hold the credentials it needs — see `sending-domain-debt.ts`.
   *
   * Absent, the site's domain is not released inline: the debt is recorded on
   * the surviving label claim and `/api/admin/reap-sending-domains` settles
   * it. That is the only correct default here. A library the tenant runtime
   * imports cannot reach a full-access mail credential, and an erasure must
   * not fail or stall because a vendor is unreachable.
   */
  tearDownSendingDomain?: TeardownSendingDomainDriver | null
  /**
   * Erase the site even while its consent group still needs it (AGL-3320).
   *
   * Only the organization's own erasure passes this: it takes every site and
   * the declaration with them, so no sibling is left to read the refusals.
   * Every other caller is refused with {@link SiteInConsentGroupError} for a
   * site that is in a declared group or in a change still running — its
   * opt-outs are read by its siblings, and erasing them would start mailing
   * people who said no.
   */
  allowInConsentGroup?: boolean
}

/**
 * {@link eraseHost} refused a site its consent group still needs (AGL-3320).
 * Nothing was erased; the site leaves its group, and is deleted after.
 */
export class SiteInConsentGroupError extends Error {
  readonly hostId: string
  readonly hold: ConsentGroupSiteHold

  constructor(hostId: string, hold: ConsentGroupSiteHold) {
    super(
      hold.reason === 'grouped'
        ? `Site ${hostId} is in the consent group "${hold.name}"; remove it from the group before deleting it`
        : `Site ${hostId} is in a consent group change that has not finished`,
    )
    this.name = 'SiteInConsentGroupError'
    this.hostId = hostId
    this.hold = hold
  }
}

/*==========================================
 * ONE FAILED WRITE IN THE TREE IS NOT A FAILED DELETE.
 *
 * `recursiveDelete` is a bulk writer: a site is hundreds of deletes, and one
 * that meets `UNAVAILABLE` or a deadline under load rejects the whole call
 * with that write's code. Thrown from here it reached the delete route as a
 * 500, for a site whose tree was gone, so the console said the delete failed
 * and a retry found nothing to delete.
 *
 * So a transient failure runs the delete again, which is safe because a
 * delete of what is already gone does nothing, and walks the subcollections
 * whether or not the parent document still exists. When the retries are
 * spent, or the failure was not transient, the host document decides: the
 * bulk writer deletes it LAST, so its absence means the site is erased and
 * no reader can route to it. What a write left behind is logged; the
 * delete answers as done. A host document still standing is a real failure
 * and is thrown.
 *=========================================*/
async function eraseHostTree(
  firestore: FirebaseFirestore.Firestore,
  hostRef: FirebaseFirestore.DocumentReference,
  hostId: string,
): Promise<void> {
  try {
    await retryTransientFirestore(() => firestore.recursiveDelete(hostRef), {
      onRetry: (error, attempt) =>
        console.warn(`eraseHost: retrying the tree delete for ${hostId} (${attempt})`, error),
    })
  } catch (error) {
    const remaining = await retryTransientFirestore(() => hostRef.get()).catch(() => null)
    if (remaining && !remaining.exists) {
      console.error(
        `eraseHost: the tree delete for ${hostId} reported a failure after the site was erased`,
        error,
      )
      return
    }
    throw error
  }
}

export interface EraseHostResult {
  /** What became of the site's dedicated sending domain, if it had one. */
  sendingDomain: SendingDomainDisposition
}

export async function eraseHost(
  hostId: string,
  options: EraseHostOptions = {},
): Promise<EraseHostResult> {
  const firestore = firebaseAdmin.app().firestore()
  const hostRef = firestore.collection('hosts').doc(hostId)
  const hostSnapshot = await hostRef.get()
  const orgId = hostSnapshot.get('orgId') as string | undefined
  // Everyone holding a role on the site itself, org member or not: each has a
  // `users/{uid}/hostMemberships/{hostId}` row the switcher and the console's
  // address resolution read, so each must lose it with the site.
  const hostMemberUids = Object.keys(
    (hostSnapshot.get('memberRoles') as Record<string, unknown> | undefined) ??
      {},
  )

  /*==========================================
   * A SITE ITS CONSENT GROUP STILL NEEDS IS NOT ERASED (AGL-3320).
   *
   * Asked before anything is destroyed. A grouped site's opt-outs are read by
   * every site in its group, so erasing them would let its siblings mail the
   * people who unsubscribed here, and would leave the declaration naming a
   * site that no longer exists. The site leaves the group first — the change
   * that removes it carries its refusals to the sites that stay.
   *=========================================*/
  if (orgId && options.allowInConsentGroup !== true) {
    const orgSnapshot = await firestore.collection('orgs').doc(orgId).get()
    const hold = consentGroupSiteHold(
      (orgSnapshot.data() ?? null) as Record<string, unknown> | null,
      hostId,
    )
    if (hold) throw new SiteInConsentGroupError(hostId, hold)
  }

  /*==========================================
   * THE SENDING DOMAIN, READ FIRST AND RELEASED LAST.
   *
   * Read here because the pinned label lives on the host document and the
   * `recursiveDelete` at the bottom of this function destroys it. Read
   * afterwards there would be nothing left to say WHICH provider domain holds
   * a plan-capped account slot and WHICH records in our zone carry a signing
   * key for a name a future site can claim.
   *
   * Released after everything else, so a teardown that dies partway leaves the
   * claim standing and the domain findable rather than orphaning two vendors'
   * resources with nothing pointing at them.
   *=========================================*/
  const sendingLabel = String(hostSnapshot.get('sendingLabel') ?? '').trim()
  const sendingTeardown = sendingLabel
    ? await readSendingDomainTeardownByLabel(sendingLabel).catch(() => null)
    : null

  // Storage first (best-effort — the object tree is derived, regenerable).
  try {
    await storageBucket().deleteFiles({ prefix: `hosts/${hostId}/` })
  } catch (error) {
    console.error(`eraseHost: storage cleanup failed for ${hostId}`, error)
  }
  // And the delivery provider's copies of the site's video (AGL-2824), held
  // under the same library prefix. Nothing runs when no provider is
  // configured to store; a failure is logged, like the bucket's.
  await eraseMediaDeliveryScope({ collection: 'hosts', scopeId: hostId })

  // Dead-lettered supplier deliveries (AGL-1448). See the note on
  // SUPPLIER_DELIVERY_COLLECTION below for why this is here and not implied
  // by the recursiveDelete at the end of this function.
  await eraseHostSupplierDeliveries(hostId)
  // In-app notifications about the site, in every inbox (AGL-3719).
  await eraseHostNotifications(hostId)

  // Routing: the middleware resolves a request to a host via hostIndex and
  // the owning org's hosts map — drop both so the subdomain/cname 404s.
  await firestore
    .collection('hostIndex')
    .doc(hostId)
    .delete()
    .catch(() => undefined)
  if (orgId) {
    // The routing entry and the site's POOLED SEATS go in the SAME write —
    // POS registers (AGL-1775) and collaborators (AGL-2439), which are the
    // same mechanism on two keys and must be released together or a deleted
    // site strands one pool while returning the other.
    //
    // `registerAllocations[hostId]` is capacity the org has
    // paid for and assigned here; a deleted site must return it to the pool
    // or the org keeps paying $89/mo for a seat pinned to a site that no
    // longer exists and cannot be reassigned from any surface. Releasing it
    // by deleting the key rather than by decrementing a counter means the
    // pool is `purchased - sum(allocations)` by arithmetic and has nothing to
    // drift out of step with.
    await firestore
      .collection('orgs')
      .doc(orgId)
      .set(
        {
          hosts: { [hostId]: FieldValue.delete() },
          registerAllocations: { [hostId]: FieldValue.delete() },
          collaboratorAllocations: { [hostId]: FieldValue.delete() },
        },
        { merge: true },
      )
      .catch(() => undefined)
    // Drop every member's reverse-index row for this host (AGL-844); the
    // members still exist here (recursiveDelete of the org, if any, is later).
    await deleteHostProjectionForAllMembers(
      orgId,
      hostId,
      hostMemberUids,
    ).catch((error) => {
      console.error(`eraseHost: projection cleanup failed for ${hostId}`, error)
    })
    await eraseHostOwnedOrgDocuments(orgId, hostId)
    // The site's own import jobs, kept under the workspace (AGL-4236).
    await eraseHostTransferJobs(orgId, hostId)
    // Before the plugins decide what is this site's own: a document shared with
    // all sites except some and reaching only this site comes off it here, so
    // it reads as the workspace's and stays (AGL-4047). Never throws.
    await sweepScopeSharingAfterSiteChange({ orgId, reason: 'site-removed', hostId })
    // What plugins share with this site alone — a dataset and its records —
    // and this site's place in the sharing of what it shares with others
    // (AGL-4003). Each plugin's share is isolated and never throws here.
    await erasePluginSiteResources({ orgId, hostId })
  }

  // The host document tree (screens/layouts/versions/counters/products/…).
  await eraseHostTree(firestore, hostRef, hostId)

  // The plugin rows keyed by the site that its tree does not hold (AGL-4214).
  // After the tree, so a register's display can no longer verify against it.
  await erasePluginHostKeyedCollections(hostId)

  // Once more now the site is gone: a membership sync that was mid-flight when
  // the first pass ran can write the row back afterwards, and a row for a
  // deleted site keeps it in the switcher and mapped to its subdomain. Last
  // thing that touches the rows, so nothing can follow it.
  await deleteHostProjectionForUids(hostId, hostMemberUids).catch(
    () => undefined,
  )

  // The site's names no longer serve it (AGL-3629): plugins undo what they
  // registered for each — commerce's Stripe payment method domains. Raised
  // after the delete, so a plugin checking whether ANOTHER site still serves
  // the name cannot find this one.
  for (const domain of releasedHostNames(hostSnapshot.data())) {
    await runPluginEventHandlers('host.domain.released', {
      orgId: orgId ?? null,
      hostId,
      domain,
      reason: 'site-deleted',
    })
  }

  // Never throws, and never leaves the slot unaccounted for: whatever the
  // vendors refuse is recorded on the label claim for the reaper to finish.
  return {
    sendingDomain: await disposeHostSendingDomain({
      teardown: sendingTeardown ? { ...sendingTeardown, hostId } : null,
      tearDown: options?.tearDownSendingDomain,
    }),
  }
}

/**
 * Delete a single resource document *and everything under it* (AGL-945).
 *
 * Firestore does not cascade: deleting `orgs/{o}/datasets/{d}` leaves every
 * `records/{r}` beneath it alive but unreachable from the console — still
 * billed, still matched by the rules (which match subcollection paths
 * independently of the parent), and resurrected wholesale if the parent id
 * is ever reused. Only the Admin SDK has `recursiveDelete`, so the console
 * cards route their deletes through /api/resources/erase, which lands here.
 *
 * Authorization belongs to the caller — this only walks the tree.
 */
export async function eraseSubtree(
  path: readonly [string, string, string, string],
): Promise<void> {
  const firestore = firebaseAdmin.app().firestore()
  const [scope, scopeId, kind, id] = path
  await firestore.recursiveDelete(
    firestore.collection(scope).doc(scopeId).collection(kind).doc(id),
  )
}

/**
 * The collections the page-view beacon writes under `hosts/{hostId}`
 * (`apps/tenant/app/api/analytics/collect/route.ts`), with `set(…, merge)`.
 */
export const HOST_BEACON_COLLECTIONS: readonly string[] = [
  'analytics',
  'screenAnalytics',
]

export interface ReapHostBeaconRemnantsResult {
  /** Phantom `hosts/{id}` trees removed. */
  reaped: string[]
  /** Phantoms holding anything else — left for a person to look at. */
  left: Array<{ hostId: string; collections: string[] }>
}

/**
 * Remove what a deleted site's late beacons wrote after `eraseHost` (AGL-3744).
 *
 * The beacon trusts a positive host-exists read for an hour per instance, so
 * a tab left open on a site that is then deleted still lands its dwell or
 * page view, and the merge-write recreates `hosts/{id}/analytics/{day}` or
 * `screenAnalytics/{screenId}:{day}` under a host with no document. Nothing
 * reads those again, and nothing else would ever delete them: a 2026-10-12
 * audit found one standing three days after its site was erased.
 *
 * A host document is written before any beacon can count for it, so a
 * missing document whose only children are the beacon's own counters is a
 * deleted site and nothing else. A phantom holding any other collection is
 * not this leak and is reported, never deleted.
 *
 * `listDocuments` lists every host id once, which is a run's whole cost.
 */
export async function reapHostBeaconRemnants(
  options: { dryRun?: boolean } = {},
): Promise<ReapHostBeaconRemnantsResult> {
  const firestore = firebaseAdmin.app().firestore()
  const result: ReapHostBeaconRemnantsResult = { reaped: [], left: [] }
  const refs = await firestore.collection('hosts').listDocuments()
  for (let index = 0; index < refs.length; index += 300) {
    const snapshots = await firestore.getAll(...refs.slice(index, index + 300))
    for (const snapshot of snapshots) {
      if (snapshot.exists) continue
      const collections = (await snapshot.ref.listCollections()).map(
        (collection) => collection.id,
      )
      if (!collections.every((id) => HOST_BEACON_COLLECTIONS.includes(id))) {
        result.left.push({ hostId: snapshot.id, collections })
        continue
      }
      if (!options.dryRun) await firestore.recursiveDelete(snapshot.ref)
      result.reaped.push(snapshot.id)
    }
  }
  return result
}

/** Best-effort Stripe customer deletion — PII lives at the processor too. */
async function deleteStripeCustomer(customerId?: string): Promise<void> {
  const key = process.env.STRIPE_SECRET_KEY
  if (!key || !customerId) return
  try {
    await fetch(`https://api.stripe.com/v1/customers/${customerId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${key}` },
    })
  } catch (error) {
    console.error(`eraseOrg: Stripe customer ${customerId} delete failed`, error)
  }
}

/**
 * Delete every API credential the org owns (AGL-1444).
 *
 * `apiKeys` is a TOP-LEVEL collection keyed by the SHA-256 of the token and
 * carrying `orgId` as a FIELD, so `recursiveDelete(orgRef)` cannot see it —
 * a path-scoped cascade is structurally blind to anything not under the path.
 * The credential therefore outlived the workspace: `verifyApiKey` kept
 * resolving the token to a live principal naming an org that no longer
 * existed. `authenticateApiV1` happens to refuse it (it reads the org doc and
 * 401s), but that is a gate one layer above the credential, and a key whose
 * revocation depends on every future caller repeating a lookup is not
 * revoked. The document is also a small record of the erased workspace in its
 * own right — a human-authored label, the creating uid, the granted scopes.
 *
 * Bounded by the `orgId` field, never a collection sweep: this collection
 * holds every other customer's integration credentials too.
 *
 * Returns the number destroyed, for the audit row — an erasure trail that
 * understates what it removed is the one record that has to be right.
 */
async function eraseOrgApiKeys(orgId: string, dryRun = false): Promise<number> {
  return deleteDocsByOrgId('apiKeys', orgId, dryRun)
}

/**
 * Delete every connector credential naming the org (AGL-4225): its
 * connections, unredeemed codes, and access and refresh tokens. Top-level and
 * keyed by `orgId` as a field, for the same reason `apiKeys` is, so the
 * cascade cannot see them. Deleting the connection alone would already stop
 * every token (each check reads it), but a token row is still a record that
 * names the workspace and a person, so all of it goes.
 */
async function eraseOrgConnectorCredentials(orgId: string, dryRun = false): Promise<number> {
  let erased = 0
  for (const name of CONNECTOR_ORG_KEYED_COLLECTIONS) {
    erased += await deleteDocsByOrgId(name, orgId, dryRun)
  }
  return erased
}

/**
 * Sweep every top-level plugin collection keyed by this org (AGL-3080).
 *
 * The collections are the plugins' own, DECLARED by each owner in
 * `plugins.config.json` (`orgKeyedCollections`) and compiled into core, so the
 * sweep names none of them and runs in every process whether or not the
 * owner is loaded. Sequential and field-bounded like every other org-keyed
 * sweep: each of these collections holds every other workspace's rows too.
 *
 * Returns the count destroyed per collection, for the audit row.
 */
async function erasePluginOrgKeyedCollections(
  orgId: string,
  dryRun = false,
): Promise<Record<string, number>> {
  const counts: Record<string, number> = {}
  for (const { name, orgField } of PLUGIN_ORG_KEYED_COLLECTIONS) {
    counts[name] = await deleteDocsByOrgId(name, orgId, dryRun, orgField)
  }
  return counts
}

/**
 * Delete every document in a TOP-LEVEL collection that names this org in its
 * `orgId` FIELD (AGL-1444/AGL-1448). `orgField` names another field, which is
 * how a site delete sweeps the collections keyed by a site (AGL-4214).
 *
 * The shared mechanism behind every collection a path-scoped cascade cannot
 * see. Two properties are the whole point, and neither is optional:
 *
 *   - **Bounded by the field, never a collection sweep.** Every one of these
 *     collections holds other customers' credentials, routing and billing
 *     correlations. A `collection(name).get()` here would erase the estate.
 *   - **Chunked**, because a batch caps at 500 writes and nothing bounds an
 *     org's row count below that.
 *
 * Returns the number destroyed, for the audit row — an erasure trail that
 * understates what it removed is the one record that has to be right.
 *
 * `dryRun` runs the query and skips the commit (AGL-1481), so a plan counts
 * rows through the SAME function that deletes them. A separate counting pass
 * would be a second enumeration of the sweep list, which is precisely the
 * divergence AGL-1481 exists to remove.
 *
 * **`platformRevenue` must NEVER be added to this sweep (AGL-1811).** It is
 * org-keyed by field — exactly the shape this mechanism eats — and that is
 * the trap: those rows are per-transaction TAX FILING RECORDS (gross, tax,
 * jurisdiction) with a statutory retention obligation, and the quarterly
 * Texas return is their sum. GDPR Art. 17(3)(b) exempts them: erasure does
 * not extend to records retained for compliance with a legal obligation. An
 * erased org's rows deliberately outlive it — the
 * `erase-org-tax-retention.emulator.spec` pins survival, so an over-eager
 * future sweep fails a test instead of un-filing a tax period.
 *
 * **`storefrontTaxCollected` must NEVER be added either (AGL-1904).** Same
 * shape, same trap, same reason: it carries `orgId` as a field, and its rows
 * are the record of sales tax charged to shoppers on that org's storefront —
 * including the tax a `mode: 'stripe'` store collects under AGLYN's own
 * Texas registration, which Aglyn must be able to account for long after the
 * merchant has gone.
 *
 * **`posHardwareSales` must NEVER be added either (AGL-4038).** Same shape,
 * same trap: one row per card reader order a workspace bought from the
 * platform's hardware shop — the platform's OWN sale, on which it owes the
 * sales tax. The order under `orgs/{orgId}/hardwareOrders`, with the buyer's
 * name, street, phone and email, dies with the tree as it should; the row
 * keeps only the lines, amounts, tax, Stripe ids, status dates and the
 * country, state and postal code it shipped to. The
 * `erase-org-tax-retention.emulator.spec` pins its survival too.
 */
async function deleteDocsByOrgId(
  collection: string,
  orgId: string,
  dryRun = false,
  orgField = 'orgId',
): Promise<number> {
  if (!orgId) return 0
  const firestore = firebaseAdmin.app().firestore()
  const rows = await firestore
    .collection(collection)
    .where(orgField, '==', orgId)
    .get()
  if (dryRun) return rows.size
  for (let index = 0; index < rows.docs.length; index += 400) {
    const batch = firestore.batch()
    for (const doc of rows.docs.slice(index, index + 400)) batch.delete(doc.ref)
    await batch.commit()
  }
  return rows.size
}

/**
 * Drop the org's public SSO routing documents (AGL-1448).
 *
 * `ssoDomains/{domain}` is keyed by the DOMAIN and carries `orgId` as a field,
 * so `recursiveDelete(orgRef)` never reaches it. The org's own claims under
 * `orgs/{orgId}/ssoDomains/{domain}` do die with the tree; the public routing
 * doc — the one that decides where a sign-in goes — does not.
 *
 * **`unpublishSsoDomains` is not the fix, though it looks like it.** That
 * function is the reversible half of the console's SSO toggle: it sets
 * `active: false` and leaves the document standing precisely so re-enabling
 * restores the same pool and the same uids. Applied to an erasure it would
 * leave behind a record naming the deleted org, its GCIP tenant and provider
 * ids, its IdP display name and the customer's email domain — and, worse, a
 * live reservation: `issueDomainClaim` refuses a domain whose `ssoDomains` doc
 * belongs to another org REGARDLESS of `active`, so a ghost would hold a real
 * customer's domain against them with no way to appeal. Absence is the only
 * state that both stops the routing and releases the name.
 *
 * Deleting is safe on the read side: `/api/auth/sso-lookup` already treats a
 * missing doc and an inactive one identically (`{ ssoEnabled: false }`).
 */
async function eraseOrgSsoDomains(
  orgId: string,
  dryRun = false,
): Promise<number> {
  return deleteDocsByOrgId('ssoDomains', orgId, dryRun)
}

/**
 * Release every custom console domain the org holds (AGL-1448).
 *
 * `releaseConsoleDomain` already does exactly the right thing and was called
 * from nothing but its own spec. It is wired rather than reimplemented, and
 * the ordering it enforces is the reason: Vercel detach FIRST, documents
 * second, and the claim KEPT if a detach fails. `resolveConsoleDomain`'s
 * `unknown` verdict — the one that lets localhost, previews and self-hosted
 * installs work — is only safe while every name the console project still
 * answers for has a document (AGL-1430). Deleting the claim here directly
 * would break that correspondence and hand the name to the next org that
 * claims it, with Vercel's `already-exists` reading as health.
 *
 * It takes one domain, so the org-bounded query is the part that was missing.
 * Every name in a claim set — the primary and its `www` twin — carries the
 * same `orgId` and the same `primaryHost`, so releasing once per distinct
 * primary covers the set exactly, without a second pass over the twins.
 *
 * Best-effort, like every other external cleanup here: an erasure must not
 * fail because Vercel did. A name that could not be detached keeps its claim
 * and is reported in the audit row as un-released.
 */
async function releaseOrgConsoleDomains(
  orgId: string,
  dryRun = false,
): Promise<number> {
  const firestore = firebaseAdmin.app().firestore()
  const claims = await firestore
    .collection(CONSOLE_DOMAINS_COLLECTION)
    .where('orgId', '==', orgId)
    .get()
  const primaries = new Set(
    claims.docs.map((doc) => (doc.get('primaryHost') as string) || doc.id),
  )
  // A plan counts the claim sets it WOULD release. `releaseConsoleDomain`
  // detaches at Vercel, so it must not run for a dry run (AGL-1481).
  if (dryRun) return primaries.size
  let released = 0
  for (const domain of primaries) {
    const result = await releaseConsoleDomain({ orgId, domain }).catch(
      (error) => {
        console.error(`eraseOrg: console domain ${domain} release failed`, error)
        return { released: false }
      },
    )
    if (result.released) released += 1
  }
  return released
}

/**
 * Drop the local Stripe reverse index (AGL-1448, AGL-1028).
 *
 * `stripeCustomers/{stripeCustomerId} -> { orgId }` exists because AGL-1028
 * moved `stripeCustomerId` off the org doc into a manager-gated subcollection,
 * which broke the webhook's `where('stripeCustomerId', '==', …)` lookup. It is
 * denied to every client for one reason, stated in the rules: readable, it
 * maps a billing identity back to a workspace.
 *
 * The erasure had this exactly inverted. It deleted the customer AT STRIPE and
 * kept the local index — so the artefact that survived was the correlation the
 * whole issue existed to prevent, now pointing at an org that no longer exists
 * to be gated on. This deletes the local rows. The Stripe-side delete is
 * unchanged and still runs: PII lives at the processor too, and one is not a
 * substitute for the other.
 *
 * Bounded by the `orgId` field rather than by the org's CURRENT customer id,
 * because nothing cleans up the index when a customer id changes — an org that
 * was re-created in Stripe has more than one row pointing at it.
 */
async function eraseOrgStripeIndex(
  orgId: string,
  dryRun = false,
): Promise<number> {
  return deleteDocsByOrgId('stripeCustomers', orgId, dryRun)
}

/**
 * Drop the org's REST API replay keys (AGL-1448).
 *
 * `apiIdempotency/{sha256(orgId:key)}` dedupes `POST`s by `Idempotency-Key`
 * (AGL-618). Low severity — a replay key names an org and a record id and
 * authorises nothing — but it does NOT age out on its own, which is the part
 * worth writing down because the assumption runs the other way: the only TTL
 * policy on the database is `rateLimits.expiresAt`
 * (`docs/FIRESTORE_MANUAL_CONFIG.md`), and these documents carry no expiry
 * field for a policy to key on. Left alone they accumulate against a dead org
 * indefinitely.
 *
 * Taken with the credentials rather than at the end: the record ids they carry
 * point into the org tree that step 4 destroys.
 */
async function eraseOrgIdempotencyKeys(
  orgId: string,
  dryRun = false,
): Promise<number> {
  return deleteDocsByOrgId('apiIdempotency', orgId, dryRun)
}

/**
 * Release every slug the org has EVER held (AGL-1448).
 *
 * The erasure deleted `orgSlugs/{org.slug}` — the current name only. But
 * `changeOrgSlug` leaves a tombstone at the previous slug (`{ orgId, movedTo,
 * renamedAt }`) so old workspace URLs keep redirecting (AGL-585/AGL-236), and
 * nothing ever collected them. Every historical name an org held therefore
 * survived its erasure, in the one collection the rules make
 * `allow read: if true` — public because it doubles as the pre-auth health
 * probe. An erased workspace's naming history stayed world-readable, each
 * tombstone still naming the dead org id.
 *
 * Bounded by the `orgId` field, which is exactly the right boundary here and
 * not merely the safe one: claiming a tombstoned slug FULL-REPLACES the
 * document with the new owner's `{ orgId }`, so a name this org renamed away
 * from and somebody else has since taken does not match — and must not be
 * swept, because it is now a live tenant's reservation.
 *
 * The current slug is unioned in rather than assumed present: an org whose
 * reservation was lost to a legacy write would otherwise keep its workspace
 * subdomain attached to the project. ⛔ ONLY WHEN NOBODY HOLDS IT (AGL-2585).
 * A workspace address taken by an unverified signup is a reservation that
 * lapses, and a live workspace may since have claimed the name — at which
 * point `orgSlugs/{slug}` names THAT org, and the erasure of this one would
 * otherwise delete a working tenant's reservation and detach their subdomain.
 * The `orgId` query above already refuses that document; this is the one line
 * that used to add it back by assumption.
 *
 * Each name's `{slug}.aglyn.com` is detached too. `changeOrgSlug` deliberately
 * KEEPS the old subdomain attached so the tombstone's 308 has a hostname to
 * run on; once the tombstone goes, the attachment is a name resolving to a
 * console for an org that does not exist. Best-effort, like every other
 * external cleanup here: an erasure must not fail because a DNS API did.
 */
async function eraseOrgSlugs(
  orgId: string,
  currentSlug?: string,
  dryRun = false,
): Promise<number> {
  const firestore = firebaseAdmin.app().firestore()
  const held = await firestore
    .collection('orgSlugs')
    .where('orgId', '==', orgId)
    .get()
  const slugs = new Set(held.docs.map((doc) => doc.id))
  if (currentSlug && !slugs.has(currentSlug)) {
    // Absent means the reservation was lost and only the DNS attachment is
    // left to clean up. Present but not matched by the query above means it
    // belongs to another org now, and is not this erasure's to touch.
    const reservation = await firestore
      .collection('orgSlugs')
      .doc(currentSlug)
      .get()
      .catch(() => null)
    if (reservation && !reservation.exists) slugs.add(currentSlug)
  }
  // `detachWorkspaceDomain` calls a live DNS API — never on a plan (AGL-1481).
  if (dryRun) return slugs.size
  for (const slug of slugs) {
    await firestore.collection('orgSlugs').doc(slug).delete().catch(() => undefined)
    await detachWorkspaceDomain(slug).catch(() => undefined)
  }
  return slugs.size
}

/**
 * Sweep up ORPHANED `hostIndex` rows the per-host loop cannot enumerate
 * (AGL-1448).
 *
 * `hostIndex/{hostId}` is `{ orgId, subdomain }` and `allow read: if
 * isSignedIn()`. It is deleted today inside `eraseHost`, which `eraseOrg`
 * calls once per document in `hosts where orgId == org` — so the row is
 * reached DERIVATIVELY, through a second collection, and only for as long as
 * the two agree.
 *
 * **The erasure is itself one of the ways they stop agreeing.** `eraseHost`'s
 * `hostIndex` delete is `.catch(() => undefined)` — fail-soft on purpose, so
 * a transient failure never blocks the Firestore delete — and the very next
 * statement `recursiveDelete`s `hosts/{hostId}`. The instant that lands, the
 * orphaned index row is unreachable from the org side forever: nothing points
 * at it, so neither this run nor any retry can ever enumerate it again. A
 * fail-soft that manufactures a PERMANENT orphan is not fail-soft, and the
 * residue is a signed-in-readable row naming a dead org and the subdomain its
 * customer chose.
 *
 * Bounded by the `orgId` field — this is the table the middleware resolves
 * every request on, so an unbounded sweep here does not lose an index, it
 * takes the estate offline.
 *
 * A BACKSTOP, not a replacement: the per-host loop still does the real work
 * (Storage, the org routing map, the member projections, the host tree). This
 * only collects what that loop structurally cannot see.
 */
async function eraseOrgHostIndex(
  orgId: string,
  dryRun = false,
): Promise<number> {
  return deleteDocsByOrgId('hostIndex', orgId, dryRun)
}

/**
 * Sweep up `hostMemberships` projections belonging to FORMER members
 * (AGL-1448).
 *
 * `users/{uid}/hostMemberships/{hostId}` carries `{ orgId, subdomain,
 * displayName, nameLower, role }` — the site switcher's row. It lives under a
 * USER, so `recursiveDelete(orgs/{orgId})` cannot reach it, and `eraseOrg`'s
 * members loop only walks `orgs/{orgId}/members`.
 *
 * `deleteHostProjectionForAllMembers(orgId, hostId)` clears the row for
 * everyone in that member list at the moment the erasure runs. **A former
 * member is not in it.** Their row is written by the projection fan-out and
 * removed by `removeOrgMember`, which is fail-soft in the same way as
 * everything else on that path; one missed fan-out leaves a row no later
 * erasure can find, because the enumeration starts from a membership that no
 * longer exists. The erased workspace's site NAME and subdomain then live on
 * in the user document of somebody who left the company.
 *
 * ## This is a COLLECTION-GROUP query, and that owes an index
 *
 * `hostMemberships` has two composite indexes, both `queryScope: COLLECTION`.
 * A collection-group equality on `orgId` needs a `COLLECTION_GROUP`
 * single-field index, which Firestore does NOT create automatically — the
 * automatic single-field indexes are collection-scoped except for
 * array-contains. `cloud/firebase-firestore.indexes.json` therefore gains a
 * `fieldOverrides` entry alongside the existing `members.uid` and
 * `messages.authorId` ones, and **it must be deployed by hand.**
 *
 * Until it is, the query throws `FAILED_PRECONDITION`. AGL-1793 is this
 * codebase's record of exactly that failure mode — both commerce crons
 * silently dead in production for want of a `COLLECTION_GROUP_ASC` override —
 * so this refuses to be the thing that kills an erasure. It is caught and
 * reported as `null`, which is deliberately NOT `0`: a zero would say "there
 * was nothing to sweep" and a missing index would wear that as a clean bill
 * of health. `null` in the audit row says "attempted, could not run", and the
 * spec asserts a NUMBER so the wired-and-indexed path is what is pinned.
 */
async function eraseOrgHostMemberships(
  orgId: string,
  dryRun = false,
): Promise<number | null> {
  if (!orgId) return 0
  try {
    const firestore = firebaseAdmin.app().firestore()
    const rows = await firestore
      .collectionGroup('hostMemberships')
      .where('orgId', '==', orgId)
      .get()
    if (dryRun) return rows.size
    for (let index = 0; index < rows.docs.length; index += 400) {
      const batch = firestore.batch()
      for (const doc of rows.docs.slice(index, index + 400)) {
        batch.delete(doc.ref)
      }
      await batch.commit()
    }
    return rows.size
  } catch (error) {
    console.error(
      `eraseOrg: hostMemberships projection sweep failed for ${orgId} — a missing COLLECTION_GROUP index on hostMemberships.orgId is the likeliest cause`,
      error,
    )
    return null
  }
}

/**
 * Destroy every support ticket the org opened, and the messages under each
 * (AGL-1971).
 *
 * `supportTickets/{id}` is top-level with `orgId` as a field — the exact shape
 * `deleteDocsByOrgId` exists for — and it was in neither sweep list. It is
 * also the highest-PII-density collection outside the org tree: `messages`
 * rows carry `authorId`, `authorEmail` and up to 5000 characters of prose a
 * customer wrote to us, which is where somebody pastes the invoice, the member
 * list, or the very data they are asking us to delete.
 *
 * **`deleteDocsByOrgId` is deliberately NOT used here**, though the query is
 * identical. It deletes documents, not subtrees, and a batch delete of the
 * ticket documents would leave every `messages` row alive under a parent that
 * no longer exists — the prose and the email surviving the delete that was
 * supposed to remove them, now unreachable by any query that starts from
 * `orgId`. `recursiveDelete` per ticket is the only correct shape.
 *
 * **No retention exception, and the alternative was considered.** A closed
 * support thread is arguable dispute evidence, which is the class of argument
 * that keeps `platformRevenue` alive (AGL-1811). It does not reach here: that
 * exemption is GDPR Art. 17(3)(b), *records retained to comply with a legal
 * obligation*, and no law requires us to keep a support thread — a Texas tax
 * return is filed from `platformRevenue`; nothing is filed from a ticket.
 * Live DPA §11 commits the other way in terms ("delete or return Customer
 * Personal Data, except to the extent retention is required by law"). What
 * remains as evidence is the `adminAudit` row: the erasure happened, when, at
 * whose instruction, and how many tickets it destroyed — ids and counts,
 * never content (AGL-1443).
 *
 * Sequential rather than parallel: `recursiveDelete` is itself a bulk writer,
 * and fanning N of them out at once is how a 60-second cron loses an erasure.
 */
async function eraseOrgSupportTickets(
  orgId: string,
  dryRun = false,
): Promise<number> {
  if (!orgId) return 0
  const firestore = firebaseAdmin.app().firestore()
  const tickets = await firestore
    .collection('supportTickets')
    .where('orgId', '==', orgId)
    .get()
  if (dryRun) return tickets.size
  for (const ticket of tickets.docs) {
    await firestore.recursiveDelete(ticket.ref)
  }
  return tickets.size
}

/**
 * The steps of `eraseOrg` after the hold check, named so a failed attempt can
 * say WHERE it stopped (AGL-1455).
 *
 * `export` used to lead this list, and its removal is the AGL-1443 change: an
 * erasure no longer writes anything before it starts deleting, so there is no
 * longer a step whose meaning is "nothing is gone yet". `credentials` is now
 * the first thing that can fail, and it destroys as it goes.
 */
type EraseStep =
  | 'plugins'
  | 'credentials'
  | 'support'
  | 'hosts'
  | 'org-storage'
  | 'stripe'
  | 'members'
  | 'org-tree'
  | 'slugs'

/**
 * The two things an OPERATOR needs that a served caller does not (AGL-1481).
 *
 * `tools/scripts/erase-tenant.mjs` is the manual path staff reach for when the
 * cron is stuck. It used to be a second implementation of this function, and it
 * drifted: by the time AGL-1481 was filed it was missing four sweeps added that
 * week and still wrote a complete dump of the workspace to the operator's
 * working directory. The fix is that it CALLS this function — which means the
 * capabilities it had and this function lacked have to live here instead.
 *
 * Neither is a hold bypass, deliberately. The script refused to run before the
 * 7-day hold elapsed and this function refuses too; an `ignoreHold` flag would
 * have been the easy way to keep the two paths identical and is the one
 * difference worth preserving as a refusal on both.
 */
export interface EraseOrgOptions {
  /**
   * Count what an erasure WOULD destroy and destroy nothing. Every sweep runs
   * its query and skips its write, so the plan is produced by the same list of
   * sweeps that the erasure is — a separate counting pass would be exactly the
   * second enumeration this issue removed. Nothing external is touched (no
   * Storage, no Stripe, no Vercel, no DNS) and no audit row is written.
   *
   * Returns `ok: false` with `skippedReason: 'dry-run'`: `ok` means the org was
   * erased, and a plan did not erase it. A caller that treats a plan as an
   * erasure is the one mistake this shape has to make impossible.
   */
  dryRun?: boolean
  /**
   * Who is answerable for this erasure, for the audit row. Defaults to the
   * cron. A staff member running the script by hand is not the scheduler, and
   * an erasure trail that says otherwise names the wrong actor for the single
   * most irreversible action the platform performs.
   */
  actorUid?: string
  /**
   * The console-side sending-domain teardown, passed through to every host
   * this erasure destroys. See {@link EraseHostOptions.tearDownSendingDomain}.
   *
   * Never consulted on a dry run: a plan touches no vendor.
   */
  tearDownSendingDomain?: TeardownSendingDomainDriver | null
  /**
   * Erase a workspace that carries NO erasure request at all (AGL-2585).
   *
   * ⛔ EXACTLY ONE CALLER, and the option exists so that caller has to say so
   * out loud. `/api/admin/reap-unverified-orgs` collects workspaces created by
   * a signup whose address was never confirmed — there is nobody to ask for an
   * erasure, because nobody has been shown to exist. Every other path reaches
   * this function through `erasureRequestedAt`, which is a person's decision
   * with a seven-day hold on it, and none of them passes this.
   *
   * What it turns off is narrow and named: the `no-request` refusal and the
   * hold, and nothing else. Every sweep, every audit row and `dryRun` behave
   * identically — the caller supplies the proof that this workspace is
   * nobody's, and this records WHAT that proof was on the audit row.
   *
   * It does not skip the request when one exists. An org somebody has already
   * asked to erase is still that person's decision, and the reaper refuses
   * such an org before it ever gets here.
   */
  withoutRequest?: { reason: string } | null
}

export interface EraseOrgResult {
  ok: boolean
  /**
   * Set when the org was NOT erased (flag missing, hold not elapsed, gone) —
   * and `'dry-run'` when nothing was erased because nothing was meant to be.
   */
  skippedReason?: string
  hosts?: number
  /** Member back-references cleaned up — reported so a plan can show them. */
  members?: number
  /** API credentials destroyed (AGL-1444) — outside the org path. */
  apiKeys?: number
  /** Connector connections, codes and tokens destroyed (AGL-4225) — outside the org path. */
  connectorCredentials?: number
  /**
   * What each plugin's workspace eraser did (AGL-2978), keyed by plugin id:
   * counts and flags, such as grants revoked at a provider. The erasers run
   * before anything below is deleted. **`null` means that plugin's eraser
   * failed** and its share may not be done; it is not zero. A plan carries
   * each eraser's count of what it would do.
   */
  plugins?: Record<string, PluginOrgErasureReport | null>
  /**
   * Rows destroyed from each plugin's top-level collection keyed by the org
   * (AGL-3080), keyed by collection: a connected mailbox's grant (AGL-2974),
   * a sequence email's tracking links (AGL-3297). Outside the org path, and
   * declared by their owners rather than named here.
   */
  pluginCollections?: Record<string, number>
  /** Public SSO routing docs destroyed (AGL-1448) — outside the org path. */
  ssoDomains?: number
  /** Custom console domains released (AGL-1448) — outside the org path. */
  consoleDomains?: number
  /** REST API replay keys destroyed (AGL-1448) — no TTL reaps these. */
  apiIdempotency?: number
  /** Local Stripe reverse-index rows destroyed (AGL-1448/AGL-1028). */
  stripeIndex?: number
  /** Slugs released — the current one AND every tombstone (AGL-1448). */
  slugs?: number
  /**
   * ORPHANED `hostIndex` rows collected (AGL-1448) — ones with no surviving
   * `hosts` document for the per-host loop to reach them through.
   */
  hostIndex?: number
  /**
   * `hostMemberships` projections collected (AGL-1448), including FORMER
   * members' rows that no membership list names.
   *
   * `null` means the sweep could not RUN — almost always the missing
   * `COLLECTION_GROUP` index on `hostMemberships.orgId`. Deliberately not
   * `0`: an erasure that could not reach a collection must not report the
   * same number as one that reached it and found nothing.
   */
  hostMemberships?: number | null
  /**
   * In-app notifications naming the workspace, taken from every inbox
   * (AGL-4336). `null` means the sweep could not run, as for
   * `hostMemberships`.
   */
  notifications?: number | null
  /**
   * Support threads destroyed, each with its `messages` subtree (AGL-1971) —
   * the highest-PII-density collection outside the org path.
   */
  supportTickets?: number
  /**
   * What became of the erased sites' dedicated sending domains.
   *
   * `deferred` is the number an operator reads: those provider slots and zone
   * records are still held, the debt is on each label claim, and
   * `/api/admin/reap-sending-domains` is what settles them. The erasure itself
   * is complete either way — a vendor outage may delay a slot's release and
   * may not delay a deletion somebody has a legal right to.
   */
  sendingDomains?: {
    released: number
    deferred: number
    /** Shared pool members refused. Always 0; a non-zero is a real alarm. */
    protected: number
  }
}

/**
 * What an in-flight erasure has destroyed so far — counts only.
 *
 * `members` is excluded: the inventory already reports it as `before.members`
 * on both audit rows, and a second copy under `after` would say the same
 * number twice.
 */
type EraseProgress = Omit<EraseOrgResult, 'ok' | 'skippedReason' | 'members'>

/**
 * A stable label for an error, carrying no free text (AGL-1455).
 *
 * The class name and the SDK's error code are enough to tell a Firestore
 * permission denial from a deadline exceeded from an out-of-memory kill. The
 * MESSAGE is deliberately not stored: a Firestore or Storage error quotes the
 * path — and sometimes the payload — it choked on, and this row lands in a
 * collection that must not become a second copy of what the erasure failed to
 * delete (AGL-1443). The full error still goes to `console.error`, which is
 * the log, not the record.
 */
function errorLabel(error: unknown): string {
  const source = (error ?? {}) as { name?: unknown; code?: unknown }
  const parts = [source.name, source.code].filter(
    (part) => typeof part === 'string' || typeof part === 'number',
  )
  return parts.length ? parts.join(':') : 'unknown'
}

/**
 * Record a failed erasure attempt where somebody will actually find it
 * (AGL-1455).
 *
 * Aborting when the export cannot be written is correct and stays — the bug
 * was that the abort was invisible. `skippedReason` reached exactly one
 * place, the cron endpoint's HTTP response body, and nobody reads a
 * scheduler's 200. Meanwhile `erasureRequestedAt` stays set, so the same org
 * is retried on the next run and fails the same way indefinitely, and the
 * customer who requested the erasure is told nothing.
 *
 * An `adminAudit` row is the cheapest durable form and the one the success
 * path already uses, so the two read as a pair: same `actorUid`, same
 * `target`, same `before` inventory, and `after` carrying what actually
 * happened. Staff can find every stuck erasure by filtering the audit log on
 * the action, which is exactly the search that was impossible before.
 *
 * `after.exportWritten`/`after.exportPath` used to be the fields that
 * mattered here: they named the complete dump of a still-existing workspace
 * that a post-export failure left in the bucket. AGL-1443 removed the write,
 * so that state is no longer reachable and the fields no longer exist. What
 * replaces them is `after.requestedAt` — WHICH erasure request is stuck,
 * which the object's name used to be the only record of.
 *
 * Ids, counts, a step name and a timestamp. Never customer data.
 *
 * Best-effort and never throws: this runs while an erasure is already
 * failing, and losing the original error to a bookkeeping write would be
 * worse than losing the row.
 */
async function recordErasureFailure(entry: {
  orgId: string
  step: EraseStep
  error: unknown
  /** Whoever asked for the erasure — the cron, or a named operator. */
  actorUid: string
  /** Millis of the `erasureRequestedAt` this attempt was fulfilling. */
  requestedAt: number
  before: { hosts: number; members: number }
  after: Record<string, unknown>
}): Promise<void> {
  await addAdminAudit(firebaseAdmin.app().firestore(), {
    actorUid: entry.actorUid,
    action: 'org.erase-failed',
    target: `orgs/${entry.orgId}`,
    before: entry.before,
    after: {
      failedStep: entry.step,
      error: errorLabel(entry.error),
      requestedAt: entry.requestedAt,
      ...entry.after,
    },
    at: FieldValue.serverTimestamp(),
  })
    .catch((auditError) => {
      console.error(
        `eraseOrg: could not record the failed attempt for ${entry.orgId}`,
        auditError,
      )
    })
}

/**
 * Permanently erase an organization once its 7-day hold has elapsed
 * (AGL-485/487). Runs from the automated cron and the manual staff path.
 *
 * **Both of those are literally this function (AGL-1481).** The manual path,
 * `tools/scripts/erase-tenant.mjs`, used to be a second implementation, and a
 * second implementation of a cascade delete is a divergence with a schedule:
 * within a week of `eraseOrgApiKeys`, the SSO/console-domain release and the
 * org-keyed index sweeps landing here, the script was missing all four and
 * reporting success without them — leaving a live API credential, live domain
 * reservations, `orgSlugs` tombstones and the `stripeCustomers` reverse index
 * behind an erasure a human had been told was complete. The script now calls
 * this, and `EraseOrgOptions` is where the two capabilities it had and this
 * did not (a plan, and a named actor) live instead.
 *
 * Order matters and every step is defensive:
 *   1. Re-read the org and re-verify erasureRequestedAt + hold — never
 *      delete on a stale/cancelled request.
 *   2. Nothing is written. This step used to persist a final JSON export of
 *      the org and host trees to `erasures/{orgId}/…` and abort if it could
 *      not — see the note below for why it is gone (AGL-1443).
 *   3. The plugins' erasers first (AGL-2978), while everything they may need
 *      to act through still exists — a REQUIRED one (the marketplace's, which
 *      erases the org's public publisher identity, AGL-1970) fails the step
 *      rather than recording its share as undone. Then revoke the org's API
 *      credentials (AGL-1444), its public routing — SSO domains and custom
 *      console domains (AGL-1448) — and sweep every plugin collection keyed
 *      by the org that its owner declared (a connected mailbox's OAuth grant,
 *      AGL-2974). All of them are top-level collections keyed by something
 *      other than a path under the org, so the org-tree delete cannot reach
 *      them; doing them before the content delete also closes the mid-erasure
 *      window, in which a credential, a domain or a public publisher page
 *      still resolves to a half-deleted workspace.
 *   4. Delete each host (eraseHost), org-level Storage, the Stripe customer
 *      AND its local reverse index, member back-references, then the org tree
 *      and every slug the org ever held — tombstones included (AGL-1448).
 *   5. Audit.
 *
 * Every ending is audited, not just the successful one (AGL-1455). A throw
 * from any step writes an `org.erase-failed` row before re-throwing, because
 * `erasureRequestedAt` stays set on a failure: without a record the org is
 * retried and fails identically on every subsequent run, forever, and nothing
 * anywhere says so.
 *
 * **The erasure writes no copy of the workspace (AGL-1443).** It used to
 * persist `erasures/{orgId}/{requestedMs}.json` — and "export" understated
 * it: `exportDocTree` recursed `listCollections()` with no bound and copied
 * `snapshot.data()` wholesale, so the object was a complete verbatim copy of
 * the org tree and every host tree, carrying `webhooks.secret` (a plaintext
 * HMAC key), `orders.paymentLinkUrl` (a live bearer URL that lets its holder
 * pay), `screens.protection.passwordHash` and `ssoDomains.token`. It landed
 * on a prefix this function's own storage sweep does not cover, in a bucket
 * with no lifecycle rule, so the most sensitive object the platform can
 * produce outlived the request that deleted everything else — indefinitely,
 * unread, and belonging to a customer who had been told their workspace was
 * gone. Four facts decided it, and none of them is about tidiness:
 *
 *   - **Nothing read it.** One producer, zero consumers in the repo; the
 *     owner's confirmation email never mentioned it.
 *   - **A governed full copy already exists.** Firestore backups run weekly
 *     with 14-week retention (AGL-871), so the dump added no recoverability —
 *     only a second, ungoverned place the data lived.
 *   - **The minimum that proves an erasure was already being written.** The
 *     `adminAudit` row below is ids and counts, in a collection with a
 *     retention policy. The one thing the object's NAME carried that the row
 *     did not — which request this run fulfilled — is now `after.requestedAt`.
 *   - **The DPA commits to "a limited period, after which deleted or
 *     de-identified"**, which indefinite retention of a full dump sits
 *     outside of.
 *
 * Two consequences are deliberate, not side effects. The export-write abort
 * is gone with the write: there is nothing left to fail before the first
 * delete, so an erasure can no longer be blocked by Storage. And the export
 * was the only unbounded work in this function — it built the whole workspace
 * in memory inside a 60-second cron, so the larger the workspace the likelier
 * its erasure silently never happened (AGL-1455 half 1). That defect is
 * removed by deletion rather than by a streaming exporter.
 */
export async function eraseOrg(
  orgId: string,
  options: EraseOrgOptions = {},
): Promise<EraseOrgResult> {
  const {
    dryRun = false,
    actorUid = 'cron:run-erasures',
    tearDownSendingDomain = null,
    withoutRequest = null,
  } = options
  const firestore = firebaseAdmin.app().firestore()
  const orgRef = firestore.collection('orgs').doc(orgId)
  const orgSnapshot = await orgRef.get()
  if (!orgSnapshot.exists) return { ok: false, skippedReason: 'not-found' }

  const requestedMs = orgSnapshot.get('erasureRequestedAt')?.toMillis?.() ?? null
  // The request and its hold, unless the caller carries its own proof
  // (AGL-2585). Both refusals are skipped together: a workspace with no
  // request has no stamp for a hold to run from, so keeping the second while
  // dropping the first would be a hold measured against `null`.
  if (!withoutRequest) {
    if (!requestedMs) return { ok: false, skippedReason: 'no-request' }
    if (Date.now() - requestedMs < ERASURE_HOLD_MS) {
      return { ok: false, skippedReason: 'hold-active' }
    }
  }

  const hosts = await firestore
    .collection('hosts')
    .where('orgId', '==', orgId)
    .get()
  const members = await orgRef.collection('members').get()
  const slug = orgSnapshot.get('slug') as string | undefined
  // AGL-1028: moved to `orgs/{orgId}/billing/stripe`; the helper falls back
  // to the org doc for orgs the backfill has not reached.
  const stripeCustomerId = (await readOrgBilling(orgId)).stripeCustomerId as
    | string
    | undefined

  // The inventory both audit rows report, taken before anything is touched.
  const before = { hosts: hosts.size, members: members.size }

  // No export. The write that used to stand here is gone (AGL-1443) — see
  // the note above this function. Nothing is persisted anywhere before the
  // deleting starts, and `requestedMs` now travels in the audit row rather
  // than in an object's name.

  // None of what follows was guarded (AGL-1455) — `eraseOrgApiKeys`,
  // `eraseOrgSsoDomains`, `eraseOrgIdempotencyKeys` and `recursiveDelete` all
  // throw. A throw here leaves a workspace half destroyed and still standing,
  // recorded nowhere. Each step now names itself, and the error is re-thrown
  // unchanged — this adds a record, it does not swallow the failure. What it
  // can no longer leave behind is the state that used to be the worst one: a
  // surviving workspace with its own complete dump already in the bucket.
  const progress: EraseProgress = {}
  let step: EraseStep = 'plugins'
  try {
    // The plugins' share first (AGL-2978), while the org, its roster and
    // every record swept below still exist: an eraser that revokes a grant at
    // its provider opens the stored grant to do it. Each eraser is isolated,
    // so a failing one is recorded as `null` and stops nothing; on a plan
    // each one counts and touches no provider.
    progress.plugins = await runPluginOrgErasers({ orgId, dryRun })

    step = 'credentials'
    // Credentials and routing BEFORE content (AGL-1444/AGL-1448). The org doc
    // survives until the recursiveDelete at the end, so a key presented — or a
    // sign-in routed, or a console domain resolved — mid-erasure would still
    // pass the org gate and reach a half-deleted workspace. Revoking first
    // closes that window as well as the permanent one.
    progress.apiKeys = await eraseOrgApiKeys(orgId, dryRun)
    progress.connectorCredentials = await eraseOrgConnectorCredentials(orgId, dryRun)
    // The plugins' top-level collections keyed by this org (AGL-3080) — a
    // connected mailbox's OAuth grant, a sequence email's tracking links.
    // Declared by the owning plugin and swept HERE, statically, not by its
    // eraser: an erasure cannot rely on a plugin being loaded, and a grant
    // that can still send as a person must not outlive the workspace it was
    // given to because an erasing process never loaded that plugin's bundle.
    progress.pluginCollections = await erasePluginOrgKeyedCollections(orgId, dryRun)
    progress.ssoDomains = await eraseOrgSsoDomains(orgId, dryRun)
    progress.consoleDomains = await releaseOrgConsoleDomains(orgId, dryRun)
    progress.apiIdempotency = await eraseOrgIdempotencyKeys(orgId, dryRun)


    // Support threads (AGL-1971). Its own step because it is the only sweep
    // here that walks a subtree per row, so it is the one most likely to be
    // where a large workspace's erasure runs out of time — and a failure that
    // cannot say WHICH step stopped it is the AGL-1455 defect again.
    step = 'support'
    progress.supportTickets = await eraseOrgSupportTickets(orgId, dryRun)

    /*
     * Hosts (Storage + routing + Firestore trees + the sending domain).
     *
     * Each site's dedicated domain is released here rather than by a sweep
     * that never existed: a workspace erasure used to leave one plan-capped
     * provider slot and three zone records per site standing forever, with
     * the DKIM key still live under a label a future site could claim.
     *
     * The driver is passed in and may be absent, and either way the erasure
     * finishes. What the vendors refuse is recorded as a debt on the label
     * claim, which survives the `recursiveDelete` of both the host and the
     * org, and the reaper settles it.
     */
    step = 'hosts'
    progress.hosts = 0
    progress.sendingDomains = { released: 0, deferred: 0, protected: 0 }
    for (const host of hosts.docs) {
      if (!dryRun) {
        // The whole organization goes, declaration and all, so no site is
        // left to read the refusals a grouped site holds.
        const erased = await eraseHost(host.id, {
          tearDownSendingDomain,
          allowInConsentGroup: true,
        })
        if (erased.sendingDomain === 'released') {
          progress.sendingDomains.released += 1
        }
        if (erased.sendingDomain === 'deferred') {
          progress.sendingDomains.deferred += 1
        }
        if (erased.sendingDomain === 'protected') {
          progress.sendingDomains.protected += 1
        }
      }
      progress.hosts += 1
    }

    // The backstop for what the loop above cannot enumerate (AGL-1448): a
    // `hostIndex` row whose `hosts` document is already gone. AFTER the loop
    // deliberately — the loop's own fail-soft delete is one of the things
    // that creates them, so sweeping first would leave this run's orphans
    // behind for a retry that can no longer see them.
    progress.hostIndex = await eraseOrgHostIndex(orgId, dryRun)

    // Org-level Storage (media/dataset assets outside the host prefix).
    step = 'org-storage'
    if (!dryRun) {
      try {
        await storageBucket().deleteFiles({ prefix: `orgs/${orgId}/` })
      } catch (error) {
        console.error(`eraseOrg: org storage cleanup failed for ${orgId}`, error)
      }
      // The org library's copies at the delivery provider (AGL-2824); each
      // site's went with its `eraseHost` above.
      await eraseMediaDeliveryScope({ collection: 'orgs', scopeId: orgId })
    }

    // Stripe: the customer at the processor, AND the local reverse index that
    // correlates that identity back to this workspace (AGL-1448). Deleting
    // only the first left exactly the record AGL-1028 denied to every client.
    step = 'stripe'
    // `readOrgBilling` hands back the customer for THIS deployment's Stripe
    // mode (AGL-2486), which is the only one `deleteStripeCustomer` could act
    // on anyway — it spends `STRIPE_SECRET_KEY`, and a live key cannot delete a
    // test customer. Known residue, deliberately not chased here: an org that
    // was also exercised in TEST mode leaves its test customer standing at
    // Stripe after a live erasure. That is synthetic data created by us, not
    // subject data supplied by the workspace, and reaching it would mean
    // erasure spending a second API key in a mode this deployment is not in.
    if (!dryRun) await deleteStripeCustomer(stripeCustomerId)
    progress.stripeIndex = await eraseOrgStripeIndex(orgId, dryRun)

    // Members' reverse index into this org.
    step = 'members'
    if (!dryRun) {
      for (const member of members.docs) {
        await firestore
          .collection('users')
          .doc(member.id)
          .collection('orgs')
          .doc(orgId)
          .delete()
          .catch(() => undefined)
      }
    }

    // The backstop for the members loop (AGL-1448): a `hostMemberships`
    // projection belonging to somebody who has LEFT the org, whom
    // `deleteHostProjectionForAllMembers` cannot enumerate because the
    // membership it would start from is already gone. Collection-group —
    // see the note on the function, and the index it owes.
    progress.hostMemberships = await eraseOrgHostMemberships(orgId, dryRun)
    // The workspace's own notices in every inbox (AGL-4336). Each site's
    // went with its `eraseHost` above; these name only the workspace.
    progress.notifications = await eraseOrgNotifications(orgId, dryRun)

    // The org subtree, then every slug reservation it has ever held — the
    // current one and each rename tombstone (AGL-1448), with the matching
    // `{slug}.aglyn.com` detached (AGL-1136).
    step = 'org-tree'
    if (!dryRun) await firestore.recursiveDelete(orgRef)
    step = 'slugs'
    progress.slugs = await eraseOrgSlugs(orgId, slug, dryRun)
  } catch (error) {
    console.error(`eraseOrg: ${step} failed for ${orgId}`, error)
    await recordErasureFailure({
      orgId,
      step,
      error,
      actorUid,
      requestedAt: requestedMs,
      before,
      // How far it got, so the next reader knows what is already destroyed.
      after: { ...progress },
    })
    throw error
  }

  // A plan (AGL-1481). Every sweep above ran its query and skipped its write,
  // so these are the counts the real run would report — reached through the
  // same code, which is the whole point of the operator script calling this
  // function instead of listing the sweeps a second time. No audit row: an
  // erasure that did not happen is not a record of one.
  if (dryRun) {
    return {
      ok: false,
      skippedReason: 'dry-run',
      ...progress,
      hosts: hosts.size,
      members: members.size,
    }
  }

  // The proof of erasure, and now the only record of it: actor, action,
  // target, the request it fulfilled, the inventory found and what each sweep
  // destroyed. Ids and counts — never the content (AGL-1443).
  await addAdminAudit(firestore, {
    actorUid,
    action: 'org.erased',
    target: `orgs/${orgId}`,
    before,
    after: {
      requestedAt: requestedMs,
      // What stood in for a request, when nothing did (AGL-2585). Absent on
      // every ordinary erasure, so its presence is the whole flag.
      ...(withoutRequest ? { withoutRequest: withoutRequest.reason } : {}),
      ...progress,
    },
    at: FieldValue.serverTimestamp(),
  })
    .catch(() => undefined)

  return { ok: true, ...progress, hosts: hosts.size, members: members.size }
}

/**
 * Strip an erased person from the support threads they wrote in, WITHOUT
 * destroying the threads (AGL-1971).
 *
 * The asymmetry with `eraseOrgSupportTickets` is the whole point and is worth
 * stating rather than assuming. A ticket belongs to an ORG, not to the person
 * who happened to open it: it is the workspace's support history, other people
 * on the roster can read it, and it is evidence in a dispute the workspace may
 * still be having with us. Erasing one member must not delete it — and cannot,
 * honestly: for that thread Aglyn is the processor and the ORG is the
 * controller, so deleting it on a member's instruction is acting without the
 * controller's instruction, which `docs/PRIVACY_REQUESTS.md` §6 refuses in the
 * mirror-image case. `eraseUser` also already refuses to cascade into
 * `eraseOrg` for exactly this reason.
 *
 * So the narrow correct action is redaction: `authorId` and `authorEmail` go
 * to `null` and `authorErased: true` marks why, on that person's messages
 * only. What remains is the message BODY, deliberately — it is the workspace's
 * record of a conversation with us, and it is the workspace's to delete. An
 * erasure of the ORG destroys it, which is the path that reaches it.
 *
 * **A collection-group query, not a walk over their current memberships.** The
 * membership walk is the tempting version and it is wrong in a specific way:
 * `eraseUser` only knows the orgs the person belongs to NOW, so every ticket
 * they wrote in a workspace they have since left would keep their email — the
 * residual is invisible and grows with tenure. `messages` is used as a
 * subcollection name by `supportTickets` and by nothing else in the repo, so
 * the group is exactly the right set. It needs the COLLECTION_GROUP index
 * override on `messages.authorId` in `cloud/firebase-firestore.indexes.json`,
 * added with this change.
 *
 * Returns the number of messages redacted, or **`null` when the query could
 * not run** — a missing index in an environment where it was never deployed.
 * `null` is not zero and the caller must not flatten it: it means this erasure
 * did not reach the support messages at all, and an erasure that quietly
 * reports success for a step it skipped is the failure this whole file is
 * organised against. It is reported in the result and in the audit row rather
 * than thrown, because the account deletion itself must still complete.
 */
async function redactUserSupportMessages(uid: string): Promise<number | null> {
  if (!uid) return 0
  const firestore = firebaseAdmin.app().firestore()
  let rows: FirebaseFirestore.QuerySnapshot
  try {
    rows = await firestore
      .collectionGroup('messages')
      .where('authorId', '==', uid)
      .get()
  } catch (error) {
    console.error(
      `eraseUser: support message redaction could not run for ${uid}`,
      error,
    )
    return null
  }
  for (let index = 0; index < rows.docs.length; index += 400) {
    const batch = firestore.batch()
    for (const doc of rows.docs.slice(index, index + 400)) {
      batch.set(
        doc.ref,
        { authorId: null, authorEmail: null, authorErased: true },
        { merge: true },
      )
    }
    await batch.commit()
  }
  return rows.size
}

/** An org that stops a person's account from being erased. */
export interface UserErasureBlocker {
  orgId: string
  orgName: string
  /** Whether the org still bills — the reason a human must intervene. */
  hasLiveSubscription: boolean
  /** Other people who would be stranded if this org lost its owner. */
  otherMembers: number
}

export interface UserErasureCandidateOrg {
  orgId: string
  orgName: string
  ownerUid: string | null
  hasLiveSubscription: boolean
  memberCount: number
}

/**
 * Which orgs block erasing `uid` (AGL-1140).
 *
 * Pure so the policy can be tested without Firestore, because the policy is
 * the part worth arguing about — the deletion itself is mechanical.
 *
 * **Owning an org blocks erasure, always.** Not only when it bills, and not
 * only when other members would be stranded. The alternative — cascading
 * into `eraseOrg` — deletes a workspace, its sites and its data as a side
 * effect of someone closing a personal account, and no consent given to the
 * second act was given to the first. Blocking is recoverable; a cascade is
 * not.
 *
 * A live subscription and stranded members are reported rather than gating,
 * so the message can say WHY this org needs attention instead of a bare
 * refusal — "transfer ownership" is useless advice if you do not know which
 * of eleven workspaces is the problem.
 */
export function userErasureBlockers(
  uid: string,
  orgs: readonly UserErasureCandidateOrg[],
): UserErasureBlocker[] {
  return orgs
    .filter((org) => org.ownerUid === uid)
    .map((org) => ({
      orgId: org.orgId,
      orgName: org.orgName,
      hasLiveSubscription: org.hasLiveSubscription,
      // The owner themselves is a member; anyone beyond that is stranded.
      otherMembers: Math.max(0, org.memberCount - 1),
    }))
}

/**
 * An address this account holds that a SECOND account also holds, which stops
 * the erasure until a human decides what it is.
 *
 * ⛔ Carries no address and no other uid. The whole question is about a second
 * customer, and a refusal that names them — or hands back an address in the
 * clear, which `emailDeliveries` is hashed precisely to avoid keeping —
 * discloses the person the refusal exists to protect. The staff account page
 * already lists this account's own addresses and marks the shared ones, so
 * the operator has the specifics without this record carrying them.
 */
export interface SharedAddressBlocker {
  /** `sha256(address)` — matches the delivery log's own key. Not readable. */
  key: string
  /** Where this account got it: `primary`, `provider`, `stored`. */
  sources: AccountAddressSource[]
}

/**
 * Which of an account's addresses a second account is also known to hold.
 *
 * Pure, and separate from the sweep, for the same reason `userErasureBlockers`
 * is: the policy is the arguable part. The mechanical part is deleting rows.
 *
 * ⚠️ `shared` is evidence in ONE direction. True proves a second holder;
 * false only means none was found, because no lookup exists for an account
 * holding an address through a federated provider. So this finds every case
 * we can SEE and cannot promise there is no other — which is exactly why the
 * sweep still tombstones every address it erases.
 */
export function sharedAddressBlockers(
  set: Pick<AccountAddressSet, 'addresses'>,
): SharedAddressBlocker[] {
  return set.addresses
    .filter((entry) => entry.shared === true)
    .map((entry) => ({ key: entry.key, sources: [...entry.sources] }))
}

export interface EraseUserResult {
  ok: boolean
  /** Set when the account was NOT erased. */
  skippedReason?: 'not-found' | 'owns-orgs' | 'shared-address'
  /** Orgs that must be handed over or deleted first. */
  blockers?: UserErasureBlocker[]
  /**
   * Addresses a second account also holds. Set with
   * `skippedReason: 'shared-address'`, and NOTHING was erased.
   */
  sharedAddresses?: SharedAddressBlocker[]
  /** What was actually removed, for the audit row and the caller's message. */
  deleted?: {
    subcollections: string[]
    authRecord: boolean
    photo: boolean
    /** `profiles/{uid}` — the world-readable public identity (AGL-1970). */
    profile: boolean
    /**
     * Support messages stripped of `authorId`/`authorEmail` (AGL-1971). The
     * threads themselves belong to the org and survive. **`null` means the
     * redaction could not run** — not that there was nothing to redact.
     */
    supportMessagesRedacted: number | null
    /**
     * What each plugin's eraser removed (AGL-2939), keyed by plugin id — the
     * data a plugin keeps about the person where neither the recursive
     * delete of the user document nor an org's cascade reaches, such as
     * documents under each org keyed by the uid. **`null` means that
     * plugin's eraser failed** and its data may remain; it is not zero.
     */
    plugins: Record<string, PluginUserErasureReport | null>
    /**
     * Messages removed from `emailDeliveries/{sha256(address)}/messages` —
     * the per-recipient delivery log. Zero for an account with no address on
     * file, or one we never mailed.
     *
     * Across EVERY address the account held, not just the current primary.
     */
    emailDeliveries: number
    /**
     * `emailIdentityIndex/{address}` rows released — the address-keyed
     * uniqueness claims, which no `recursiveDelete` of the user can reach.
     */
    emailIdentityIndex: number
    /**
     * How wide the address sweep actually was.
     *
     * ⚠️ `incomplete` is the field a compliance answer turns on: true means a
     * source could not be read and an address the account held may have been
     * missed, so this was not a complete erasure and must not be reported as
     * one. Counts only — never the addresses, which is the data being erased.
     */
    addressSweep: {
      /** Addresses found across the Auth record, its providers and the store. */
      resolved: number
      /** Addresses the delivery sweep actually visited. */
      erased: number
      /**
       * Addresses left INTACT because a second account also holds them.
       *
       * Always 0 on a successful erasure: a contested address refuses the
       * whole run before anything is destroyed. It is reported so the audit
       * row states that rather than leaving a reader to infer it.
       */
      contested: number
      incomplete: boolean
    }
  }
}

/**
 * Permanently erase a person's account (AGL-1140).
 *
 * Nothing did this before: `eraseHost`, `eraseSubtree` and `eraseOrg` existed
 * and no path anywhere deleted a `users/{uid}`. That was survivable while the
 * doc held a name and a phone; AGL-1133 added a postal address, and "we have
 * no mechanism to delete it" is a bad answer to an erasure request.
 *
 * `eraseOrg` is deliberately NOT the model here. An org is a workspace with
 * one owner; a person belongs to many orgs, so erasing them must not take
 * anything with it that outlives them.
 *
 * Order matters:
 *   1. Refuse if they own an org — see `userErasureBlockers`.
 *   1b. Refuse if a second account holds one of their addresses — see
 *      `sharedAddressBlockers`. Both refusals come before any delete, so a
 *      blocked erasure leaves the account exactly as it was.
 *   2. Remove their membership from every org they belong to, so no roster
 *      keeps their email and no host projection keeps granting them access.
 *      This runs BEFORE the profile delete: a half-erased account that still
 *      appears on a roster is worse than one not yet started.
 *   3. Delete the `users/{uid}` subtree, the avatar, the world-readable
 *      `profiles/{uid}` public identity (AGL-1970), redact their name and
 *      email off every support message they wrote (AGL-1971), then the auth
 *      record last — once that is gone there is no uid to retry with.
 */
export async function eraseUser(uid: string): Promise<EraseUserResult> {
  const firestore = firebaseAdmin.app().firestore()
  const userRef = firestore.collection('users').doc(uid)
  const snapshot = await userRef.get()
  const membership = await userRef.collection('orgs').get()
  // An absent profile doc is not an absent account — the doc is only born on
  // first save (AGL-1127), so the auth record and the org memberships can
  // outlive it. Treat "nothing anywhere" as not-found, not "no doc".
  if (!snapshot.exists && membership.empty) {
    const record = await findUserByUidAcrossPools(uid).catch(() => null)
    if (!record) return { ok: false, skippedReason: 'not-found' }
  }

  const candidates: UserErasureCandidateOrg[] = []
  for (const row of membership.docs) {
    const orgRef = firestore.collection('orgs').doc(row.id)
    const [org, members] = await Promise.all([
      orgRef.get(),
      orgRef.collection('members').count().get(),
    ])
    if (!org.exists) continue
    candidates.push({
      orgId: row.id,
      orgName: String(org.get('name') ?? row.id),
      ownerUid: (org.get('ownerUid') as string | undefined) ?? null,
      hasLiveSubscription: isBillingSubscription(org.data() as never),
      memberCount: Number(members.data().count ?? 0),
    })
  }
  const blockers = userErasureBlockers(uid, candidates)
  if (blockers.length) {
    return { ok: false, skippedReason: 'owns-orgs', blockers }
  }

  // Inventory BEFORE anything is deleted. Taken after the membership sweep
  // below, this under-reported: `removeOrgMember` empties `users/{uid}/orgs`,
  // and Firestore does not list a collection with no documents in it — so a
  // live run erased three subcollections and the audit record named two.
  // An erasure audit trail that understates what it destroyed is the one
  // record that has to be right. Measured 2026-08-01 (AGL-1140).
  const subcollections = (await userRef.listCollections()).map((c) => c.id)

  /*
   * EVERY ADDRESS, RESOLVED BEFORE ANY OF THEM IS DESTROYED.
   *
   * Two of the three sources are erased by this function itself:
   * `users/{uid}/emails` goes with the `recursiveDelete` below, and the Auth
   * record — the only place the primary lives — goes at the very end. Reading
   * them afterwards is reading nothing, and an erasure that resolves an empty
   * address set sweeps nothing while reporting success. That is the exact
   * shape of a spec passing because its fixture never reached the code, and
   * here it would be a live erasure reporting a completeness it does not have.
   *
   * `detectShared` because the SHARED case changes what the caller is told,
   * not what is destroyed — see `eraseEmailDeliveriesForAddresses`.
   */
  const pooledForAddresses = await findUserByUidAcrossPools(uid).catch(() => null)
  const addressSet: AccountAddressSet = await resolveAccountAddresses({
    uid,
    record: pooledForAddresses?.record ?? null,
    detectShared: true,
    firestore,
  }).catch(() => ({
    uid,
    primary: null,
    addresses: [],
    incomplete: true,
  }))

  /*
   * A SECOND ACCOUNT HOLDS ONE OF THESE ADDRESSES — REFUSE, HERE.
   *
   * The delivery log is filed under the address, so an address two accounts
   * hold has one set of rows answering "what did you send me" for two account
   * records. Whether that is one human with two accounts (the ordinary live
   * shape — a federated provider address that is another account's primary)
   * or a genuinely shared role mailbox like `billing@` decides whether
   * erasing those rows honours a request or destroys a stranger's history,
   * and NOTHING readable here distinguishes them. The data records that two
   * accounts name one address; it records nothing about the humans.
   *
   * Both automatic answers are unacceptable, and they fail differently:
   * erasing the second party's mail cannot be undone, while leaving it and
   * reporting the erasure complete is the gap this whole area was opened to
   * close. So neither is chosen — the erasure stops and says why.
   *
   * BEFORE the membership sweep, deliberately. A refusal raised after the
   * account is half-deleted is not a refusal, and the uid is the only handle
   * a human has to act on this: erase the auth record and there is no longer
   * anything to look at, no way to see which address was contested, and no
   * way to run the erasure once the question is settled. Refusing while the
   * account is whole is the only version of this that stays reversible.
   *
   * The remedy is ordinary staff work, not a special path: decide whether the
   * accounts are one person, detach the address from this one or merge them,
   * then run the erasure again. `/admin/users/[uid]` already lists this
   * account's addresses and marks the shared ones.
   */
  const contested = sharedAddressBlockers(addressSet)
  if (contested.length) {
    return {
      ok: false,
      skippedReason: 'shared-address',
      sharedAddresses: contested,
    }
  }

  // Memberships first — a roster row carries their email and a host
  // projection carries their access, and both outlive the profile doc.
  for (const candidate of candidates) {
    await removeOrgMember(candidate.orgId, uid).catch((error) => {
      console.error(`eraseUser: membership cleanup failed for ${candidate.orgId}`, error)
    })
  }

  // The apps they connected (AGL-4225). With the memberships gone every one
  // is already dead — each call checks the person still belongs — but a
  // connection carries their address and every row names their uid, in
  // top-level collections no recursive delete on this path reaches.
  for (const name of CONNECTOR_ORG_KEYED_COLLECTIONS) {
    await deleteDocsByOrgId(name, uid, false, 'uid').catch((error) => {
      console.error(`eraseUser: connector cleanup failed for ${name}`, error)
    })
  }

  // What the plugins keep about the person (AGL-2939). A document under an
  // org keyed by the uid is the shape no recursive delete on this path can
  // see — the same shape as the delivery log below. Each plugin's eraser
  // gets every workspace the person was in, because the memberships above
  // are already gone; one that fails is recorded as `null` and the erasure
  // goes on.
  const plugins = await runPluginUserErasers({
    uid,
    orgIds: candidates.map((candidate) => candidate.orgId),
  })

  // The avatar outlives the doc otherwise.
  let photo = false
  try {
    await storageBucket().deleteFiles({ prefix: `users/${uid}/` })
    photo = true
  } catch (error) {
    console.error(`eraseUser: storage cleanup failed for ${uid}`, error)
  }

  await firestore.recursiveDelete(userRef)

  // `profiles/{uid}` — the person's PUBLIC identity (AGL-1970).
  //
  // A separate top-level collection keyed by the uid AS THE DOCUMENT ID, so
  // `recursiveDelete(users/{uid})` above never reaches it and no reader
  // scanning this function for a sweep list is prompted to notice it. It is
  // `allow read: if true` in the rules and carries `handle`, `displayName`,
  // and `stripeAccountId`/`stripeChargesEnabled` — a Stripe Connect payout
  // destination written server-side after KYC. An erased person therefore
  // stayed publicly listed with a live payment-account identifier attached,
  // which Privacy Policy §5 ("a genuine recursive delete… we keep no copy of
  // the erased content") says in terms does not happen.
  //
  // No tombstone, unlike the org's publisher profile: the only reader of the
  // display name is the support forum's author rendering, and a forum post
  // losing its author name is the intended outcome of erasing its author.
  //
  // `recursiveDelete` rather than `delete` — nothing writes a subcollection
  // under a profile today, and a document delete would silently orphan the
  // first thing that does.
  let profile = false
  try {
    const profileRef = firestore.collection('profiles').doc(uid)
    profile = (await profileRef.get()).exists
    await firestore.recursiveDelete(profileRef)
  } catch (error) {
    console.error(`eraseUser: public profile delete failed for ${uid}`, error)
  }

  // Their name and email off every support message they wrote, in any
  // workspace, past or present (AGL-1971). The threads are the orgs' and
  // survive — see `redactUserSupportMessages`.
  const supportMessagesRedacted = await redactUserSupportMessages(uid)

  // Auth record LAST: once it is gone there is no uid to retry with, and
  // `authForPool` is required because a project-level delete cannot see an
  // SSO account at all (AGL-1122).
  //
  // The lookup is hoisted above the delete because the DELIVERY LOG is filed
  // under the ADDRESS, not the uid, and the auth record is the last place the
  // address exists. Erase it while there is still something to erase it by.
  let authRecord = false
  let emailDeliveries = 0
  /** Addresses actually swept — not the same as the ones we hold, on failure. */
  let erasedAddressCount = 0
  /** Addresses left intact because a second account also holds them. */
  let contestedAddressCount = 0
  /** Identity-index rows released, one per address that had one. */
  let emailIdentityIndex = 0
  try {
    const record = await findUserByUidAcrossPools(uid)
    if (record) {
      /*
       * `emailDeliveries/{sha256(address)}/messages` — every subject we ever
       * sent this person, with the times they opened and clicked. Personal
       * data by any reading of it, and reachable from neither
       * `recursiveDelete(users/{uid})` nor `profiles/{uid}` because it is
       * keyed by address in a third top-level collection. The same shape as
       * the `profiles/{uid}` omission this function already documents above:
       * a store nothing in the sweep list would prompt a reader to notice.
       *
       * EVERY ADDRESS, not the current primary. Passing one address left a
       * prior or provider-supplied address holding its full history —
       * recipient, subjects, open and click times — after the request had
       * been honoured and reported complete.
       *
       * Best-effort, like every other step here — a log that survives must
       * not stop the auth record from going.
       */
      const sweep = await eraseEmailDeliveriesForAddresses(
        addressSet.addresses,
        firestore,
      ).catch(() => null)
      emailDeliveries = sweep?.removed ?? 0
      erasedAddressCount = sweep?.addresses.length ?? 0
      contestedAddressCount = sweep?.contestedAddresses.length ?? 0

      /*
       * `emailIdentityIndex/{address}` — the SAME omission one collection
       * over.
       *
       * A top-level collection keyed by the address IN THE CLEAR, holding
       * `{uid, address, claimedAt}`. `recursiveDelete(users/{uid})` cannot
       * see it for exactly the reason it cannot see the delivery log, so an
       * erased account left a readable address still pointing at its uid.
       *
       * Released rather than tombstoned, unlike the delivery log: this is a
       * uniqueness claim, and `removeAccountEmail` already argues that
       * holding one after the address is gone burns the address for whoever
       * might legitimately want it next.
       *
       * ⛔ Only rows this uid actually owns. The index is the guard against
       * two accounts holding one address, and deleting another account's
       * claim would hand their sign-in identifier to the next taker.
       */
      for (const entry of addressSet.addresses) {
        try {
          const ref = firestore
            .collection(EMAIL_IDENTITY_INDEX_COLLECTION)
            .doc(entry.address)
          const indexed = await ref.get()
          if (indexed.exists && indexed.get('uid') === uid) {
            await ref.delete()
            emailIdentityIndex += 1
          }
        } catch (error) {
          console.error(`eraseUser: identity index release failed for ${uid}`, error)
        }
      }
      await authForPool(record.tenantId).deleteUser(uid)
      authRecord = true
    }
  } catch (error) {
    console.error(`eraseUser: auth record delete failed for ${uid}`, error)
  }

  /*
   * WHAT THE ADDRESS SWEEP ACTUALLY COVERED.
   *
   * Counts, never the addresses themselves: this collection is readable by
   * any staff role and `maskEmailAddress` exists because an audit row holding
   * a readable address made `adminAudit` the leakier of the two stores for
   * the same data. An erasure record listing the addresses it destroyed would
   * be the sharpest version of that — it would preserve, in the clear, the
   * exact set the request existed to remove.
   *
   * `addressesIncomplete` is the one that matters to a reader. It says a
   * source could not be read, so the sweep may have missed an address the
   * account held — the difference between "erased everywhere" and "erased
   * everywhere we could see", which is the difference a regulator asks about.
   */
  const addressSweep = {
    resolved: addressSet.addresses.length,
    erased: erasedAddressCount,
    contested: contestedAddressCount,
    incomplete: addressSet.incomplete,
  }

  await addAdminAudit(firestore, {
    actorUid: 'system:erase-user',
    action: 'user.erased',
    target: `users/${uid}`,
    before: { orgs: candidates.length },
    after: {
      subcollections,
      authRecord,
      photo,
      profile,
      supportMessagesRedacted,
      plugins,
      emailDeliveries,
      emailIdentityIndex,
      addressSweep,
    },
    at: FieldValue.serverTimestamp(),
  })
    .catch(() => undefined)

  return {
    ok: true,
    deleted: {
      subcollections,
      authRecord,
      photo,
      profile,
      supportMessagesRedacted,
      plugins,
      emailDeliveries,
      emailIdentityIndex,
      addressSweep,
    },
  }
}
