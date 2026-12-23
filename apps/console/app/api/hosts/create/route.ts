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

import {
  checkQuota,
  pluginRequestFromWeb,
  resolveIdpDisplayName,
} from '@aglyn/aglyn/server'
import {
  isBlockedSubdomain,
  SUBDOMAIN_PATTERN,
  suggestSubdomains,
} from '@aglyn/aglyn/server'
import {
  consumeRateLimit,
  emailUnverifiedResponse,
  ensureOrgForUser,
  firebaseAdmin,
  freeWorkspaceCapRefusalResponse,
  isImpersonationSession,
  isServerReleaseFlagOnForOrg,
  lockdownRefusal,
  logHostActivity,
  memberHasOrgPermission,
  resolveOrgMembership,
} from '@aglyn/tenant-data-admin'
import {
  claimHostForOrg,
  findSubdomainConflict,
  HostRegistrationIncompleteError,
  isTransientFirestoreError,
  NEW_SITE_ENABLED_PLUGINS,
  resumeUnfinishedCreate,
  type SiteStyleInstall,
} from '../../../../utils/server/provision-host'
import { guidedStartOffered } from '../../../../utils/server/guided-start-offered'
import { registerPluginServerDeclarations } from '../../../../constants/plugins.declarations.server.generated'
import {
  describeSiteStarter,
  resolveSiteStarterSource,
  type PluginSiteStarterSource,
} from '@aglyn/aglyn/plugin-manager/plugin-site-starters'
import type { SiteStarterPayload } from '@aglyn/aglyn/app-utils/site-starter'
import {
  isSiteStyleId,
  SITE_STYLE_AUTO,
  siteStyleOf,
  type HostStarterStart,
} from '@aglyn/aglyn/app-utils/site-styles'
import { resolveSiteStyleLooks } from '@aglyn/aglyn/plugin-manager/plugin-site-style-looks'
import {
  applySiteCreateAnswers,
  readSiteCreateAnswers,
} from '@aglyn/aglyn/plugin-manager/plugin-site-create-answers'
import { resolveHostEnabledPlugins } from '@aglyn/aglyn/plugin-manager/enabled-plugins'
import { seedNewSiteSampleData } from '@aglyn/tenant-data-admin/server/sample-data'
import { sitePreviewForCreate } from '@aglyn/aglyn/app-utils/site-preview'
import {
  readSiteStarterChoice,
  siteStarterPickRefusal,
  type SiteStarterInstall,
} from '@aglyn/tenant-data-admin/server/provision-starter'
import { reportServerError } from '../../../../utils/report-server-error'
import { readClientIp } from '@aglyn/aglyn/app-utils/request-ip'
import { readFirstTouchCookie } from '@aglyn/shared-util-first-touch'
import { recordSignUpAcquisition } from '@aglyn/tenant-data-admin/server/account-acquisition'
import { invalidIdTokenResponse } from '../../_lib/invalid-id-token-response'
import {
  announceNewSite,
  announceNewWorkspace,
} from '../../_lib/growth-announcements'

/**
 * Creates a host (user request 2026-07-07 — the hosts page had no create
 * flow). Server-side because the scoped Firestore rules only admit
 * admin-constrained host queries, so a client can't check subdomain
 * uniqueness; the hostLimit quota is enforced here too (plan-gated per
 * AGL-38: workspaces without a plan are uncapped).
 */
