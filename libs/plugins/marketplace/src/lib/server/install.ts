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

// The leaf module, not the server barrel: the list keys every artifact
// create stamps (AGL-3321), which the install specs' closed-world barrel
// mocks have no reason to stage.
import { holdsStampedSiteKey } from '@aglyn/aglyn/app-utils/host-permissions'
import { MARKETPLACE_SITE_ROLE_PRESET, marketplaceSitePermissionRefusal } from '../model/marketplace-site-permissions'
import { artifactCreateListKeys } from '@aglyn/aglyn/app-utils/artifact-list-keys'
import { contentEditStamp } from '@aglyn/aglyn/app-utils/content-write-stamp'
import {
  checkQuota,
  createResourceUid,
  decodeStoredNodes,
  encodeStoredNodes,
} from '@aglyn/aglyn/server'
import { firebaseAdmin, getOrgForHost } from '@aglyn/tenant-data-admin'
import { type PluginApiHandler } from '@aglyn/aglyn/server'
import { resolveOrgPermissions } from '@aglyn/tenant-runtime/org-permissions'
import { isPrivateListing } from '../model/marketplace'
import { readPublishedProps } from '../model/marketplace-props'
import { ownsListingHere } from './own-listing'
import { hasDivergedFromBase, recordInstallProvenance } from './provenance'
import { requirePurchase } from './purchase-entitlement'
import { recordVersionMove } from './version-stats'
import { isPublisherSecurityLocked } from './sale-risk'

/**
 * Installs (or updates) a marketplace listing into a host (AGL-44/46).
 * Server-side because version snapshots are not client-readable — paid
 * content would otherwise be free to anyone who read the subcollection.
 * Access: the listing is free, the caller bought it (webhook-written
 * purchase record), or the caller published it. Installing copies the
 * latest version into `hosts/{hostId}/components` with `marketplace` source
 * metadata; re-installing updates the same component doc in place.
 */
