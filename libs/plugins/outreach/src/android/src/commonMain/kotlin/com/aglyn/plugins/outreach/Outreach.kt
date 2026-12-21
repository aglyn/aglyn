package com.aglyn.plugins.outreach

import com.aglyn.contracts.Contracts
import com.aglyn.contracts.ListFilterRequest
import com.aglyn.contracts.ListQueryFilter
import com.aglyn.contracts.ListQueryOp
import com.aglyn.contracts.ListQueryRequest
import com.aglyn.core.ApiMethod
import com.aglyn.core.ConsoleApiClient
import com.aglyn.core.FirestoreDoc
import com.aglyn.core.FirestoreQuery
import com.aglyn.core.FirestoreTimestamp
import com.aglyn.core.firestoreJson
import com.aglyn.core.listquery.newResourceId
import com.aglyn.core.listquery.planListQuery
import com.aglyn.core.listquery.toFirestoreQuery
import com.aglyn.core.planFeatureCarried
import com.aglyn.core.releaseFlagOn
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.longOrNull
import com.aglyn.core.SendRate
import com.aglyn.core.sendRate

/*
 * SEQUENCES (the Apple plugin's `Outreach.swift`). Internal only: shown where
 * the console shows them and nowhere else, which is three gates at once: the
 * `release_outreach` release flag, the workspace's `outreach` feature, and the
 * member's `outreach.use` permission. Reads are the console's own list
 * declarations over `orgs/{orgId}/outreach*`; every write is an
 * `/api/outreach/...` route, each naming its org.
 */

const val OUTREACH_SEQUENCES_SCREEN = "outreach.sequences"
/** One person in a sequence (`/outreach/sequences/{id}/enrollments/{eid}`, AGL-4305). */
const val OUTREACH_ENROLLMENT_SCREEN = "outreach.enrollment"

enum class OutreachSection(val key: String, val label: String, val icon: String) {
  SEQUENCES("sequences", "All sequences", "timeline"),
  MAILBOXES("mailboxes", "Mailboxes", "inbox"),
  COMPLIANCE("compliance", "Compliance", "verified");

  val screen: String get() = "outreach.$key"
}

fun outreachRoute(name: String) = "/api/outreach/$name"

/**
 * `outreach.use`, resolved as the console's `resolveOrgPermissions`: the
 * role's default (owner and admin yes, editor and viewer no), then the
 * member's custom role, then the member's own override.
 */
@Suppress("UNCHECKED_CAST")
fun outreachPermitted(member: Map<String, Any?>?, role: Map<String, Any?>?): Boolean {
  val name = member?.get("role") as? String ?: "viewer"
  var allowed = name == "owner" || name == "admin"
  if (member?.get("roleId") is String) ((role?.get("permissions") as? Map<String, Any?>)?.get("outreach.use") as? Boolean)?.let { allowed = it }
  ((member?.get("permissions") as? Map<String, Any?>)?.get("outreach.use") as? Boolean)?.let { allowed = it }
  return allowed
}

/** The three gates the console applies before it shows the Outreach tab. */
fun outreachOpen(org: Map<String, Any?>?, orgId: String?, member: Map<String, Any?>?, role: Map<String, Any?>?, staff: Boolean): Boolean =
  releaseFlagOn("release_outreach", org, orgId, staff) && planFeatureCarried(org, "outreach") && outreachPermitted(member, role)

private fun words(text: String) = text.trim().ifEmpty { null }?.let { listOf(it) }

fun sequencesQuery(orgId: String, status: String, search: String, limit: Int): FirestoreQuery = planListQuery(
  Contracts.outreachSequenceListQuery,
  ListQueryRequest(clauses = if (status.isEmpty()) emptyList() else listOf(ListFilterRequest("status", "equals", status)), search = words(search)),
).toFirestoreQuery("orgs/$orgId/outreachSequences", limit)

