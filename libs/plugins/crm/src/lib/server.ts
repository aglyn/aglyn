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
 * The Contacts plugin's SERVER half (AGL-2595).
 *
 * Contacts CRM v1 had none: every console write was client-direct against
 * the Firestore rules, and the one server path that creates a contact —
 * `upsertHostContact` — belongs to the capture doors, not to this plugin.
 * v2 needs a server for the things a browser must not do alone: an import
 * that dedupes forty thousand rows, a bulk action over a selection, an
 * auto-association of contacts to companies by domain. Each of those lands
 * as a `crm/<route>` handler registered here.
 *
 * `crm/ping` exists so the wiring is PROVEN rather than assumed:
 * `plugins.config.json` names this module's register function and the
 * `crm` API prefix, the generated server manifest loads this file, and the
 * console's `/api/[...pluginApi]` dispatcher reaches the handler. A plugin
 * whose first real route also had to be its first wiring test would have
 * two things to debug at once.
 *
 * The real routes are the writes with a side effect outside the document:
 * `crm/contact-stage` (AGL-2605) exists for the EVENT — `contactStageChanged`
 * can only be emitted by a server path that performed the write, so a record
 * page that moved the stage client-direct would move the person and tell no
 * automation; the task routes (AGL-2599) carry an assignee's notification and
 * the `taskCompleted` event. Every CRM file is imported through the
 * transfer framework (AGL-3527, AGL-3528, `transfer/`), whose writes go
 * through the same doors every other server path uses.
 * `crm/deal-stage` (AGL-2598) is the one writer of a deal's stage, won and lost,
 * because a stage change is what automations listen for (`server-deal-stage.ts`).
 * `crm/contacts-create` (AGL-2596) is a person typed into the console by a
 * member of the team — a server route because the dedupe against every
 * holder's rows and the audience band are judgments the browser cannot make.
 * `crm/contact-update` (AGL-2804) is every other write to a contact's facets:
 * the rules cannot tell one field of a holder's facet from another, so they
 * leave a client nothing there, and the plan is asked here about the fields
 * a save carries. `crm/contact-remove` (AGL-3338) is a holder letting a
 * contact go: the refusals the document holds are kept, which a client
 * write could not be trusted to do.
 */

import { registerDealFigureReaders } from './server/deal-figures'
import { registerPeopleFigureReader } from './server/people-figures'
import {
  CONTACT_ERASED_MESSAGE,
  CONTACT_FIELDS_MAX_PER_ORG,
  contactFacetPath,
  composeContactName,
  type ContactCustomValue,
  type ContactFieldDefinition,
  CRM_COLLECTIONS,
  CRM_SALUTATION_PICKLIST,
  crmReadTokens,
  isContactLifecycleStage,
  isOrgWideMember,
  judgeCrmPicklistValue,
  normalizeAddress,
  normalizeContactEmail,
  normalizePhone,
  type AglynPostalAddress,
  type PluginApiHandler,
  type PluginApiRequest,
  readContactFacet,
  readCrmCustomInput,
  registerPluginApiRoute,
  registerPluginJob,
  visibleToHost,
} from '@aglyn/aglyn/server'
import {
  consentGroupForSite,
  firebaseAdmin,
  getOrgForHost,
  logHostActivity,
  memberHasOrgPermission,
  orgDataCollectionForHost,
  resolveOrgMembership,
  restampCrmListFieldsAt,
} from '@aglyn/tenant-data-admin'
import { isRefusedIdToken } from '@aglyn/tenant-data-admin/server/id-token-refusal'
import { emitHostEvent } from '@aglyn/tenant-runtime'
import { isSampleRecord } from '@aglyn/aglyn/plugin-manager/plugin-sample-data'
import { ORG_CONTACT_HOLDER_ID } from '@aglyn/aglyn/app-utils/contacts'
import { holdsStampedSiteKey } from '@aglyn/aglyn/app-utils/host-permissions'
import { crmDefaultScopeOf } from '@aglyn/aglyn/app-utils/crm'
import { logOrgActivity } from '@aglyn/tenant-data-admin/server/organizations'
import { contactPrimaryGroup } from './model/contact-holder'
import { addContactByHand } from './server/add-contact-by-hand'
import { authorizeOrgStageMover, readOrgForCreate } from './server/org-caller'
import { CRM_MOVE_STAGES_REFUSAL, CRM_MOVE_STAGES_SITE_ROLE_PRESET } from './model/crm-permissions'
import { captureHostContact } from './server/capture-host-contact'
import { FieldValue } from 'firebase-admin/firestore'
import { CRM_API_ROUTES } from './constants/api-routes'
import { registerCrmServerDeclarations } from './declarations.server'
import { BUNDLE_ID } from './constants/bundle-common'
import { CRM_NEXT_ACTIVITY_ROUTE } from './model/next-activity'
import { CRM_LIST_FIELDS_ROUTE } from './model/list-fields'
import { CRM_LEAD_SOURCE_VALUES_ROUTE, CRM_PICKLIST_VALUES_ROUTE } from './model/picklist-values'
import { CRM_TASK_ROUTES } from './model/task-routes'
import { crmNextActivityHandler } from './server/next-activity-routes'
import { crmListFieldsHandler } from './server/list-fields-routes'
import { crmLeadSourceValuesHandler, crmPicklistValuesHandler } from './server/picklist-values'
import { registerCrmRecordEmailStateWriter } from './server/record-email-state'
import { registerCrmRecordTimelineWriter } from './server/record-timeline'
import { crmTaskCompleteHandler, crmTaskSaveHandler } from './server/task-routes'
import { crmDealStageHandler } from './server-deal-stage'
import { crmEmailSendHandler } from './server/email-send'
import { CRM_EMAIL_CHECK_ROUTE, crmEmailCheckHandler } from './server/email-check'
import { leadConvertHandler } from './server/lead-convert'
import { leadCreateHandler } from './server/lead-create'
import {
  CONTACT_EMAIL_HISTORY_ROUTE,
  contactEmailHistoryHandler,
} from './server/contact-email-history'
import { CONTACTS_MERGE_ROUTE, contactsMergeHandler } from './server/contacts-merge'
import { CRM_ERASE_PERSON_ROUTE, crmErasePersonHandler } from './server/erase-person'
import { CRM_ORG_ACTIVITY_ROUTE, crmOrgActivityHandler } from './server/org-activity'
import { CRM_INBOUND_ADDRESS_ROUTE, crmInboundAddressHandler } from './server/inbound-address'
import { crmCompanyDeleteHandler } from './server/company-delete'
import { crmSharingHandler } from './server/crm-sharing'
import { CRM_SHARING_ROUTE } from './model/crm-sharing'
import { CONTACT_PHONE_REFUSAL, normalizeTags, typed } from './server/contact-profile'
import { crmContactUpdateHandler, readContactCreateProfile } from './server/contact-update'
import { readCrmPicklist } from './server/read-picklist'
import { crmContactRemoveHandler } from './server/contact-remove'
import {
  CRM_EMAIL_TEMPLATE_DUPLICATE_ROUTE,
  crmEmailTemplateDuplicateHandler,
} from './server/email-template-duplicate'
import { registerCrmRecordFactsReaders } from './server/record-facts'
import { crmSuiteRefusal } from './server/suite-gate'
import {
  CRM_RECIPE_INSTALL_ROUTE,
  CRM_RECIPE_STATUS_ROUTE,
  crmRecipeInstallHandler,
  crmRecipeStatusHandler,
} from './server/recipe-routes'

