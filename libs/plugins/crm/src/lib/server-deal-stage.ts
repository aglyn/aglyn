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

/**
 * `POST /api/crm/deal-stage` — the one writer of a deal's stage (AGL-2598).
 *
 * ## Why a route, when a deal's other fields are written from the browser
 *
 * A deal's title, amount and owner are edited client-direct against the
 * Firestore rules. Its stage is not: the rules refuse a client update to the
 * stage and the fields written with it (`dealStageUnchanged`, AGL-4047), so
 * `crm.moveStages` below is a gate nothing gets around. And a move has to be
 * HEARD: a move between stages, a
 * win and a loss are the three moments an automation wants — "when a deal is
 * won, email the owner", "when one reaches negotiation, file a task" — and a
 * workflow only fires on an event the tenant runtime emits. A stage written
 * by the browser would be a fact nothing could react to. So every surface
 * that moves a deal calls here, and this handler updates the document and
 * then emits `dealStageChanged`, `dealWon` or `dealLost` with a flat payload
 * a workflow filter can read.
 *
 * ## Who may call it
 *
 * Three gates, in the order the cheapest fails first:
 *
 *  1. A verified Firebase session — the console's `authorizedFetch` puts the
 *     id token on every call.
 *  2. "Move contacts and deals between stages" (`crm.moveStages`, AGL-4047)
 *     ON THIS SITE: its preset is the member's role on the site, the Admin and
 *     Editor this asked for, and a custom role, the member's own permissions
 *     or the site's toggle can then decide it.
 *  3. The `data.manage` permission in the org — the key the whole CRM is
 *     gated on, resolved through the custom-role and per-member layers by
 *     `memberHasOrgPermission`, because a member document alone cannot say
 *     what a custom role took away.
 *
 * And then the deal has to be VISIBLE to the site: its `visibleTo` must
 * intersect the scope tokens a contact captured on this site would carry.
 * The Admin SDK evaluates no rules, so without this check an editor of one
 * site in an agency could move another client's deals by id.
 *
 * ## The organization variant (AGL-2634)
 *
 * `{ orgId, dealId, … }` instead of a site: the org-level hub's board. The
 * caller is authorized by the ORG — an org-wide member holding
 * `data.manage`, the org hub's own gate, and `crm.moveStages`, which follows
 * it until someone decides it — and no visibility check is made,
 * because an org-wide member reads every row the org holds. The event
 * still goes to the deal's own capturing site, which is where the
 * automations that listen for it live; a deal no site captured has none to
 * tell. And the act is logged in the org's feed, since there is no one
 * site's feed it happened in.
 *
 * ## What it writes
 *
 * `stageId`, `status` (from the target stage's `kind`, never from the body),
 * `stageChangedAtMs`, `closedAtMs` (set on a close, cleared on a reopen) and
 * `lostReason` (kept on a loss, removed on anything else). And, as Salesforce
 * does on a stage change (AGL-3516), the target stage's `forecastCategory`
 * stamped onto the deal and its `probability` override cleared, so the deal
 * forecasts at the new stage's odds — the deal page may set either again
 * afterwards (`dealStageMoveFields`). A move to the
 * stage the deal is already in writes nothing and emits nothing — an
 * automation must not fire twice because a card was dropped where it was.
 *
 * ## A won deal makes its contact a customer (AGL-2641)
 *
 * A win is the same fact as a purchase — the business has decided this
 * person bought — and an order already floors a contact's lifecycle stage
 * at `customer` on capture. So the transition INTO `won` applies the same
 * floor to the contact the deal names, in the same write path, behind no
 * setting: `floorContactLifecycleStage` fills an empty stage or advances an
 * earlier one inside the facet of the site the deal was made on, and never
 * moves anybody back — a customer stays a customer, an evangelist an
 * evangelist. When the stage did move, `contactStageChanged` is announced
 * after `dealWon`, so an automation keyed on "became a customer" hears it,
 * and the org's activity line says so. A failure to write the contact does
 * not undo the win: the deal is already closed, and the response reports
 * `customer: null` rather than a 500 for a stage change that did happen.
 */

import {
  CRM_COLLECTIONS,
  type CrmDeal,
  type CrmPipeline,
  dealStageById,
  dealStageMoveFields,
  hostScopeToken,
  ORG_SCOPE_TOKEN,
  type PluginApiHandler,
} from '@aglyn/aglyn/server'
import {
  consentGroupForSite,
  firebaseAdmin,
  getOrgForHost,
  logOrgActivity,
  memberHasOrgPermission,
  memberHasPermissionOnHost,
  resolveOrgMembership,
} from '@aglyn/tenant-data-admin'
import { isRefusedIdToken } from '@aglyn/tenant-data-admin/server/id-token-refusal'
import {
  type ContactLifecycleFloor,
  floorContactLifecycleStage,
} from './server/contact-lifecycle-floor'
import { emitHostEvent } from '@aglyn/tenant-runtime'
import { isSampleRecord } from '@aglyn/aglyn/plugin-manager/plugin-sample-data'
import { FieldValue } from 'firebase-admin/firestore'
import {
  closingStage,
  dealEventName,
  dealEventPayload,
} from './model/deal-board-model'
import { CRM_MOVE_STAGES_REFUSAL } from './model/crm-permissions'
import { authorizeOrgStageMover, readCrmRouteScope } from './server/org-caller'
import { crmSuiteRefusal } from './server/suite-gate'

