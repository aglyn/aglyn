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
 * The Inbox's two acts on the person who sent a submission: answer them, and
 * put them on a marketing list.
 *
 * `POST inbox/reply` sends one message. `POST inbox/assign-list` enrolls, and
 * `POST inbox/list-options` tells the merchant what they may do before they
 * do it.
 *
 * ## The two acts are kept apart everywhere
 *
 * A reply is TRANSACTIONAL — the person asked to be contacted by submitting
 * the form, and answering them is the transaction they started. A list is
 * MARKETING — a standing invitation to mail them about things they never
 * asked about. So they are separate routes, separate records and separate
 * cards on screen, and neither is a side effect of the other: replying
 * enrolls nobody and writes no consent, and enrolling sends nothing and
 * meters nothing. Folding either into the other would make a merchant's
 * ordinary act of answering a customer into an act with consequences they
 * did not choose. The enrollment rule itself is the framework's
 * `enrollment-basis`, shared with the Emails console's audience card so
 * that both surfaces refuse the same people for the same stated reasons.
 *
 * ## The boundary this feature sits on, stated because the UI must say it too
 *
 * The Inbox is not a mailbox. Nothing in the INBOX receives mail: no route
 * of its own, no MX record pointed at a submission, no parser. A submission
 * arrived as an HTTP POST, not as a message, so there is no `Message-ID` to
 * thread against and a reply is always the FIRST message in its conversation.
 * (The platform's one receiving door is the CRM's capture address —
 * `POST /api/crm/inbound` in the console app, AGL-2657 — which files a
 * forwarded or copied message on a contact's timeline. It threads nothing
 * here: a submission is not mail, and the Inbox's statement stands.)
 *
 * That decides two things:
 *
 * - **No `In-Reply-To` or `References` header is sent.** There is nothing to
 *   put in them. Inventing an identifier would produce headers that reference
 *   a message no mail server has ever seen, which threads nothing and makes
 *   some filters treat the message as forged.
 * - **`Reply-To` is the sender's own console account address**, so when the
 *   recipient answers, the answer reaches a human in a real mailbox. It does
 *   not come back here, and the composer says so. A reply that went to the
 *   platform's unmonitored address would be a message the merchant never sees
 *   and the customer believes was received.
 *
 * The thread the merchant sees is ours, stored under the submission, and it
 * holds what we sent — never what came back, because nothing comes back.
 *
 * ## Sending identity
 *
 * The `From:` address is whatever THIS SITE sends as — `hostSendingIdentity`,
 * the same resolution a campaign gets — so a site with a domain of its own
 * replies on it, and a site without one replies on the shared pool, which is
 * correct for a reply because a reply is transactional.
 *
 * The display name varies separately, through `resolveBrandingProfile`, which
 * is entitlement-gated: a merchant without white-label replies under the
 * platform's name even on their own domain.
 *
 * `Reply-To` stays load-bearing either way, and not as a stopgap. Nothing
 * here receives mail, so the answer has to be routed to a mailbox somebody
 * actually reads — and `Reply-To` is the one header that may name an address
 * on a domain this platform has never verified.
 *
 * ## Consent and suppression
 *
 * A reply is transactional: the recipient asked to be contacted by submitting
 * the form, so no marketing-consent record is required and none is read. The
 * suppression lists still apply — both of them — and this is the first send
 * path in the product to consult BOTH on one address:
 *
 * - the platform list, through `isEmailSuppressed`, which fails closed;
 * - this site's list, under `hosts/{hostId}/suppressions`.
 *
 * Both are keyed with `emailSuppressionKey`, one derivation, so the two reads
 * cannot disagree about which document to look for.
 */

import {
  SAMPLE_RECORD_REFUSAL,
  isSampleRecord,
} from '@aglyn/aglyn/plugin-manager/plugin-sample-data'
import {
  ASSIGNMENT_REFUSAL_MESSAGES,
  assignmentBasis,
  assignmentReadout,
  grantEntriesAsRecorded,
  isOrgWideMember,
  readMarketingBasis,
  registerPluginApiRoute,
  resolveBrandingProfile,
  type AssignmentRefusal,
  type ConsentGroup,
  type MarketingConsentRecord,
  type PluginApiHandler,
} from '@aglyn/aglyn/server'
import {
  emailSuppressionKey,
  enrollListMember,
  firebaseAdmin,
  getOrgForHost,
  hostSendingIdentity,
  isEmailSuppressed,
  memberHasOrgPermission,
  meterHostEmail,
  consentGroupForSite,
  orgDataCollectionForHost,
  resolveOrgMembership,
} from '@aglyn/tenant-data-admin'
// The person behind the address, through the plugin that keeps people
// (AGL-3080): the Inbox never opens the record system's collections.
import { findPluginPerson } from '@aglyn/aglyn/plugin-manager/plugin-person-records'
// And for the refusal a deleted contact left behind (AGL-3338): the real store
// and the real merge, under whatever the specs put in the barrels' place.
import { readRetainedRefusals } from '@aglyn/tenant-data-admin/server/retained-refusals'
import { refusalsOf, withRetainedRefusals } from '@aglyn/aglyn/app-utils/retained-refusals'
// The leaf for the same reason: which sites a group's opt-outs live on is the
// rule, and a spec's barrel double must not be able to stand in for it.
import { consentGroupOptOutHosts } from '@aglyn/aglyn/app-utils/consent-groups'
import { messageFromName, sendEmail } from '@aglyn/shared-util-email'
import { FieldValue } from 'firebase-admin/firestore'
import { holdsStampedSiteKey } from '@aglyn/aglyn/app-utils/host-permissions'
import { INBOX_SITE_ROLE_PRESET, inboxSitePermissionRefusal } from './model/inbox-permissions'
// The registries' own modules: a reply finds the submission it answers
// through the index the forms plugin publishes (AGL-3080).
import { pluginRecordIndex } from '@aglyn/aglyn/plugin-manager/plugin-record-index'
import { runPluginDeclarationsRepair } from '@aglyn/aglyn/plugin-manager/plugin-declarations-repair'
import {
  REPLY_BODY_MAX,
  REPLY_SUBJECT_MAX,
  composeReplyBody,
  replyRecipient,
  replySendFailureMessage,
  type ReplyRefusal,
} from './model/reply-policy'

/** Where a reply is stored, under the submission it answers. */
export const REPLIES_SUBCOLLECTION = 'replies'

/** `context` on the send: the log label and the Resend attribution tag. */
export const REPLY_CONTEXT = 'inbox-reply'

/** What a refusal says to the merchant. One line, naming the cause. */
const REFUSAL_MESSAGES: Record<ReplyRefusal, string> = {
  'no-address': 'This submission has no email field, so there is nobody to reply to.',
  'unroutable-address':
    'The email address on this submission is not a valid address.',
  'suppressed-platform':
    'This address bounced or reported a message as spam, so it cannot be mailed.',
  'suppressed-host':
    'This address unsubscribed from this site, so it cannot be mailed.',
}

/**
 * Is this address suppressed, on either list?
 *
 * Order matters only for the reason reported, not the outcome. The platform
 * list is read first because it is the one that carries a bounce learned
 * anywhere — including on a send that named no site — and that is the more
 * useful thing to tell a merchant who is about to retype the message.
 *
 * Named for the ADDRESS rather than for either act, because both use it: a
 * reply must not go to a dead or complaining mailbox, and a list enrollment
 * must not put one on a standing audience. A second copy for the second act
 * would be two answers to "may this address be mailed".
 *
 * "This site" is its consent group: the site list is read on every site of
 * `group`, because somebody who unsubscribed from one site of a declared
 * group unsubscribed from the sender this site is. A group of one is the one
 * read it always was.
 */
export async function addressSuppression(
  hostId: string,
  email: string,
  firestore?: unknown,
  group?: Pick<ConsentGroup, 'hostId' | 'hostIds'> | null,
): Promise<ReplyRefusal | null> {
  const hostIds =
    group && group.hostId === hostId ? consentGroupOptOutHosts(group) : [hostId]
  const key = emailSuppressionKey(email)
  // `emailSuppressionKey` returns null for an address it cannot key, and
  // `isEmailSuppressed` already answers `true` for that case. Treating it as
  // suppressed here keeps the two halves agreeing: an address we cannot key
  // is an address we cannot prove is safe to mail.
  if (!key) return 'suppressed-platform'
  if (await isEmailSuppressed(email, firestore)) return 'suppressed-platform'
  const db = (firestore ?? firebaseAdmin.app().firestore()) as any
  const docs = await Promise.all(
    hostIds.map((id) =>
      db.collection('hosts').doc(id).collection('suppressions').doc(key).get(),
    ),
  )
  return docs.some((doc) => doc.exists) ? 'suppressed-host' : null
}

/**
 * Reply to one submission.
 *
 * Body: `{ hostId, submissionId, subject, message }`. The recipient is
 * deliberately absent — it is read off the stored submission, so this route
 * cannot be pointed at an address of the caller's choosing.
 */
export const inboxReplyHandler: PluginApiHandler = async (req, res) => {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' })
  }

  const hostId = String(req.body?.hostId ?? '')
  const submissionId = String(req.body?.submissionId ?? '')
  const subject = String(req.body?.subject ?? '')
    .trim()
    .slice(0, REPLY_SUBJECT_MAX)
  const message = String(req.body?.message ?? '')
    .trim()
    .slice(0, REPLY_BODY_MAX)
  if (!hostId || !submissionId) {
    return res.status(400).json({ error: 'Missing hostId or submissionId' })
  }
  if (!subject || !message) {
    return res.status(400).json({ error: 'Missing subject or message' })
  }

  const authorization = String(req.headers.authorization ?? '')
  const idToken = authorization.startsWith('Bearer ')
    ? authorization.slice('Bearer '.length)
    : undefined
  if (!idToken) return res.status(401).json({ error: 'Unauthenticated' })

  try {
    const decoded = await firebaseAdmin.app().auth().verifyIdToken(idToken)
    const firestore = firebaseAdmin.app().firestore()
    const hostRef = firestore.collection('hosts').doc(hostId)
    const hostSnapshot = await hostRef.get()
    if (!hostSnapshot.exists) {
      return res.status(404).json({ error: 'Unknown site' })
    }
    // "Reply from the inbox" (AGL-4047): the site's stamp, else the preset of
    // the member's site role, the Admin and Editor this asked for.
    if (!holdsStampedSiteKey(hostSnapshot, decoded.uid, 'inbox.reply', INBOX_SITE_ROLE_PRESET)) {
      return res.status(403).json({ error: inboxSitePermissionRefusal('inbox.reply') })
    }

    // The address the reply goes back to, and the only thing that makes this
    // send worth making. A console account with no address on it would put
    // the customer's answer nowhere, so it refuses rather than sending a
    // message that invites a reply into a void.
    const replyTo = String(decoded.email ?? '')
    if (!replyTo) {
      return res.status(400).json({
        error:
          'Your account has no email address, so a reply would have nowhere to come back to.',
      })
    }

    const submissionRef = await formSubmissionRef(hostId, submissionId)
    const submission = await submissionRef?.get()
    if (!submissionRef || !submission?.exists) {
      return res.status(404).json({ error: 'Unknown submission' })
    }
    // A new site's sample message (AGL-4285) is never answered by email.
    if (isSampleRecord(submission.data() as { sample?: unknown } | undefined)) {
      return res.status(409).json({ error: SAMPLE_RECORD_REFUSAL, reason: 'sample' })
    }

    const fields = (submission.get('fields') ?? {}) as Record<string, unknown>
    const recipient = replyRecipient(fields)
    if ('refusal' in recipient) {
      return res
        .status(422)
        .json({ error: REFUSAL_MESSAGES[recipient.refusal], reason: recipient.refusal })
    }

    // The org once, for the sender's consent group here and its brand below.
    const owner = await getOrgForHost(hostId).catch(() => null)
    const suppressed = await addressSuppression(
      hostId,
      recipient.email,
      undefined,
      await consentGroupForSite(
        hostId,
        (owner?.org as Record<string, unknown> | undefined) ?? null,
      ),
    )
    if (suppressed) {
      return res
        .status(409)
        .json({ error: REFUSAL_MESSAGES[suppressed], reason: suppressed })
    }

    const siteName = String(
      hostSnapshot.get('displayName') ?? hostSnapshot.get('subdomain') ?? '',
    )
    const branding = resolveBrandingProfile(owner?.org as never)

    // No `html` is passed on purpose. `sendEmail` synthesizes the HTML part
    // from `text`, which is the single place that guarantee is enforced; a
    // hand-built one here would be a second place it can be forgotten.
    // No `priority` either: absent, it resolves to transactional, which the
    // platform governor may never refuse. That is the correct class — a reply
    // is a person answering a person, and it cannot be retried by a sweep.
    const sendingIdentity = await hostSendingIdentity(hostId)
    const result = await sendEmail({
      to: recipient.email,
      subject,
      text: composeReplyBody({ message, fields, siteName }),
      replyTo,
      fromName: branding.fromName,
      sendingIdentity,
      audience: 'tenant',
      context: REPLY_CONTEXT,
    })

    if (!result.sent) {
      // Each reason gets its own sentence (AGL-4334): web and the apps show
      // `error` as written, so this is the merchant's only answer to "why".
      const reason = (result as { reason?: string }).reason ?? 'unknown'
      return res.status(502).json({
        error: replySendFailureMessage(reason, recipient.email),
        reason,
      })
    }

    // Metered as transactional, so it enters the cost meter and never the
    // campaign meter a plan limit can refuse.
    void meterHostEmail(hostId, 1, 'transactional')

    const sentAtMs = Date.now()
    const replyRef = await submissionRef
      .collection(REPLIES_SUBCOLLECTION)
      .add({
        to: recipient.email,
        subject,
        // The merchant's own words, not the composed wire body. The quote and
        // the attribution line are rendered from the submission every time, so
        // storing them would be storing a copy of a document one field away.
        message,
        replyTo,
        // The name the reply left under — the site's own (AGL-3442).
        fromName:
          messageFromName({ fromName: branding.fromName, sendingIdentity }) ??
          branding.fromName,
        sentByUid: decoded.uid,
        providerMessageId: (result as { id?: string | null }).id ?? null,
        sentAtMs,
        createdAt: FieldValue.serverTimestamp(),
      })

    // A replied submission is a handled one, so it stops being unread in the
    // same write that records the reply. `repliedAtMs` is what the row reads;
    // the count of replies is a subcollection read the list must not make.
    await submissionRef.set(
      { read: true, repliedAtMs: sentAtMs },
      { merge: true },
    )

    return res.status(200).json({
      sent: true,
      replyId: replyRef.id,
      to: recipient.email,
      replyTo,
      sentAtMs,
    })
  } catch (error) {
    console.error('[inbox] reply failed', error)
    return res.status(500).json({
      error: 'The reply could not be sent because of a problem on our side. Try again in a minute.',
    })
  }
}