/*==========================================
 * Finishes what a change to a workspace's sites left of keeping the CRM's
 * "all sites except…" sharing level (AGL-4047, `server/crm-sharing-runs.ts`).
 * A run document exists only while work is left, so a quiet beat costs one
 * read.
 *=========================================*/
registerPluginJob({
  pluginId: BUNDLE_ID,
  name: 'continue-sharing-runs',
  intervalMinutes: 5,
  description:
    'Finish keeping CRM records shared with all sites except some in step ' +
    'with the sites in their workspace.',
  lockdown: {
    scope: 'platform',
    reason:
      'Rewrites which sites an org-owned CRM record names at orgs/{orgId}/… ' +
      'and resolves no host. A locked site named on a record serves nothing ' +
      'because of it, since the lock stops the serving, and taking a site ' +
      'off a list is the direction a lock points.',
  },
  handler: async () => {
    const { resumeCrmSharingRuns } = await import('./server/crm-sharing-runs')
    const tally = await resumeCrmSharingRuns()
    if (tally.droppedAfterFailing) {
      console.error(`crm sharing runs: gave up on ${tally.droppedAfterFailing} after repeated failures`)
    }
  },
})

/**
 * `GET /api/crm/ping` → `{ ok: true, plugin: 'crm' }`.
 *
 * No auth, no host, no data: it answers whether the plugin's server bundle
 * was loaded and its routes registered, which is a fact about the process
 * and not about any org. Anything that reads a document goes behind the
 * same session and role checks the other plugins' console routes use.
 */
export const crmPingHandler: PluginApiHandler = (req, res) => {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET')
    res.status(405).json({ error: 'Method not allowed' })
    return
  }
  res.status(200).json({ ok: true, plugin: BUNDLE_ID })
}

type Refusal = { ok: false; status: number; error: string }

/**
 * Who is calling, and whether they may move this site's contacts between
 * stages.
 *
 * A bearer ID token, verified, and "Move contacts and deals between stages"
 * (`crm.moveStages`, AGL-4047) on the host document: the site's stamp, else the
 * preset of the member's site role, the Admin and Editor this asked for. A
 * contact is a site's business record, so the site's own access is the right
 * authority; org-wide reach is not required.
 */