fun enrollmentsQuery(orgId: String, sequenceId: String, limit: Int): FirestoreQuery = planListQuery(
  Contracts.outreachEnrollmentListQuery,
  ListQueryRequest(base = listOf(ListQueryFilter(ListQueryOp.EQUAL, "sequenceId", JsonPrimitive(sequenceId))), clauses = emptyList()),
).toFirestoreQuery("orgs/$orgId/outreachEnrollments", limit)

fun doNotContactDomainsQuery(orgId: String, limit: Int): FirestoreQuery =
  planListQuery(Contracts.outreachDoNotContactDomainListQuery, ListQueryRequest(clauses = emptyList())).toFirestoreQuery("orgs/$orgId/outreachDoNotContactDomains", limit)

val SEQUENCE_STATUS_LABELS = mapOf("draft" to "Draft", "active" to "Active", "paused" to "Paused", "archived" to "Archived")
val ENROLLMENT_STATUS_LABELS = mapOf(
  "active" to "Active", "paused" to "Paused", "finished" to "Finished", "replied" to "Replied", "bounced" to "Bounced",
  "opted_out" to "Opted out", "stopped" to "Stopped", "failed" to "Failed",
)
val TASK_KIND_LABELS = listOf("linkedin" to "LinkedIn", "call" to "Call", "todo" to "To-do")

fun millisOf(raw: Any?): Long? = when (raw) {
  is Number -> raw.toLong()
  is FirestoreTimestamp -> raw.seconds * 1000 + raw.nanos / 1_000_000
  else -> null
}

/*---------- steps ----------*/

data class SequenceStep(
  val id: String,
  val kind: String,
  val delayBusinessDays: Double,
  val subject: String = "",
  val replyInThread: Boolean = true,
  val body: String = "",
  val templateId: String? = null,
  val taskKind: String = "todo",
  val title: String = "",
) {
  val stored: Map<String, Any?> get() = if (kind == "email") {
    mapOf("id" to id, "kind" to "email", "delayBusinessDays" to delayStored, "subject" to subject, "replyInThread" to replyInThread, "body" to body, "templateId" to templateId)
  } else {
    mapOf("id" to id, "kind" to "task", "taskKind" to taskKind, "title" to title, "delayBusinessDays" to delayStored)
  }

  private val delayStored: Any get() = if (delayBusinessDays % 1.0 == 0.0) delayBusinessDays.toLong() else delayBusinessDays

  companion object {
    fun of(raw: Map<String, Any?>) = SequenceStep(
      raw["id"] as? String ?: "", raw["kind"] as? String ?: "email", (raw["delayBusinessDays"] as? Number)?.toDouble() ?: 0.0,
      raw["subject"] as? String ?: "", raw["replyInThread"] as? Boolean ?: true, raw["body"] as? String ?: "", raw["templateId"] as? String,
      raw["taskKind"] as? String ?: "todo", raw["title"] as? String ?: "",
    )

    /** A new step as the editor adds one: the first email waits 0 days, a later one 3, a task 1. */
    fun new(kind: String, after: List<SequenceStep>, taskKind: String = "todo"): SequenceStep {
      val firstEmail = kind == "email" && after.none { it.kind == "email" }
      return SequenceStep(
        "step-${newResourceId(6).lowercase()}", kind, if (kind == "email") (if (firstEmail) 0.0 else 3.0) else 1.0,
        taskKind = taskKind, title = when (taskKind) { "linkedin" -> "Connect on LinkedIn"; "call" -> "Call"; else -> "" },
      )
    }
  }
}

data class Issue(val path: String, val code: String, val message: String)

private fun grouped(value: Int) = value.toString().reversed().chunked(3).joinToString(",").reversed()

/**
 * The errors of the console's `validateOutreachSequence` a save is held on,
 * before the route checks everything again (its warnings, the send window
 * and the reply prefix are the route's to answer).
 */
