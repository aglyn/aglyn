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
  SITE_JOURNEY_ID_PATTERN,
  SITE_JOURNEY_SUBMISSION_FIELD,
} from '@aglyn/aglyn/app-utils/site-journey'
import * as Aglyn from '@aglyn/aglyn/server'
import { extractEmailFromFields } from '@aglyn/aglyn/server'
import {
  consumeRateLimit,
  firebaseAdmin,
  getOrgForHost,
  notifyHostManagers,
  visitorWriteRefusal,
} from '@aglyn/tenant-data-admin'
import { emitHostEvent } from '@aglyn/tenant-runtime'
import recordCapturedContact from '@aglyn/aglyn/plugin-manager/record-captured-contact'
import { ADVERTISING_CONSENT_FIELD } from '@aglyn/aglyn/app-utils/advertising-consent'
import { isUnclaimedSampleForm } from '../model/sample-form'
import {
  advertisingRequestFacts,
  reportAdvertisingLead,
} from '@aglyn/aglyn/plugin-manager/plugin-advertising-conversions'
// By path: the server-only contract a door credits its outcome through.
import {
  CONVERSION_TOUCH_DETAIL,
  conversionDescriptionSentences,
  creditConversion,
  describeConversion,
  resolveConversionTouch,
} from '@aglyn/aglyn/plugin-manager/plugin-conversion-credit'
import { normalizeContainerIds } from '@aglyn/aglyn/app-utils/container-membership'
import {
  findScreenIdByRoutePath,
  screenRoutePathFromUrl,
} from '@aglyn/aglyn/app-utils/screen-route'
// The leaf: the Inbox list's search keys, the same function its backfill
// restates and its query's normalizers read (AGL-3321).
import { messageSearchFields } from '@aglyn/aglyn/app-utils/message-search'
// By path: the server-only contract a submission is filed as a record through.
import { writeFormRecordTarget } from '@aglyn/aglyn/plugin-manager/submission-record-target'
// By path: where a manager reads submissions, declared by the plugin whose
// page shows them, for the notifications below (AGL-3080).
import { pluginRecordPageLink } from '@aglyn/aglyn/plugin-manager/plugin-record-pages'
import { FieldValue } from 'firebase-admin/firestore'
import { isCredentialFieldName } from '@aglyn/shared-util-email/hosted-page-screen'
import { FORMS_OFF_FOR_SITE_REFUSAL, formSubmissionDoorPlugin } from '../model/form-door'
import { FORM_ABUSE_CEILING_CODE } from '../model/form-unavailable'
import { formSendsConfirmation, readFormRequest } from '@aglyn/aglyn/app-utils/forms'
import {
  FORM_FILES_BODY_KEY,
  FORM_FILES_REFUSAL_CODE,
  parseFormFileRefs,
  splitFormFieldData,
  type FormFileRefs,
} from '../model/form-request'
import { attachFormFiles, type AttachedFormFiles } from './form-submit-files'
import { incrementFormStats } from './increment-form-stats'
import {
  NO_CLIENT_ADDRESS_BUCKET,
  readClientIp,
} from '@aglyn/aglyn/app-utils/request-ip'

const MAX_FIELDS = 20
const MAX_PAYLOAD_CHARS = 10000

// Per-IP submission limit (AGL-794). Previously a per-instance Map, which on
// serverless resets each cold start and is held per concurrent instance — so
// a spammer got roughly RATE_MAX × instances and could widen it by going
// wider. The monthly plan quota was never the right thing to be defended BY:
// burning a site's whole allowance is the damage, not the protection — and
// since AGL-1280 it is not even a wall on a paid plan, it meters. This
// counter is global, keyed per (site, IP).
//
// It is the SHAPE of abuse control, not the whole of it (AGL-1655): 10/60s
// per address is 14,400/day from one IP and multiplies by the number of
// addresses, so per-IP alone leaves the site's total unbounded. The per-site
// monthly ceiling below is what bounds the total.
const RATE_WINDOW_MS = 60_000
const RATE_MAX = 10

const json = (body: unknown, status = 200) => Response.json(body, { status })

/**
 * The ceiling is a per-MONTH count, so the honest retry hint is the month
 * boundary rather than a made-up interval. UTC, matching `monthKey`.
 */
const secondsUntilNextMonth = (now = new Date()): number => {
  const next = Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)
  return Math.max(1, Math.ceil((next - now.getTime()) / 1000))
}

/**
 * The one useful thing a refused visitor can be given (AGL-1666): the site's
 * OWN published support address, so a lost lead has somewhere else to go.
 *
 * Read through the host-token registry rather than reaching into the
 * document, because that registry is what defines the address a site
 * publishes to visitors: the email Setup → Business profile saves, else the one-block
 * copy a site saved before that (AGL-4136). Anything else on the host
 * document is account data and must not leave the console.
 *
 * Free: the host snapshot is already loaded for the existence check.
 */
const publishedContactEmail = (
  host: Record<string, any> | undefined,
): string | undefined =>
  host ? Aglyn.HOST_TOKENS['supportEmail']?.resolve(host) : undefined

/**
 * Make a tripped ceiling OBSERVABLE (AGL-1655) rather than a silent drop.
 *
 * Two audiences, one write. Staff get a durable per-month refusal count at
 * `hosts/{id}/counters/formSubmissionsRefused` — the same counters-document
 * shape `contactsDropped` already uses for free-tier contact drops, and
 * client-unwritable for the same reason (AGL-1367). The site's managers get
 * one in-app notification, on the FIRST refusal of the month only: a
 * notification per refused bot request would be the flood again, delivered.
 *
 * Best-effort throughout. A bookkeeping failure must not turn a contained
 * refusal into a 500, because a 500 is a retry invitation.
 */
async function recordAbuseCeilingTrip(
  hostRef: FirebaseFirestore.DocumentReference,
  hostId: string,
  monthKey: string,
  ceiling: number,
): Promise<void> {
  try {
    const refusedRef = hostRef
      .collection('counters')
      .doc('formSubmissionsRefused')
    const refusedSnapshot = await refusedRef.get()
    const alreadyRefused = Number(refusedSnapshot.get(monthKey) ?? 0)
    await refusedRef.set(
      {
        [monthKey]: FieldValue.increment(1),
        // Explicit values only — Firestore rejects `undefined`.
        ceiling,
        lastRefusedAtMs: Date.now(),
      },
      { merge: true },
    )
    if (alreadyRefused === 0) {
      // Every fact here is the route's own (AGL-3432): the refusal sits before
      // every write, so a refused submission is neither stored nor counted
      // toward the bill, and the counter is month-keyed, so forms accept
      // again at the UTC month boundary — the same date the inbox notice
      // prints. `{site}` is the site's name, filled by `notifyHostManagers`.
      const reopens = Aglyn.nextUtcMonthStart().toLocaleDateString('en-US', {
        month: 'long',
        day: 'numeric',
        timeZone: 'UTC',
      })
      await notifyHostManagers(hostId, {
        type: 'system.formSubmissionsPaused',
        title: 'Form submissions paused on {site} — unusual volume',
        body:
          `Forms on {site} stopped accepting submissions: the site reached ` +
          `${ceiling.toLocaleString()} this month, the safety limit for ` +
          'unusual volume. Submissions sent now are refused and not saved, ' +
          `and none of them are billed. Forms accept submissions again on ` +
          `${reopens}. Contact support if this is real traffic.`,
        ...submissionsLink(hostId),
      })
    }
  } catch (error) {
    console.error('form abuse ceiling bookkeeping failed', error)
  }
}