async function authorizeSiteStageMover(
  req: PluginApiRequest,
  hostId: string,
): Promise<{ ok: true; uid: string; email: string | null } | Refusal> {
  const authorization = String(req.headers.authorization ?? '')
  const idToken = authorization.startsWith('Bearer ')
    ? authorization.slice('Bearer '.length)
    : undefined
  if (!idToken) return { ok: false, status: 401, error: 'Unauthenticated' }
  let uid: string
  let email: string | null
  try {
    const decoded = await firebaseAdmin.app().auth().verifyIdToken(idToken)
    uid = decoded.uid
    email = typeof decoded.email === 'string' ? decoded.email : null
  } catch (error) {
    // A refused credential is the caller's 401; a failure to check one is
    // ours and keeps a 5xx (AGL-2852).
    if (isRefusedIdToken(error)) return { ok: false, status: 401, error: 'Unauthenticated' }
    console.error('[crm] the site editor could not be verified', error)
    return { ok: false, status: 500, error: 'The sign-in could not be checked. Try again.' }
  }
  const hostSnapshot = await firebaseAdmin
    .app()
    .firestore()
    .collection('hosts')
    .doc(hostId)
    .get()
  if (!hostSnapshot.exists) {
    return { ok: false, status: 404, error: 'Unknown site' }
  }
  if (!holdsStampedSiteKey(hostSnapshot, uid, 'crm.moveStages', CRM_MOVE_STAGES_SITE_ROLE_PRESET)) {
    return { ok: false, status: 403, error: CRM_MOVE_STAGES_REFUSAL }
  }
  return { ok: true, uid, email }
}

/**
 * `POST /api/crm/contact-stage` with `{ hostId, contactId, lifecycleStage }`.
 *
 * Writes the stage into THIS site's facet on the contact — a dotted
 * `update()`, never a top-level field, because the row is shared by every
 * site in the org and a stage is one holder's reading of the person — and
 * then announces `contactStageChanged` with the stage it replaced.
 *
 * A stage set to what it already is writes nothing and announces nothing:
 * the response says `changed: false`, and no automation listening for a
 * change hears one that did not happen.
 *
 * `lifecycleStage: null` CLEARS the stage (AGL-2804). A facet is the
 * server's to write, so "not placed yet" comes through the route that owns
 * the stage rather than as a client-direct delete, and it is refused to a
 * plan without the suite the way a move is. There is no event for "no
 * stage", so a clear announces nothing; an empty string names no stage and
 * is refused like any other the list does not have.
 *
 * The contact is looked up by id and then checked against `visibleTo`,
 * because the Admin SDK evaluates no rules: a caller who can edit site A
 * must not be able to restage a contact only site B holds by guessing its
 * id, and the scoped query the list uses is not available to a `doc()` read.
 */
export const contactStageHandler: PluginApiHandler = async (req, res) => {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    res.status(405).json({ error: 'Method not allowed' })
    return
  }
  const hostId = String(req.body?.hostId ?? '').trim()
  const orgId = String(req.body?.orgId ?? '').trim()
  const contactId = String(req.body?.contactId ?? '').trim()
  const requested: unknown = req.body?.lifecycleStage
  if ((!hostId && !orgId) || !contactId) {
    res.status(400).json({ error: 'Missing hostId or contactId' })
    return
  }
  // `null` clears the stage; anything else has to be one of the list's.
  const clearing = requested === null
  const lifecycleStage = clearing
    ? ''
    : isContactLifecycleStage(requested)
      ? requested
      : null
  if (lifecycleStage === null) {
    res.status(400).json({ error: 'Pick a lifecycle stage' })
    return
  }
  /*
   * A person no site holds is staged at the organization level (AGL-4122): the
   * stage is in their org-held facet, and no site has an automation to tell.
   */
  if (!hostId) {
    const caller = await authorizeOrgStageMover(
      req,
      orgId,
      'Moving a contact’s stage requires the "Manage data" permission.',
    )
    if (caller.ok === false) {
      res.status(caller.status).json({ error: caller.error })
      return
    }
    try {
      const suite = crmSuiteRefusal(caller.org, "Moving a contact's lifecycle stage")
      if (suite) {
        res.status(suite.status).json(suite.body)
        return
      }
      const snapshot = await firebaseAdmin
        .app()
        .firestore()
        .collection('orgs')
        .doc(orgId)
        .collection('contacts')
        .doc(contactId)
        .get()
      if (!snapshot.exists) {
        res.status(404).json({ error: 'Unknown contact' })
        return
      }
      const data = snapshot.data() as Record<string, unknown>
      const groupId =
        contactPrimaryGroup(data, caller.org as Record<string, unknown>).groupId ||
        ORG_CONTACT_HOLDER_ID
      const previousStage = readContactFacet(data, groupId).lifecycleStage ?? ''
      if (previousStage === lifecycleStage) {
        res.status(200).json({ ok: true, changed: false, lifecycleStage, previousStage })
        return
      }
      await snapshot.ref.update({
        [contactFacetPath(groupId, 'lifecycleStage')]: clearing
          ? FieldValue.delete()
          : lifecycleStage,
        updatedAt: FieldValue.serverTimestamp(),
      })
      await restampCrmListFieldsAt(snapshot.ref, 'contacts')
      res.status(200).json({ ok: true, changed: true, lifecycleStage, previousStage })
    } catch (error) {
      console.error('[crm] contact-stage failed', orgId, contactId, error)
      res.status(500).json({ error: 'The stage could not be changed' })
    }
    return
  }
  const caller = await authorizeSiteStageMover(req, hostId)
  if (caller.ok === false) {
    res.status(caller.status).json({ error: caller.error })
    return
  }
  try {
    // A lifecycle stage is the suite's (AGL-2787) — see `suite-gate.ts`.
    const owner = await getOrgForHost(hostId)
    if (!owner) {
      res.status(404).json({ error: 'Unknown site' })
      return
    }
    const suite = crmSuiteRefusal(owner.org, "Moving a contact's lifecycle stage")
    if (suite) {
      res.status(suite.status).json(suite.body)
      return
    }
    const contactsRef = await orgDataCollectionForHost(hostId, 'contacts')
    const snapshot = await contactsRef.doc(contactId).get()
    if (!snapshot.exists || !visibleToHost(snapshot.get('visibleTo'), hostId)) {
      res.status(404).json({ error: 'Unknown contact' })
      return
    }
    const group = await consentGroupForSite(hostId)
    const facet = readContactFacet(
      snapshot.data() as Record<string, unknown>,
      group.groupId,
    )
    const previousStage = facet.lifecycleStage ?? ''
    if (previousStage === lifecycleStage) {
      res
        .status(200)
        .json({ ok: true, changed: false, lifecycleStage, previousStage })
      return
    }
    await snapshot.ref.update({
      [contactFacetPath(group.groupId, 'lifecycleStage')]: clearing
        ? FieldValue.delete()
        : lifecycleStage,
      updatedAt: FieldValue.serverTimestamp(),
    })
    // The stage is what the Contacts list filters by (AGL-3321).
    await restampCrmListFieldsAt(snapshot.ref, 'contacts')
    // Awaited, not floated: a serverless response ending cancels in-flight
    // work, and the event is the reason this route exists. A clear has none,
    // and nor has a new site's sample contact (AGL-4285): no automation hears it.
    if (!clearing && !isSampleRecord(snapshot.data())) {
      await emitHostEvent(
        hostId,
        'contactStageChanged',
        {
          contactId,
          email: String(snapshot.get('email') ?? ''),
          lifecycleStage,
          previousStage,
        },
        { actor: { kind: 'member', uid: caller.uid, email: caller.email } },
      )
    }
    res
      .status(200)
      .json({ ok: true, changed: true, lifecycleStage, previousStage })
  } catch (error) {
    console.error('[crm] contact-stage failed', hostId, contactId, error)
    res.status(500).json({ error: 'The stage could not be changed' })
  }
}