/**
 * The submission a reply answers or an assignment acts on, or `null` (AGL-3080).
 *
 * Submissions are the forms plugin's records, kept where it keeps them, and
 * this plugin is their reader: it finds one through the record index the
 * forms plugin publishes for `formSubmission`, which hands back the one
 * document — to mark it answered and to keep this plugin's own replies and
 * assignments under it, as the forms plugin documents a reader may. A process
 * whose boot failed runs the app's declarations step once and asks again; a
 * build with no forms plugin keeps no submissions, which is `null`.
 */
async function formSubmissionRef(
  hostId: string,
  submissionId: string,
): Promise<FirebaseFirestore.DocumentReference | null> {
  let owner = pluginRecordIndex('formSubmission')
  if (!owner && (await runPluginDeclarationsRepair().catch(() => false))) {
    owner = pluginRecordIndex('formSubmission')
  }
  const ref = await owner?.index.ref?.({ hostId, id: submissionId })
  return (ref as FirebaseFirestore.DocumentReference | null | undefined) ?? null
}

/** Where an assignment is recorded, under the submission that occasioned it. */
export const LIST_ASSIGNMENTS_SUBCOLLECTION = 'listAssignments'

/** The `source` stamped on a member enrolled from the Inbox. */
export const ASSIGNMENT_SOURCE = 'inbox'