/**
 * A notification's link to where the site's managers read submissions — the
 * page the plugin that shows `formSubmission` records declares, opened on one
 * submission when `submissionId` is given and that page can open one — and no
 * link where no plugin in this build shows them. A key left out rather than
 * set to `undefined`, which Firestore rejects.
 */
function submissionsLink(hostId: string, submissionId?: string): { link?: string } {
  const link = pluginRecordPageLink('formSubmission', hostId, submissionId)
  return link ? { link } : {}
}

/**
 * Count a honeypot hit so the bot rate is a NUMBER, not a guess (AGL-1664).
 *
 * The attestation decision (App Check / CAPTCHA / neither) asked to be made
 * on a measured per-host bot rate, and the honeypot was the instrument named
 * for it — but a hit used to return fake success and record nothing, so the
 * number it was supposed to produce did not exist. This writes the same
 * counters-document shape `formSubmissionsRefused` uses (per-month key,
 * client-unwritable, AGL-1367), keyed per host because "which site is the
 * bot filling in" is the decision input.
 *
 * The host-existence read is the orphan guard: this path runs BEFORE the
 * route's shape validation, and an attacker spraying invented host ids must
 * not mint counter documents under hosts that do not exist. Cost per hit is
 * one read + one write — the same order the legitimate path already pays the
 * rate limiter — where the old path cost nothing; that is the price of the
 * measurement, paid only on requests that self-identified as bots.
 *
 * No notification, ever: honeypot hits are routine background noise, and a
 * flood of them delivered as alerts would be the flood again (the
 * `formSubmissionsPaused` lesson). Best-effort for the same reason the
 * refusal bookkeeping is — a bookkeeping failure must not turn a dropped bot
 * request into a 500 retry invitation.
 */
async function recordHoneypotHit(hostId: unknown): Promise<void> {
  try {
    if (typeof hostId !== 'string' || !hostId || hostId.length > 128) return
    const hostRef = firebaseAdmin
      .app()
      .firestore()
      .collection('hosts')
      .doc(hostId)
    if (!(await hostRef.get()).exists) return
    await hostRef
      .collection('counters')
      .doc('formSubmissionsSpam')
      .set(
        {
          [Aglyn.utcMonthKey()]: FieldValue.increment(1),
          lastSpamAtMs: Date.now(),
        },
        { merge: true },
      )
  } catch (error) {
    console.error('honeypot bookkeeping failed', error)
  }
}

/**
 * The opt-in a form CARRIES, or `false`.
 *
 * `upsertHostContact` has accepted `marketingConsent` since AGL-301 and would
 * stamp `marketingConsentAtMs` from it, and this route passed it zero times —
 * so a subscribe checkbox a merchant put on their form was collected, stored
 * as a submission field, and then dropped on the way to the contact. That is
 * the missing INPUT for the send-time consent join
 * (`docs/specs/email-overhaul.md` §1d): the join can only ever be as good as
 * what the capture surfaces record.
 *
 * ⛔ THE FACT OF SUBMISSION IS NOT AN OPT-IN. Only a field whose VALUE is a
 * tick counts, and only under a name that means marketing consent. A form is
 * submitted to ask a question, book a table or claim a refund, and treating
 * any of those as a subscription is exactly the inference the consent arc
 * refused to make.
 *
 * What a tick is comes from `isConsentCheckboxTicked`. A box with no text of
 * its own posts an affirmative value on any form. A Checkboxes field posts
 * the text of its option, which is a tick only where a BOUND form's stored
 * `declarations` show that field is a checkbox with exactly one option: an
 * unbound form has no declaration, and the request never supplies one.
 *
 * The name list is `MARKETING_CONSENT_FIELD_NAMES`, closed rather than a
 * substring match on "consent" (a clinic intake form's `consentToTreatment`
 * is a different instrument), and shared with the publish check: a design
 * `checkFormContract` accepts as recording consent is one this route reads
 * an opt-in from.
 */
function readDeclaredMarketingConsent(
  payload: Record<string, any>,
  fields: Record<string, unknown>,
  declarations: readonly Aglyn.FormFieldDecl[],
): boolean {
  // A first-class body field, for a caller that models the checkbox
  // explicitly rather than as one more form field.
  if (payload['marketingConsent'] === true) return true
  for (const [key, value] of Object.entries(fields)) {
    if (!Aglyn.isMarketingConsentFieldName(key)) continue
    const declaration = declarations.find((entry) => entry?.fieldName === key)
    if (Aglyn.isConsentCheckboxTicked(value, declaration)) return true
  }
  return false
}

/**
 * `POST /api/forms/submit` — every form's door, and a Marketing popup's
 * (AGL-76, AGL-3080).
 *
 * This plugin's route, served by the tenant's plugin API dispatcher at the
 * address it has always had, and registered as a route that KEEPS ITS OWN
 * VISITOR GATES (`ownVisitorGates`): the dispatcher hands it the request
 * untouched, because every gate below is a published answer — which plugin's
 * switch decides a submission (the door it came through, not this route's
 * owner), the "not accepting" notice a site with Forms off gives, the
 * per-(site, address) limit and the monthly ceiling, and where lockdown sits
 * among them. The dispatcher's own versions of those would answer first and
 * differently.
 *
 * Lead-capture submissions endpoint (AGL-76): validates the target host,
 * drops honeypot hits silently, applies the plan's monthly submission quota
 * via a per-month counter — a hard wall on free, a meter on plans that carry
 * the infra pass-through (AGL-1280) — refuses above the per-site abuse
 * ceiling (AGL-1655), and stores the submission for the console inbox. Writes
 * go through the admin SDK, so client rules never allow arbitrary submission
 * writes.
 *
 * The two 429s are different answers and must stay distinguishable: the plan
 * wall means the customer's allowance is spent, the ceiling means the site is
 * being flooded. Only the ceiling refusal carries `code`.
 */