fun validateSequence(name: String, mailboxId: String, steps: List<SequenceStep>): List<Issue> {
  val c = Contracts
  val issues = mutableListOf<Issue>()
  if (name.isBlank()) issues += Issue("name", "name_required", "Name the sequence.")
  else if (name.length > c.outreachSequenceNameMax) issues += Issue("name", "name_too_long", "Keep the name under ${c.outreachSequenceNameMax} characters.")
  if (steps.any { it.kind == "email" } && mailboxId.isBlank()) issues += Issue("mailboxId", "mailbox_required", "Choose the mailbox this sequence sends from.")
  if (steps.isEmpty()) {
    issues += Issue("steps", "steps_required", "Add at least one step.")
    return issues
  }
  if (steps.size > c.outreachMaxSteps) issues += Issue("steps", "too_many_steps", "A sequence holds at most ${c.outreachMaxSteps} steps.")
  if (steps.count { it.kind == "email" } > c.outreachMaxEmailSteps) issues += Issue("steps", "too_many_email_steps", "A sequence sends at most ${c.outreachMaxEmailSteps} emails to one person.")
  val firstEmail = steps.indexOfFirst { it.kind == "email" }
  val seen = mutableSetOf<String>()
  steps.forEachIndexed { index, step ->
    val path = "steps.$index"
    val id = step.id.trim()
    if (id.isEmpty()) issues += Issue("$path.id", "step_id_required", "Every step needs an id.")
    else if (id in seen) issues += Issue("$path.id", "duplicate_step_id", "Two steps share an id.")
    seen += id
    if (step.kind != "email" && step.kind != "task") {
      issues += Issue(path, "unknown_step_kind", "A step is an email or a task.")
      return@forEachIndexed
    }
    val followsAnEmail = step.kind == "email" && index > firstEmail
    val min = if (followsAnEmail) c.outreachMinEmailFollowUpBusinessDays.toDouble() else 0.0
    val max = c.outreachMaxStepDelayBusinessDays.toDouble()
    val delay = step.delayBusinessDays
    if (!(delay % 1.0 == 0.0 && delay >= min && delay <= max)) {
      issues += Issue(
        "$path.delayBusinessDays", "delay_invalid",
        if (min > 0) "Wait ${min.toInt()}–${max.toInt()} business days before this email." else "Wait 0–${max.toInt()} business days before this step.",
      )
    }
    if (step.kind == "email") {
      val startsThread = !(index > firstEmail && step.replyInThread)
      if (startsThread) {
        if (step.subject.isBlank()) {
          issues += Issue("$path.subject", "subject_required", if (index == firstEmail) "The first email needs a subject." else "An email that starts a new thread needs a subject.")
        }
        if (step.subject.length > c.crmEmailSubjectMax) issues += Issue("$path.subject", "subject_too_long", "Keep the subject under ${c.crmEmailSubjectMax} characters.")
      }
      val hasBody = step.body.isNotBlank()
      val hasTemplate = !step.templateId.isNullOrBlank()
      if (hasBody && hasTemplate) issues += Issue("$path.body", "body_and_template", "Write the email here or pick a template, not both.")
      else if (!hasBody && !hasTemplate) issues += Issue("$path.body", "body_required", "Write the email, or pick a template.")
      if (step.body.length > c.crmEmailBodyMax) issues += Issue("$path.body", "body_too_long", "Keep the email under ${grouped(c.crmEmailBodyMax.toInt())} characters.")
    } else {
      if (step.taskKind !in TASK_KIND_LABELS.map { it.first }) issues += Issue("$path.taskKind", "task_kind_invalid", "Pick LinkedIn, Call or To-do.")
      if (step.title.isBlank()) issues += Issue("$path.title", "task_title_required", "Give the task a title.")
      else if (step.title.length > c.outreachTaskTitleMax) issues += Issue("$path.title", "task_title_too_long", "Keep the title under ${c.outreachTaskTitleMax} characters.")
    }
  }
  return issues
}

/*---------- rows ----------*/

data class SequenceRow(val id: String, val name: String, val status: String, val mailboxId: String?, val hostId: String?, val steps: List<SequenceStep>, val data: Map<String, Any?>)

@Suppress("UNCHECKED_CAST")
fun sequenceRowOf(doc: FirestoreDoc) = SequenceRow(
  doc.id, doc.string("name")?.takeIf { it.isNotEmpty() } ?: "Untitled", doc.string("status") ?: "draft", doc.string("mailboxId"), doc.string("hostId"),
  (doc.data["steps"] as? List<Map<String, Any?>>).orEmpty().map(SequenceStep::of), doc.data,
)