/**
 * How many lists the picker offers.
 *
 * A ceiling on the READ, so a merchant with an unusual number of lists costs
 * one bounded query rather than a scan, and the response says when it is a
 * floor rather than presenting a slice as the whole set.
 */
export const LIST_OPTIONS_LIMIT = 100

/** Everything both list-assignment handlers need, or the refusal to send. */
type AssignmentContext =
  | {
      ok: true
      uid: string
      orgId: string
      firestore: FirebaseFirestore.Firestore
      submissionRef: FirebaseFirestore.DocumentReference
      email: string
    }
  | { ok: false; status: number; body: Record<string, unknown> }

/**
 * Who is asking, about which submission, and for which person.
 *
 * ## Two gates, not one
 *
 * A host role is necessary and NOT sufficient. Lists live at
 * `orgs/{orgId}/lists` and their members are contacts, so the security rules
 * put both behind `isOrgWideMember()` — an editor invited to ONE site is an
 * org member with `allHosts: false`, and gating an org-wide write on the host
 * role alone would let a single-site collaborator enroll people into an
 * audience every other site in the org can mail. The Admin SDK evaluates no
 * rules, so this route is the enforcement rather than an echo of it.
 *
 * ## The address is read off the submission
 *
 * Through `replyRecipient`, the same resolver the reply and the Inbox row use.
 * A `to` in the request body would let a site editor enroll an address of
 * their choosing into a marketing audience, which is the same defect the
 * reply handler refuses for the same reason.
 */
