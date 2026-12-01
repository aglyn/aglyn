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

import { MEDIA_COMPRESS_ON_UPLOAD_FIELD } from '@aglyn/aglyn/app-utils/media-upload-compression'
import { after } from 'next/server'
import { isBrandingImageUrl, isBrandingLinkUrl } from '../../_lib/branding-url'
import { assessOwnershipTransferLockout } from '../../_lib/sso-transfer-lockout'
import { pluginRequestFromWeb, runPluginEventHandlers } from '@aglyn/aglyn/server'
import {
  nameSearchKey,
  nameSearchReversed,
  nameSearchTokens,
} from '@aglyn/aglyn/app-utils/name-search'
import { permissionRefusalText } from '@aglyn/aglyn/app-utils/org-permissions'
import { isSupportedTimeZone } from '@aglyn/aglyn/app-utils/collection-entry-date'
import { CONSENT_GROUPS_AWAIT_CONFIRMATION_FIELD } from '@aglyn/aglyn/app-utils/consent-groups'
import type { AglynOrgBilling } from '@aglyn/aglyn/server'
import {
  ENTERPRISE_PLAN_LABEL,
  planLabelGrantingFeature,
} from '@aglyn/aglyn/app-utils/plan-entitlements'
import {
  checkEntitlement,
  isValidOrgSlug,
  normalizePhone,
  strandedDependents,
} from '@aglyn/aglyn/server'
import {
  OrgSlugTakenError,
  changeOrgSlug,
  emailUnverifiedResponse,
  firebaseAdmin,
  getOrgDoc,
  isImpersonationSession,
  listOrgMembers,
  lockdownRefusal,
  logOrgActivity,
  memberHasOrgPermission,
  readOrgBilling,
  registerConsoleDomain,
  releasePendingConsoleDomain,
  resolveOrgMembership,
  transferOrgOwnership,
  validateConsoleDomain,
} from '@aglyn/tenant-data-admin'
import { invalidIdTokenResponse } from '../../_lib/invalid-id-token-response'
import { revalidateOrgHosts } from '../../../../utils/server/tenant-revalidate'

/**
 * Org settings mutations (AGL-236). Rename goes through the API rather
 * than a client write because the name is denormalized onto every
 * member's `users/{uid}/orgs` reverse-index entry — the switcher and
 * breadcrumbs read it from there.
 */