data class EnrollmentRow(val id: String, val name: String, val email: String, val status: String, val stepIndex: Long, val nextDueAtMs: Long?, val stopReason: String?)

fun enrollmentRowOf(doc: FirestoreDoc) = EnrollmentRow(
  doc.id, doc.string("contactName") ?: doc.string("email") ?: doc.id, doc.string("email").orEmpty(), doc.string("status") ?: "active",
  doc.long("stepIndex") ?: 0, millisOf(doc.data["nextDueAtMs"]), doc.string("stopReason"),
)

data class MailboxRow(
  val id: String,
  val email: String,
  val sendAs: String?,
  val displayName: String?,
  val status: String,
  val dailyCap: Long?,
  val sentToday: Long?,
  /** The mailbox's zone, which its sequences' times are read in; null for the reader's own. */
  val timeZone: String? = null,
)

@Suppress("UNCHECKED_CAST")
fun mailboxRowOf(doc: FirestoreDoc) = MailboxRow(
  doc.id, doc.string("email") ?: doc.id, doc.string("sendAs"), doc.string("displayName"), doc.string("status") ?: "connected", doc.long("dailyCap"),
  ((doc.data["health"] as? Map<String, Any?>)?.get("sentToday") as? Number)?.toLong(),
  doc.string("timezone"),
)

/*---------- results (`sequence-report.ts`) ----------*/

/** One sentence saying what a figure is not (`OutreachReportCaveat`). */
data class OutreachReportCaveat(val id: String, val message: String)

/** Everything a sequence's Results card shows (`OutreachSequenceReport`); the card adds no arithmetic of its own. */
data class OutreachSequenceReport(
  val sent: Double,
  val people: Double?,
  val clicks: Double,
  val uniqueClicks: Double,
  val machineClicks: Double,
  val lastClickAtMs: Double?,
  val clickTracked: Boolean,
  val openTracked: Boolean,
  val openPeople: Double?,
  val opens: Double,
  val uniqueOpens: Double,
  val machineOpens: Double,
  val proxyOpens: Double,
  val lastOpenAtMs: Double?,
  val opensUnmeasured: Boolean,
  val clickRate: SendRate?,
  val openRate: SendRate?,
  val caveats: List<OutreachReportCaveat>,
)

private val OUTREACH_CAVEATS = mapOf(
  "opens-not-measured" to "Opens aren’t measured. A sequence email is plain text, the way a one-to-one email is, and counting an open needs a tracking image in an HTML email. Clicks are measured instead.",
  "opens-unrecorded" to "Opens are counted for this sequence, and no email with the tracking image has gone out yet. Emails sent from now on carry it.",
  "opens-counted" to "Opens are counted from a tracking image in an HTML copy of each email, and the open rate is taken over the people sent one. Gmail readers’ opens count. Fetches made whether or not anyone reads the email — by Apple Mail as it arrives, by Yahoo’s image proxy, and by Google’s, Microsoft’s and other security scanners — are counted separately and left out of the rate.",
  "opens-all-machine" to "Every fetch of the tracking image so far was made by a machine — a mail provider’s proxy or a security scanner fetching it for the recipient — so whether anyone read these emails can’t be told from opens, and no open rate is shown. That is common when the people emailed are behind company mail security.",
  "opens-stopped" to "Opens were counted while this sequence’s emails carried a tracking image. It’s turned off now, so the figures cover only the emails sent while it was on.",
  "clicks-not-tracked" to "Clicks aren’t being counted for this sequence. Turn on link tracking in its settings, and the emails sent after that have their links counted.",
  "clicks-unrecorded" to "No click has been counted for this sequence yet: either its emails carry no links, or they went out before link tracking was turned on. Emails sent from now on are counted.",
  "machine-clicks-excluded" to "Some clicks came from security scanners that open every link in an email before the recipient sees it. They’re counted separately and left out of the click rate.",
)