async function resolveAssignmentContext(
  req: Parameters<PluginApiHandler>[0],
): Promise<AssignmentContext> {
  const hostId = String(req.body?.hostId ?? '')
  const submissionId = String(req.body?.submissionId ?? '')
  if (!hostId || !submissionId) {
    return {
      ok: false,
      status: 400,
      body: { error: 'Missing hostId or submissionId' },
    }
  }

  const authorization = String(req.headers.authorization ?? '')
  const idToken = authorization.startsWith('Bearer ')
    ? authorization.slice('Bearer '.length)
    : undefined
  if (!idToken) {
    return { ok: false, status: 401, body: { error: 'Unauthenticated' } }
  }

  const decoded = await firebaseAdmin.app().auth().verifyIdToken(idToken)
  const firestore = firebaseAdmin.app().firestore()
  const hostRef = firestore.collection('hosts').doc(hostId)
  const hostSnapshot = await hostRef.get()
  if (!hostSnapshot.exists) {
    return { ok: false, status: 404, body: { error: 'Unknown site' } }
  }
  // "Add people to lists from the inbox" (AGL-4047): the site's stamp, else
  // the preset of the member's site role, the Admin and Editor this asked
  // for. The organization-wide writer is still asked below.
  if (!holdsStampedSiteKey(hostSnapshot, decoded.uid, 'inbox.assign', INBOX_SITE_ROLE_PRESET)) {
    return {
      ok: false,
      status: 403,
      body: { error: inboxSitePermissionRefusal('inbox.assign') },
    }
  }

  const orgId = String((await getOrgForHost(hostId).catch(() => null))?.orgId ?? '')
  if (!orgId) {
    return {
      ok: false,
      status: 404,
      body: { error: 'This site has no organization, so it has no lists.' },
    }
  }
  const membership = await resolveOrgMembership(decoded.uid, orgId).catch(
    () => null,
  )
  const member = membership?.member
  // "Manage data" (AGL-4047), org-wide and not suspended: the rules'
  // `canWriteOrgWideData()`, whose default is the owner, admins and editors.
  const orgWideWriter =
    isOrgWideMember(member) &&
    (member as { orgSuspended?: boolean } | undefined)?.orgSuspended !== true &&
    (await memberHasOrgPermission(orgId, member, 'data.manage'))
  if (!orgWideWriter) {
    return {
      ok: false,
      status: 403,
      body: {
        error:
          'Marketing lists belong to the whole organization, so adding ' +
          'someone to one needs organization-wide access rather than access ' +
          'to this site.',
      },
    }
  }

  const submissionRef = await formSubmissionRef(hostId, submissionId)
  const submission = await submissionRef?.get()
  if (!submissionRef || !submission?.exists) {
    return { ok: false, status: 404, body: { error: 'Unknown submission' } }
  }
  // A new site's sample message (AGL-4285): its sender is nobody to enroll.
  if (isSampleRecord(submission.data() as { sample?: unknown } | undefined)) {
    return { ok: false, status: 409, body: { error: SAMPLE_RECORD_REFUSAL, reason: 'sample' } }
  }
  const recipient = replyRecipient(
    (submission.get('fields') ?? {}) as Record<string, unknown>,
  )
  if ('refusal' in recipient) {
    return {
      ok: false,
      status: 422,
      body: {
        error: ASSIGNMENT_REFUSAL_MESSAGES[recipient.refusal],
        reason: recipient.refusal,
      },
    }
  }

  return {
    ok: true,
    uid: decoded.uid,
    orgId,
    firestore,
    submissionRef,
    email: recipient.email,
  }
}