/**
 * A submission's answers as its notification email lists them: in the order
 * the visitor's form posted them, each under the label the form declares for
 * it, or under its field name when the form is unbound or declares none.
 */
function submissionEmailDetails(
  fields: Readonly<Record<string, string>>,
  declarations: readonly Aglyn.FormFieldDecl[],
): Array<{ label: string; value: string }> {
  return Object.entries(fields).map(([key, value]) => {
    const label = declarations.find((entry) => entry?.fieldName === key)?.label
    return { label: (typeof label === 'string' && label.trim()) || key, value }
  })
}

/** The first of `keys` the visitor filled in, trimmed, or null. */
function textField(fields: Record<string, unknown>, keys: readonly string[]): string | null {
  for (const key of keys) {
    const value = fields[key]
    if (typeof value === 'string' && value.trim()) return value.trim().slice(0, 200)
  }
  return null
}

export async function POST(request: Request): Promise<Response> {
  // The dispatcher serves every method at its catch-all; this door takes a
  // POST alone, as the route it replaced did.
  if (request.method !== 'POST') {
    return new Response(null, { status: 405, headers: { Allow: 'POST' } })
  }
  const payload = (await request.json().catch(() => ({}))) as Record<string, any>
  // `datasetId`, `dataset` and `fieldMap` are deliberately not read: the
  // dataset a record lands in comes from the page's signed binding (below).
  const { hostId, formId, formName, path, fields, website } = payload

  // Honeypot filled → pretend success so bots learn nothing, counted so the
  // owner of the attestation decision learns something (AGL-1664).
  if (typeof website === 'string' && website.trim()) {
    await recordHoneypotHit(hostId)
    return json({ received: true })
  }
  if (
    typeof hostId !== 'string' ||
    !hostId ||
    typeof fields !== 'object' ||
    fields === null ||
    Array.isArray(fields) ||
    Object.keys(fields).length === 0 ||
    Object.keys(fields).length > MAX_FIELDS ||
    JSON.stringify(fields).length > MAX_PAYLOAD_CHARS
  ) {
    return json({ error: 'Invalid submission' }, 400)
  }
  // Keeps counting under the no-address bucket rather than being skipped: a
  // public form endpoint that stops counting is an open write, and the key
  // already carries the site, so an unreadable address shares one budget per
  // SITE rather than one across the deployment.
  const ip = readClientIp(request.headers) ?? NO_CLIENT_ADDRESS_BUCKET
  const rate = await consumeRateLimit(`form:${hostId}:${ip}`, {
    limit: RATE_MAX,
    windowMs: RATE_WINDOW_MS,
  })
  if (!rate.allowed) {
    // Note this is NOT told to the caller, degraded or not. The body and the
    // status are identical either way: "the global limiter is currently a
    // per-instance one" is exactly the sentence an abuser would spend the
    // window on, and this endpoint is public and unauthenticated.
    return Response.json(
      { error: 'Too many submissions' },
      {
        status: 429,
        headers: {
          'Retry-After': String(
            Math.max(1, Math.ceil((rate.resetMs - Date.now()) / 1000)),
          ),
        },
      },
    )
  }

  try {
    const firestore = firebaseAdmin.app().firestore()
    const hostRef = firestore.collection('hosts').doc(hostId)
    const hostSnapshot = await hostRef.get()
    if (!hostSnapshot.exists) {
      return json({ error: 'Unknown site' }, 404)
    }

    // Lockdown (AGL-1511). Placed after the host exists and BEFORE the quota
    // read and every write: a paused submission must not consume the
    // customer's monthly allowance, and it must not be half-recorded.
    // Refused with the visitor pause copy — the site around this form is
    // still serving, so an outage page here would be both a lie and a lost
    // lead. The `/api` surface is outside the middleware matcher, so this is
    // the only lockdown enforcement a form POST ever meets, full or
    // read-only.
    const paused = await visitorWriteRefusal({
      hostId,
      request,
      surface: 'form',
    })
    if (paused) return paused

    // Monthly quota by the owning org's plan (dark-launch: orgs
    // without a plan are uncapped, matching every other gate).
    // Plan/quota gates ride the owning org's doc (AGL-238).
    const owningOrg = await getOrgForHost(hostId)
    const orgBilling = owningOrg?.org

    /*
     * A site that switched Forms off accepts no form submission (AGL-3029).
     *
     * Asked of the site's own plugin set — the org's resolved set minus this
     * host's deny-list, the same answer the tenant draws the page from — and
     * about the plugin whose door the submission came through: a Marketing
     * popup's capture belongs to Marketing, and keeps working on a site that
     * still shows the popup. Core imports no plugin, so both are ids.
     *
     * Placed after the site is known to exist and before the quota read and
     * every write: a refused submission is not counted, not billed and not
     * stored. 404, the answer the route already gives a retired form, because
     * the honest reply to the visitor is the same — this site takes no form
     * here — and the sentence names no setting a stranger has no use for.
     */
    if (
      !Aglyn.isHostPluginEnabled(
        orgBilling as never,
        hostSnapshot.data() as never,
        formSubmissionDoorPlugin(payload),
      )
    ) {
      return json({ error: FORMS_OFF_FOR_SITE_REFUSAL }, 404)
    }
    // Shared with the console surface that reads these counters back
    // (AGL-1666) — a differently-derived key there would read 0 refusals on
    // exactly the sites being refused.
    const monthKey = Aglyn.utcMonthKey()
    const counterRef = hostRef.collection('counters').doc('formSubmissions')
    {
      // Plan-less orgs resolve as free (AGL-247) — the cap always runs.
      const counterSnapshot = await counterRef.get()
      const used = Number(counterSnapshot.get(monthKey) ?? 0)
      // AGL-1280: a plan with the metered infra pass-through is never cut
      // off — submissions past the included count bill at cost × 1.3 like
      // storage, API requests and contacts already do. Free keeps the hard
      // wall, because there is no subscription to meter onto. A dropped
      // submission is a lost lead, so this is the meter where being wrong
      // in the "cut them off" direction costs the customer the most.
      if (!Aglyn.checkFormSubmissionQuota(orgBilling as any, used).allowed) {
        return json({ error: 'Submission limit reached' }, 429)
      }
      // Abuse ceiling (AGL-1655). The plan gate above cannot refuse a
      // metered plan by design, so on every paying customer it was the only
      // thing between a bot flood and an unbounded invoice — and it always
      // said yes. The per-IP limiter is 10/60s, which one address turns into
      // 14,400/day and any number of addresses multiplies.
      //
      // This is the ceiling that can say no. It reuses the count already
      // read above (no extra Firestore read on the happy path) and sits
      // BEFORE every write, so a refused submission never touches
      // `counters/formSubmissions` — the document /api/billing/report-usage
      // invoices from. Refusing and still billing would have been the same
      // bug with a smaller number.
      const ceiling = Aglyn.checkFormSubmissionAbuseCeiling(
        orgBilling as any,
        used,
      )
      if (ceiling.exceeded) {
        await recordAbuseCeilingTrip(hostRef, hostId, monthKey, ceiling.ceiling)
        const contact = publishedContactEmail(hostSnapshot.data())
        return Response.json(
          {
            error: 'Submissions are paused for this site',
            // Machine-readable so a client can tell containment apart from
            // the plan wall it shares a status with.
            code: FORM_ABUSE_CEILING_CODE,
            // The site's own published support address, when it has one
            // (AGL-1666). NOT the ceiling, the count or the plan: this body
            // is read by a stranger to the site, and the reason a site
            // stopped accepting is the owner's to see, not a caller's.
            ...(contact ? { contact } : {}),
          },
          {
            status: 429,
            headers: { 'Retry-After': String(secondsUntilNextMonth()) },
          },
        )
      }
    }

    /*
     * NO CREDENTIALS, whatever the page asked for (AGL-3356).
     *
     * A published page that asks for a password, a card number or a
     * one-time code in a field of its own is held by the page review before
     * a visitor sees it. This endpoint is the one path that does not pass a
     * publish: it takes whatever names a request carries, so a page the
     * review never read — a marketplace plugin's frame, a hand-built request
     * — could still post one here. Such a field is dropped, never stored,
     * never forwarded to a workflow or a contact.
     */
    const postedFields: Record<string, string> = {}
    for (const [key, value] of Object.entries(fields)) {
      if (isCredentialFieldName(String(key))) continue
      postedFields[String(key).slice(0, 64)] = String(value).slice(0, 2000)
    }
    /*
     * THE ANSWERS, APART FROM THE MACHINE VALUES BESIDE THEM (AGL-4098). A
     * field such as a product and its options posts a readable line under its
     * name and a value only the plugin that drew it reads under
     * `{name}__data`. The line is the answer every reader shows; the value is
     * kept as `fieldData`, never shown, emailed or searched.
     */
    const { answers: sanitizedFields, fieldData } = splitFormFieldData(postedFields)
    if (!Object.keys(sanitizedFields).length) {
      return json({ error: 'Invalid submission' }, 400)
    }
    // The files the page sent, by id (AGL-4098): shape only here; each is
    // checked against the verified form below, before anything is written.
    const fileRefs = parseFormFileRefs(payload[FORM_FILES_BODY_KEY])
    if (fileRefs && 'error' in fileRefs) {
      return json({ error: fileRefs.error, code: FORM_FILES_REFUSAL_CODE }, 400)
    }

    /*
     * The bound form entity (`docs/specs/reusable-forms.md` §2c).
     *
     * READ AND VERIFIED, never trusted. `formId` arrives in a public,
     * unauthenticated body, so stamping it unchecked would let anyone file
     * rows into any form's list on any site — the per-form list is the
     * surface this id exists to make correct, and an unverified id would make
     * it wrong in a way that looks right.
     *
     * One extra document read, and only when a form is bound. A form with no
     * `formId` pays nothing, which is the same shape the dataset binding and
     * `rateDegraded` already take.
     */
    const boundFormId = String(formId ?? '').trim().slice(0, 128)
    const formSnapshot = boundFormId
      ? await hostRef.collection('forms').doc(boundFormId).get()
      : null
    const form = formSnapshot?.exists ? formSnapshot : null
    /*
     * A RETIRED form collects nothing (AGL-2671).
     *
     * Retirement is what a merchant does with a form they have finished with
     * but must keep — the submissions, the leads and the contact timeline
     * those built are filed under it. Leaving it able to collect would make
     * the retirement a UI illusion: the row would be gone from the list and
     * out of the funnel's grading while a form still placed on a published
     * page kept filing leads nobody was looking at, which is the quiet half
     * of a lost lead rather than a retirement.
     *
     * Refused HERE, on the verified entity, rather than by unpublishing the
     * page: a form is placed by whoever placed it, on any number of pages, and
     * the document is the one place that knows it is retired.
     *
     * 404 rather than a 4xx that explains: the visitor's honest answer is that
     * this form is not here any more, and the shape matches `Unknown site`
     * above. Only ever for a BOUND form — a submission carrying no `formId`
     * has no entity to be retired and is untouched.
     */
    if (Aglyn.isFormArchived(form?.data() as { archivedAt?: number } | undefined)) {
      return json({ error: 'This form is no longer accepting submissions' }, 404)
    }
    // A new site's sample form (AGL-4285) that was never opened or published
    // is on no page, so nothing a visitor sent came from it: it collects
    // nothing, and fires no notice, workflow or contact capture.
    if (isUnclaimedSampleForm(form?.data())) {
      return json({ error: 'This form is not accepting submissions' }, 404)
    }
    /*
     * The caption follows the entity once one is bound.
     *
     * `formName` stays written either way: it is what the pre-entity `?form=`
     * filter reads, and no phase of this work removes it. Resolving it from
     * the form's own `displayName` keeps the Inbox's label from going stale
     * the moment somebody renames a form.
     *
     * ⚠️ This does NOT make the legacy filter rename-safe, and it is not
     * meant to — renaming still splits what `?form=` returns, exactly as it
     * always did. `formId` is the filter that survives a rename; that is the
     * whole reason it exists.
     */
    const resolvedFormName = form
      ? String(form.get('displayName') ?? formName ?? 'Form').slice(0, 100)
      : String(formName ?? 'Form').slice(0, 100)
    /*
     * Consent, from the field the FORM declares.
     *
     * ⛔ Still never inferred from the fact of submission. What the entity
     * adds is a declared place to look: `consentFieldName` names the one
     * field that IS the opt-in, so a merchant's checkbox called anything at
     * all is readable, and a clinic intake form's `consentToTreatment` stays
     * the different instrument it is.
     *
     * A bound form that declares NO consent field falls through to the closed
     * name list below rather than recording nothing. Adoption must not be the
     * moment a form that was capturing opt-ins stops — consent is carried
     * forward, never dropped as a side effect of a migration.
     *
     * Both readers are handed the form's STORED declaration: a Checkboxes
     * field posts the text of the option that was ticked, and only the
     * declaration says a consent field has exactly one option, whose text is
     * then the tick. An unbound form has none, so its boxes count only by an
     * affirmative value.
     */
    const formFieldDecls = Array.isArray(form?.get('fields'))
      ? (form?.get('fields') as Aglyn.FormFieldDecl[])
      : []
    /*
     * THE FILES, each read back from the scope of the key the page minted
     * and held to the field that asked for it (`form-submit-files.ts`). A
     * file that did not arrive refuses the submission here, before it is
     * stored or counted; the files that did become the field's answer by
     * name. The upload pipeline loads only for a submission that has files.
     */
    let attached: Extract<AttachedFormFiles, { ok: true }> | null = null
    if (fileRefs) {
      const checked = await attachFormFiles({
        firestore,
        hostId,
        formId: form?.id ?? null,
        decls: formFieldDecls,
        refs: fileRefs as FormFileRefs,
        uploads: (await import('./form-uploads')).formUploadCalls(),
      })
      if ('error' in checked) {
        return json({ error: checked.error, code: FORM_FILES_REFUSAL_CODE }, checked.status)
      }
      attached = checked as Extract<AttachedFormFiles, { ok: true }>
      Object.assign(sanitizedFields, checked.answers)
    }
    /*
     * WHAT THE FORM ASKS FOR (AGL-4098), off the verified document only: a
     * request body cannot make an ordinary message a quote request.
     */
    const formRequest = form ? readFormRequest(form.data()) : null
    /*
     * A SIGN-UP form says so on the entity (`optInOnSubmit`): its one purpose
     * is subscribing, so the submission IS the opt-in. Read off the verified
     * document only — a request cannot claim it — and only as the literal
     * `true` the console writes, so no other form becomes mailable by it.
     */
    const optsInOnSubmit = form?.get('optInOnSubmit') === true
    const declaredMarketingConsent = optsInOnSubmit
      ? true
      : form?.get('consentFieldName')
      ? Aglyn.readFormDeclaredConsent(
          {
            consentFieldName: String(form.get('consentFieldName')),
            fields: formFieldDecls,
          },
          sanitizedFields,
        )
      : readDeclaredMarketingConsent(payload, fields, formFieldDecls)
    /*
     * THE DISCLOSURE THE FORM SHOWED beside that opt-in (AGL-3320).
     *
     * The Form block renders the site's consent-group sentence under its
     * consent field and posts back the key of what it rendered
     * (`/api/consent/disclosure`). Passed to the record system as it arrived:
     * the writer pools the opt-in across the group only when this is the
     * group's CURRENT key, so a page rendered before a rename or before a
     * site joined records the one site the visitor was on. Trusting it costs
     * nothing — it can only ever narrow what the checkbox above already
     * claims, never widen it past the declaration.
     */
    const disclosedConsentGroup =
      typeof payload['__consentGroup'] === 'string'
        ? payload['__consentGroup'].trim().slice(0, 64)
        : ''
    /*
     * THE CAMPAIGNS THE FORM IS FILED UNDER.
     *
     * Off the form document this route has already read, so it costs nothing,
     * and off the VERIFIED form for the same reason the id is: a membership
     * taken from the request body would let anyone file people into any
     * campaign on any site.
     *
     * ⚠️ NOT the campaign touch resolved below, and the two never write each
     * other's field. The touch is where this visitor came FROM and is
     * browser-supplied; this is which campaigns the merchant put the form in,
     * and it is true of every person who fills that form in — including the
     * one who arrived by typing the address. Recording only the touch is what
     * left three forms assigned to a campaign producing contacts that belonged
     * to none.
     */
    const formCampaignIds = form
      ? Aglyn.readContainerIds(form.data() as Record<string, unknown>, 'campaign')
      : []
    /*
     * THE CAMPAIGNS THE PAGE IS FILED UNDER (AGL-3461), stamped beside the
     * form's for the same reason and with the same caveat: where the merchant
     * filed the page, true of everyone who submits on it, and never a credit.
     *
     * The screen is found in the routing map on the host snapshot this route
     * already holds, from the path the browser sent, so a path naming no page
     * this site serves names no screen and costs nothing. Its campaigns are
     * read off the screen document — one read, only when the path resolves.
     * A failed read stamps nothing rather than failing the submission.
     */
    const pageRoutePath = screenRoutePathFromUrl(typeof path === 'string' ? path : '')
    const pageScreenId = pageRoutePath
      ? findScreenIdByRoutePath(
          hostSnapshot.get('screens') as Record<string, string> | undefined,
          pageRoutePath,
        )
      : undefined
    const pageCampaignIds = pageScreenId
      ? await hostRef
          .collection('screens')
          .doc(pageScreenId)
          .get()
          .then((screen) =>
            screen.exists
              ? Aglyn.readContainerIds(screen.data() as Record<string, unknown>, 'campaign')
              : [],
          )
          .catch((error: unknown) => {
            console.error('form submission page campaigns read failed', error)
            return [] as string[]
          })
      : []
    /*
     * THE CUSTOM CONTACT FIELDS THIS FORM SAVES TO (AGL-2601).
     *
     * Off the VERIFIED form's declaration, like the campaigns above and for
     * the same reason: a mapping taken from the request body would let anyone
     * write any value under any field of any contact on any site. The
     * definitions are read from the owning org — one bounded read of a small
     * collection — and only when the declaration maps at least one field, so
     * a form that saves nowhere pays nothing.
     *
     * Coerced by the definition's TYPE before it goes anywhere near the
     * contact: `collectMappedContactCustom` is the same rule the API applies
     * to a `custom` body, so a number typed into a form and a number sent
     * over the API are stored as the same thing. A blank field contributes no
     * key at all, so a submission never clears a value the merchant set.
     */
    const mappedContactCustom =
      form && owningOrg?.orgId && formFieldDecls.some((decl) => decl?.contactFieldKey)
        ? Aglyn.collectMappedContactCustom({
            fields: sanitizedFields,
            decls: formFieldDecls,
            definitions: (
              await firestore
                .collection('orgs')
                .doc(owningOrg.orgId)
                .collection(Aglyn.CRM_COLLECTIONS.contactFields)
                .limit(Aglyn.CONTACT_FIELDS_MAX_PER_ORG)
                .get()
            ).docs.map((snapshot) => snapshot.data() as Aglyn.ContactFieldDefinition),
          })
        : {}
    // One instant for the whole submission. The attribution window is
    // measured against it in three places below, and three calls to
    // `Date.now()` would let a slow write decide whether a touch was inside
    // the window for the contact and outside it for the lead.
    const submittedAtMs = Date.now()
    /*
     * The organization this site belongs to, off the two documents this
     * route has already read — the host, whose `orgId` only the org APIs
     * write, and the `hostIndex` mirror the plan gate resolved through.
     */
    const hostOrgId = hostSnapshot.get('orgId')
    const submissionOrgId =
      typeof hostOrgId === 'string' && hostOrgId ? hostOrgId : owningOrg?.orgId
    const submissionData = {
      /*
       * WHERE THE ROW LIVES, as fields (AGL-3303). The organization's Inbox
       * reads every site's submissions with ONE collection-group query,
       * `where('orgId', '==', …)` newest first, and the rules admit that
       * read on the org named here; `hostId` is what that list addresses a
       * row's site by. Both are frozen against a client update, and a site
       * with no org carries no `orgId`, so it is in no organization's list.
       */
      ...(submissionOrgId ? { orgId: submissionOrgId } : {}),
      hostId,
      // Stamped only for a form that exists on THIS site. An unverified id
      // never reaches the row, so the per-form list cannot be written into
      // from outside.
      ...(form ? { formId: form.id } : {}),
      /*
       * The form's campaign membership, copied onto the row.
       *
       * A STAMP of what the form said at the moment this arrived, not a live
       * edge: nothing edits a submission's campaigns afterwards, and refiling
       * the form later does not rewrite the submissions it already produced.
       * That is why this collection is not in the Marketing plugin's
       * `CAMPAIGN_MEMBER_HOST_COLLECTIONS` — the deletion pass walks the
       * collections a PICKER writes, and a campaign's removal must not rewrite
       * an unbounded, billed history collection to tidy up a field that is
       * only ever read alongside the campaigns a picker still offers.
       *
       * Written only when the form names one, so the field is absent on the
       * rows that would carry an empty array forever.
       */
      ...(formCampaignIds.length ? { campaignIds: formCampaignIds } : {}),
      // And the page's, beside them rather than merged in: `campaignIds` is
      // the form's membership and is read as exactly that (AGL-3461).
      ...(pageCampaignIds.length ? { pageCampaignIds } : {}),
      formName: resolvedFormName,
      path: String(path ?? '').slice(0, 500),
      fields: sanitizedFields,
      /*
       * WHAT THE INBOX'S LIST ASKS (AGL-3321). Its From filter and its
       * search are `array-contains` on these word-prefix arrays, and Read is
       * an equality on `read` — so every row carries all three from the
       * moment it exists. The fields never change after this write, so no
       * other writer restamps them; `backfill-form-submission-filters.mjs`
       * stamps the rows written before.
       */
      ...messageSearchFields(sanitizedFields),
      read: false,
      createdAt: FieldValue.serverTimestamp(),
      // Accepted while the durable limiter was degraded (AGL-1667).
      //
      // The limiter fails soft by design (AGL-794, reaffirmed in AGL-1679) and
      // that is not reversed here: a Firestore blip must not stop a customer's
      // site collecting leads, and the fallback can only ever allow MORE than
      // 10/min, never fewer, so nothing legitimate is refused by it. What was
      // wrong is that the route read `allowed` and `resetMs` and never
      // `degraded`, so the window left no trace on THIS endpoint at all.
      //
      // The AGL-1679 marker records that the store degraded; it cannot say
      // which submissions came in under the wider cap, and that is the
      // correlation the incident actually needs — these rows are billed
      // (`/api/billing/report-usage` prices `counters/formSubmissions`) and a
      // customer disputing a spike is owed a per-row answer, not "the limiter
      // was unwell around then".
      //
      // Stamped rather than counted because it rides a write that is already
      // happening: a separate counter would mean an EXTRA Firestore write per
      // submission, issued precisely while Firestore is the thing that is
      // failing. Written only when true — an absent field is the healthy case
      // and costs nothing on the millions of rows that are fine.
      ...(rate.degraded ? { rateDegraded: true } : {}),
      /*
       * A REQUEST'S PARTS (AGL-4098): the files it carries, by id and name
       * (the bytes stay private, under the submission's own id); what the form
       * asks for; and the machine values a field posted beside its answer.
       * Each written only when there is one.
       */
      ...(attached?.files.length ? { files: attached.files } : {}),
      ...(formRequest ? { request: formRequest } : {}),
      ...(Object.keys(fieldData).length ? { fieldData } : {}),
    }
    /*
     * A submission with files takes the key its files were sent under as its
     * id, so they are always at `form-file/{submissionId}`. `create` refuses a
     * key already used: a page that sends twice is answered as received, and
     * nothing is written over.
     */
    let submissionRef: FirebaseFirestore.DocumentReference
    if (attached) {
      submissionRef = hostRef.collection('formSubmissions').doc(attached.key)
      try {
        await submissionRef.create(submissionData)
      } catch (error) {
        if ((error as { code?: unknown })?.code === 6) return json({ received: true })
        throw error
      }
      await attached.release()
    } else {
      submissionRef = await hostRef.collection('formSubmissions').add(submissionData)
    }
    // Contacts ingestion (AGL-197): forms don't guarantee an email field —
    // best-effort extraction; never blocks the submission.
    const contactEmail = extractEmailFromFields(sanitizedFields)
    /*
     * Whether this submission was filed to the site's Leads.
     *
     * The form counts PEOPLE (AGL-3330). The lead silo keys one person to one
     * document, so a returning visitor's second submission updates the lead
     * it created the first time; the form's lead count moves only when the
     * capture puts this form's source on a lead for the first time
     * (`leadCounted`), which is exactly what a recount of the leads'
     * `sources` finds — so the increment and the recount agree, and a lead
     * erased later can be taken back off. A routed submission by somebody
     * the workspace already holds as a contact lands on the contact and files
     * no lead (AGL-3232), and is not counted.
     */
    let leadStored = false
    /** Whether that lead is one more person on this form's lead count. */
    let leadCounted = false
    /**
     * The lead or contact the person was filed as, for the Inbox to link to
     * (AGL-3461) — by the id the record system answered with, which is the
     * id its own record route addresses.
     */
    let capturedRecord: { kind: 'lead' | 'contact'; id: string } | null = null
    /*
     * WHERE THE VISITOR ARRIVED FROM, RESOLVED ONCE FOR THE WHOLE SUBMISSION.
     *
     * One visitor action lands in three collections here — the submission,
     * the contact and (when the form declares itself a lead surface) the
     * lead — and all three are the same person arriving from the same place.
     * Resolving here and handing the result down is what keeps the lookup at
     * one per submission instead of three, and it is also what guarantees the
     * three records cannot disagree about what to credit.
     *
     * The answer is the crediting plugin's (`plugin-conversion-credit.ts`),
     * asked with what the visitor's browser sent under `campaignTouch` —
     * untrusted, so the creditor re-parses and window-checks it before it
     * can name anything. A submission carrying none — direct traffic, or a
     * visitor whose consent posture never let a touch be remembered — and a
     * workspace whose plugins credit nothing both resolve to null and write
     * no credit at all.
     */
    const arrival = await resolveConversionTouch({
      hostId,
      wire: payload['campaignTouch'],
      email: contactEmail,
      atMs: submittedAtMs,
    })
    // The submission itself is an outcome whether or not it named anybody:
    // an anonymous enquiry from a campaign link is a conversion that campaign
    // caused, and refusing to count it because no email field was filled in
    // would under-report exactly the forms that ask for the least.
    void creditConversion({
      hostId,
      kind: 'form',
      refId: submissionRef.id,
      touch: arrival,
      convertedAtMs: submittedAtMs,
    })
    /*
     * THE CAMPAIGNS IN WORDS, for the managers' alert below (AGL-3461): the
     * one the visitor arrived through and the ones the form and page are
     * filed under, named by the plugin that keeps campaigns. Started here so
     * its reads overlap the capture and the counters; asked only when there
     * is something to name, and it never throws.
     */
    const filedUnder = normalizeContainerIds([...formCampaignIds, ...pageCampaignIds])
    const describing =
      arrival || filedUnder.length
        ? describeConversion({ hostId, touch: arrival, containerIds: filedUnder })
        : Promise.resolve(null)
    if (contactEmail) {
      /*
       * WHICH RECORD THE PERSON LANDS ON is the record system's decision
       * (AGL-3232), and the form says only what kind of surface it is: a
       * lead surface when its author switched lead routing on
       * (`docs/specs/reusable-forms.md` §4a), a touch otherwise. The writer
       * files a lead — through `addHostLead`, keyed on the person and
       * counted against the ceiling — unless the workspace already holds the
       * address as a contact, and answers which record it wrote.
       *
       * AWAITED, unlike the capture of every other door, and only because
       * the answer is counted: the form's `stats.leads` rides the same
       * `update` the submission counters ride below, and a `void` call with
       * the counter chained onto its `then` would put the one figure on this
       * page that is about routing on a promise the runtime is free to
       * abandon once the response is sent. The posture is unchanged —
       * `recordCapturedContact` never throws — so awaiting it cannot fail the
       * submission any more than voiding it could.
       */
      const routed = form?.get('routing')?.lead === true
      const captured = await recordCapturedContact({
        /*
         * Not gated on the org resolving. The record system keys a person on
         * the SITE they were met on, so an org lookup that came back empty
         * costs the capture nothing — and refusing to record the person over
         * it would turn a lookup failure into a lost contact, silently, which
         * is the failure this whole seam is arranged to avoid.
         */
        orgId: owningOrg?.orgId ?? '',
        hostId,
        identity: {
          email: contactEmail,
          name: sanitizedFields['name'] ?? sanitizedFields['fullName'],
        },
        interaction: {
          source: 'form',
          refId: submissionRef.id,
          summary: `Submitted "${resolvedFormName.slice(0, 60)}"`,
        },
        surface: routed ? 'lead' : 'touch',
        ...(declaredMarketingConsent ? { marketingConsent: true } : {}),
        // Somebody who signed up to hear from the site is at least a
        // subscriber, as the newsletter door makes them. A floor, so a
        // customer who signs up stays a customer.
        ...(optsInOnSubmit ? { lifecycleFloor: 'subscriber' } : {}),
        ...(declaredMarketingConsent && disclosedConsentGroup
          ? { disclosedConsentGroup }
          : {}),
        // Filed under the form's campaigns, inside this site's own facet on a
        // row the whole org shares. Membership is not consent, and this passes
        // none: `marketingConsent` above is the only input that records one.
        ...(formCampaignIds.length
          ? { containers: { campaign: formCampaignIds } }
          : {}),
        // The mapped custom field values. Absent when nothing mapped, so the
        // owner adds no `custom` key for nothing.
        ...(Object.keys(mappedContactCustom).length
          ? { profile: { custom: mappedContactCustom } }
          : {}),
        detail: {
          /*
           * THE ENTRY POINT, for the owner to put on the person's timeline.
           *
           * Which form and which page a person came in through is a fact
           * about this capture rather than about the person, which is why it
           * rides `detail` and not `profile`. `sources` says only that SOME
           * form produced this contact — every form sets the same flag — and
           * answering "which one" by reading the submission back would be a
           * document read per row of a timeline the console renders straight
           * out of the contact.
           *
           * The id only for a VERIFIED form, matching the submission: an
           * unverified id never reaches a stored row on this path.
           */
          ...(form ? { formId: form.id } : {}),
          ...(typeof path === 'string' && path ? { path } : {}),
          // Where the visitor ARRIVED from, already resolved above — never
          // the same fact as `campaignIds`, which is where the merchant filed
          // the form.
          ...(arrival ? { [CONVERSION_TOUCH_DETAIL]: arrival } : {}),
        },
      })
      leadStored = captured?.ok === true && captured.record === 'lead'
      /*
       * A form counts the PEOPLE it filed (AGL-3330): the capture says
       * whether this one was new to the form, and a writer that does not
       * say is read as whether the lead itself was new.
       */
      leadCounted =
        leadStored &&
        captured?.ok === true &&
        captured.record === 'lead' &&
        (captured.sourceAdded ?? captured.created) === true
      if (captured?.ok === true) {
        const id = captured.record === 'lead' ? captured.leadId : captured.contactId
        if (id) capturedRecord = { kind: captured.record, id }
      }
    }
    /*
     * WHERE ELSE THE SUBMISSION IS FILED (AGL-3080): a record in whatever
     * plugin keeps the records a form may write into — a dataset row, today.
     *
     * Asked AFTER the submission is stored, through the platform's contract
     * (`plugin-manager/submission-record-target.ts`), and the target decides from
     * what the page's compose stamped onto this form, never from the body
     * alone: the route is public. It answers the submission's `routing`,
     * which the Inbox reads to say where it went or why it did not. The Inbox
     * copy above is canonical either way, and nothing here can fail the
     * submission.
     */
    const filed = await writeFormRecordTarget({
      hostId,
      orgId: owningOrg?.orgId ?? null,
      orgBilling,
      body: payload,
      fields: sanitizedFields,
    })
    /*
     * What the submission led to, on the row in ONE update: where else it
     * was filed, and the lead or contact it filed (AGL-3461). Written only
     * when there is either, so the ordinary anonymous enquiry pays nothing.
     */
    const outcomeNotes = {
      ...(filed.routing ? { routing: filed.routing } : {}),
      ...(capturedRecord ? { capturedRecord } : {}),
    }
    if (Object.keys(outcomeNotes).length) {
      try {
        await submissionRef.update(outcomeNotes)
      } catch (error) {
        console.error('form submission routing note failed', error)
      }
    }
    await counterRef.set({ [monthKey]: FieldValue.increment(1) }, { merge: true })
    /*
     * Per-form counters (`docs/specs/reusable-forms.md` §5a), through the
     * one writer that retries and REPORTS a failure rather than swallowing
     * it (AGL-3330) — see `incrementFormStats`.
     *
     * `stats.leads` is here rather than beside the lead writer for the same
     * reason the submission counters are: a second write to say a lead was
     * filed would be a second write per submission on the collection the
     * customer is billed against.
     */
    if (form) {
      await incrementFormStats({
        formRef: form.ref,
        hostId,
        monthKey,
        submittedAtMs,
        leadCounted,
      })
    }
    // Event trigger (AGL-128/148): field values join the automation
    // scope; action-produced site alerts ride back to the visitor.
    // In-app notification to the site's managers (AGL-259).
    /*
     * The body names the form and the site on its own (AGL-3432): a manager
     * of several sites reads the email body, not always the subject, and
     * "Page: /contact" said neither. `{site}` is filled by
     * `notifyHostManagers` from the host doc it already reads.
     *
     * Then the campaigns (AGL-3461): the one the visitor was credited to and
     * how, and what the form and page are filed under, as the crediting
     * plugin names them.
     *
     * It opens THIS submission, not the list: the address the plugin that
     * shows submissions declares for one record (`submissionsLink`), stored
     * in the host-link shape every host notification uses and rewritten onto
     * the site's address when it is followed, in the console and in the email
     * alike. A notification holds one link, so the lead and the campaign are
     * links inside the reader.
     *
     * The email also lists the answers, under the form's own labels, so a
     * manager can act on an inquiry from the inbox it landed in. Email only:
     * the console notification and the push keep to the sentence above.
     *
     * Started here, so it runs beside the work below, and awaited before the
     * response: a serverless invocation is frozen once its response is sent,
     * and the fan-out mails each manager in turn, so a route that returned
     * without it reached only the managers it had got to by then.
     */
    const alertPath = typeof path === 'string' ? path.slice(0, 500) : ''
    const notifyingManagers = notifyHostManagers(
      hostId,
      {
        type: 'content.formSubmission',
        title: formRequest
          ? `New quote request — ${resolvedFormName}`
          : `New form submission — ${resolvedFormName}`,
        body: [
          `Someone submitted “${resolvedFormName}” on {site}` +
            (alertPath ? ` (page ${alertPath}).` : '.'),
          ...conversionDescriptionSentences(await describing),
        ].join(' '),
        ...submissionsLink(hostId, submissionRef.id),
      },
      {
        emailDetails: submissionEmailDetails(sanitizedFields, formFieldDecls),
        // A reply from the manager's inbox goes to the visitor (AGL-3897).
        ...(contactEmail ? { replyTo: contactEmail } : {}),
      },
    )
    /*
     * THE LEAD, FOR THE SITE OWNER'S OWN AD ACCOUNTS (AGL-3694). Handed to
     * whichever plugin sends Conversions API events, with the consent the
     * visitor's browser carried; that plugin reports it only where the
     * visitor granted advertising and the site connected a vendor, hashes
     * what it keeps, and sends it under the id the browser's pixel used. No
     * wire (no grant), or a GPC header, and nothing is handed over at all.
     */
    await reportAdvertisingLead({
      hostId,
      wire: payload[ADVERTISING_CONSENT_FIELD],
      ...advertisingRequestFacts(request.headers),
      person: {
        email: contactEmail,
        phone: textField(sanitizedFields, ['phone', 'phoneNumber', 'tel', 'mobile']),
        name: textField(sanitizedFields, ['name', 'fullName']),
        firstName: textField(sanitizedFields, ['firstName', 'first_name', 'givenName']),
        lastName: textField(sanitizedFields, ['lastName', 'last_name', 'familyName']),
      },
      formName: resolvedFormName,
    })
    const submittedEmail =
      typeof sanitizedFields['email'] === 'string' ? sanitizedFields['email'] : ''
    /*
     * `formId` is the VERIFIED form's id (AGL-3458), the way `contactCreated`
     * carries it: a condition keyed on it survives the form being renamed,
     * where one on `formName` silently stops matching. It is written last
     * and only from the form this route read, so a submitted field that
     * calls itself `formId` can neither claim another form's automations
     * nor stand in for a form the site does not have.
     */
    const submittedFields = Object.fromEntries(
      Object.entries(sanitizedFields).filter(([key]) => key !== 'formId'),
    )
    const { alerts } = await emitHostEvent(
      hostId,
      'formSubmission',
      {
        formName: resolvedFormName,
        path: String(path ?? '').slice(0, 500),
        ...submittedFields,
        ...(form ? { formId: form.id } : {}),
      },
      // The visitor who submitted, by the address they typed if any (AGL-3376),
      // and the recorded visit this submission ends (AGL-3605), when the page
      // sent one in the shape the recorder mints.
      {
        actor: { kind: 'visitor', ...(submittedEmail ? { email: submittedEmail } : {}) },
        // The stored submission (AGL-3643), for a listener that hands it to
        // an outside system by the id `/v1/…/form-submissions` reads.
        recordId: submissionRef.id,
        ...(SITE_JOURNEY_ID_PATTERN.test(String(payload[SITE_JOURNEY_SUBMISSION_FIELD] ?? ''))
          ? { journeyId: String(payload[SITE_JOURNEY_SUBMISSION_FIELD]) }
          : {}),
      },
    )
    /*
     * THE CONFIRMATION TO THE PERSON (AGL-4098), for a form set to send one
     * and a submission that named an address: what they sent and what
     * happens next, from the site, in its theme. It starts the conversation
     * the business's answer replies into, kept on the submission as
     * `emailThread`. Loaded only here; it never fails the submission, and it
     * is awaited for the reason the managers' alert is.
     */
    const confirming =
      form && contactEmail && formSendsConfirmation(form.data())
        ? import('./form-confirmation-email')
            .then(({ sendFormConfirmation }) =>
              sendFormConfirmation({
                hostId,
                host: (hostSnapshot.data() ?? {}) as Record<string, unknown>,
                org: orgBilling ?? null,
                to: contactEmail,
                request: formRequest,
                answers: sanitizedFields,
                decls: formFieldDecls,
                consentFieldName: form.get('consentFieldName')
                  ? String(form.get('consentFieldName'))
                  : null,
                fileNames: (attached?.files ?? []).map((file) => file.name),
                atMs: submittedAtMs,
              }),
            )
            .then(async (sent) => {
              if (!sent.sent) return
              await submissionRef.update({
                emailThread: sent.thread,
                confirmation: { to: contactEmail, sentAtMs: submittedAtMs, messageId: sent.messageId },
              })
            })
            .catch((error: unknown) => console.error('form confirmation not recorded', error))
        : null
    await notifyingManagers
    await confirming
    return json({ received: true, alerts })
  } catch (error) {
    console.error(error)
    return json({ error: 'Submission failed' }, 500)
  }
}