/** JavaScript's `Number(value ?? 0)`, kept only when finite and positive. */
private fun reportCount(value: Any?): Double {
  val parsed = when (value) {
    null -> 0.0
    is Boolean -> if (value) 1.0 else 0.0
    is Number -> value.toDouble()
    is String -> if (value.isBlank()) 0.0 else value.trim().toDoubleOrNull()
    else -> null
  }
  return if (parsed != null && parsed.isFinite() && parsed > 0) parsed else 0.0
}

private fun finiteMs(value: Any?): Double? = (value as? Number)?.toDouble()?.takeIf { it.isFinite() }

/** `outreachSequenceReport`: a sequence's stored counters as its Results card reads them. */
fun outreachSequenceReport(stats: Map<String, Any?>?, trackClicks: Boolean, countOpens: Boolean = false): OutreachSequenceReport {
  val source = stats.orEmpty()
  val sent = reportCount(source["sent"])
  // Absent, not zero: `people` is the click rate's denominator, and "never counted" is not "nobody emailed".
  val people = if ("people" in source) reportCount(source["people"]) else null
  val uniqueClicks = reportCount(source["uniqueClicks"])
  val machineClicks = reportCount(source["machineClicks"])
  val clickTracked = source["clickTracked"] == true
  val openTracked = source["openTracked"] == true
  val openPeople = if ("openPeople" in source) reportCount(source["openPeople"]) else null
  val uniqueOpens = reportCount(source["uniqueOpens"])
  val machineOpens = reportCount(source["machineOpens"])
  val opensUnmeasured = openTracked && uniqueOpens == 0.0 && machineOpens > 0
  val ids = buildList {
    if (!openTracked) add(if (countOpens) "opens-unrecorded" else "opens-not-measured") else add(if (countOpens) "opens-counted" else "opens-stopped")
    if (opensUnmeasured) add("opens-all-machine")
    if (!clickTracked) {
      if (sent > 0) add(if (trackClicks) "clicks-unrecorded" else "clicks-not-tracked") else if (!trackClicks) add("clicks-not-tracked")
    }
    if (machineClicks > 0) add("machine-clicks-excluded")
  }
  return OutreachSequenceReport(
    sent = sent,
    people = people,
    clicks = reportCount(source["clicks"]),
    uniqueClicks = uniqueClicks,
    machineClicks = machineClicks,
    lastClickAtMs = finiteMs(source["lastClickAtMs"]),
    clickTracked = clickTracked,
    openTracked = openTracked,
    openPeople = openPeople,
    opens = reportCount(source["opens"]),
    uniqueOpens = uniqueOpens,
    machineOpens = machineOpens,
    proxyOpens = minOf(reportCount(source["proxyOpens"]), machineOpens),
    lastOpenAtMs = finiteMs(source["lastOpenAtMs"]),
    opensUnmeasured = opensUnmeasured,
    clickRate = if (clickTracked) sendRate(uniqueClicks, people, "people emailed") else null,
    openRate = if (openTracked && !opensUnmeasured) sendRate(uniqueOpens, openPeople, "people sent a tracked email") else null,
    caveats = ids.map { OutreachReportCaveat(it, OUTREACH_CAVEATS[it].orEmpty()) },
  )
}

/** `formatOutreachTime`: a moment as the sequence pages print one, in the mailbox's zone where it has one. */
fun formatOutreachTime(ms: Double?, timeZone: String?): String =
  if (ms == null || !ms.isFinite()) "—" else com.aglyn.contracts.formatLocalDay(ms.toLong(), "MMM d, h:mm a z", timeZone)

/*---------- writes ----------*/

data class PreviewPerson(
  val personId: String,
  val contactId: String?,
  val leadId: String?,
  val name: String,
  val email: String,
  val status: String,
  val blocks: List<String>,
  val needsPersonalLine: Boolean,
  val attestations: List<String>,
)