/**
 * The person's own consent facts, read off the person record the workspace
 * keeps for this address — asked of the plugin that keeps people
 * (`plugin-person-records`, AGL-3080), never read off its storage here.
 *
 * The person record is where a refusal lives: `marketingConsent` is written
 * `false` by exactly one path in the product and it writes that record. So
 * this is the read that makes `declined` mean something at enrollment time,
 * and an absent person is honestly `unrecorded` rather than a reason to guess
 * — as is a workspace with no record system, where nobody was ever asked.
 *
 * Read UNSCOPED, deliberately. `scopedToHost` narrows an org collection to
 * what one site may see, and a refusal filtered out by that narrowing is a
 * refusal this route would then step over — the failure mode is mailing
 * somebody who said no. It is safe here because the caller has already been
 * proved an org-wide member, which is the tier the rules grant the whole
 * org's contacts to.
 *
 * By the owner's address lookup, which answers an alternate address a merge
 * folded in (AGL-2633), for the same failure mode from the other side: a
 * refusal recorded on a record that was later merged into another is the
 * survivor's refusal, and the sender's address may be the one that became an
 * alternate.
 *
 * The person's grants come back beside the verdict, off the same document
 * (AGL-3320): a pass-through carries them onto the membership as the record
 * holds them, rather than re-recording the opt-in over the group as it
 * stands today.
 *
 * A refusal outlives the contact it was written on (AGL-3338): what the
 * org's retained store kept for this address is laid over the contact, or
 * over no contact at all, before either is read — so a person whose record
 * was deleted still reads `declined`, and one who signed up again since reads
 * the newer grant. A retained read that fails falls to `declined` with the
 * contact read.
 */