/** The most a lost reason may carry — a sentence or two, not a post-mortem. */
export const LOST_REASON_MAX = 500

export const crmDealStageHandler: PluginApiHandler = async (req, res) => {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return res.status(405).json({ error: 'Method not allowed' })
  }

  const routeScope = readCrmRouteScope(req.body as Record<string, unknown>)
  const dealId = String(req.body?.dealId ?? '').trim()
  const stageId =
    typeof req.body?.stageId === 'string' ? req.body.stageId.trim() : ''
  const status = req.body?.status
  const closing = status === 'won' || status === 'lost' ? status : null
  const lostReason = String(req.body?.lostReason ?? '')
    .trim()
    .slice(0, LOST_REASON_MAX)
  if (!routeScope || !dealId) {
    return res.status(400).json({ error: 'Missing hostId or dealId' })
  }
  if (!stageId && !closing) {
    return res.status(400).json({
      error: 'Name a stageId to move to, or a status of won or lost.',
    })
  }

  /*
   * Who is calling, and the org whose deal it is. The site variant
   * resolves the org from the site and the caller's role on it; the org
   * variant is authorized by the org itself, and the site the body may
   * name beside it is not consulted — the deal's own site, read off the
   * document, is the one its event goes to.
   */
  let orgId: string
  let org: Record<string, unknown>
  let actor: { uid: string; email: string | null } | null = null
  // Who moved the deal, at either level, for the runs it sets off (AGL-3376).
  let eventActor: { uid: string; email: string | null }
  if (routeScope.level === 'org') {
    const caller = await authorizeOrgStageMover(
      req,
      routeScope.orgId,
      'Moving a deal at the organization level requires the "Manage data" ' +
        'permission across the whole workspace.',
    )
    if (caller.ok === false) {
      return res.status(caller.status).json({ error: caller.error })
    }
    orgId = caller.orgId
    org = caller.org as Record<string, unknown>
    actor = { uid: caller.uid, email: caller.email }
    eventActor = actor
  } else {
    const authorization = String(req.headers.authorization ?? '')
    const idToken = authorization.startsWith('Bearer ')
      ? authorization.slice('Bearer '.length)
      : ''
    if (!idToken) {
      return res.status(401).json({ error: 'Unauthenticated' })
    }
    let uid: string
    try {
      const decoded = await firebaseAdmin.app().auth().verifyIdToken(idToken)
      uid = decoded.uid
      eventActor = {
        uid,
        email: typeof decoded.email === 'string' ? decoded.email : null,
      }
    } catch (error) {
      // A refused credential is the caller's 401; a failure to check one is
      // ours and keeps a 5xx (AGL-2852).
      if (isRefusedIdToken(error)) return res.status(401).json({ error: 'Unauthenticated' })
      console.error('[crm] deal-stage could not verify the caller', error)
      return res.status(500).json({ error: 'The sign-in could not be checked. Try again.' })
    }

    const owner = await getOrgForHost(routeScope.hostId).catch(() => null)
    if (!owner) {
      return res.status(404).json({
        error: 'This site has no organization, so it has no deals.',
      })
    }
    const membership = await resolveOrgMembership(uid, owner.orgId).catch(
      () => null,
    )
    const member = membership?.member
    if (!(await memberHasPermissionOnHost(owner.orgId, routeScope.hostId, member, 'crm.moveStages' as never))) {
      return res.status(403).json({ error: CRM_MOVE_STAGES_REFUSAL })
    }
    if (!(await memberHasOrgPermission(owner.orgId, member, 'data.manage'))) {
      return res.status(403).json({
        error: 'Moving a deal requires the "Manage data" permission.',
      })
    }
    orgId = owner.orgId
    org = owner.org as Record<string, unknown>
  }

  // Deals are the CRM suite's, at either level (AGL-2787).
  const suite = crmSuiteRefusal(org, 'Moving a deal through its pipeline')
  if (suite) return res.status(suite.status).json(suite.body)

  const firestore = firebaseAdmin.app().firestore()
  const orgRef = firestore.collection('orgs').doc(orgId)
  const dealRef = orgRef.collection(CRM_COLLECTIONS.deals).doc(dealId)
  const dealSnapshot = await dealRef.get()
  if (!dealSnapshot.exists) {
    return res.status(404).json({ error: 'Unknown deal' })
  }
  const deal = dealSnapshot.data() as CrmDeal

  if (routeScope.level === 'site') {
    const group = await consentGroupForSite(routeScope.hostId, org)
    const readable = new Set<string>([
      ORG_SCOPE_TOKEN,
      ...group.hostIds.map(hostScopeToken),
    ])
    if (!(deal.visibleTo ?? []).some((token) => readable.has(token))) {
      return res.status(403).json({ error: 'This deal is not visible to this site.' })
    }
  }

  const pipelineSnapshot = await orgRef
    .collection(CRM_COLLECTIONS.pipelines)
    .doc(String(deal.pipelineId ?? ''))
    .get()
  if (!pipelineSnapshot.exists) {
    return res.status(409).json({
      error: "This deal's pipeline no longer exists, so it has no stages to move to.",
    })
  }
  const pipeline = pipelineSnapshot.data() as CrmPipeline
  const target = stageId
    ? dealStageById(pipeline, stageId)
    : closingStage(pipeline, closing as 'won' | 'lost')
  if (!target) {
    return res.status(400).json({
      error: stageId
        ? 'This pipeline has no such stage.'
        : `This pipeline has no ${closing} stage.`,
    })
  }

  const previousStageId = String(deal.stageId ?? '')
  const nextStatus = target.kind
  if (target.id === previousStageId && deal.status === nextStatus) {
    return res.status(200).json({
      ok: true,
      dealId,
      stageId: target.id,
      status: nextStatus,
      previousStageId,
      event: null,
    })
  }

  const nowMs = Date.now()
  await dealRef.update({
    stageId: target.id,
    status: nextStatus,
    stageChangedAtMs: nowMs,
    closedAtMs: nextStatus === 'open' ? null : nowMs,
    lostReason: nextStatus === 'lost' ? lostReason : FieldValue.delete(),
    ...dealStageMoveFields(target),
    updatedAt: new Date(),
  })

  const event = dealEventName(nextStatus)
  // The site whose automations hear the move: the mounted site, or at the
  // organization level the deal's own — a deal no site captured has none. A
  // new site's sample deal (AGL-4285) moves on the board and is heard by no
  // automation, so nothing is sent or fired for it.
  const sample = isSampleRecord(deal as { sample?: unknown })
  const eventHostId =
    routeScope.level === 'site' ? routeScope.hostId : String(deal.hostId ?? '').trim()

  /*
   * The customer floor, on the transition into `won` alone: a move between
   * open stages, a loss and a reopen say nothing about whether the person
   * bought. The facet written is the site's the deal was made on — under
   * a site the mounted one, at the organization level the deal's own, and
   * for a deal no site captured the person's own capturing site.
   */
  let customer: ContactLifecycleFloor | null = null
  const contactId = String(deal.contactId ?? '').trim()
  if (nextStatus === 'won' && contactId) {
    customer = await floorContactLifecycleStage({
      contactRef: orgRef.collection('contacts').doc(contactId),
      org,
      hostId: eventHostId || null,
      floor: 'customer',
    }).catch((error: unknown) => {
      console.error('[crm] deal-stage: the customer floor failed', dealId, contactId, error)
      return null
    })
  }
  const becameCustomer = customer?.outcome === 'advanced'

  if (eventHostId && !sample) {
    await emitHostEvent(
      eventHostId,
      event,
      dealEventPayload(
        dealId,
        {
          ...deal,
          stageId: target.id,
          lostReason: nextStatus === 'lost' ? lostReason : undefined,
        },
        previousStageId,
      ),
      { actor: { kind: 'member', ...eventActor } },
    )
  }
  if (customer?.outcome === 'advanced' && !sample) {
    // The stage change is the win's effect, announced after its cause, to
    // the site whose facet moved — the same site as the win's, unless no
    // site captured the deal and the person's own site holds the stage.
    await emitHostEvent(
      customer.hostId,
      'contactStageChanged',
      {
        contactId: customer.contactId,
        email: customer.email,
        lifecycleStage: customer.lifecycleStage,
        previousStage: customer.previousStage,
      },
      { actor: { kind: 'member', ...eventActor } },
    )
  }
  if (actor) {
    await logOrgActivity(
      orgId,
      actor,
      nextStatus === 'won'
        ? becameCustomer
          ? 'Marked deal won — contact now a customer'
          : 'Marked deal won'
        : nextStatus === 'lost'
          ? 'Marked deal lost'
          : `Moved deal to ${target.name}`,
      { type: 'deal', id: dealId, name: String(deal.title ?? '') },
    )
  }

  return res.status(200).json({
    ok: true,
    dealId,
    stageId: target.id,
    status: nextStatus,
    previousStageId,
    event,
    /*
     * What the win did to the contact: the stage it now holds and whether
     * this call raised it. `null` on anything but a win, on a deal that
     * names no contact, and on a contact write that failed.
     */
    customer:
      customer && (customer.outcome === 'advanced' || customer.outcome === 'held')
        ? {
            contactId: customer.contactId,
            lifecycleStage: customer.lifecycleStage,
            advanced: customer.outcome === 'advanced',
          }
        : null,
  })
}