private fun JsonElement?.obj() = this as? JsonObject
private fun JsonObject?.str(key: String) = (this?.get(key) as? JsonPrimitive)?.contentOrNull
private fun JsonObject?.bool(key: String) = (this?.get(key) as? JsonPrimitive)?.booleanOrNull == true
private fun JsonObject?.arr(key: String) = (this?.get(key) as? JsonArray).orEmpty()

/** Every Outreach write, as the console's routes take it. */
class OutreachApi(private val api: ConsoleApiClient, val orgId: String) {
  suspend fun post(name: String, fields: Map<String, Any?>): JsonObject? =
    api.request(outreachRoute(name), ApiMethod.POST, firestoreJson((fields + ("orgId" to orgId)).filterValues { it != null })).obj()

  /** [post] with one field sent even when it is null: `curate/save` clears a step's copy with `override: null`. */
  suspend fun postKeepingNull(name: String, fields: Map<String, Any?>, key: String, value: Any?): JsonObject? =
    api.request(outreachRoute(name), ApiMethod.POST, firestoreJson(fields.filterValues { it != null } + ("orgId" to orgId) + (key to value))).obj()

  suspend fun get(name: String): JsonObject? = api.request(outreachRoute(name), query = mapOf("orgId" to orgId)).obj()

  suspend fun save(sequenceId: String?, name: String, hostId: String, mailboxId: String, steps: List<SequenceStep>, settings: Map<String, Any?>, campaignIds: List<String>): String? {
    val answer = post(
      "sequences/save",
      mapOf(
        "sequenceId" to sequenceId,
        "sequence" to mapOf("name" to name, "hostId" to hostId, "mailboxId" to mailboxId, "steps" to steps.map { it.stored }, "settings" to settings, "campaignIds" to campaignIds),
      ),
    )
    return (answer?.get("sequence") as? JsonObject).str("id") ?: sequenceId
  }

  suspend fun setStatus(sequenceId: String, action: String) { post("sequences/status", mapOf("sequenceId" to sequenceId, "action" to action)) }
  suspend fun delete(sequenceId: String) { post("sequences/delete", mapOf("sequenceId" to sequenceId)) }
  /** Pause, resume, stop or do-not-contact, with the member's optional Why: whether it changed anything, and how many other sequences it stopped them in. */
  suspend fun enrollmentAction(enrollmentId: String, action: String, detail: String? = null): Pair<Boolean, Int> {
    val answer = post("enrollments/action", mapOf("enrollmentId" to enrollmentId, "action" to action, "detail" to detail))
    val changed = (answer?.get("changed") as? JsonPrimitive)?.booleanOrNull ?: true
    val others = (answer?.get("stoppedOthers") as? JsonPrimitive)?.contentOrNull?.toDoubleOrNull()?.toInt() ?: 0
    return changed to others
  }

  suspend fun preview(sequenceId: String, kind: String, ids: List<String>): List<PreviewPerson> {
    val answer = post("enroll/preview", mapOf("sequenceId" to sequenceId, "source" to mapOf("kind" to kind, (if (kind == "contacts") "contactIds" else "leadIds") to ids)))
    return answer.arr("people").mapNotNull { element ->
      val p = element as? JsonObject ?: return@mapNotNull null
      val personId = p.str("personId") ?: return@mapNotNull null
      val requires = p["requires"] as? JsonObject
      PreviewPerson(
        personId, p.str("contactId"), p.str("leadId"), p.str("name").orEmpty(), p.str("email").orEmpty(), p.str("status") ?: "blocked",
        p.arr("blocks").mapNotNull { (it as? JsonObject).str("reason") }, requires.bool("personalLine"),
        requires.arr("attestations").mapNotNull { (it as? JsonPrimitive)?.contentOrNull },
      )
    }
  }

  suspend fun enroll(sequenceId: String, people: List<Map<String, Any?>>): Long =
    (post("enroll", mapOf("sequenceId" to sequenceId, "people" to people))?.get("enrolled") as? JsonPrimitive)?.longOrNull ?: 0L