async function storedConsentForAddress(
  hostId: string,
  group: ConsentGroup,
  email: string,
): Promise<{
  stored: MarketingConsentRecord
  grants: Record<string, Record<string, unknown>>
}> {
  try {
    const contacts = await orgDataCollectionForHost(hostId, 'contacts')
    const [found, retained] = await Promise.all([
      findPluginPerson({ hostId, email }),
      readRetainedRefusals(contacts, [email]),
    ])
    const data = withRetainedRefusals(
      found ? { ...found.data } : null,
      refusalsOf([...retained.values()][0]),
    )
    return {
      stored: readMarketingBasis(data, group),
      grants: grantEntriesAsRecorded(data, group),
    }
  } catch (error) {
    console.error('[inbox] consent lookup failed', error)
    /*
     * FAILS TO `declined`, which reads oddly until you name the alternative.
     * A throwing read cannot say the person consented and cannot say they
     * refused; the question is which way the unknown should fall. `unrecorded`
     * would leave the attestation control on screen and let the merchant add
     * somebody whose stored refusal this route simply failed to see, and no
     * later surface would ever revisit it. A refusal costs a retry.
     */
    return {
      stored: {
        ...readMarketingBasis(null, group),
        basis: 'declined',
        // Attributed to nobody, because nobody asserted this: it is what a
        // failed read falls back to, not a refusal anyone recorded. Claiming
        // `'person'` here would put a refusal in the audit trail that the
        // person never made.
        assertedBy: null,
        source: null,
        basisAtMs: null,
        capturedAtMs: null,
      },
      grants: {},
    }
  }
}