async function handler(request: Request): Promise<Response> {
  const { method, body, headers: rawHeaders } = await pluginRequestFromWeb(request)
  const headers = rawHeaders as Partial<Record<string, string>>
  if (method !== 'POST') {
    return Response.json({ error: 'Method not allowed' }, { status: 405 })
  }
  const orgId = String(body?.orgId ?? '')
  if (!orgId) return Response.json({ error: 'Missing orgId' }, { status: 400 })

  const authorization = headers.authorization ?? ''
  const idToken = authorization.startsWith('Bearer ')
    ? authorization.slice('Bearer '.length)
    : undefined
  if (!idToken) return Response.json({ error: 'Unauthenticated' }, { status: 401 })

  try {
    const decoded = await firebaseAdmin.app().auth().verifyIdToken(idToken)
    if (!decoded.email_verified && !isImpersonationSession(decoded)) {
      return emailUnverifiedResponse()
    }
    const membership = await resolveOrgMembership(decoded.uid, orgId)
    // The granular permission, not the raw role (AGL-2350) — same answer for
    // the built-in roles, and it honours a custom role or override. The staff
    // bypass is unchanged.
    if (
      decoded['staff'] !== true &&
      !(await memberHasOrgPermission(orgId, membership?.member, 'org.settings'))
    ) {
      return Response.json({ error: permissionRefusalText('org.settings') }, { status: 403 })
    }

    // Lockdown verdict (AGL-1506): platform/org/user scopes — only some
    // action branches read the org doc themselves, so the org scope rides
    // on the request-deduped `getOrgDoc` read; distinct 423 body; staff
    // bypass is the un-panic invariant.
    const org = await getOrgDoc(orgId)
    const locked = await lockdownRefusal({
      request,
      staff: decoded['staff'] === true,
      uid: decoded.uid,
      org: org ?? undefined,
    })
    if (locked) return locked

    // The org must EXIST (AGL-1766). Every branch below merge-sets
    // `orgs/{orgId}` by the body-supplied id, so a mistyped one minted an
    // unowned workspace holding a `name` or a `defaultResourceScope` or an
    // `enabledPlugins` list and nothing else — invisible to the console's
    // own lists, which scope by membership, but not to the staff orgs list,
    // which does not.
    //
    // This costs NOTHING and needs no new read: `getOrgDoc` checks
    // `snapshot.exists` itself and returns null for a missing org, so the
    // line above already computed the answer and the `?? undefined` was
    // laundering it away. That is the whole fix — the four branches below
    // need nothing, which is the reason to make it here rather than there.
    //
    // Deliberately NOT `updateExisting` on those branches, unlike the other
    // AGL-1766 sites. `update()` REPLACES a top-level map where
    // `set({ merge: true })` deep-merges it, and two of these payloads are
    // maps: `contact` in `update-profile`, and `billing` in the `after()`
    // Stripe sync — which lives beside `stripeCustomerId`. A mechanical
    // switch there would destroy fields it never mentions, so the refusal is
    // the whole remedy and the merge-sets stay as they are.
    //
    // The check sits AFTER the lockdown verdict so a platform panic still
    // answers 423 rather than leaking which org ids exist; it is only
    // reachable at all by staff, since a non-staff caller must clear
    // `canManageOrg(membership?.member.role)` and membership cannot resolve
    // for an org that was never created.
    if (!org) return Response.json({ error: 'No such workspace' }, { status: 404 })

    if (body?.action === 'rename') {
      const name = String(body?.name ?? '')
        .trim()
        .slice(0, 80)
      if (!name) return Response.json({ error: 'Missing name' }, { status: 400 })
      const firestore = firebaseAdmin.app().firestore()
      await firestore
        .collection('orgs')
        .doc(orgId)
        .set(
          {
            name,
            // Kept in step with `name` (AGL-2501) — the staff list's search
            // orders by this, so a rename that did not update it would make
            // the organization findable only under its old name.
            nameLower: nameSearchKey(name),
            // Kept in step with `name` for the same reason (AGL-2501).
            nameTokens: nameSearchTokens(name),
            nameReversed: nameSearchReversed(name),
            updatedAt: firebaseAdmin.firestore.FieldValue.serverTimestamp(),
          },
          { merge: true },
        )
      const members = await listOrgMembers(orgId)
      const batch = firestore.batch()
      for (const member of members) {
        batch.set(
          firestore
            .collection('users')
            .doc(member.$id)
            .collection('orgs')
            .doc(orgId),
          { orgName: name },
          { merge: true },
        )
      }
      await batch.commit()
      void logOrgActivity(
        orgId,
        { uid: decoded.uid, email: decoded.email },
        `Renamed organization to "${name}"`,
        { type: 'org', id: orgId },
      )
      return Response.json({ ok: true, name }, { status: 200 })
    }

    // Default sharing for new resources (AGL-1048). Does NOT touch a
    // single existing doc — only what the next dataset or upload starts
    // as. Retroactively narrowing an org's library from a settings toggle
    // would break live pages with no confirmation, which is exactly what
    // AGL-1044/1045's per-resource flow exists to prevent.
    //
    // Two fields with one shape (AGL-3662): `defaultResourceScope` for new
    // datasets, `defaultMediaScope` for new uploads and folders.
    const defaultScopeField =
      body?.action === 'set-default-resource-scope'
        ? 'defaultResourceScope'
        : body?.action === 'set-default-media-scope'
          ? 'defaultMediaScope'
          : null
    if (defaultScopeField) {
      const value = String(body?.[defaultScopeField] ?? '')
      if (value !== 'org' && value !== 'host') {
        return Response.json(
          { error: `${defaultScopeField} must be "org" or "host"` },
          { status: 400 },
        )
      }
      await firebaseAdmin
        .app()
        .firestore()
        .collection('orgs')
        .doc(orgId)
        .set({ [defaultScopeField]: value }, { merge: true })
      return Response.json({ ok: true }, { status: 200 })
    }

    /*
     * Compress images on upload (AGL-4259): whether a JPEG, PNG or WebP is
     * stored optimized or exactly as uploaded. Turning it off costs the
     * workspace storage on every later upload, so on top of this route's
     * `org.settings` it asks "Upload images without compression"
     * (`org.uploadUncompressedMedia`) — the permission, never the role, so a
     * custom role or a member's own permissions decide it. Both directions ask
     * it: whoever may change the policy may change it back. The rules deny
     * the field to every client, so this is its only writer.
     */
    if (body?.action === 'set-compress-images-on-upload') {
      const compress = body?.[MEDIA_COMPRESS_ON_UPLOAD_FIELD]
      if (typeof compress !== 'boolean') {
        return Response.json(
          { error: `${MEDIA_COMPRESS_ON_UPLOAD_FIELD} must be true or false` },
          { status: 400 },
        )
      }
      if (
        decoded['staff'] !== true &&
        !(await memberHasOrgPermission(orgId, membership?.member, 'org.uploadUncompressedMedia'))
      ) {
        return Response.json(
          { error: permissionRefusalText('org.uploadUncompressedMedia') },
          { status: 403 },
        )
      }
      await firebaseAdmin
        .app()
        .firestore()
        .collection('orgs')
        .doc(orgId)
        .set(
          {
            [MEDIA_COMPRESS_ON_UPLOAD_FIELD]: compress,
            updatedAt: firebaseAdmin.firestore.FieldValue.serverTimestamp(),
          },
          { merge: true },
        )
      void logOrgActivity(
        orgId,
        { uid: decoded.uid, email: decoded.email },
        `Turned ${compress ? 'on' : 'off'} "Compress images on upload"`,
        { type: 'org', id: orgId },
      )
      return Response.json({ ok: true, [MEDIA_COMPRESS_ON_UPLOAD_FIELD]: compress }, { status: 200 })
    }

    /*
     * Whether a declared consent group's sites wait for each other's
     * confirmation click (AGL-3316). One boolean beside `consentGroups`, and
     * this is its only writer: the rules deny both to every client, because
     * `consentGroupForHost` reads them in `app-utils`.
     *
     * The Emails console's own permission on top of this route's gate. The
     * switch changes what every site of a group mails, and it is set from that
     * console, so a member the console would not admit cannot set it here
     * either. Off is written as `false` rather than deleted, so the stored
     * value and the activity entry record the same deliberate choice.
     */
    if (body?.action === 'set-consent-group-confirmation') {
      const awaitConfirmation = body?.awaitConfirmation
      if (typeof awaitConfirmation !== 'boolean') {
        return Response.json(
          { error: 'awaitConfirmation must be true or false' },
          { status: 400 },
        )
      }
      if (
        decoded['staff'] !== true &&
        !(await memberHasOrgPermission(orgId, membership?.member, 'data.manage'))
      ) {
        return Response.json({ error: 'data.manage required' }, { status: 403 })
      }
      await firebaseAdmin
        .app()
        .firestore()
        .collection('orgs')
        .doc(orgId)
        .set(
          {
            [CONSENT_GROUPS_AWAIT_CONFIRMATION_FIELD]: awaitConfirmation,
            updatedAt: firebaseAdmin.firestore.FieldValue.serverTimestamp(),
          },
          { merge: true },
        )
      void logOrgActivity(
        orgId,
        { uid: decoded.uid, email: decoded.email },
        `Turned ${awaitConfirmation ? 'on' : 'off'} "Wait for confirmation across a consent group"`,
        { type: 'org', id: orgId },
      )
      return Response.json({ ok: true, awaitConfirmation }, { status: 200 })
    }

    // Plugin switchboard (AGL-416): which plugins the workspace loads.
    // Ids are opaque strings (first-party catalog + future realm-trusted
    // marketplace ids); always-on ids are re-unioned at read time by
    // resolveEnabledPlugins, so a hostile write can't switch off the base
    // component library.
    if (body?.action === 'set-enabled-plugins') {
      const raw = body?.enabledPlugins
      if (!Array.isArray(raw) || raw.length > 100) {
        return Response.json({ error: 'Invalid plugin list' }, { status: 400 })
      }
      const enabledPlugins = Array.from(
        new Set(
          raw.map((id: unknown) => String(id).trim().slice(0, 60)).filter(Boolean),
        ),
      )
      /**
       * THE BOUNDARY, not the dialog (AGL-2486).
       *
       * The console warns before a disable strands a dependent, and a warning
       * is only ever as good as the surface that shows it. This endpoint takes
       * the WHOLE array, so any caller that skipped the dialog — a stale tab
       * posting a set assembled before the dependent was switched on, a
       * script, a console surface added later that forgot to ask — could store
       * a workspace where User Accounts is on and the Commerce bundle that
       * answers its `membership/*` POST is off. That is a live site serving
       * `/signin` with no server behind it, so it is refused here rather than
       * merely discouraged one layer up.
       *
       * Refusing the WRITE, not repairing it: silently dropping the stranded
       * dependent would switch off a capability the caller never mentioned,
       * and the caller cannot tell a repaired save from an applied one.
       */
      const stranded = strandedDependents(enabledPlugins)
      if (stranded.length) {
        return Response.json(
          {
            error:
              'These plugins depend on ones this set switches off: ' +
              stranded
                .map(
                  (entry) => `${entry.pluginId} needs ${entry.missing.join(', ')}`,
                )
                .join('; '),
            stranded,
          },
          { status: 400 },
        )
      }
      await firebaseAdmin
        .app()
        .firestore()
        .collection('orgs')
        .doc(orgId)
        .set(
          {
            enabledPlugins,
            updatedAt: firebaseAdmin.firestore.FieldValue.serverTimestamp(),
          },
          { merge: true },
        )
      void logOrgActivity(
        orgId,
        { uid: decoded.uid, email: decoded.email },
        `Updated enabled plugins (${enabledPlugins.length} on)`,
        { type: 'org', id: orgId },
      )
      /*
       * The switchboard decides which plugins every site in the workspace
       * loads, and the live sites hold that answer, with their pages, for the
       * week-long backstop (AGL-4121). This save used to drop nothing, so a
       * plugin switched off here kept loading on cached pages until each one
       * happened to regenerate. Only on an actual change, awaited rather than
       * deferred so it cannot be lost with the instance, and staged in the
       * publish outbox inside `revalidateOrgHosts` so a refused drop is
       * retried by the drain.
       */
      const previousPlugins = Array.isArray(
        (org as { enabledPlugins?: unknown } | null | undefined)?.enabledPlugins,
      )
        ? ((org as { enabledPlugins: unknown[] }).enabledPlugins).map(String)
        : null
      const switchboardMoved =
        !previousPlugins ||
        previousPlugins.length !== enabledPlugins.length ||
        previousPlugins.some((id) => !enabledPlugins.includes(id))
      if (switchboardMoved) {
        await revalidateOrgHosts(firebaseAdmin.app().firestore(), orgId, {
          plugins: 'host',
          reason: 'workspace plugin switchboard changed',
        })
      }
      return Response.json({ ok: true, enabledPlugins }, { status: 200 })
    }

    // Org profile (AGL-363): logo + contact details, admin-writable.
    // Logo URLs must be https; contact fields are plain strings, length
    // capped — they surface on invoices, the marketplace profile, and the
    // admin console.
    /*
     * The workspace's time zone (AGL-3237), which every site it owns reads its
     * published dates in unless the site sets its own. Its own action, saved
     * from Settings → General, rather than a field of `update-profile`: that
     * action posts the whole profile form, so a zone riding it was saved — or
     * cleared — by every logo edit, and could only be found under a card about
     * logos and contact details.
     *
     * Validated against `Intl` rather than a checked-in list of IANA names:
     * the list goes stale as zones are renamed, and the only question that
     * matters is whether THIS runtime can format in it. Empty clears the field
     * back to the UTC default, which is what an org that never set one already
     * renders.
     */
    if (body?.action === 'set-time-zone') {
      const timeZone = String(body?.timeZone ?? '')
        .trim()
        .slice(0, 64)
      if (timeZone && !isSupportedTimeZone(timeZone)) {
        return Response.json(
          { error: 'Choose a time zone from the list' },
          { status: 400 },
        )
      }
      const orgFirestore = firebaseAdmin.app().firestore()
      await orgFirestore
        .collection('orgs')
        .doc(orgId)
        .set(
          {
            timeZone: timeZone || firebaseAdmin.firestore.FieldValue.delete(),
            updatedAt: firebaseAdmin.firestore.FieldValue.serverTimestamp(),
          },
          { merge: true },
        )
      /*
       * A new workspace zone re-dates every site that has no zone of its own,
       * and a published page renders its dates at build time — so the cached
       * pages of every site in the workspace go now, rather than showing
       * yesterday's day for up to an hour (AGL-3386). Only on an actual
       * change: an org-wide drop regenerates every page it has.
       *
       * Deferred past the response, and best effort — `revalidateOrgHosts`
       * never throws.
       */
      const previousTimeZone = String(
        (org as { timeZone?: unknown } | null | undefined)?.timeZone ?? '',
      )
      if (timeZone !== previousTimeZone) {
        after(async () => {
          await revalidateOrgHosts(orgFirestore, orgId)
        })
        void logOrgActivity(
          orgId,
          { uid: decoded.uid, email: decoded.email },
          timeZone
            ? `Set the workspace time zone to ${timeZone}`
            : 'Set the workspace time zone back to UTC',
          { type: 'org', id: orgId },
        )
      }
      return Response.json({ ok: true, timeZone }, { status: 200 })
    }

    if (body?.action === 'update-profile') {
      const clean = (value: unknown, max = 200) =>
        String(value ?? '')
          .trim()
          .slice(0, max)
      const logoUrl = clean(body?.logoUrl, 500)
      // Same rule as the white-label logo below, and for the same reason
      // (AGL-2286): the Organization Settings logo field is a `MediaUrlField`
      // whose helper text reads "Browse the org media library or paste an
      // https URL", and Browse writes `media.cdnPath` — always relative. The
      // bare `^https://` test that stood here refused every asset the picker
      // could produce, so the only way to set an org logo was to paste a URL
      // from somewhere the customer hosts themselves. The relative form is
      // legal at the read sites (the org switcher renders it straight into an
      // Avatar `src`); the validator was the one reader that did not know.
      if (logoUrl && !isBrandingImageUrl(logoUrl)) {
        return Response.json(
          {
            error:
              'Logo URL must be an https:// URL or an image from your media library',
          },
          { status: 400 },
        )
      }
      /**
       * The dark-mode org logo (AGL-3406), written ONLY when the request names it.
       *
       * Every other field here is posted whole by both of its editors, so a
       * blank means "cleared". This one is newer than the staff org editor's
       * form, and a form that never learned the key must not erase it — so an
       * absent key leaves the stored value alone, and only an explicit `''`
       * clears it.
       */
      const hasLogoDark = Object.prototype.hasOwnProperty.call(
        body ?? {},
        'logoDarkUrl',
      )
      const logoDarkUrl = clean(body?.logoDarkUrl, 500)
      if (hasLogoDark && logoDarkUrl && !isBrandingImageUrl(logoDarkUrl)) {
        return Response.json(
          {
            error:
              'Dark mode logo URL must be an https:// URL or an image from your media library',
          },
          { status: 400 },
        )
      }
      // THE PLATFORM BILLING ADDRESS IS NOT WRITTEN HERE (AGL-1133).
      //
      // `contact.address` is the address Aglyn issues the org's invoices to
      // and the input `automatic_tax` computes from, and its one editor is
      // Billing → Settings (`set-billing-address` on `/api/billing/profile`),
      // which writes Stripe FIRST and mirrors the accepted value back here.
      // A tax input with two writers is a correctness problem: whichever
      // form saved last won, so an address corrected on the billing page was
      // reverted by an unrelated logo change on this one.
      //
      // Omitting the key from the `contact` map below is what preserves it:
      // `set({ merge: true })` deep-merges a map, so a `contact` without
      // `address` leaves the stored `address` exactly as it was. Naming it
      // with an empty value would erase it instead.
      const rawPhone = clean(body?.contactPhone, 40)
      const contact = {
        email: clean(body?.contactEmail),
        // Normalized on save like the personal profile, so one org's phone
        // is not stored in a different format from its owner's.
        phone: rawPhone ? (normalizePhone(rawPhone) ?? rawPhone) : '',
        website: clean(body?.contactWebsite),
      }
      if (contact.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact.email)) {
        return Response.json({ error: 'Enter a valid contact email' }, { status: 400 })
      }
      const orgFirestore = firebaseAdmin.app().firestore()
      const orgDocRef = orgFirestore.collection('orgs').doc(orgId)
      await orgDocRef.set(
        {
          logoUrl: logoUrl || firebaseAdmin.firestore.FieldValue.delete(),
          ...(hasLogoDark
            ? {
                logoDarkUrl:
                  logoDarkUrl || firebaseAdmin.firestore.FieldValue.delete(),
              }
            : {}),
          contact,
          updatedAt: firebaseAdmin.firestore.FieldValue.serverTimestamp(),
        },
        { merge: true },
      )
      // Push the contact PHONE to the Stripe customer on change (AGL-1133).
      // The address is deliberately absent: it is set on Billing → Settings,
      // which writes Stripe itself and refuses the save when Stripe rejects
      // it, so a second best-effort writer here could only ever overwrite the
      // accepted value with a stale one.
      //
      // `after()` rather than a bare `void promise`. The first version used
      // the latter to keep the save fast, and it silently never ran: on
      // serverless the function can be frozen once the response is sent, so
      // work scheduled after it is not guaranteed to execute.
      //
      // Still best-effort inside: a settings save is the user's action and
      // must not fail because Stripe was slow, and Firestore is already
      // correct so a missed sync self-heals on the next save.
      after(async () => {
        // An empty phone is not a request to clear Stripe's copy, the same
        // rule the address follows on the billing route. Nothing to send is
        // the end of it — no read, no write, no bookkeeping.
        if (!contact.phone) return
        const secretKey = process.env.STRIPE_SECRET_KEY
        // AGL-1028: moved to `orgs/{orgId}/billing/stripe`, org doc as fallback.
        const customerId = (await readOrgBilling(orgDocRef.id)).stripeCustomerId as
          | string
          | undefined
        if (!secretKey || !customerId) return
        const params = new URLSearchParams({ phone: contact.phone })
        try {
          const response = await fetch(
            `https://api.stripe.com/v1/customers/${customerId}`,
            {
              method: 'POST',
              headers: {
                Authorization: `Bearer ${secretKey}`,
                'Content-Type': 'application/x-www-form-urlencoded',
              },
              body: params.toString(),
            },
          )
          if (!response.ok) {
            console.error(
              '[orgs/settings] Stripe customer sync failed',
              orgId,
              (await response.json().catch(() => null))?.error?.message,
            )
          }
        } catch (error) {
          console.error('[orgs/settings] Stripe customer sync threw', orgId, error)
        }
      })
      void logOrgActivity(
        orgId,
        { uid: decoded.uid, email: decoded.email },
        'Updated organization profile',
        { type: 'org', id: orgId },
      )
      // A changed logo is news to whatever draws it elsewhere (AGL-4048), told
      // once the save has answered: core names no plugin, and a plugin's
      // redraw never holds the save up. The plugins' own beats stay the
      // backstop for a handler that fails.
      const previous = (org ?? {}) as { logoUrl?: unknown; logoDarkUrl?: unknown }
      const logosChanged = [
        ...(logoUrl !== String(previous.logoUrl ?? '') ? (['logo'] as const) : []),
        ...(hasLogoDark && logoDarkUrl !== String(previous.logoDarkUrl ?? '') ? (['logoDark'] as const) : []),
      ]
      if (logosChanged.length) {
        after(async () => {
          await runPluginEventHandlers('org.logo.changed', {
            orgId,
            actor: { uid: decoded.uid, email: decoded.email ?? null },
            changed: logosChanged,
          })
        })
      }
      return Response.json({ ok: true }, { status: 200 })
    }

    // White-label brand (White-Label Phase 2): the org's `brandingProfile`,
    // admin-writable but gated on the `whiteLabel` entitlement (the Custom
    // plan, or a per-org override) — the same gate `resolveBrandingProfile` reads, so
    // the server never stores a profile it would ignore anyway, and a
    // non-entitled org can't stage a brand it isn't paying for. Image/support
    // URLs must be https; the color must be a CSS hex. The whole
    // `brandingProfile` map is replaced (merge is top-level), so a cleared
    // field drops out and falls back to the Aglyn default at resolve time.
    if (body?.action === 'update-branding') {
      const firestore = firebaseAdmin.app().firestore()
      const orgSnapshot = await firestore.collection('orgs').doc(orgId).get()
      if (
        !checkEntitlement(
          orgSnapshot.data() as Partial<AglynOrgBilling>,
          'whiteLabel',
        )
      ) {
        return Response.json(
          {
            // White label is the Custom plan's since pricing v4 (AGL-4158),
            // named from the entitlement table.
            error: `White-label branding is part of the ${
              planLabelGrantingFeature('whiteLabel') ?? ENTERPRISE_PLAN_LABEL
            } plan`,
          },
          { status: 403 },
        )
      }
      const input = (body?.brandingProfile ?? {}) as Record<string, unknown>
      const clean = (value: unknown, max: number) =>
        String(value ?? '')
          .trim()
          .slice(0, max)
      const productName = clean(input.productName, 80)
      const fromName = clean(input.fromName, 80)
      const supportUrl = clean(input.supportUrl, 500)
      const logoUrl = clean(input.logoUrl, 500)
      const logoDarkUrl = clean(input.logoDarkUrl, 500)
      const faviconUrl = clean(input.faviconUrl, 500)
      const faviconDarkUrl = clean(input.faviconDarkUrl, 500)
      const emailLogoUrl = clean(input.emailLogoUrl, 500)
      const primaryColor = clean(input.primaryColor, 32)
      let customConsoleDomain = clean(input.customConsoleDomain, 253).toLowerCase()
      /**
       * `supportUrl` is NAVIGATED, so it stays https-only: it is a link a
       * customer clicks out to from an inbox or a branded page, where a
       * site-relative path means nothing.
       *
       * The image fields are RENDERED, and each one's "Browse" button writes a
       * site-relative CDN path — so one shared https-only rule made Browse a
       * dead button on the tier that costs the most (AGL-2247). Both
       * predicates stay allowlists; see `branding-url.ts` for which shapes and
       * why.
       */
      if (supportUrl && !isBrandingLinkUrl(supportUrl)) {
        return Response.json(
          { error: 'Support URL must be an https:// URL' },
          { status: 400 },
        )
      }
      const imageFields: Array<[string, string]> = [
        ['Logo URL', logoUrl],
        ['Dark mode logo URL', logoDarkUrl],
        ['Favicon URL', faviconUrl],
        ['Dark mode favicon URL', faviconDarkUrl],
        ['Email logo URL', emailLogoUrl],
      ]
      for (const [label, url] of imageFields) {
        if (url && !isBrandingImageUrl(url)) {
          return Response.json(
            {
              error: `${label} must be an https:// URL or an image from your media library`,
            },
            { status: 400 },
          )
        }
      }
      if (primaryColor && !/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(primaryColor)) {
        return Response.json(
          { error: 'Primary color must be a hex color like #1a73e8' },
          { status: 400 },
        )
      }
      // The shape regex this replaces accepted `aglyn.com`, `app.aglyn.com`
      // and `console.aglyn.com` — our own hostnames — and had no uniqueness
      // check at all, so two orgs could store the same value (AGL-1353 D3,
      // AGL-1373). Inert only while nothing routes on the field; the moment
      // 1099c does, an unguarded value here is an account-takeover surface.
      //
      // This is the whole gate today, because AGL-1354 removed
      // `brandingProfile` from the Firestore rules' writable keys — a client
      // can no longer set it directly, so this route is the only writer, and
      // it already sits behind `checkEntitlement(org, 'whiteLabel')` above.
      const previousConsoleDomain = String(
        (orgSnapshot.get('brandingProfile') ?? {}).customConsoleDomain ?? '',
      )
      // The brand's logos as they stood before this save (AGL-4048).
      const previousBrand = { ...(orgSnapshot.get('brandingProfile') ?? {}) } as Record<string, unknown>
      if (customConsoleDomain) {
        const { domain, error: domainError } =
          validateConsoleDomain(customConsoleDomain)
        if (!domain) {
          return Response.json(
            { error: domainError ?? 'Enter a valid custom console domain' },
            { status: 400 },
          )
        }
        // Uniqueness is a RESERVATION, not a lookup. Two orgs storing the same
        // value is inert only while nothing routes on it, and `registerConsoleDomain`
        // claims the name — and every twin — in one transaction, so the check
        // and the write cannot come apart under a race (AGL-743).
        //
        // No DNS proof and no Vercel call happen here: the claim lands
        // `pending`, which reserves the name and nothing else. Attaching it is
        // 1099c's job and is blocked on 1099d.
        const claimed = await registerConsoleDomain({ orgId, domain })
        if (!claimed.claim) {
          return Response.json(
            { error: claimed.error ?? 'Enter a valid custom console domain' },
            { status: claimed.status },
          )
        }
        customConsoleDomain = domain
      }
      // Clearing or changing the field must not strand the old reservation, or
      // it locks another org out of a name nobody is using. Only ever drops a
      // `pending` claim this org owns — see `releasePendingConsoleDomain`.
      if (previousConsoleDomain && previousConsoleDomain !== customConsoleDomain) {
        await releasePendingConsoleDomain({
          orgId,
          domain: previousConsoleDomain,
        }).catch(() => false)
      }
      // Keep only the fields that were actually set — a blank drops out and
      // the resolver fills that gap with the Aglyn default at read time.
      const profile: Record<string, string> = Object.fromEntries(
        Object.entries({
          productName,
          fromName,
          supportUrl,
          logoUrl,
          logoDarkUrl,
          faviconUrl,
          faviconDarkUrl,
          emailLogoUrl,
          primaryColor,
          customConsoleDomain,
        }).filter(([, value]) => value.length > 0),
      )
      await firestore
        .collection('orgs')
        .doc(orgId)
        .set(
          {
            brandingProfile: profile,
            updatedAt: firebaseAdmin.firestore.FieldValue.serverTimestamp(),
          },
          { merge: true },
        )
      void logOrgActivity(
        orgId,
        { uid: decoded.uid, email: decoded.email },
        'Updated white-label brand settings',
        { type: 'org', id: orgId },
      )
      // The brand's logo is the workspace's own where it has one (AGL-4048):
      // told to the plugins once the save has answered, as the profile's is.
      const brandLogosChanged = [
        ...(logoUrl !== String(previousBrand['logoUrl'] ?? '') ? (['brandLogo'] as const) : []),
        ...(logoDarkUrl !== String(previousBrand['logoDarkUrl'] ?? '') ? (['brandLogoDark'] as const) : []),
      ]
      if (brandLogosChanged.length) {
        after(async () => {
          await runPluginEventHandlers('org.logo.changed', {
            orgId,
            actor: { uid: decoded.uid, email: decoded.email ?? null },
            changed: brandLogosChanged,
          })
        })
      }
      return Response.json({ ok: true }, { status: 200 })
    }

    // Workspace URL change (AGL-236): owner-only — the slug is the org's
    // public identity. The old URL keeps resolving via a tombstone.
    if (body?.action === 'change-slug') {
      const isOwner = membership?.member.role === 'owner'
      if (decoded['staff'] !== true && !isOwner) {
        return Response.json({ error: 'Changing the workspace URL requires the owner' }, { status: 403 })
      }
      const slug = String(body?.slug ?? '')
        .trim()
        .toLowerCase()
      if (!isValidOrgSlug(slug)) {
        return Response.json({
          error:
            'Workspace URL must be 3–30 lowercase letters, digits, or ' +
            'dashes and not a reserved name',
        }, { status: 400 })
      }
      try {
        const { previousSlug } = await changeOrgSlug(orgId, slug)
        void logOrgActivity(
          orgId,
          { uid: decoded.uid, email: decoded.email },
          `Changed workspace URL to "${slug}"`,
          { type: 'org', id: orgId },
        )
        return Response.json({ ok: true, slug, previousSlug }, { status: 200 })
      } catch (error) {
        if (error instanceof OrgSlugTakenError) {
          return Response.json({ error: 'That workspace URL is taken' }, { status: 409 })
        }
        throw error
      }
    }

    // Ownership transfer (AGL-232): owner-only; the target must already
    // be a member. The previous owner steps down to admin.
    //
    // …and an org has only ever ONE owner, which is what makes this an
    // AGL-1888 surface: for an SSO-enforced org the entire break-glass
    // guarantee is that single seat, so moving it into the identity pool
    // strands the org after the enforcement pre-flight has already passed.
    // `assessOwnershipTransferLockout` asks the pre-flight's own question
    // about the post-transfer state.
    if (body?.action === 'transfer-ownership') {
      const isOwner = membership?.member.role === 'owner'
      if (decoded['staff'] !== true && !isOwner) {
        return Response.json({ error: 'Transferring ownership requires the owner' }, { status: 403 })
      }
      const targetUid = String(body?.targetUid ?? '')
      if (!targetUid) {
        return Response.json({ error: 'Missing targetUid' }, { status: 400 })
      }
      const orgSnapshot = await firebaseAdmin
        .app()
        .firestore()
        .collection('orgs')
        .doc(orgId)
        .get()
      // BEFORE the transfer, and before anything is written (AGL-1888).
      // Applies to staff too: the branch above lets staff transfer any org
      // without being a member of it, and stranding a customer is stranding a
      // customer whoever clicked. The escape for a deliberate hand-over into
      // the pool is `enforce-off` first, which the refusal names.
      const lockout = await assessOwnershipTransferLockout(
        orgId,
        targetUid,
        orgSnapshot.data(),
      )
      if (lockout.refused) {
        // Recorded on the customer-visible log, not just refused. A security
        // control that silently declines teaches the org nothing; this is the
        // one place they can see that the transfer was attempted and why it
        // did not happen.
        void logOrgActivity(
          orgId,
          { uid: decoded.uid, email: decoded.email },
          lockout.verdict === 'would-strand'
            ? 'Refused an ownership transfer that would have left no way in ' +
                'if single sign-on failed'
            : 'Refused an ownership transfer — the single sign-on lockout ' +
                'check did not complete',
          { type: 'org', id: orgId },
        )
        return Response.json({ error: lockout.reason }, { status: 409 })
      }
      try {
        await transferOrgOwnership(
          orgId,
          String(orgSnapshot.get('ownerUid') ?? decoded.uid),
          targetUid,
        )
        const targetSnapshot = await firebaseAdmin
          .app()
          .firestore()
          .collection('orgs')
          .doc(orgId)
          .collection('members')
          .doc(targetUid)
          .get()
        const targetName =
          targetSnapshot.get('displayName') ??
          targetSnapshot.get('email') ??
          targetUid
        void logOrgActivity(
          orgId,
          { uid: decoded.uid, email: decoded.email },
          `Transferred ownership to ${targetName}`,
          { type: 'member', id: targetUid, name: targetName },
        )
        return Response.json({ ok: true, ownerUid: targetUid }, { status: 200 })
      } catch (error: any) {
        return Response.json({ error: error?.message ?? 'Transfer failed' }, { status: 409 })
      }
    }

    return Response.json({ error: 'Unknown action' }, { status: 400 })
  } catch (error) {
    // A refused credential is a 401, not a fault of ours (AGL-1993). Null
    // for anything else, so a real failure keeps the answer below.
    const unauthenticated = invalidIdTokenResponse(error)
    if (unauthenticated) return unauthenticated
    console.error(error)
    return Response.json({ error: 'Org settings operation failed' }, { status: 500 })
  }
}

export const dynamic = 'force-dynamic'
export { handler as POST }