/**
 * What the create route says when the band refused (AGL-2596).
 *
 * The contacts list's own alert, in the past tense: the list says new
 * visitors are "no longer captured", and this says the one contact the
 * reader just tried to add was not. The remedy is the same sentence in both
 * places, so a reader who sees one and then the other is told one thing.
 */
export const CONTACT_BAND_FULL_MESSAGE =
  'Contact limit reached — this contact was not added. Upgrade in Billing ' +
  'to keep collecting.'

/**
 * `POST /api/crm/contacts-create` — a person added by hand (AGL-2596).
 *
 * Body: `{ hostId, email, name?, phone?, jobTitle?, companyName?,
 * companyId?, address?, ownerUid?, lifecycleStage?, tags?,
 * marketingConsent?, disclosedConsentGroup? }`, plus any of Salesforce's
 * standard contact fields `crm/contact-update` reads but the reports-to
 * (`CONTACT_CREATE_PROFILE_FIELDS`, AGL-3515) — read by the same rules, the
 * salutation judged against the org's list, and the holder's name composed
 * from a first and last name when either is given. Answers
 * `{ contactId, created }`: `created` is
 * false when the address already belonged to somebody, in which case what
 * was typed MERGES into the existing row — the dedupe the shared address
 * book exists for, and the reason a second "create" of one person is not
 * an error.
 *
 * ## Who may call it
 *
 * The caller's ID token, then `data.manage` on the site's org — the same key
 * the console surface itself is gated on, resolved through the same
 * three-layer permission read the members route uses. A scoped member is
 * admitted only for a site they reach: the rules would refuse a browser
 * write outside their tokens, and a server route that admitted it would be
 * a way round the rules rather than a service in front of them.
 *
 * ## What it refuses, and how
 *
 * A malformed email or phone number is a 400 with a sentence the drawer can
 * show under the field. The band is a 409 carrying the list's own wording:
 * it is not a bad request and not a server fault, it is the plan saying no,
 * and the drawer relays the sentence rather than inventing one.
 *
 * ## The company (AGL-2613)
 *
 * `companyId` is the picker's choice, and it is checked before anything is
 * written: the company has to exist and be visible to the capturing site's
 * scope, or a caller could file a person under a record they cannot open —
 * the same refusal the lead conversion makes. It reaches the upsert as
 * `facet.companyId`, which is where the link is kept in step with its mirror
 * and the company's contacts count; a merge onto somebody already at another
 * company is a MOVE there, not a second link. The stored company's own name
 * is what is echoed, over whatever the client sent, because the name on the
 * record is the company's and not the form's.
 *
 * ## What it writes beyond the upsert
 *
 * `upsertHostContact` takes the profile — phone, title, address, owner,
 * stage, company — and writes it into the capturing group's facet. The two
 * things it does not take are written here by DOTTED path afterwards: the
 * tags, which union into whatever the person already carried, and the
 * company name — the picked company's, or free text for a person filed
 * under a name no company record carries yet. Dotted paths because this is
 * an `update()`, and only an update reads a dot as a path — a nested object
 * here would replace the facet map and take every other holder's records
 * with it.
 */