async function handler(request: Request): Promise<Response> {
  const { method, body, headers: rawHeaders } = await pluginRequestFromWeb(request)
  const headers = rawHeaders as Partial<Record<string, string>>
  if (method !== 'POST') {
    return Response.json({ error: 'Method not allowed' }, { status: 405 })
  }
  const displayName = String(body?.displayName ?? '')
    .trim()
    .slice(0, 80)
  const subdomain = String(body?.subdomain ?? '')
    .trim()
    .toLowerCase()
  if (!displayName) {
    return Response.json({ error: 'Missing display name' }, { status: 400 })
  }
  if (!SUBDOMAIN_PATTERN.test(subdomain)) {
    return Response.json({
      error: 'Subdomain must be 3–30 lowercase letters, digits, or dashes',
    }, { status: 400 })
  }
  // Shared reserved + profanity policy (AGL-147).
  if (isBlockedSubdomain(subdomain)) {
    return Response.json({ error: 'That subdomain is not available' }, { status: 409 })
  }
  // A starter picked before the site exists (AGL-4049): a listing, and the
  // version it pins. Absent, the create decides as before; present but not a
  // pick, it is refused like any other malformed field.
  const starterChoice =
    body?.starter == null ? null : readSiteStarterChoice(body.starter)
  if (body?.starter != null && !starterChoice) {
    return Response.json({ error: 'Unknown starter' }, { status: 400 })
  }
  // The style the person chose (AGL-4049): nothing in Create site is chosen
  // for them, so the starter site comes in a style they picked, and the AI
  // start records the one its questions took ("Pick for me" included, which
  // only the AI start offers). Present but not a style, it is refused.
  const styleId = body?.style == null ? null : String(body.style)
  if (
    styleId !== null &&
    !isSiteStyleId(styleId) &&
    !(styleId === SITE_STYLE_AUTO && body?.start !== 'starter')
  ) {
    return Response.json({ error: 'Unknown style' }, { status: 400 })
  }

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
    // Org resolution (AGL-233): hosts belong to an organization. The org
    // comes from the request (workspace context) or the user's first org,
    // auto-creating a personal org for brand-new accounts. Creating hosts
    // is an org admin/owner power.
    const requestedOrgId = String(body?.orgId ?? '') || null
    /*
     * The same acquisition backstop `/api/orgs/create` runs (AGL-3674, AGL-3706), for
     * the door a brand-new account most often takes: "Create your first site"
     * provisions the workspace right here, through `ensureOrgForUser`, and
     * the workspace copies its creator's record at birth. Without this, a
     * sign-up whose page never sent its record left a workspace stamped
     * `unknown` for good. Only when no workspace was named — a named one
     * already exists — and never for an impersonated session. The writer
     * refuses anything but a brand-new self-serve account, so for every other
     * caller this writes nothing. Best-effort.
     */
    if (!requestedOrgId && !isImpersonationSession(decoded)) {
      await recordSignUpAcquisition({
        uid: decoded.uid,
        provider: String(decoded.firebase?.sign_in_provider ?? '') || null,
        email: decoded.email ?? null,
        touch: body?.touch ?? readFirstTouchCookie(headers.cookie ?? null),
        headers: request.headers,
      }).catch((error) => {
        console.error('[hosts/create] acquisition backstop failed', error)
      })
    }
    const orgMembership = requestedOrgId
      ? await resolveOrgMembership(decoded.uid, requestedOrgId)
      : await ensureOrgForUser(decoded.uid, {
          email: decoded.email ?? null,
          // AGL-1131. `ensureOrgForUser` NAMES the workspace from this, so an
          // SSO user creating their first site got a workspace named after
          // their email local part instead of themselves.
          displayName: resolveIdpDisplayName(decoded) || null,
        })
    if (!orgMembership) {
      return Response.json({ error: 'You are not a member of that organization' }, { status: 403 })
    }
    // The granular permission, not the raw role (AGL-2350). Identical for the
    // built-in roles — `hosts.create` is in ALL_PERMISSIONS for owner/admin
    // and absent from the editor and viewer defaults, exactly what
    // `canManageOrg` answered — but it additionally honours a custom role or
    // a per-member override, which is the narrowing
    // `run-an-agency-workspace.md` sells and this gate silently ignored.
    if (!(await memberHasOrgPermission(
        orgMembership.orgId,
        orgMembership.member,
        'hosts.create',
      ))) {
      return Response.json({ error: 'Your organization role does not allow creating sites' }, { status: 403 })
    }
    const firestore = firebaseAdmin.app().firestore()

    // Shared with `POST /v1/sites` (AGL-2465). Offers available alternatives
    // (AGL-147): name-2, name-<year>, …
    const conflict = await findSubdomainConflict(firestore, subdomain)
    if (conflict) {
      // The caller's own create that claimed this name and never finished
      // registering (AGL-3734): a retry finishes it instead of answering 409
      // for a site they were told failed. Same lockdown verdict a create gets.
      const resumable = await resumeUnfinishedCreate(
        firestore,
        orgMembership.orgId,
        subdomain,
      )
      if (resumable) {
        const resumedOrg = (
          await firestore.collection('orgs').doc(orgMembership.orgId).get()
        ).data()
        const resumeLocked = await lockdownRefusal({
          request,
          staff: decoded['staff'] === true,
          uid: decoded.uid,
          org: resumedOrg,
        })
        if (resumeLocked) return resumeLocked
        await logHostActivity(
          resumable.hostId,
          { uid: decoded.uid, email: decoded.email ? String(decoded.email) : null },
          'Created the site',
          { type: 'host', id: resumable.hostId, name: resumable.displayName },
        )
        await announceNewSite({
          hostId: resumable.hostId,
          displayName: resumable.displayName,
          subdomain,
          orgSlug: (resumedOrg?.['slug'] as string | undefined) ?? null,
          createdBy: decoded.email ? String(decoded.email) : null,
          start: 'resumed',
        })
        return Response.json(
          {
            hostId: resumable.hostId,
            subdomain,
            orgId: orgMembership.orgId,
            orgSlug: resumedOrg?.['slug'] ?? null,
            guidedStart: resumable.guidedStart,
            // The workspace, if this door made one, was made by the attempt
            // that claimed the site, and reported then or never.
            orgCreated: false,
            // What the claim recorded it was created with (AGL-4049).
            starterChoice: resumable.starterChoice,
          },
          { status: 200 },
        )
      }
      return Response.json(
        { error: 'That subdomain is taken', suggestions: conflict.suggestions },
        { status: 409 },
      )
    }

    // Site quota rides the org doc (AGL-238), counted per org.
    const orgSnapshot = await firestore
      .collection('orgs')
      .doc(orgMembership.orgId)
      .get()
    const org = orgSnapshot.data()

    // Lockdown verdict (AGL-1506): platform/org/user scopes with the org
    // doc already in hand (no host exists yet to have a scope); distinct
    // 423 body; staff bypass is the un-panic invariant.
    const locked = await lockdownRefusal({
      request,
      staff: decoded['staff'] === true,
      uid: decoded.uid,
      org,
    })
    if (locked) return locked

    // The picked starter, resolved before anything is spent (AGL-4049):
    // after the 401/403/423 refusals and before the rate limiter, so a
    // refused pick burns no token, and before the claim, so no site exists
    // for one. A 402 answers with the listing and its price; once bought, the
    // same request again creates the site.
    //
    // An AI starter (phase 4) creates nothing of its own: its answers filled
    // in the AI start's questions, so the site takes the guided path, born
    // empty for the start, with the starter recorded — and only for a
    // creator who is offered the AI start, asked here, before anything is
    // spent. The start's own page band applies, not the starter's pages.
    let starterInstall: SiteStarterInstall | null = null
    let aiStarter: SiteStarterInstall['listing'] | null = null
    let starterSource: PluginSiteStarterSource | null = null
    if (starterChoice) {
      if (
        decoded['staff'] !== true &&
        !(await isServerReleaseFlagOnForOrg('release_site_starters', orgMembership.orgId))
      ) {
        return Response.json(
          {
            error: 'Site starters are not available for this workspace yet',
            listingId: starterChoice.listingId,
          },
          { status: 403 },
        )
      }
      // The starters are a plugin's (core names the seam), registered by
      // its server declarations; memoized, so this is the boot's work once.
      await registerPluginServerDeclarations().catch((error: unknown) => {
        console.error('[hosts/create] plugin declarations failed', error)
      })
      starterSource = resolveSiteStarterSource()
      if (!starterSource) {
        return Response.json(
          { error: 'Starters are unavailable right now. Try again in a moment.' },
          { status: 503 },
        )
      }
      const resolved = await starterSource.resolve(starterChoice, {
        orgId: orgMembership.orgId,
        uid: decoded.uid,
      })
      const aiPick =
        !!resolved && typeof resolved === 'object' && !('error' in resolved) && resolved.mode === 'ai'
      const refused = siteStarterPickRefusal(resolved, {
        listingId: starterChoice.listingId,
        pagesAllowed: checkQuota(org as never, 'screensPerHost', 0).limit,
        ...(aiPick
          ? {
              aiStart: await guidedStartOffered({
                orgId: orgMembership.orgId,
                org,
                host: { enabledPlugins: [...NEW_SITE_ENABLED_PLUGINS] },
                member: orgMembership.member,
                staff: decoded['staff'] === true,
              }),
            }
          : {}),
      })
      if (refused) return Response.json(refused.body, { status: refused.status })
      // The listing as the source describes it for this viewer: its name, for
      // the library entry a full theme is filed under ("<name> theme") and for
      // the landing that says what the site was made from, and its kind of
      // site, which the site records. Best-effort: a name the client sent is
      // never trusted, so without a description the entry is "Starter theme"
      // and the kind is the stored pages' own.
      const described = await describeSiteStarter(starterSource, starterChoice, {
        orgId: orgMembership.orgId,
        uid: decoded.uid,
      })
      const payload = resolved as SiteStarterPayload
      const listing = {
        listingId: starterChoice.listingId,
        version: starterChoice.version ?? 'latest',
        displayName: described?.displayName?.trim() || 'Starter',
        kind: described?.facets?.kind ?? payload.facets?.kind ?? null,
      }
      if (aiPick) aiStarter = listing
      else starterInstall = { payload, listing }
    }

    // Rate limit (AGL-1968) — the always-on layer under the hostLimit quota.
    // `*.aglyn.app` is ONE global namespace shared by every customer, so a
    // subdomain someone squats is gone for everybody. The quota below bounds
    // how many sites an org may HOLD; nothing bounded how fast it could try,
    // and on open-signup day that is a name-grab at whatever rate Vercel will
    // serve. Same durable limiter as every other consequence endpoint
    // (AGL-794), keyed per uid (a scripted account) AND per IP (a bot farm
    // rotating accounts behind one address).
    //
    // Sized to be invisible to real use and fatal to a sweep: the most sites a
    // person creates by hand in an hour is a handful, and an agency onboarding
    // a client does it once per client.
    //
    // Fails soft by design — a limiter outage must not stop people making
    // sites. Deliberately AFTER the 401/403/423 refusals, matching
    // `orgs/create`: they win the order, and a refused request never burns a
    // token.
    const ip = readClientIp(headers)
    const perUid = await consumeRateLimit(`host-create:${decoded.uid}`, {
      limit: 20,
      windowMs: 60 * 60 * 1000,
    })
    // Skipped when no address is readable, and the per-uid cap above carries
    // the control alone. A shared `host-create-ip:unknown` bucket would cap
    // every account on the install at sixty sites an hour between them, which
    // is a name-grab defense that grabs the names from its own customers.
    const perIp = ip
      ? await consumeRateLimit(`host-create-ip:${ip}`, {
          limit: 60,
          windowMs: 60 * 60 * 1000,
        })
      : null
    // `.allowed`, not the result object — a truthiness check would be
    // permanently true and the limit would never bite.
    const overLimit = !perUid.allowed ? perUid : perIp && !perIp.allowed ? perIp : null
    if (overLimit) {
      return Response.json(
        {
          error:
            'Too many new sites in a short time — wait a while and try ' +
            'again. The name you typed is kept.',
        },
        {
          status: 429,
          headers: {
            'Retry-After': String(
              Math.max(1, Math.ceil((overLimit.resetMs - Date.now()) / 1000)),
            ),
          },
        },
      )
    }

    // Enforced for every org — a plan-less org resolves as `free`
    // (hostLimit 1), not unmetered. Counted and claimed in ONE transaction
    // (AGL-2063), then the org directory, hostIndex mirror and memberRoles
    // projection. Shared verbatim with `POST /v1/sites` (AGL-2465); the
    // reasoning for the count being the larger of the directory map and the
    // pre-read aggregation now lives with the code, in
    // utils/server/provision-host.ts.
    // Born without the starter when its creator will be offered the guided
    // AI start (AGL-3594): the start plans the site's home, and leaving it
    // for "a blank site" is what writes the starter
    // (`POST /api/hosts/starter`). Anyone who will not be offered the start
    // gets the starter now, as before.
    //
    // A person who chose the starter in "Create site"'s start (AGL-3761) asked
    // for it before the site existed, so it is born with it, in the same
    // transaction, and is not offered the start again.
    //
    // A starter picked from the marketplace (AGL-4049) is a choice too, the
    // more specific one: the site is born with that starter instead.
    //
    // An AI starter (phase 4) is the guided start itself, already offered:
    // the site is born empty for it.
    const starterChosen = !aiStarter && (body?.start === 'starter' || starterChoice !== null)
    const guidedStart =
      aiStarter !== null ||
      (!starterChosen &&
        (await guidedStartOffered({
          orgId: orgMembership.orgId,
          org,
          host: { enabledPlugins: [...NEW_SITE_ENABLED_PLUGINS] },
          member: orgMembership.member,
          staff: decoded['staff'] === true,
        })))
    // "Start in preview" (AGL-4086): the person's choice when they made one,
    // else in preview for a site brought in from somewhere else
    // (`start: 'import'`) and public for every other start.
    const preview = sitePreviewForCreate(body)
    // The chosen style's look (AGL-4049), for a site born with the starter:
    // the plugin that designed the looks answers it (`core.site-style-looks`).
    // No plugin, or no look for the style, and the site keeps the default
    // theme; the choice is recorded either way.
    // And the site the style starts (2026-12-01): the page its card pictures,
    // which the site is born with in place of the default one. Without it the
    // site is the default starter in the style's look, as before.
    let style: SiteStyleInstall | null = null
    if (styleId !== null) {
      let theme: SiteStyleInstall['theme'] = null
      let starter: SiteStyleInstall['starter'] = null
      if (!guidedStart && !starterInstall && isSiteStyleId(styleId)) {
        await registerPluginServerDeclarations().catch((error: unknown) => {
          console.error('[hosts/create] plugin declarations failed', error)
        })
        const looks = resolveSiteStyleLooks()
        ;[theme, starter] = await Promise.all([
          (looks?.look(styleId) ?? Promise.resolve(null)).catch((error: unknown) => {
            console.error('[hosts/create] style look failed', error)
            return null
          }),
          (looks?.starter?.(styleId) ?? Promise.resolve(null)).catch((error: unknown) => {
            console.error('[hosts/create] style starter failed', error)
            return null
          }),
        ])
      }
      style = { id: styleId, theme, ...(starter ? { starter } : {}) }
    }
    // How it was started, as the site records it (AGL-4049).
    const start: HostStarterStart =
      body?.start === 'import' ? 'import' : guidedStart ? 'ai' : 'starter'
    const claim = await claimHostForOrg({
      firestore,
      orgId: orgMembership.orgId,
      displayName,
      subdomain,
      org,
      starter: starterInstall ?? !guidedStart,
      preview,
      ...(style ? { style } : {}),
      ...(aiStarter ? { aiStarter } : {}),
      start,
      actor: { uid: decoded.uid, via: 'system:starter' },
    })
    // Lost the subdomain to a concurrent create between the pre-check above
    // and the transaction's commit (AGL-2465). The console has no idempotency
    // key, so this is the only thing standing between a double-submit and two
    // sites on one address. Same 409 body the pre-check returns, so the Setup
    // page's existing handling covers it with no client change.
    if (!claim.allowed && claim.conflict === true) {
      return Response.json(
        {
          error: 'That subdomain is taken',
          suggestions: suggestSubdomains(subdomain),
        },
        { status: 409 },
      )
    }
    if (!claim.allowed) {
      return Response.json({
        error:
          `Site limit reached (${claim.limit}) — upgrade or add extra ` +
          'sites from Billing',
      }, { status: 403 })
    }
    const hostId = claim.hostId
    // The products or posts the style's Home page lists (2026-12-01): a
    // store's or a blog's starter writes them beside its pages, before the
    // site is first seen. Never fails the create: what the plan or the site
    // does not admit is left out, and the listing shows its empty state.
    if (style?.starter && styleId !== null) {
      await resolveSiteStyleLooks()
        ?.records?.(styleId, {
          orgId: orgMembership.orgId,
          hostId,
          uid: decoded.uid,
          siteName: displayName,
          org: (org ?? null) as Readonly<Record<string, unknown>> | null,
          now: new Date(),
        })
        .catch((error: unknown) => {
          console.error('[hosts/create] style records failed', error)
        })
    }
    // The plugins' questions the person answered in Create site (AGL-4061):
    // each handed to its plugin, where that plugin runs on the new site. The
    // site exists already, so an answer that does not apply never fails the
    // create; the plugin's own pages ask again.
    const answers = readSiteCreateAnswers(body?.answers)
    if (answers) {
      await registerPluginServerDeclarations().catch((error: unknown) => {
        console.error('[hosts/create] plugin declarations failed', error)
      })
      await applySiteCreateAnswers(
        answers,
        { orgId: orgMembership.orgId, hostId, uid: decoded.uid },
        resolveHostEnabledPlugins(org as { enabledPlugins?: string[] } | null, {
          enabledPlugins: [...NEW_SITE_ENABLED_PLUGINS],
        }),
        (pluginId, error) => console.error('[hosts/create] answer failed', pluginId, error),
      )
    }
    // Sample data for every feature the site runs (AGL-4285): a few marked
    // records per plugin, so no screen starts empty. On unless the create
    // asked for none. Never fails the create; the samples send, charge and
    // count nothing, and one action on the site removes them.
    if (body?.sampleData !== false) {
      await registerPluginServerDeclarations().catch((error: unknown) => {
        console.error('[hosts/create] plugin declarations failed', error)
      })
      await seedNewSiteSampleData(
        { orgId: orgMembership.orgId, hostId, uid: decoded.uid, siteName: displayName, now: new Date() },
        resolveHostEnabledPlugins(org as { enabledPlugins?: string[] } | null, {
          enabledPlugins: [...NEW_SITE_ENABLED_PLUGINS],
        }),
      )
    }
    // The site's own first entry (AGL-118). Provisioning is exactly the class
    // of act the activity log never covered: the console's mutation points
    // wrote every save and delete, and nothing wrote the creates, so a site
    // built and then left alone had an empty feed and read as untouched.
    await logHostActivity(
      hostId,
      { uid: decoded.uid, email: decoded.email ? String(decoded.email) : null },
      'Created the site',
      { type: 'host', id: hostId, name: displayName },
    )
    // The starter's listing counts the install, an AI starter's too.
    // Best-effort by contract; a throw is caught anyway, since the site
    // already exists.
    if ((starterInstall || aiStarter) && starterSource?.installed) {
      await starterSource
        .installed(starterChoice, { orgId: orgMembership.orgId, uid: decoded.uid }, { hostId })
        .catch((error: unknown) => {
          console.error('[hosts/create] starter install count failed', error)
        })
    }
    // A workspace provisioned on the way here is announced exactly as one
    // made through `/api/orgs/create` is (AGL-3491): this is the door a
    // brand-new account most often takes, and it used to welcome nobody and
    // tell staff nothing. Then the site itself. Neither throws.
    const actorEmail = decoded.email ? String(decoded.email) : null
    const orgSlug = (org?.['slug'] as string | undefined) ?? null
    if (orgMembership.created === true) {
      await announceNewWorkspace({
        orgId: orgMembership.orgId,
        name: (org?.['name'] as string | undefined) ?? displayName,
        slug: orgSlug ?? '',
        owner: {
          uid: decoded.uid,
          email: actorEmail,
          displayName: resolveIdpDisplayName(decoded) || null,
          emailVerified: decoded.email_verified === true,
        },
        origin: headers.origin ?? `https://${headers.host}`,
        via: 'first-site',
      })
    }
    await announceNewSite({
      hostId,
      displayName,
      subdomain,
      orgSlug,
      createdBy: actorEmail,
      start: guidedStart
        ? 'guided-ai'
        : starterInstall
          ? 'marketplace-starter'
          : 'starter',
      style: styleId === SITE_STYLE_AUTO ? 'Pick for me' : (siteStyleOf(styleId)?.name ?? null),
    })
    // No starter seeding here (AGL-687). Starters render from the code
    // definitions and are copied in only when a user uses or edits one, so a
    // new site starts with an empty library and still gets every later
    // improvement to the starters it has not touched.
    // orgSlug lets the client route to /[orgSlug]/hosts/[host]/setup even when
    // the workspace was just auto-created for a first-time user (AGL-621), and
    // the route is keyed by the SUBDOMAIN, not the doc id (AGL-622) — so hand
    // back the subdomain too rather than making the caller guess.
    return Response.json(
      {
        hostId,
        subdomain,
        orgId: orgMembership.orgId,
        orgSlug: org?.['slug'] ?? null,
        // Born without the starter, for the guided start (AGL-3594): the
        // client lands on the site with `?start=site` to offer it (AGL-3596).
        guidedStart,
        // Born in preview (AGL-4086), so the client does not report a site
        // nobody can see as published.
        preview,
        // The third org-creation door reports itself (AGL-2587). This route
        // auto-provisions a workspace for an account that holds none, and
        // nothing counted those: `org_created` is a browser event and the
        // creation happens here, on the server, where there is no gtag and no
        // consent state to consult. So the fact travels back in the response
        // and the caller emits it through the same consent-gated transport as
        // every other event.
        orgCreated: orgMembership.created === true,
        // What the site was created with (AGL-4049), as the site records it:
        // the client reports it on `host_created`.
        starterChoice: claim.starterChoice ?? null,
        // The starter the site was created from (AGL-4049), when one was picked.
        // Its name is the listing's as the source described it, so the
        // landing can say what the site was made from.
        ...(starterChoice
          ? {
              starter: {
                listingId: starterChoice.listingId,
                version: starterChoice.version ?? null,
                displayName: (starterInstall?.listing ?? aiStarter)?.displayName ?? 'Starter',
              },
            }
          : {}),
      },
      { status: 200 },
    )
  } catch (error) {
    // A refused credential is a 401, not a fault of ours (AGL-1993). Null
    // for anything else, so a real failure keeps the answer below.
    const unauthenticated = invalidIdTokenResponse(error)
    if (unauthenticated) return unauthenticated
    // AGL-2265. This route can create a workspace on the way to creating a
    // site (`ensureOrgForUser` for an account that holds none), so the
    // free-workspace ceiling is reachable from here too. Answering with the
    // ceiling's own copy beats a 500 that says "Site creation failed" when
    // the site was never the problem.
    const capped = freeWorkspaceCapRefusalResponse(error)
    if (capped) return capped
    console.error(error)
    const incomplete = error instanceof HostRegistrationIncompleteError
    // Nothing was claimed and a second try can succeed: contention the admin
    // SDK's own transaction retries did not clear, an unreachable backend, a
    // deadline (AGL-3734). Answered 503 with copy the dialog shows as is,
    // after the report below. A claimed site is never this branch: it exists,
    // and "try again" there means the resume path, not a fresh create.
    const transient = !incomplete && isTransientFirestoreError(error)
    // Reported, not only logged (AGL-1921, AGL-3689). `onRequestError` fires for an
    // UNCAUGHT throw and this one is caught, and the log drain forwards the
    // status line but never a `console.error`, so the 2026-10-08 500 reached
    // the alert as START/END/REPORT with no error in sight. The site can
    // already exist by the time this runs — a failure after the claim — so
    // the reason is the one thing triage cannot reconstruct afterwards.
    await reportServerError(
      {
        message: error instanceof Error ? error.message : String(error),
        stack: error instanceof Error ? error.stack : undefined,
        route: '/api/hosts/create',
        routeType: 'route',
        method: 'POST',
      },
      { service: 'console-web' },
    )
    if (incomplete) {
      return Response.json(
        {
          error:
            'Your site was created but its setup did not finish. Select ' +
            'Create again with the same address to finish it.',
          hostId: error.hostId,
        },
        { status: 500 },
      )
    }
    if (transient) {
      return Response.json(
        { error: 'Site creation is busy right now. Wait a few seconds and try again.' },
        { status: 503, headers: { 'Retry-After': '5' } },
      )
    }
    return Response.json({ error: 'Site creation failed' }, { status: 500 })
  }
}

export const dynamic = 'force-dynamic'
export { handler as POST }