/**
 * `POST inbox/list-options` — what the merchant may do with this sender.
 *
 * Reads only. It exists because the answer needs three things the browser
 * cannot have: the org's lists (rules put them behind org-wide membership,
 * which the acting console session may not hold), the person's consent record
 * (an org contact, same gate), and both suppression lists. Computing any of
 * it client-side would be a second copy of the rule, on the surface whose
 * whole job is to tell the merchant the truth about what is about to happen.
 *
 * Reached by an explicit expansion in the reader, never on mount: it is three
 * reads and a bounded query, and paying them once per opened submission would
 * charge every merchant who never touches lists.
 */
export const inboxListOptionsHandler: PluginApiHandler = async (req, res) => {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' })
  }
  try {
    const context = await resolveAssignmentContext(req)
    if (context.ok === false) {
      return res.status(context.status).json(context.body)
    }
    const hostId = String(req.body?.hostId ?? '')

    // The controller this enrollment is made for — the declared group of
    // sites that are one sender, or this site alone — and the suppression
    // lists read across it, as the send will read them.
    const group = await consentGroupForSite(hostId)
    const suppression = await addressSuppression(
      hostId,
      context.email,
      undefined,
      group,
    )
    const { stored } = await storedConsentForAddress(
      hostId,
      group,
      context.email,
    )
    const readout = assignmentReadout({ stored, suppression })

    const listsRef = context.firestore
      .collection('orgs')
      .doc(context.orgId)
      .collection('lists')
    /*
     * Ordered by document id, which is the one key every list has.
     * `limit()` alone answers in that order anyway but does not SAY so, and a
     * page of results whose order is an implementation detail is the shape
     * that turned an audience into a random sample. Ordering by `name` would
     * be worse than either: `orderBy` drops documents missing the field, so a
     * list created without a name would vanish from its own picker.
     */
    const snapshot = await listsRef
      .orderBy(firebaseAdmin.firestore.FieldPath.documentId())
      .limit(LIST_OPTIONS_LIMIT + 1)
      .get()
    const lists = snapshot.docs
      .slice(0, LIST_OPTIONS_LIMIT)
      .map((doc: FirebaseFirestore.QueryDocumentSnapshot) => ({
        id: doc.id,
        name: String(doc.get('name') ?? doc.id),
      }))

    return res.status(200).json({
      to: context.email,
      lists,
      listsTruncated: snapshot.docs.length > LIST_OPTIONS_LIMIT,
      basis: stored.basis,
      basisAtMs: stored.basisAtMs,
      ...readout,
    })
  } catch (error) {
    console.error('[inbox] list options failed', error)
    return res.status(500).json({ error: 'The lists could not be read.' })
  }
}

/**
 * `POST inbox/assign-list` — put this sender on a marketing list.
 *
 * Body: `{ hostId, submissionId, listId, attestConsent? }`. `attestConsent` is
 * the merchant STATING that they have this person's permission; it is not a
 * way to name a basis, because the pass-through basis is derived server-side
 * from the person's own record.
 *
 * ## What this act is, and what it is not
 *
 * It is marketing enrollment: the only consumer of a list is a campaign. It
 * is therefore kept entirely separate from the reply — different route,
 * different card in the UI, different record — and replying enrolls nobody.
 * The reverse holds too: enrolling somebody sends them nothing, meters
 * nothing, and is not a promise that they are still mailable when a campaign
 * eventually runs. Suppression is consulted again at send time, in
 * `filterSendableForHost`, because an address can be suppressed the day after
 * it is enrolled and an enrollment-time check that licensed every later send
 * would be a check that passes once and pays out forever.
 */