export const crmContactsCreateHandler: PluginApiHandler = async (req, res) => {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    res.status(405).json({ error: 'Method not allowed' })
    return
  }

  const body = (req.body ?? {}) as Record<string, unknown>
  const hostId = typed(body['hostId'], 128)
  // The organization, for a person added there with no Source site (AGL-4122).
  const orgIdInBody = typed(body['orgId'], 128)
  if (!hostId && !orgIdInBody) {
    res.status(400).json({ error: 'Missing hostId' })
    return
  }
  // An address is optional, and one that was typed still has to be an address.
  const rawEmail = typed(body['email'], 320)
  const email = rawEmail ? normalizeContactEmail(rawEmail) : null
  if (rawEmail && !email) {
    res.status(400).json({ error: 'Enter a valid email address.' })
    return
  }
  const rawPhone = typed(body['phone'], 40)
  const phone = rawPhone ? normalizePhone(rawPhone) : null
  if (rawPhone && !phone) {
    res.status(400).json({ error: CONTACT_PHONE_REFUSAL })
    return
  }
  const rawStage = typed(body['lifecycleStage'], 40)
  if (rawStage && !isContactLifecycleStage(rawStage)) {
    res.status(400).json({ error: 'Unknown lifecycle stage.' })
    return
  }
  const profile = readContactCreateProfile(body)
  if (profile.ok === false) {
    res.status(400).json({ error: profile.error })
    return
  }
  const extras = profile.fields
  const name = typed(body['name'], 120)
  // Somebody to call them: a name, an address or a number (AGL-4122).
  if (
    !email &&
    !phone &&
    !extras.mobilePhone &&
    !name &&
    !composeContactName(extras.firstName, extras.lastName)
  ) {
    res.status(400).json({ error: 'Enter a name, an email or a phone number.' })
    return
  }
  const jobTitle = typed(body['jobTitle'], 120)
  let companyName = typed(body['companyName'], 120)
  const companyId = typed(body['companyId'], 128)
  const ownerUid = typed(body['ownerUid'], 128)
  const address =
    body['address'] && typeof body['address'] === 'object'
      ? normalizeAddress(body['address'] as AglynPostalAddress)
      : null
  const tags = normalizeTags(body['tags'])
  const marketingConsent = body['marketingConsent'] === true
  // The key of the consent-group sentence the drawer showed beside the box
  // (AGL-3320): the opt-in covers the site's group only while it is the
  // group's current one, and the capturing site alone otherwise.
  const disclosedConsentGroup = typed(body['disclosedConsentGroup'], 64)
  // The org's own contact fields, sent in this same call (AGL-3971): a
  // value the create dropped would read as saved and be gone, and a second
  // write after it could land half. Judged below against the definitions.
  const rawCustom = body['custom']
  if (
    rawCustom !== undefined &&
    (!rawCustom || typeof rawCustom !== 'object' || Array.isArray(rawCustom))
  ) {
    res.status(400).json({ error: 'Custom fields must be values keyed by field key.' })
    return
  }

  const authorization = String(req.headers.authorization ?? '')
  const idToken = authorization.startsWith('Bearer ')
    ? authorization.slice('Bearer '.length)
    : undefined
  if (!idToken) {
    res.status(401).json({ error: 'Unauthenticated' })
    return
  }

  try {
    const decoded = await firebaseAdmin.app().auth().verifyIdToken(idToken)
    const resolved = hostId
      ? await getOrgForHost(hostId)
      : await readOrgForCreate(orgIdInBody)
    if (!resolved) {
      res.status(404).json({ error: hostId ? 'Unknown site' : 'Unknown workspace' })
      return
    }
    // The org's records belong to every site unless it keeps them apart, and
    // then a record has to come from one (AGL-4122).
    if (
      !hostId &&
      crmDefaultScopeOf(resolved.org as Record<string, unknown>) !== 'org'
    ) {
      res.status(400).json({ error: 'Choose the site this contact came from.' })
      return
    }
    const isStaff = decoded['staff'] === true
    if (!isStaff) {
      const membership = await resolveOrgMembership(decoded.uid, resolved.orgId)
      const member = membership?.member ?? null
      const reaches =
        isOrgWideMember(member) ||
        Boolean(hostId && member?.hostAccess?.[hostId])
      const allowed =
        member &&
        reaches &&
        (await memberHasOrgPermission(resolved.orgId, member, 'data.manage'))
      if (!allowed) {
        res.status(403).json({
          error: 'Adding contacts requires the data.manage permission on this site',
        })
        return
      }
    }

    // A person typed in by the team is the suite's; the capture doors that
    // fill a Free workspace's contacts do not come through here (AGL-2787).
    const suite = crmSuiteRefusal(resolved.org, 'Adding a contact by hand')
    if (suite) {
      res.status(suite.status).json(suite.body)
      return
    }

    // The salutation, judged against the org's list (AGL-3515).
    let salutation = ''
    if (extras.salutation) {
      const judged = judgeCrmPicklistValue(
        CRM_SALUTATION_PICKLIST,
        await readCrmPicklist(
          firebaseAdmin.app().firestore(),
          resolved.orgId,
          CRM_SALUTATION_PICKLIST,
        ),
        extras.salutation,
      )
      if (judged.ok === false) {
        res.status(400).json({ error: judged.error })
        return
      }
      salutation = judged.value ?? ''
    }

    /*
     * The custom values, judged exactly as `crm/contact-update` judges them
     * (AGL-3971): the org's definitions read only when the body carried a
     * map, an unknown, retired or mistyped key refused with the definition
     * reader's own sentence, and a currency amount stored as that field's
     * minor units. Before any write, so a refusal leaves nothing behind.
     */
    let custom: Record<string, ContactCustomValue> | undefined
    if (rawCustom !== undefined) {
      const definitions = await firebaseAdmin
        .app()
        .firestore()
        .collection('orgs')
        .doc(resolved.orgId)
        .collection(CRM_COLLECTIONS.contactFields)
        .limit(CONTACT_FIELDS_MAX_PER_ORG)
        .get()
      const judged = readCrmCustomInput(
        rawCustom,
        definitions.docs.map((entry) => entry.data() as ContactFieldDefinition),
        'contact',
      )
      if ('errors' in judged) {
        const [field, message] = Object.entries(judged.errors)[0] ?? []
        res.status(400).json({
          error: message ?? 'A custom value could not be saved.',
          ...(field ? { field } : {}),
        })
        return
      }
      custom = judged.values
    }

    if (companyId) {
      // With no site the caller is org-wide, and every company is theirs.
      const readable = hostId
        ? new Set<string>(
            crmReadTokens(
              await consentGroupForSite(
                hostId,
                resolved.org as Record<string, unknown>,
              ),
            ),
          )
        : null
      const companySnapshot = await firebaseAdmin
        .app()
        .firestore()
        .collection('orgs')
        .doc(resolved.orgId)
        .collection(CRM_COLLECTIONS.companies)
        .doc(companyId)
        .get()
      const tokens: unknown = companySnapshot.exists
        ? companySnapshot.get('visibleTo')
        : undefined
      const visible =
        companySnapshot.exists &&
        (!readable ||
          (Array.isArray(tokens) && tokens.some((token) => readable.has(String(token)))))
      if (!visible) {
        res.status(404).json({ error: 'Unknown company' })
        return
      }
      companyName = typed(companySnapshot.get('name'), 120) || companyName
    }

    const facet = {
        ...(phone ? { phone } : {}),
        ...(jobTitle ? { jobTitle } : {}),
        // Salesforce's standard fields (AGL-3515); the capture composes the
        // holder's name from the first and last names.
        ...Object.fromEntries(
          Object.entries({ ...extras, salutation }).filter(
            ([key, value]) =>
              key !== 'doNotCall' && key !== 'otherAddress' && typeof value === 'string' && value,
          ),
        ),
        ...(extras.otherAddress ? { otherAddress: extras.otherAddress } : {}),
        ...(extras.doNotCall ? { doNotCall: true } : {}),
        ...(companyId ? { companyId } : {}),
        ...(address ? { address } : {}),
        ...(ownerUid ? { ownerUid } : {}),
        // Written nested into the capturing holder's facet by the upsert,
        // on a new person and on a merge alike.
        ...(custom && Object.keys(custom).length ? { custom } : {}),
    }
    const stage =
      rawStage && isContactLifecycleStage(rawStage) ? { lifecycleStage: rawStage } : {}
    // A site and an address are a capture. Anything less is the team adding a
    // person no capture door could take (AGL-4122).
    const captured = Boolean(hostId && email)
    const result = captured
      ? await captureHostContact({
          hostId,
          email: email as string,
          ...(name ? { name } : {}),
          source: 'manual',
          interaction: { summary: 'Added by hand' },
          actor: {
            kind: 'member',
            uid: decoded.uid,
            email: typeof decoded.email === 'string' ? decoded.email : null,
          },
          marketingConsent,
          ...(marketingConsent && disclosedConsentGroup
            ? { disclosedConsentGroup }
            : {}),
          // The door's stage is the one the drawer picked, or none at all.
          facet: { ...facet, ...stage /* lifecycleStage */ },
        })
      : await addContactByHand({
          orgId: resolved.orgId,
          org: resolved.org as Record<string, unknown>,
          sourceHostId: hostId || null,
          email,
          ...(name ? { name } : {}),
          facet: {
            ...facet,
            ...stage,
            ...(companyName ? { companyName } : {}),
          },
          tags,
          marketingConsent,
          ...(disclosedConsentGroup ? { disclosedConsentGroup } : {}),
        })

    if ('refused' in result) {
      if (result.refused === 'band') {
        res.status(409).json({ error: CONTACT_BAND_FULL_MESSAGE, reason: 'band' })
        return
      }
      if (result.refused === 'invalid-email') {
        res.status(400).json({ error: 'Enter a valid email address.' })
        return
      }
      // The person was erased from this workspace (AGL-2623). A conflict,
      // like the band: the request was well-formed and the answer is a
      // standing fact about the address, not a fault in the call.
      if (result.refused === 'erased') {
        res.status(409).json({ error: CONTACT_ERASED_MESSAGE, reason: 'erased' })
        return
      }
      res.status(500).json({ error: 'The contact could not be saved.' })
      return
    }

    if (captured && (tags.length || companyName)) {
      const group = await consentGroupForSite(
        hostId,
        resolved.org as Record<string, unknown>,
      )
      const contacts = await orgDataCollectionForHost(hostId, 'contacts')
      await contacts.doc(result.contactId).update({
        ...(tags.length
          ? {
              [contactFacetPath(group.groupId, 'tags')]: FieldValue.arrayUnion(
                ...tags,
              ),
            }
          : {}),
        ...(companyName
          ? {
              [contactFacetPath(group.groupId, 'companyName')]: companyName,
              // The search echo — see `HostContact.companyName`.
              companyName,
            }
          : {}),
        updatedAt: FieldValue.serverTimestamp(),
      })
      // The tags are what the Contacts list filters by (AGL-3321).
      await restampCrmListFieldsAt(contacts.doc(result.contactId), 'contacts')
    }

    /*
     * The audit line, written HERE rather than by the console (AGL-2622):
     * a route that verified the caller and performed the write is the one
     * writer that cannot record an act that did not happen, which is the
     * reason `check-activity-coverage.mjs` counts this file. A merge into
     * a person the org already held is said to be one — the row was
     * updated, not added — so the feed cannot claim two people for one.
     */
    const added = result.created ? 'Added contact' : 'Updated contact'
    const addedActor = { uid: decoded.uid, email: decoded.email ?? null }
    const addedTarget = {
      type: 'contact' as const,
      id: result.contactId,
      name:
        name ||
        composeContactName(extras.firstName, extras.lastName) ||
        email ||
        phone ||
        '',
    }
    await (hostId
      ? logHostActivity(hostId, addedActor, added, addedTarget)
      : logOrgActivity(resolved.orgId, addedActor, added, addedTarget))

    res
      .status(result.created ? 201 : 200)
      .json({ contactId: result.contactId, created: result.created })
  } catch (error) {
    console.error('[crm] contact create failed', error)
    res.status(500).json({ error: 'The contact could not be saved.' })
  }
}