  suspend fun mailboxStatus(id: String, paused: Boolean) { post("mailboxes/status", mapOf("mailboxId" to id, "paused" to paused)) }
  suspend fun mailboxSettings(id: String, fields: Map<String, Any?>) { post("mailboxes/settings", fields + ("mailboxId" to id)) }
  suspend fun mailboxTest(id: String): String? = post("mailboxes/test", mapOf("mailboxId" to id)).str("sentTo")
  suspend fun mailboxDisconnect(id: String) { post("mailboxes/disconnect", mapOf("mailboxId" to id)) }
  suspend fun doNotContactDomain(action: String, domain: String) { post("do-not-contact/domains", mapOf("action" to action, "domain" to domain)) }
  suspend fun linkDomain(action: String, domain: String) { post("link-domains", mapOf("domain" to domain, "action" to action)) }
}

/*---------- one person in a sequence (`enrollment-detail.tsx`, AGL-4305) ----------*/

/** Why an enrollment is not active, as the console says it (`OUTREACH_STOP_REASON_LABELS`). */
val ENROLLMENT_STOP_REASON_LABELS = mapOf(
  "reply" to "They replied", "hard_bounce" to "The address bounced", "opt_out_reply" to "They asked not to be emailed",
  "unsubscribe" to "They unsubscribed", "do_not_contact" to "On the do-not-contact list", "gate" to "No longer eligible", "manual" to "By a member",
  "gateway_blocked_here" to "Held — gateway refused this sender twice", "sequence_archived" to "The sequence was archived",
  "send_failed" to "An email couldn't be sent",
)

/** The console's words for each action (`OUTREACH_ENROLLMENT_ACTION_LABELS`); what a member may do is `enrollmentActions` in OutreachPerson.kt. */
val ENROLLMENT_ACTION_LABELS = mapOf(
  "reply" to "Reply in thread", "curate" to "Curate next step", "pause" to "Pause", "resume" to "Resume", "stop" to "Stop",
  "do_not_contact" to "Mark do-not-contact",
)

/** The two actions that ask first, with a Why (`CONFIRM`). */
data class EnrollmentConfirm(val title: String, val body: String, val label: String)

val ENROLLMENT_ACTION_CONFIRMS = mapOf(
  "stop" to EnrollmentConfirm("Stop this enrollment?", "They won’t get any more steps from this sequence, and they can’t be enrolled in it again.", "Stop"),
  "do_not_contact" to EnrollmentConfirm(
    "Mark do-not-contact?",
    "The address goes on your organization’s do-not-contact list, which every sequence checks before every send, and they are stopped in every sequence they are in.",
    "Mark do-not-contact",
  ),
)

/** What the console says once an action is done (`DONE_LABELS` and the do-not-contact sentence). */
fun enrollmentActionDone(action: String, changed: Boolean, stoppedOthers: Int): String {
  if (action == "do_not_contact") {
    val others = if (stoppedOthers > 0) ", and stopped in $stoppedOthers other ${if (stoppedOthers == 1) "sequence" else "sequences"}" else ""
    return "Marked do-not-contact$others."
  }
  if (!changed) return "Nothing to change."
  return mapOf("pause" to "Paused.", "resume" to "Resumed.", "stop" to "Stopped.")[action] ?: "Done."
}

/** The person's figures (`outreachEnrollmentFigures`). */
data class EnrollmentFigures(
  val emailsSent: Int = 0,
  val opens: Int = 0,
  val machineOpens: Int = 0,
  val clicks: Int = 0,
  val scannerClicks: Int = 0,
  val linksFollowed: Int = 0,
  val linksAtLeast: Boolean = false,
  val replies: Int = 0,
  val answers: Int = 0,
  val anything: Boolean = false,
)