export const inboxAssignListHandler: PluginApiHandler = async (req, res) => {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' })
  }
  const listId = String(req.body?.listId ?? '')
  if (!listId) return res.status(400).json({ error: 'Missing listId' })
  const attested = req.body?.attestConsent === true

  try {
    const context = await resolveAssignmentContext(req)
    if (context.ok === false) {
      return res.status(context.status).json(context.body)
    }
    const hostId = String(req.body?.hostId ?? '')

    const refuse = (status: number, reason: AssignmentRefusal) =>
      res
        .status(status)
        .json({ error: ASSIGNMENT_REFUSAL_MESSAGES[reason], reason })

    // The controller this enrollment is made for — the declared group of
    // sites that are one sender, or this site alone — and the suppression
    // lists read across it, as the send will read them.
    const group = await consentGroupForSite(hostId)
    const suppressed = await addressSuppression(
      hostId,
      context.email,
      undefined,
      group,
    )
    if (suppressed) return refuse(409, suppressed)

    const listRef = context.firestore
      .collection('orgs')
      .doc(context.orgId)
      .collection('lists')
      .doc(listId)
    const listSnapshot = await listRef.get()
    // A stale or mistyped id must not CREATE a list: a campaign's `list`
    // audience would then read a list nobody set up.
    if (!listSnapshot.exists) {
      return res.status(404).json({ error: 'Unknown list' })
    }

    const { stored, grants } = await storedConsentForAddress(
      hostId,
      group,
      context.email,
    )
    const nowMs = Date.now()
    const decision = assignmentBasis({
      stored,
      attested,
      actingUid: context.uid,
      nowMs,
    })
    if ('refusal' in decision) {
      // 409 for a refusal that no answer can change, 422 for the one the
      // merchant can answer by asserting a basis. The distinction is what
      // lets the UI offer the attestation control on exactly one of them.
      return refuse(decision.refusal === 'declined' ? 409 : 422, decision.refusal)
    }

    const enrollment = await enrollListMember({
      listRef,
      group,
      email: context.email,
      source: ASSIGNMENT_SOURCE,
      // Never `'rule'`: the dynamic-list materializer reconciles its own rows
      // away when a person stops matching, and a decision somebody made by
      // hand is not a rule match that lapsed.
      via: 'manual',
      consent: decision,
      // A pass-through carries the person's grants as their record holds
      // them (AGL-3320); an attestation carries none and is this site's.
      ...(decision.basis === 'contact-opt-in' ? { grantEntries: grants } : {}),
    })
    if (enrollment.enrolled === false) {
      /*
       * The membership itself records a refusal that the CRM record did not.
       * `enrollListMember` is the only writer of the collection and holds the
       * row, so it is the backstop for every enrollment route; reaching it
       * here means the two records disagree, and the refusal wins.
       */
      return refuse(409, enrollment.refusal === 'declined' ? 'declined' : 'no-address')
    }

    /*
     * The attestation trail, beside the reply record and for the same reason:
     * a support question about a marketing list starts with "who put this
     * person on it, and on what basis". The member document carries the basis
     * so the send-time join can read it; this carries the same facts where
     * the act happened, which is the only place that survives the person
     * later being removed from the list.
     */
    await context.submissionRef
      .collection(LIST_ASSIGNMENTS_SUBCOLLECTION)
      .add({
        to: context.email,
        listId,
        listName: String(listSnapshot.get('name') ?? listId),
        memberId: enrollment.memberId,
        basis: decision.basis,
        basisAtMs: decision.atMs,
        assertedByUid: decision.byUid,
        addedByUid: context.uid,
        addedAtMs: nowMs,
        createdAt: FieldValue.serverTimestamp(),
      })

    return res.status(200).json({
      enrolled: true,
      to: context.email,
      listId,
      listName: String(listSnapshot.get('name') ?? listId),
      memberId: enrollment.memberId,
      basis: decision.basis,
    })
  } catch (error) {
    console.error('[inbox] list assignment failed', error)
    return res.status(500).json({ error: 'The list assignment failed.' })
  }
}

/**
 * Console API registration.
 *
 * None of these is on the machine-path exemption list in
 * `plugin-api-rate-limit.ts`. Each is reached by a person pressing a button in
 * a browser, so the visitor limiter's per-(site, IP) budget is far above any
 * real use of them and is the right ceiling for surfaces that put mail on the
 * wire or a person into a marketing audience.
 */
export function registerInboxConsoleApi(): void {
  registerPluginApiRoute('inbox/reply', inboxReplyHandler)
  registerPluginApiRoute('inbox/list-options', inboxListOptionsHandler)
  registerPluginApiRoute('inbox/assign-list', inboxAssignListHandler)
}