/** Console API registration, named in `plugins.config.json` as `consoleApi`. */
export function registerCrmConsoleApi(): void {
  // The pipeline and the deals closed, as figure tables (AGL-3603), for the
  // AI plugin's insights to read by id; the console runs insight jobs.
  registerDealFigureReaders(() => firebaseAdmin.app().firestore())
  // And the leads and contacts gained over a window (AGL-3867), for the
  // weekly summary and for insights.
  registerPeopleFigureReader(() => firebaseAdmin.app().firestore())
  /*
   * The contact-capture writer, again (AGL-3080). Both apps run it at boot
   * from their generated server-declarations manifest, and this is the
   * backstop for a process whose boot did not: the first CRM door to load
   * registers it. Registering twice replaces in place.
   */
  registerCrmServerDeclarations()
  registerPluginApiRoute(CRM_API_ROUTES.ping, crmPingHandler)
  registerPluginApiRoute(CRM_API_ROUTES.contactStage, contactStageHandler)
  // Every other console write to a contact's facets (AGL-2804): the rules
  // cannot tell one facet field from another, so the plan is asked here.
  registerPluginApiRoute(CRM_API_ROUTES.contactUpdate, crmContactUpdateHandler)
  registerPluginApiRoute(CRM_API_ROUTES.contactRemove, crmContactRemoveHandler)
  // A company's contacts unlinked, then the company (AGL-2804): the unlink
  // clears a facet, which is the server's to write.
  registerPluginApiRoute(CRM_API_ROUTES.companyDelete, crmCompanyDeleteHandler)
  // Tasks (AGL-2599): the two writes with a side effect outside the document
  // — an assignee's notification, and the `taskCompleted` host event.
  registerPluginApiRoute(CRM_TASK_ROUTES.save, crmTaskSaveHandler)
  registerPluginApiRoute(CRM_TASK_ROUTES.complete, crmTaskCompleteHandler)
  // A client-direct task write's door to `nextTaskAtMs` (AGL-2661).
  registerPluginApiRoute(CRM_NEXT_ACTIVITY_ROUTE, crmNextActivityHandler)
  // What a client-direct write the browser cannot follow up asks for: the
  // fields the CRM lists query, restamped from the record (AGL-3321).
  registerPluginApiRoute(CRM_LIST_FIELDS_ROUTE, crmListFieldsHandler)
  // Sharing records with other sites (AGL-3336): a manager's share and
  // unshare, the org's sharing rules and their recompute, and the rules'
  // re-evaluation a client-direct write owes.
  registerPluginApiRoute(CRM_SHARING_ROUTE, crmSharingHandler)
  // A picklist value renamed or deleted (AGL-3298, AGL-3510): the list and
  // every record holding the old label, in one request. The lead source's
  // own address stays registered for a request that names no picklist.
  registerPluginApiRoute(CRM_PICKLIST_VALUES_ROUTE, crmPicklistValuesHandler)
  registerPluginApiRoute(CRM_LEAD_SOURCE_VALUES_ROUTE, crmLeadSourceValuesHandler)
  // The one writer of a deal's stage, won and lost (AGL-2598): the browser
  // could write the field, but only a server can emit the event an
  // automation listens for.
  registerPluginApiRoute('crm/deal-stage', crmDealStageHandler)
  // A person typed into the console (AGL-2596): the capture doors' own
  // function behind a session check, so the dedupe and the band are judged
  // where every other door judges them.
  registerPluginApiRoute('crm/contacts-create', crmContactsCreateHandler)
  // A lead becomes a contact, a company and a deal (AGL-2608) — the one CRM
  // write a browser cannot make alone, because only the server may create a
  // contact through the dedupe-and-meter door.
  registerPluginApiRoute('crm/lead-convert', leadConvertHandler)
  // A lead entered by hand (AGL-3231): the New lead drawer's route.
  registerPluginApiRoute('crm/leads-create', leadCreateHandler)
  // The one READ behind a route (AGL-2616): the per-recipient delivery log
  // is closed to clients, so a contact's campaign mail is projected here.
  registerPluginApiRoute(CONTACT_EMAIL_HISTORY_ROUTE, contactEmailHistoryHandler)
  // One email to one person from their record (AGL-2615): the recipient is
  // read off the record, the daily cap and both suppression lists are
  // judged, and the message leaves on the site's sending identity.
  registerPluginApiRoute(CRM_API_ROUTES.emailSend, crmEmailSendHandler)
  // What the platform knows about one address before somebody writes to it
  // (AGL-3328): the gateway chip on a record page, and the composer's
  // warning about a domain with no mail server or a gateway holding this
  // site's mail. DNS and the ledger are the server's.
  registerPluginApiRoute(CRM_EMAIL_CHECK_ROUTE, crmEmailCheckHandler)
  // Two records for one person become one (AGL-2625): the repoint of every
  // row naming the merged record and the transaction over both documents
  // are the server's, and the address index it writes is closed to clients.
  registerPluginApiRoute(CONTACTS_MERGE_ROUTE, contactsMergeHandler)
  // Files a person's privacy erasure for the daily job (AGL-2623);
  // workspace admins only.
  registerPluginApiRoute(CRM_ERASE_PERSON_ROUTE, crmErasePersonHandler)
  // One line in the organization's activity feed for an act the org-level
  // hub performed client-direct (AGL-2634): the feed is closed to clients,
  // so the bulk bars' lines come through here.
  registerPluginApiRoute(CRM_ORG_ACTIVITY_ROUTE, crmOrgActivityHandler)
  // A recipe's action written into one site's automations from the org
  // hub (AGL-2639), stamped and deduplicated by the server, and the stamps
  // read back per site so the hub can say which sites carry which recipe.
  registerPluginApiRoute(CRM_RECIPE_INSTALL_ROUTE, crmRecipeInstallHandler)
  registerPluginApiRoute(CRM_RECIPE_STATUS_ROUTE, crmRecipeStatusHandler)
  // The workspace's email capture address (AGL-2657): the token is minted
  // and rotated here, behind the CRM's own gate, and the org document that
  // carries it is closed to every client.
  registerPluginApiRoute(CRM_INBOUND_ADDRESS_ROUTE, crmInboundAddressHandler)
  /*
   * The three doors a MACHINE calls (AGL-3080), at the paths they have
   * always answered on: the scheduler's daily digest and hourly task
   * reminders, on the cron secret, and the mail provider's capture webhook,
   * on its signature. None names a site or a member, so each is registered
   * as a machine's route — the dispatcher leaves the plugin's release and
   * enablement gates and its write limit to it — and each judges the CRM's
   * plan and flag for every organization it resolves. Loaded with the
   * first call, not with the surface.
   */
  registerPluginApiRoute(
    CRM_API_ROUTES.dailyDigest,
    {
      web: async (request) =>
        (await import('./server/daily-digest-route')).crmDailyDigestRoute(request),
    },
    { machine: true },
  )
  registerPluginApiRoute(
    CRM_API_ROUTES.taskReminders,
    {
      web: async (request) =>
        (await import('./server/task-reminders-route')).crmTaskRemindersRoute(request),
    },
    { machine: true },
  )
  registerPluginApiRoute(
    CRM_API_ROUTES.inbound,
    {
      web: async (request) => (await import('./server/inbound-route')).crmInboundRoute(request),
    },
    { machine: true },
  )
  registerPluginApiRoute(
    CRM_EMAIL_TEMPLATE_DUPLICATE_ROUTE,
    crmEmailTemplateDuplicateHandler,
  )
  // The facts of a contact, company, deal or lead, and an import's field
  // catalog, for another plugin in this process (AGL-2917): read on the core's
  // record-facts seam under the rules every CRM door applies, and written
  // nowhere.
  registerCrmRecordFactsReaders()
  // The CRM as the workspace's record system on the core's record-timeline
  // seam (AGL-2981): another plugin files an email, a reply or a task on a
  // record through it, under the CRM's own scope, dedupe and ceiling.
  registerCrmRecordTimelineWriter()
  // And on the record email-state seam (AGL-3245): a sender that filed a
  // verdict on an address — a bounce, a complaint, an unsubscribe, a
  // do-not-contact mark — stamps the lead and the contact through it.
  registerCrmRecordEmailStateWriter()
}

// Type-only (AGL-3080): the plugin's entitlement keys, declared by module
// augmentation, for every program that loads this entry point.
export type { crmPlanEntitlements } from './plan-entitlements'