export const installHandler: PluginApiHandler = async (req, res) => {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' })
  }
  const listingId = String(req.body?.listingId ?? '')
  const hostId = String(req.body?.hostId ?? '')
  if (!listingId || !hostId) {
    return res.status(400).json({ error: 'Missing listingId or hostId' })
  }
  const authorization = String(req.headers.authorization ?? '')
  const idToken = authorization.startsWith('Bearer ')
    ? authorization.slice('Bearer '.length)
    : undefined
  if (!idToken) return res.status(401).json({ error: 'Unauthenticated' })

  try {
    const decoded = await firebaseAdmin.app().auth().verifyIdToken(idToken)
    // Org-role permission gate (AGL-238).
    const membership = await resolveOrgPermissions(decoded.uid, { hostId })
    if (!membership.permissions.installPlugins) {
      return res.status(403).json({
        error: 'Your organization role does not allow installing from the marketplace',
      })
    }
    const firestore = firebaseAdmin.app().firestore()

    const hostRef = firestore.collection('hosts').doc(hostId)
    const hostSnapshot = await hostRef.get()
    if (!hostSnapshot.exists) {
      return res.status(404).json({ error: 'Unknown site' })
    }
    // "Install marketplace items into a site" (AGL-4047): the site's stamp, else
    // the preset of the member's site role, the Admin and Editor this asked for.
    if (!holdsStampedSiteKey(hostSnapshot, decoded.uid, 'marketplace.siteInstall', MARKETPLACE_SITE_ROLE_PRESET)) {
      return res.status(403).json({ error: marketplaceSitePermissionRefusal('marketplace.siteInstall') })
    }

    // The SAME gate the console's own create path applies to this exact
    // document (AGL-2072). `/api/hosts/resources` creates
    // `hosts/{hostId}/components` and refuses past the plan's allowance,
    // because a reusable component renders on the LIVE SITE and the gate has
    // to be server-enforced rather than merely hidden in the console
    // (AGL-473). This route writes a byte-for-byte equivalent doc into the
    // same collection, so it asks the same question: before AGL-2072 it asked
    // nothing, and a free org got the working feature its own console would
    // have refused.
    //
    // The question is a COUNT since AGL-3615: `componentsPerHost`, Free 1 and
    // every paid plan unlimited, no longer the `reusableComponents` flag. A
    // re-install lands on the copy the site already holds, so it creates
    // nothing and is not counted; only a first install of the listing is.
    //
    // Ahead of `requirePurchase`, deliberately, and matching
    // `install-dataset-schema.ts:89`: refusing on plan AFTER taking someone's
    // money for the listing would be the worse order. The whole org doc is
    // read (`getOrgDoc` projects nothing), so `resolveEffectivePlan` sees the
    // subscription status and a LAPSED org is counted exactly as a free one
    // is — the gate is re-asked per install, never inherited from whatever
    // plan was in force when an earlier copy was installed.
    const org = (await getOrgForHost(hostId))?.org
    const componentsRef = hostRef.collection('components')
    const existing = await componentsRef
      .where('marketplace.listingId', '==', listingId)
      .limit(1)
      .get()
    if (existing.empty) {
      // LIVE components only, as `/api/hosts/resources` counts them: a
      // deletion stamps `deletedAt` and keeps the document. Nothing is read
      // on a plan whose allowance is unlimited.
      const limit = checkQuota(org as any, 'componentsPerHost', 0).limit
      const used = Number.isFinite(limit)
        ? (await componentsRef.select('deletedAt').get()).docs.filter(
            (entry) => entry.get('deletedAt') == null,
          ).length
        : 0
      const quota = checkQuota(org as any, 'componentsPerHost', used)
      if (!quota.allowed) {
        return res.status(403).json({
          error:
            `Your plan includes ${quota.limit} reusable component${quota.limit === 1 ? '' : 's'} — ` +
            'upgrade in Billing for more',
        })
      }
    }

    const listingRef = firestore
      .collection('marketplaceListings')
      .doc(listingId)
    const listingSnapshot = await listingRef.get()
    const listing = listingSnapshot.data() as any
    if (
      !listing ||
      listing.deletedAt ||
      // Staff takedown blocks new installs on EVERY artifact type
      // (AGL-2290). AGL-948 extended takedown past plugins in the browse
      // predicate and in `resolveMarketplacePluginVersion`, but the gate that
      // decides whether content is HANDED OVER was only ever added to
      // `install-plugin.ts`. So a component, theme, template, layout, email
      // template or dataset schema that staff had taken down stayed
      // installable by anyone holding its listing id — which makes takedown a
      // suggestion for six of the seven artifact types.
      //
      // No owner exemption, matching `install-plugin.ts`: a takedown is a
      // moderation decision about the artifact, not about who is asking.
      listing.hiddenAt ||
      // A publisher under a SECURITY lock hands nothing over (AGL-3365).
      (await isPublisherSecurityLocked(firestore, listing.profileId))
    ) {
      return res.status(404).json({ error: 'Unknown listing' })
    }

    const priceUsd = Number(listing.priceUsd ?? 0)
    // The publisher's members install its own listing free, on its OWN sites
    // only (AGL-2484, AGL-4047): a member installing it into another
    // workspace is a buyer there. `membership.orgId` is the workspace the
    // install lands in, resolved from the site by the gate above.
    const ownsListing = await ownsListingHere(firestore, {
      uid: decoded.uid,
      publisherOrgId: listing.profileId,
      targetOrgId: membership.orgId,
    })
    // Private listings install ONLY for the owning org (AGL-2290).
    //
    // `install-plugin.ts` has carried this since AGL-968; the other six never
    // did, so a private component, theme, template, layout, email template or
    // dataset schema was installable by anyone who knew its listing id. Browse
    // hides them and the detail page 404s, but neither is a control — the
    // route is.
    if (isPrivateListing(listing) && !ownsListing) {
      return res.status(404).json({ error: 'Unknown listing' })
    }
    // A FULLY refunded purchase no longer entitles (AGL-1546). The gate this
    // route once inlined is now shared (AGL-1699): it was the only one of
    // eight paid-content paths that had learned the refund rule.
    const unpaid = await requirePurchase({
      firestore,
      buyerUid: decoded.uid,
      // THE ORG THE LICENCE HAS TO COVER (AGL-2331). `membership.orgId` is
      // resolved server-side from the caller's own membership by the
      // permission gate above — never a request-body field — so this is the
      // workspace the install actually lands in, and the only one a purchase
      // can entitle here.
      buyerOrgId: membership.orgId ?? '',
      listingId,
      priceUsd,
      ownsListing,
    })
    if (unpaid) return res.status(402).json(unpaid)

    const versionSnapshot = await listingRef
      .collection('versions')
      .doc(String(listing.latestVersion))
      .get()
    const version = versionSnapshot.data() as any
    if (!version?.nodes || !version?.rootId) {
      return res.status(500).json({ error: 'Listing version missing' })
    }

    // The properties the tree binds to (AGL-2933), held to the sanitizer again
    // on the way in. `undefined` for a version published before they were
    // carried, which leaves a re-installed copy's own properties in place.
    const props = readPublishedProps(version.props)

    const componentRef = existing.empty
      ? componentsRef.doc(createResourceUid())
      : existing.docs[0].ref
    // Re-installing over a copy the workspace has EDITED is the silent
    // destructive overwrite AGL-1018 exists to stop. The install still happens
    // when it is asked for explicitly (`mode: 'replace'`, which the update
    // dialog sends after showing what goes), but it is never the default.
    if (!existing.empty) {
      const diverged = await hasDivergedFromBase({
        firestore,
        sha256: existing.docs[0].get('installedFrom.sha256'),
        current: {
          rootId: existing.docs[0].get('rootId'),
          // DECODED, because the comparison is by value: the base snapshot
          // recorded at install is a node map and `hasDivergedFromBase`
          // hashes a stable stringification of both sides. A stored `Bytes`
          // matches no map, so an untouched copy would read as edited and
          // every re-install would 409 (AGL-1151).
          nodes: decodeStoredNodes(existing.docs[0].get('nodes')),
        },
      })
      if (diverged && req.body?.mode !== 'replace') {
        return res.status(409).json({
          error:
            'Your copy of this component has been edited since it was ' +
            'installed. Review the update to see what would change.',
          diverged: true,
        })
      }
    }
    const now = firebaseAdmin.firestore.FieldValue.serverTimestamp()
    // Provenance + base snapshot (AGL-1015). The snapshot holds only the
    // vendored tree — the display name and description come from the listing
    // and the user may rename their copy, so including them would make every
    // rename read as a diverged component.
    const provenance = await recordInstallProvenance({
      firestore,
      listingId,
      listing,
      version: listing.latestVersion,
      artifactType: 'component',
      content: { rootId: version.rootId, nodes: version.nodes },
    })
    await componentRef.set(
      {
        displayName: listing.displayName,
        ...(listing.description && { description: listing.description }),
        rootId: version.rootId,
        // Compressed at rest, matching what a promote writes onto this same
        // document (AGL-1151). The provenance base above keeps the decoded
        // map: it is compared by value, never rendered.
        nodes: Buffer.from(encodeStoredNodes(version.nodes ?? {})!),
        // Beside the tree, as a publish writes them onto this document. The
        // first version the console mints for this component copies them
        // from here (AGL-2932).
        ...(props && { props }),
        deletedAt: null,
        // The keys the components list finds it by (AGL-3321): the listing's
        // name, and — on a first install — the stored kind; a re-install
        // keeps the kind the copy already has.
        ...artifactCreateListKeys('components', {
          displayName: listing.displayName,
          // The description written above — or, on a re-install (a merge),
          // the one the copy already has — so the stored-null default
          // (AGL-3680) never overwrites it.
          description:
            listing.description ||
            (existing.empty ? null : (existing.docs[0].get('description') ?? null)),
          kind: existing.empty ? undefined : existing.docs[0].get('kind'),
        }),
        marketplace: {
          listingId,
          profileId: listing.profileId,
          version: listing.latestVersion,
        },
        installedFrom: provenance.installedFrom,
        ...(existing.empty && { createdAt: now }),
        ...contentEditStamp({ uid: decoded.uid, via: 'system:marketplace-install' }, now),
      },
      { merge: true },
    )
    // Per-version tally (AGL-1036): a re-install moves this copy off whatever
    // version it was on and onto the latest.
    await recordVersionMove({
      firestore,
      listingRef,
      artifactType: 'component',
      from: existing.empty
        ? null
        : (existing.docs[0].get('installedFrom.version') ??
          existing.docs[0].get('marketplace.version')),
      to: listing.latestVersion,
    })
    // First installs count toward the browse "Most installed" sort
    // (AGL-95); updates don't inflate it.
    if (existing.empty) {
      await listingRef
        .update({
          installCount: firebaseAdmin.firestore.FieldValue.increment(1),
        })
        .catch(() => undefined)
    }
    return res.status(200).json({
      installed: true,
      updated: !existing.empty,
      version: listing.latestVersion,
      baseStored: provenance.baseStored,
    })
  } catch (error) {
    console.error(error)
    return res.status(500).json({ error: 'Install failed' })
  }
}