/** One enrollment, as the person's page reads it. */
@Suppress("UNCHECKED_CAST")
class EnrollmentDetailModel(val id: String, val data: Map<String, Any?>) {
  private fun text(key: String) = (data[key] as? String)?.ifEmpty { null }
  private fun ms(key: String) = (data[key] as? Number)?.toDouble()
  private fun count(value: Any?): Int {
    val number = (value as? Number)?.toDouble() ?: return 0
    return if (number.isFinite() && number > 0) number.toInt() else 0
  }
  val status get() = text("status") ?: "active"
  val email get() = text("email").orEmpty()
  val contactName get() = text("contactName")
  val name get() = contactName ?: email
  val stepIndex get() = (data["stepIndex"] as? Number)?.toInt() ?: 0
  val target get() = text("target") ?: "contact"
  val mailboxId get() = text("mailboxId")
  val stopReason get() = text("stopReason")
  val stopDetail get() = text("stopDetail")
  val nextDueAtMs get() = ms("nextDueAtMs")
  val personalLine get() = text("personalLine")
  val cold get() = data["cold"] == true
  val createdAtMs get() = ms("createdAtMs")
  val updatedAtMs get() = ms("updatedAtMs")
  val stoppedAtMs get() = ms("stoppedAtMs")
  val open get() = status == "active" || status == "paused"
  /** Paused because their gateway refused this sender: the next email is held until Resume. */
  val held get() = status == "paused" && stopReason == "gateway_blocked_here"
  val curated get() = (data["stepOverrides"] as? Map<String, Any?>)?.get(stepIndex.toString()) != null

  /** `outreachCurrentStepLabel`. */
  fun currentStepLabel(steps: List<SequenceStep>): String {
    if (status == "finished" || stepIndex >= steps.size) return "All steps done"
    val step = steps[stepIndex]
    val kind = when (step.kind) {
      "email" -> "Email"
      "task" -> TASK_KIND_LABELS.firstOrNull { it.first == step.taskKind }?.second ?: "Step"
      else -> "Step"
    }
    return "Step ${stepIndex + 1} of ${steps.size} · $kind"
  }

  /** `outreachStopLabel`. */
  val stopLabel: String get() {
    val reason = stopReason ?: return ""
    val label = ENROLLMENT_STOP_REASON_LABELS[reason].orEmpty()
    return stopDetail?.let { "$label — $it" } ?: label
  }

  /** `outreachEnrollmentFigures`, with `outreachClickSummary` and `readOutreachEngagement`. */
  val figures: EnrollmentFigures get() {
    val engagement = data["engagement"] as? Map<String, Any?> ?: emptyMap()
    val records = (data["stepRecords"] as? List<Any?>).orEmpty().mapNotNull { it as? Map<String, Any?> }
    val inbound = (data["inboundMessages"] as? List<Any?>).orEmpty().mapNotNull { it as? Map<String, Any?> }
    val clicks = count(engagement["clicks"])
    val machineClicks = count(engagement["machineClicks"])
    val loggedClicks = minOf(count(engagement["loggedClicks"]), clicks)
    val links = (engagement["links"] as? List<Any?>).orEmpty().filterIsInstance<String>().filter { it.isNotEmpty() }.distinct().take(20)
    val lastClickUrl = engagement["lastClickUrl"] as? String
    val followed = if (lastClickUrl != null && lastClickUrl !in links) links + lastClickUrl else links
    val exact = clicks - loggedClicks == 0 || (clicks == 1 && lastClickUrl != null)
    val linkCount: Int? = if (clicks == 0) 0 else if (exact) followed.size else null
    val opens = count(engagement["opens"])
    val machineOpens = count(engagement["machineOpens"])
    val emailsSent = records.count { it["kind"] == "email" }
    val stoppedByReply = status == "replied" || stopReason == "reply" || stopReason == "opt_out_reply"
    return EnrollmentFigures(
      emailsSent = emailsSent,
      opens = opens,
      machineOpens = machineOpens,
      clicks = clicks,
      scannerClicks = machineClicks,
      linksFollowed = linkCount ?: followed.size,
      linksAtLeast = if (linkCount == null) true else links.size >= 20,
      replies = maxOf(inbound.count { it["kind"] != "auto_reply" }, if (stoppedByReply) 1 else 0),
      answers = records.count { it["kind"] == "manual_reply" },
      anything = emailsSent > 0 || records.isNotEmpty() || clicks > 0 || machineClicks > 0 || opens > 0 || machineOpens > 0 || inbound.isNotEmpty() || stoppedAtMs != null,
    )
  }
}
