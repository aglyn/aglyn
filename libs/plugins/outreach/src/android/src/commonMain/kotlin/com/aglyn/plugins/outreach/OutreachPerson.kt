package com.aglyn.plugins.outreach

import com.aglyn.contracts.Contracts
import com.aglyn.core.FirestoreDoc
import com.aglyn.core.grouped
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull

/*
 * ONE PERSON IN A SEQUENCE, THE REST OF IT (AGL-4305; the Swift plugin's `OutreachPerson.swift`): the Activity timeline
 * (`outreachEnrollmentTimeline`), Reply in thread (`reply-dialog.tsx`, the CRM record's `record-reply-button.tsx`) and
 * Curate next step (`curate-step-dialog.tsx`, `curated-step-editor.tsx`), ported line for line. Every write is the
 * console's route: `enrollments/thread`, `enrollments/reply`, `enrollments/gateway`, `curate/draft` and `curate/save`.
 */

private fun finite(value: Any?): Double? = (value as? Number)?.toDouble()?.takeIf { it.isFinite() }

@Suppress("UNCHECKED_CAST")
private fun Any?.map(): Map<String, Any?>? = this as? Map<String, Any?>

private fun Any?.list(): List<Any?> = (this as? List<Any?>).orEmpty()

private fun String?.orNullIfEmpty() = this?.takeIf { it.isNotEmpty() }

/** The console's `OUTREACH_MAIL_GATEWAY_LABELS` (`MAIL_GATEWAY_LABELS`). */
val OUTREACH_MAIL_GATEWAY_LABELS = mapOf(
  "barracuda" to "Barracuda", "proofpoint" to "Proofpoint", "mimecast" to "Mimecast", "google" to "Google Workspace",
  "microsoft" to "Microsoft 365", "other" to "Other mail gateway", "none" to "No MX record",
)

/** `OUTREACH_ENROLLMENT_HISTORY_MAX`: the most rows one person's history holds. */
const val OUTREACH_ENROLLMENT_HISTORY_MAX = 500

/** One message the person wrote (`readOutreachInboundMessages`). */
data class OutreachInbound(
  val id: String,
  val threadId: String?,
  val from: String,
  val fromName: String,
  val subject: String,
  val atMs: Double,
  val kind: String,
  val body: String,
)

/** What the person wrote, oldest first; one without an id or a sender is dropped. Null when none were ever kept. */
fun outreachInboundMessages(value: Any?): List<OutreachInbound>? {
  val list = value as? List<*> ?: return null
  return list.mapNotNull { entry ->
    val raw = entry.map() ?: return@mapNotNull null
    val id = raw["id"] as? String ?: ""
    val from = raw["from"] as? String ?: ""
    if (id.isEmpty() || from.isEmpty()) return@mapNotNull null
    val kind = raw["kind"] as? String
    OutreachInbound(
      id, (raw["threadId"] as? String).orNullIfEmpty(), from, raw["fromName"] as? String ?: "", raw["subject"] as? String ?: "",
      finite(raw["atMs"]) ?: 0.0, if (kind in setOf("reply", "auto_reply", "opt_out")) kind!! else "reply", raw["body"] as? String ?: "",
    )
  }.sortedBy { it.atMs }
}

/** One row of the person's history (`readOutreachHistoryEntry`): a click, an open or a member's act. */
data class OutreachHistoryRow(
  val id: String,
  val kind: String,
  val atMs: Double,
  val url: String? = null,
  val stepIndex: Int = 0,
  val human: Boolean = false,
  val machineReason: String? = null,
  val answer: Boolean = false,
  val source: String? = null,
  val action: String = "",
  val byUid: String = "",
  val detail: String? = null,
)

fun outreachHistoryRow(id: String, data: Map<String, Any?>): OutreachHistoryRow? {
  val atMs = finite(data["atMs"]) ?: return null
  val step = finite(data["stepIndex"])?.takeIf { it >= 0 && it % 1.0 == 0.0 }?.toInt() ?: 0
  val human = data["human"] == true
  val reason = data["machineReason"] as? String
  return when (data["kind"]) {
    "click" -> OutreachHistoryRow(
      id, "click", atMs, url = (data["url"] as? String).orNullIfEmpty(), stepIndex = step, human = human,
      machineReason = if (human) null else reason?.takeIf { it in OUTREACH_MACHINE_REASON_LABELS }, answer = data["answer"] == true,
    )
    "open" -> OutreachHistoryRow(
      id, "open", atMs, stepIndex = step, human = human,
      machineReason = if (human) null else reason?.takeIf { it in OUTREACH_OPEN_MACHINE_REASON_LABELS },
      source = (data["source"] as? String)?.takeIf { it in OUTREACH_OPEN_SOURCE_LABELS },
    )
    "action" -> {
      val action = data["action"] as? String
      if (action !in setOf("pause", "resume", "stop", "do_not_contact")) null
      else OutreachHistoryRow(id, "action", atMs, action = action!!, byUid = data["byUid"] as? String ?: "", detail = (data["detail"] as? String).orNullIfEmpty())
    }
    else -> null
  }
}

/*---------- the timeline (`enrollment-timeline.ts`) ----------*/

private fun taskKindLabel(kind: String) = TASK_KIND_LABELS.firstOrNull { it.first == kind }?.second ?: kind

/** "Email 2 · step 3" for an email step, "Step 2 · Call" for a task, "Step 4" for one the sequence no longer has. */
fun outreachStepName(steps: List<SequenceStep>, stepIndex: Int): String {
  val step = steps.getOrNull(stepIndex) ?: return "Step ${stepIndex + 1}"
  if (step.kind == "email") return "Email ${steps.take(stepIndex + 1).count { it.kind == "email" }} · step ${stepIndex + 1}"
  if (step.kind == "task") return "Step ${stepIndex + 1} · ${taskKindLabel(step.taskKind)}"
  return "Step ${stepIndex + 1}"
}

/** Why a click was read as a scanner's (`OUTREACH_MACHINE_REASON_LABELS`). */
val OUTREACH_MACHINE_REASON_LABELS = mapOf(
  "agent" to "the request named itself as a scanner or a link preview",
  "too_soon" to "it came within 30 seconds of the email arriving, faster than anyone reads",
  "method" to "it checked the link without opening the page",
)

/** Why a fetch of the tracking image was not counted as an open (`OUTREACH_OPEN_MACHINE_REASON_LABELS`). */
val OUTREACH_OPEN_MACHINE_REASON_LABELS = mapOf(
  "agent" to "the request named itself as a scanner or a preview",
  "too_soon" to "it came within 30 seconds of the email arriving, faster than anyone reads",
  "method" to "it checked the image without loading it",
  "image_proxy" to "Yahoo’s image proxy fetched it, which it does whether or not the person reads it",
  "privacy_proxy" to "Apple Mail’s privacy protection fetched it as the email arrived",
  "scanner" to "a mail provider’s or a security product’s scanner fetched it, not the person",
)

/** Where a fetch of the tracking image came from (`OUTREACH_OPEN_SOURCE_LABELS`). */
val OUTREACH_OPEN_SOURCE_LABELS = mapOf(
  "google" to "From Google’s network",
  "microsoft_filter" to "From Microsoft’s mail filter",
  "microsoft" to "From Microsoft’s mail servers",
  "apple" to "From Apple’s privacy relay",
  "yahoo" to "From Yahoo’s mail proxy",
  "other" to "From an address outside the mail providers’ networks",
)

/** One line of the timeline (`OutreachTimelineEntry`). */
data class OutreachTimelineEntry(
  val key: String,
  val kind: String,
  val atMs: Double,
  val title: String,
  val detail: String? = null,
  val facts: List<String> = emptyList(),
  val url: String? = null,
  val urlLabel: String? = null,
  val gmailThreadId: String? = null,
  val tone: String = "default",
)

private val TIE_ORDER = mapOf(
  "finished" to 0, "replied" to 1, "auto-reply" to 4, "answered" to 5, "bounced" to 1, "opted-out" to 1, "failed" to 1, "stopped" to 2,
  "do-not-contact" to 2, "paused" to 2, "held" to 2, "released" to 3, "resumed" to 3, "click" to 4, "scanner" to 4, "earlier-clicks" to 4,
  "open" to 4, "machine-open" to 4, "task" to 5, "sent" to 5, "curated" to 6, "skipped" to 7, "enrolled" to 8,
)

private fun plural(count: Int, one: String, many: String) = "$count ${if (count == 1) one else many}"

/** The engagement totals (`readOutreachEngagement`) and what the click summary reads of them (`outreachClickSummary`). */
class OutreachEngagement(raw: Any?) {
  private val data = raw.map().orEmpty()
  private fun count(key: String): Int {
    val value = finite(data[key]) ?: (data[key] as? String)?.toDoubleOrNull() ?: return 0
    return if (value.isFinite() && value > 0) value.toInt() else 0
  }
  val clicks = count("clicks")
  val machineClicks = count("machineClicks")
  private val opens = count("opens")
  private val machineOpens = count("machineOpens")
  val loggedClicks = minOf(count("loggedClicks"), clicks)
  val loggedMachineClicks = minOf(count("loggedMachineClicks"), machineClicks)
  val loggedOpens = minOf(count("loggedOpens"), opens + machineOpens)
  val firstClickAtMs = finite(data["firstClickAtMs"])
  val lastClickAtMs = finite(data["lastClickAtMs"])
  val lastClickUrl = data["lastClickUrl"] as? String
  val unloggedClicks get() = clicks - loggedClicks
  val unloggedMachineClicks get() = machineClicks - loggedMachineClicks
}

/** Curated copies an enrollment carries (`readOutreachStepOverrides`). */
data class CuratedOverride(
  val subject: String?,
  val body: String?,
  val source: String,
  val draftedAtMs: Double,
  val draftedByUid: String?,
  val edited: Boolean,
  val prompt: String?,
  val model: String?,
)

/** The curated copies by step, in step order. */
fun curatedOverrides(data: Map<String, Any?>): List<Pair<Int, CuratedOverride>> {
  val raw = data["stepOverrides"].map() ?: return emptyList()
  return raw.mapNotNull { (key, value) ->
    if (!Regex("^(0|[1-9]\\d*)$").matches(key)) return@mapNotNull null
    val entry = value.map() ?: return@mapNotNull null
    val subject = entry["subject"] as? String
    val body = entry["body"] as? String
    if (subject == null && body == null) return@mapNotNull null
    val source = entry["source"] as? String
    key.toInt() to CuratedOverride(
      subject, body, if (source == "ai" || source == "member") source else "member", finite(entry["draftedAtMs"]) ?: 0.0,
      entry["draftedByUid"] as? String, entry["edited"] == true, entry["prompt"] as? String, entry["model"] as? String,
    )
  }.sortedBy { it.first }
}

/** The timeline, newest first (`outreachEnrollmentTimeline`): built only from what is stored. */
fun outreachEnrollmentTimeline(
  enrollment: Map<String, Any?>,
  steps: List<SequenceStep>,
  history: List<OutreachHistoryRow>?,
  memberName: (String) -> String,
  formatTime: (Double) -> String,
  gateway: String? = null,
): List<OutreachTimelineEntry> {
  val data = enrollment
  val entries = mutableListOf<OutreachTimelineEntry>()
  val rows = history.orEmpty()
  fun byWhom(uid: String?) = uid.orNullIfEmpty()?.let { "By ${memberName(it)}" }
  val status = data["status"] as? String ?: "stopped"
  val stopReason = data["stopReason"] as? String
  val stopDetail = data["stopDetail"] as? String
  val stoppedAtMs = finite(data["stoppedAtMs"])
  val createdAtMs = finite(data["createdAtMs"]) ?: 0.0
  val updatedAtMs = finite(data["updatedAtMs"]) ?: 0.0
  val records = data["stepRecords"].list().map { it.map() }
  val inbound = outreachInboundMessages(data["inboundMessages"]).orEmpty()
  val gatewayName = gateway?.let { OUTREACH_MAIL_GATEWAY_LABELS[it] }

  // The enrollment
  if (createdAtMs != 0.0) {
    val leadId = (data["leadId"] as? String).orNullIfEmpty()
    val lead = data["target"] == "lead" || (data["target"] == null && leadId != null && (data["contactId"] as? String).isNullOrEmpty())
    entries += OutreachTimelineEntry(
      "enrolled", "enrolled", createdAtMs, "Enrolled",
      facts = listOfNotNull(
        byWhom(data["enrolledByUid"] as? String), if (lead) "As a lead" else "As a contact",
        if (data["cold"] == true) "Cold — confirmed by the member who enrolled them" else null,
      ),
    )
  }

  // Skipped at enrollment
  val skipped = data["skippedSteps"].list().mapNotNull { entry ->
    val raw = entry.map() ?: return@mapNotNull null
    val index = finite(raw["stepIndex"])?.takeIf { it >= 0 && it % 1.0 == 0.0 } ?: return@mapNotNull null
    index.toInt() to (finite(raw["atMs"]) ?: 0.0)
  }
  if (skipped.isNotEmpty()) {
    val declared = finite(data["startStepIndex"])?.takeIf { it > 0 && it % 1.0 == 0.0 }?.toInt()
    val start = declared ?: skipped.size
    entries += OutreachTimelineEntry(
      "skipped", "skipped", if (skipped[0].second != 0.0) skipped[0].second else createdAtMs,
      if (skipped.size == 1) "Began at step ${start + 1} — step 1 skipped" else "Began at step ${start + 1} — steps 1–${skipped.size} skipped",
      detail = "Already done by hand before they were enrolled, so the sequence never sent them.",
      facts = skipped.map { outreachStepName(steps, it.first) },
    )
  }

  // Curated copies
  for ((key, override) in curatedOverrides(data)) {
    if (override.draftedAtMs == 0.0) continue
    entries += OutreachTimelineEntry(
      "curated-$key", "curated", override.draftedAtMs, "Curated ${outreachStepName(steps, key)}",
      facts = listOfNotNull(
        if (override.source == "ai") (if (override.edited) "AI draft, edited" else "AI draft") else "Written by a member",
        byWhom(override.draftedByUid),
      ),
    )
  }

  // Sends and tasks
  var previousThread: String? = null
  records.forEachIndexed { index, record ->
    if (record == null) return@forEachIndexed
    val atMs = finite(record["atMs"]) ?: return@forEachIndexed
    val links = (record["links"] as? List<*>)?.size ?: 0
    val stepIndex = finite(record["stepIndex"])?.toInt() ?: 0
    when (record["kind"]) {
      "manual_reply" -> entries += OutreachTimelineEntry(
        "answered-$index", "answered", atMs, "Answered in the thread", detail = (record["body"] as? String).orNullIfEmpty(),
        facts = listOfNotNull(
          byWhom(record["byUid"] as? String), (record["from"] as? String).orNullIfEmpty()?.let { "From $it" },
          (record["subject"] as? String).orNullIfEmpty()?.let { "Subject: $it" }, if (links > 0) plural(links, "tracked link", "tracked links") else null,
        ),
        gmailThreadId = record["gmailThreadId"] as? String,
      )
      "task" -> {
        val step = steps.firstOrNull { it.id == record["stepId"] } ?: steps.getOrNull(stepIndex)
        val isTask = step?.kind == "task"
        entries += OutreachTimelineEntry(
          "task-$index", "task", atMs, if (isTask) "${taskKindLabel(step!!.taskKind)} task filed" else "Task filed",
          detail = if (isTask) step!!.title else null,
          facts = listOfNotNull(
            outreachStepName(steps, stepIndex), if (record.containsKey("taskId") && record["taskId"] == null) "The CRM could not file it" else null,
          ),
        )
      }
      else -> {
        val thread = record["gmailThreadId"] as? String
        val startsThread = thread != null && thread != previousThread
        previousThread = thread ?: previousThread
        val curated = record["curated"] as? String
        entries += OutreachTimelineEntry(
          "sent-$index", "sent", atMs, "${outreachStepName(steps, stepIndex)} sent",
          detail = (record["subject"] as? String).orNullIfEmpty()?.let { "Subject: $it" },
          facts = listOfNotNull(
            when (curated) { "ai" -> "Curated copy — AI draft"; "member" -> "Curated copy — written by a member"; else -> null },
            if (links > 0) plural(links, "tracked link", "tracked links") else null, if (record["openTracked"] == true) "Tracking image" else null,
          ),
          gmailThreadId = if (startsThread) thread else null,
        )
      }
    }
  }

  // Clicks
  fun clickSource(row: OutreachHistoryRow) = if (row.answer) "From an answer in the thread" else "From ${outreachStepName(steps, row.stepIndex)}"
  for (row in rows.filter { it.kind == "click" }) {
    entries += if (row.human) {
      OutreachTimelineEntry("history-${row.id}", "click", row.atMs, "Clicked a link", url = row.url, facts = listOf(clickSource(row)), tone = "success")
    } else {
      OutreachTimelineEntry(
        "history-${row.id}", "scanner", row.atMs, "A scanner followed a link — not counted", url = row.url,
        facts = listOfNotNull(clickSource(row), row.machineReason?.let { OUTREACH_MACHINE_REASON_LABELS[it] }?.let { "Read as a scanner: $it" }),
      )
    }
  }

  // Opens
  for (row in rows.filter { it.kind == "open" }) {
    val source = row.source?.let { OUTREACH_OPEN_SOURCE_LABELS[it] }
    entries += if (row.human) {
      OutreachTimelineEntry(
        "history-${row.id}", "open", row.atMs, "Opened an email", facts = listOfNotNull(outreachStepName(steps, row.stepIndex), source), tone = "info",
      )
    } else {
      OutreachTimelineEntry(
        "history-${row.id}", "machine-open", row.atMs, "The tracking image was fetched by a machine — not counted",
        facts = listOfNotNull(
          outreachStepName(steps, row.stepIndex), row.machineReason?.let { OUTREACH_OPEN_MACHINE_REASON_LABELS[it] }?.let { "Read as a machine: $it" }, source,
        ),
      )
    }
  }

  // Clicks with no row of their own: one entry
  val engagement = OutreachEngagement(data["engagement"])
  if (engagement.unloggedClicks > 0 || engagement.unloggedMachineClicks > 0) {
    val everyHumanUnlogged = engagement.unloggedClicks == engagement.clicks
    val loggedRows = engagement.loggedClicks + engagement.loggedMachineClicks + engagement.loggedOpens
    val facts = mutableListOf<String>()
    val first = engagement.firstClickAtMs
    val last = engagement.lastClickAtMs
    if (engagement.unloggedClicks > 0 && first != null && everyHumanUnlogged && last != null) {
      facts += when {
        engagement.unloggedClicks == 1 -> "At ${formatTime(first)}"
        first == last -> "First and last at ${formatTime(first)}"
        else -> "First at ${formatTime(first)}, last at ${formatTime(last)}"
      }
    } else if (engagement.unloggedClicks > 0 && first != null) {
      facts += "First at ${formatTime(first)}"
    }
    if (engagement.unloggedMachineClicks > 0) facts += plural(engagement.unloggedMachineClicks, "scanner click, not counted", "scanner clicks, not counted")
    val firstEmailAt = records.firstOrNull { it?.get("kind") == "email" }?.let { finite(it["atMs"]) }
    entries += OutreachTimelineEntry(
      "earlier-clicks", "earlier-clicks",
      (if (engagement.unloggedClicks > 0) engagement.firstClickAtMs else null) ?: engagement.lastClickAtMs ?: firstEmailAt ?: createdAtMs,
      if (engagement.unloggedClicks > 0) "${plural(engagement.unloggedClicks, "earlier click", "earlier clicks")}, kept as a total"
      else "${plural(engagement.unloggedMachineClicks, "earlier scanner click", "earlier scanner clicks")}, kept as a total",
      detail = if (loggedRows >= OUTREACH_ENROLLMENT_HISTORY_MAX) {
        "Each click is listed on its own up to $OUTREACH_ENROLLMENT_HISTORY_MAX; these came before per-click history began, or after this person reached that limit."
      } else {
        "These came before each click was recorded on its own, so only their count and times were kept."
      },
      url = if (engagement.unloggedClicks > 0 && everyHumanUnlogged) engagement.lastClickUrl else null,
      urlLabel = if (engagement.unloggedClicks == 1) "Link" else "Last link",
      facts = facts, tone = if (engagement.unloggedClicks > 0) "success" else "default",
    )
  }

  // Members' acts
  val hold = data["gatewayHold"].map()
  val heldAtMs = finite(hold?.get("heldAtMs"))
  val releasedAtMs = finite(hold?.get("releasedAtMs"))
  val actionTimes = mutableSetOf<Double>()
  val actionTitles = mapOf("pause" to "Paused", "resume" to "Resumed", "stop" to "Stopped by a member", "do_not_contact" to "Marked do-not-contact")
  val actionKinds = mapOf("pause" to "paused", "resume" to "resumed", "stop" to "stopped", "do_not_contact" to "do-not-contact")
  for (row in rows.filter { it.kind == "action" }) {
    actionTimes += row.atMs
    if (row.action == "resume" && releasedAtMs == row.atMs) continue
    entries += OutreachTimelineEntry(
      "history-${row.id}", actionKinds.getValue(row.action), row.atMs, actionTitles.getValue(row.action), detail = row.detail,
      facts = listOfNotNull(byWhom(row.byUid)), tone = if (row.action == "pause") "warning" else "default",
    )
  }

  // The gateway hold
  val holdGateway = (hold?.get("gateway") as? String)?.let { OUTREACH_MAIL_GATEWAY_LABELS[it] ?: it }.orEmpty()
  if (heldAtMs != null && heldAtMs != 0.0) {
    entries += OutreachTimelineEntry(
      "held", "held", heldAtMs, "Held — $holdGateway refused this sender",
      detail = if (stopReason == "gateway_blocked_here" && stoppedAtMs == heldAtMs) stopDetail else null,
      facts = listOf("Nothing was sent to them while it was held"), tone = "warning",
    )
  }
  if (releasedAtMs != null && releasedAtMs != 0.0) {
    entries += OutreachTimelineEntry(
      "released", "released", releasedAtMs,
      if (heldAtMs != null && heldAtMs != 0.0) "Resumed past the $holdGateway hold — sent anyway" else "Enrolled past the $holdGateway warning",
      facts = listOfNotNull(byWhom(hold?.get("releasedByUid") as? String)),
    )
  }

  // What the person wrote
  val stoppedByMessage = stoppedAtMs != null && (stopReason == "reply" || stopReason == "opt_out_reply") && inbound.any { it.atMs == stoppedAtMs }
  inbound.forEachIndexed { index, message ->
    val stopped = stoppedByMessage && message.atMs == stoppedAtMs
    val sender = message.fromName.ifEmpty { message.from }
    val facts = listOfNotNull(
      if (message.fromName.isEmpty()) null else "From ${message.from}", message.subject.orNullIfEmpty()?.let { "Subject: $it" },
      if (stopped) "The sequence stopped for them" else null,
    )
    val (kind, title, tone) = when (message.kind) {
      "auto_reply" -> Triple("auto-reply", "Automatic reply from $sender", "default")
      "opt_out" -> Triple("opted-out", "$sender asked not to be emailed", "warning")
      else -> Triple("replied", "Reply from $sender", "info")
    }
    entries += OutreachTimelineEntry(
      "inbound-$index", kind, message.atMs, title, detail = message.body.orNullIfEmpty(), facts = facts, gmailThreadId = message.threadId, tone = tone,
    )
  }

  // The current stop
  val alreadySaid = stoppedByMessage ||
    (stoppedAtMs != null && (stoppedAtMs in actionTimes || (stopReason == "gateway_blocked_here" && heldAtMs == stoppedAtMs)))
  if (stoppedAtMs != null && stoppedAtMs != 0.0 && !alreadySaid && status != "active" && status != "finished") {
    currentStop(data, status, stopReason, ::byWhom, gatewayName)?.let { entries += it.copy(atMs = stoppedAtMs) }
  }

  // Finished
  if (status == "finished") {
    val last = records.filterNotNull().lastOrNull { it["kind"] != "manual_reply" }
    entries += OutreachTimelineEntry(
      "finished", "finished", last?.let { finite(it["atMs"]) } ?: updatedAtMs,
      if (skipped.isNotEmpty()) "Finished — every remaining step ran" else "Finished — every step ran", tone = "success",
    )
  }

  // Stable, as the console's sort is: newest first, the outcome above what led to it.
  return entries.withIndex().sortedWith(
    compareByDescending<IndexedValue<OutreachTimelineEntry>> { it.value.atMs }.thenBy { TIE_ORDER[it.value.kind] ?: 0 }.thenBy { it.index },
  ).map { it.value }
}

private fun currentStop(
  data: Map<String, Any?>,
  status: String,
  stopReason: String?,
  byWhom: (String?) -> String?,
  gatewayName: String?,
): OutreachTimelineEntry? {
  val detail = data["stopDetail"] as? String
  val by = byWhom(data["stoppedByUid"] as? String)
  fun entry(kind: String, title: String, facts: List<String?> = emptyList(), tone: String = "default", thread: String? = null) =
    OutreachTimelineEntry("stop", kind, 0.0, title, detail = detail, facts = facts.filterNotNull(), gmailThreadId = thread, tone = tone)
  return when (stopReason) {
    "reply" -> entry(
      "replied", "Replied", listOf("The sequence stopped for them"), "info",
      (data["gmailThreadId"] as? String) ?: data["gmailThreadIds"].list().filterIsInstance<String>().filter { it.isNotEmpty() }.lastOrNull(),
    )
    "hard_bounce" -> entry("bounced", "Bounced", listOf(gatewayName?.let { "Their mail gateway: $it" }, "The address is on the do-not-contact list"), "error")
    "opt_out_reply" -> entry("opted-out", "Asked not to be emailed, in a reply", tone = "warning")
    "unsubscribe" -> entry("opted-out", "Unsubscribed", tone = "warning")
    "do_not_contact" -> entry("do-not-contact", "Put on the do-not-contact list", listOf(by), "warning")
    "manual" -> if (status == "paused") entry("paused", "Paused", listOf(by), "warning") else entry("stopped", "Stopped by a member", listOf(by))
    "gate" -> entry("stopped", "Stopped — no longer eligible")
    "sequence_archived" -> entry("stopped", "Stopped — the sequence was archived")
    "gateway_blocked_here" -> entry("held", "Held — their mail gateway refused this sender", tone = "warning")
    "send_failed" -> entry("failed", "An email couldn’t be sent", tone = "error")
    else -> null
  }
}

/*---------- what a member may do (`enrollment-actions.tsx`) ----------*/

/** The person wrote back: a reply kept, or a stop by reply (`outreachEnrollmentHasInbound`). */
fun outreachEnrollmentHasInbound(data: Map<String, Any?>): Boolean =
  data["inboundMessages"].list().isNotEmpty() || data["stopReason"] == "reply" || data["status"] == "replied"

/** The next email step that has not gone out, or null (`outreachNextEmailStepIndex`). */
fun outreachNextEmailStepIndex(status: String, stepIndex: Int, steps: List<SequenceStep>): Int? {
  if (status != "active" && status != "paused") return null
  return steps.indices.firstOrNull { it >= stepIndex && steps[it].kind == "email" }
}

/** "Email 2 · step 3" (`outreachEmailStepLabel`). */
fun outreachEmailStepLabel(steps: List<SequenceStep>, stepIndex: Int) =
  "Email ${steps.take(stepIndex + 1).count { it.kind == "email" }} · step ${stepIndex + 1}"

/** What a member may do to one person (`outreachEnrollmentActionsFor`), in the console's order. */
fun enrollmentActions(data: Map<String, Any?>, steps: List<SequenceStep>): List<String> = buildList {
  val status = data["status"] as? String ?: "active"
  val stepIndex = (data["stepIndex"] as? Number)?.toInt() ?: 0
  if (outreachEnrollmentHasInbound(data) && status != "opted_out" && status != "bounced") add("reply")
  if (outreachNextEmailStepIndex(status, stepIndex, steps) != null) add("curate")
  if (status == "active") addAll(listOf("pause", "stop"))
  if (status == "paused") addAll(listOf("resume", "stop"))
  if (status != "opted_out") add("do_not_contact")
}

/** The header's one button: answering a person who wrote back, else resuming, else curating the next email. */
fun enrollmentPrimaryAction(actions: List<String>): String? = listOf("reply", "resume", "curate").firstOrNull { it in actions }

/*---------- reply in thread (`reply-dialog.tsx`) ----------*/

/** `OUTREACH_MANUAL_REPLY_BODY_MAX`. */
const val OUTREACH_MANUAL_REPLY_BODY_MAX = 10_000

/** One message of the conversation as the composer shows it. */
data class OutreachThreadLine(val key: String, val atMs: Double, val who: String, val subject: String, val body: String, val inbound: Boolean)

/** The conversation, oldest first (`outreachReplyThreadLines`). */
fun outreachReplyThreadLines(data: Map<String, Any?>): List<OutreachThreadLine> {
  val lines = outreachInboundMessages(data["inboundMessages"]).orEmpty().map { message ->
    OutreachThreadLine(
      "in-${message.id}", message.atMs, if (message.fromName.isEmpty()) message.from else "${message.fromName} <${message.from}>",
      message.subject, message.body, true,
    )
  }.toMutableList()
  data["stepRecords"].list().forEachIndexed { index, entry ->
    val record = entry.map() ?: return@forEachIndexed
    val atMs = finite(record["atMs"]) ?: 0.0
    val subject = record["subject"] as? String ?: ""
    when (record["kind"]) {
      "manual_reply" -> {
        val from = record["from"] as? String ?: ""
        lines += OutreachThreadLine("answer-$index", atMs, if (from.isEmpty()) "You" else "You, from $from", subject, record["body"] as? String ?: "", false)
      }
      "email" -> lines += OutreachThreadLine("step-$index", atMs, "Sequence email", subject, "", false)
    }
  }
  return lines.sortedBy { it.atMs }
}

/** What the composer opens with (`OutreachEnrollmentThreadResponse`). */
class OutreachReplyThread(answer: JsonObject?) {
  data class Draft(val answerId: String, val tracksLinks: Boolean, val to: String, val subject: String, val fromAddress: String, val fromName: String)

  @Suppress("UNCHECKED_CAST")
  val enrollment: Map<String, Any?> = (plainJson(answer?.get("enrollment")) as? Map<String, Any?>).orEmpty()
  val draft: Draft? = (answer?.get("draft") as? JsonObject)?.let { d ->
    val id = d.text("answerId") ?: return@let null
    val from = d["from"] as? JsonObject
    Draft(id, (d["tracksLinks"] as? JsonPrimitive)?.booleanOrNull == true, d.text("to").orEmpty(), d.text("subject").orEmpty(), from.text("address").orEmpty(), from.text("name").orEmpty())
  }
  val refusal: String? = (answer?.get("refusal") as? JsonObject).text("message")

  /** The sentence under the answer box. */
  val footnote: String get() {
    val d = draft ?: return ""
    return "Sent as plain text from ${d.fromAddress}, in the same thread, with their message quoted beneath." +
      (if (d.tracksLinks) " Links you write go out as tracked short links, as in the sequence’s emails." else "") + " The sequence stays where it is."
  }
}

private fun JsonObject?.text(key: String) = (this?.get(key) as? JsonPrimitive)?.takeIf { it.isString }?.contentOrNull

/** A route's JSON as the plain values a Firestore document holds. */
fun plainJson(element: JsonElement?): Any? = when (element) {
  null, JsonNull -> null
  is JsonObject -> element.mapValues { plainJson(it.value) }
  is JsonArray -> element.map { plainJson(it) }
  is JsonPrimitive -> when {
    element.isString -> element.content
    element.booleanOrNull != null -> element.booleanOrNull
    else -> element.doubleOrNull
  }
}

/** The enrollment an answer from a CRM record goes into (`outreachEnrollmentToAnswer`). */
fun outreachEnrollmentToAnswer(enrollments: List<FirestoreDoc>): FirestoreDoc? {
  fun lastHeard(data: Map<String, Any?>) = maxOf(
    outreachInboundMessages(data["inboundMessages"])?.lastOrNull()?.atMs ?: 0.0,
    if (data["stopReason"] == "reply") finite(data["stoppedAtMs"]) ?: 0.0 else 0.0,
  )
  return enrollments.filter {
    val status = it.data["status"]
    outreachEnrollmentHasInbound(it.data) && status != "opted_out" && status != "bounced"
  }.withIndex().sortedWith(compareByDescending<IndexedValue<FirestoreDoc>> { lastHeard(it.value.data) }.thenBy { it.index }).firstOrNull()?.value
}

/*---------- curate next step (`curated-step-editor.tsx`, `validateOutreachCuratedStep`) ----------*/

/** `OUTREACH_CURATION_CONFIRMATION_LABEL`. */
const val OUTREACH_CURATION_CONFIRMATION_LABEL = "I've read this draft, and it goes out to this person as written"

/** Whether an email step is sent in the thread (`isInThreadEmailStep`). */
fun isInThreadEmailStep(steps: List<SequenceStep>, index: Int, startStepIndex: Int = 0): Boolean {
  val step = steps.getOrNull(index) ?: return false
  if (step.kind != "email") return false
  val first = steps.indices.firstOrNull { it >= maxOf(0, startStepIndex) && steps[it].kind == "email" } ?: -1
  return index > first && step.replyInThread
}

/** One verdict of the validator (`OutreachValidationIssue`). */
data class CuratedIssue(val path: String, val code: String, val message: String, val severity: String)

/** The subject with its reply and forward prefixes removed (`threadSubject`). */
fun outreachThreadSubject(subject: String): String {
  var value = subject.replace(Regex("\\s+"), " ").trim()
  val prefix = Regex("^(re|fwd?|aw|wg|tr|sv|vs)\\s*(\\[\\d+\\])?\\s*:\\s*", RegexOption.IGNORE_CASE)
  while (prefix.containsMatchIn(value)) value = value.replaceFirst(prefix, "")
  return value.take(200)
}

private val TRAILING_PUNCTUATION = Regex("[.,;:!?'\"]+$")

/** Every http(s) URL in a plain-text body (`outreachBodyLinks`), as their text. */
fun outreachBodyLinks(body: String): List<String> =
  Regex("https?://[^\\s<>\\[\\]{}\"']+", RegexOption.IGNORE_CASE).findAll(body).mapNotNull { match ->
    var url = match.value.replace(TRAILING_PUNCTUATION, "")
    while (url.endsWith(")")) {
      if (url.count { it == ')' } <= url.count { it == '(' }) break
      url = url.dropLast(1).replace(TRAILING_PUNCTUATION, "")
    }
    url.takeIf { Regex("^https?://([^/?#@]*@)?[^/?#:@]+", RegexOption.IGNORE_CASE).containsMatchIn(it) }
  }.toList()

private val DISCOUNT_LANGUAGE = Regex(
  "\\b(discounts?|discounted|coupons?|promo(?:tional)?\\s+codes?|promo\\b|vouchers?|\\d+\\s*%\\s*off|percent\\s+off|money\\s+off|special\\s+offer|limited[-\\s]time|expires?\\s+(?:on|at|in|soon|today|tomorrow)|deadline|(?:only|last|first)\\s+\\d+\\s+(?:spots?|slots?|seats?|places?)|cohorts?)\\b",
  RegexOption.IGNORE_CASE,
)
private val MARKDOWN = Regex("\\*\\*[^*\\n]+\\*\\*|\\[[^\\]\\n]+\\]\\([^)\\s]+\\)|^#{1,6}\\s|</?[a-z][^>]*>", setOf(RegexOption.IGNORE_CASE, RegexOption.MULTILINE))
private val MERGE_FIELD = Regex("\\{\\{\\s*([A-Za-z][A-Za-z0-9]*\\.[A-Za-z][A-Za-z0-9]*)\\s*(?:\\|([^}]*))?\\}\\}")

private fun mergeFieldWarnings(text: String, path: String): List<CuratedIssue> {
  val known = Contracts.crmMergeFields.map { it.key }.toSet() + "enrollment.personalLine"
  return MERGE_FIELD.findAll(text).map { it.groupValues[1] }.distinct().filter { it !in known }.map {
    CuratedIssue(path, "unknown_merge_field", "{{$it}} isn't a merge field, so it will be sent empty.", "warning")
  }.toList()
}

/** Everything one person's copy of a step has to be before it may be stored (`validateOutreachCuratedStep`). */
fun validateOutreachCuratedStep(subject: String?, body: String, startsThread: Boolean, path: String = "override"): List<CuratedIssue> {
  val subjectMax = Contracts.crmEmailSubjectMax.toInt()
  val bodyMax = Contracts.crmEmailBodyMax.toInt()
  val issues = mutableListOf<CuratedIssue>()
  fun error(field: String, code: String, message: String) { issues += CuratedIssue("$path.$field", code, message, "error") }
  if (startsThread && subject != null) {
    val collapsed = subject.replace(Regex("\\s+"), " ").trim()
    if (subject.isBlank()) {
      error("subject", "subject_required", "This email starts a thread, so it needs a subject.")
    } else if (collapsed.isNotEmpty() && outreachThreadSubject(collapsed) != collapsed.take(subjectMax)) {
      error("subject", "subject_reply_prefix", "Remove the \"Re:\" or \"Fwd:\" — this email starts a conversation, it doesn't answer one.")
    }
    if (subject.length > subjectMax) error("subject", "subject_too_long", "Keep the subject under $subjectMax characters.")
    if (DISCOUNT_LANGUAGE.containsMatchIn(subject)) error("subject", "discount_language", "The subject offers a discount or a deadline. List price only.")
    issues += mergeFieldWarnings(subject, "$path.subject")
  }
  if (body.isBlank()) {
    error("body", "body_required", "Write the email.")
    return issues
  }
  if (body.length > bodyMax) error("body", "body_too_long", "Keep the email under ${grouped(bodyMax.toLong())} characters.")
  val links = outreachBodyLinks(body).size
  if (links > 1) error("body", "too_many_links", "This email carries $links links. A sequence email carries one at most.")
  if (DISCOUNT_LANGUAGE.containsMatchIn(body)) {
    error("body", "discount_language", "This email offers a discount, a coupon, a cohort, a slot count or a deadline. List price only.")
  }
  if (MARKDOWN.containsMatchIn(body)) {
    error("body", "not_plain_text", "This email carries markup — bold stars, a markdown link or a heading — which a plain-text email shows as typed.")
  }
  issues += mergeFieldWarnings(body, "$path.body")
  return issues
}

/** What the member holds for one drafted step (`OutreachCuratedDraftState`). */
data class CuratedDraft(
  val stepIndex: Int,
  val startsThread: Boolean,
  val subject: String,
  val body: String,
  val originalSubject: String,
  val originalBody: String,
  val source: String,
  val confirmed: Boolean = false,
  /** `pending`, `use` or `keep`. */
  val decision: String = "pending",
  val prompt: String? = null,
  val model: String? = null,
) {
  val issues: List<CuratedIssue> get() = validateOutreachCuratedStep(if (startsThread) subject else null, body, startsThread, "stepOverrides.$stepIndex")

  /** Confirmed, and nothing the validator refuses (`outreachDraftUsable`). */
  val usable: Boolean get() = confirmed && issues.none { it.severity == "error" }

  /** The `override` a used draft is saved as (`outreachDraftToOverride` without its step); null for one kept. */
  val override: Map<String, Any?>? get() {
    if (decision != "use") return null
    val edited = source == "ai" && (body != originalBody || (startsThread && subject != originalSubject))
    return buildMap {
      if (startsThread) put("subject", subject)
      put("body", body)
      put("source", source)
      if (edited) put("edited", true)
      if (source == "ai" && !prompt.isNullOrEmpty()) put("prompt", prompt)
      if (source == "ai" && !model.isNullOrEmpty()) put("model", model)
    }
  }

  companion object {
    /** A drafted step as the route answered it (`outreachDraftState`). */
    fun of(stepIndex: Int, subject: String?, body: String, steps: List<SequenceStep>, source: String, prompt: String? = null, model: String? = null): CuratedDraft {
      val startsThread = !isInThreadEmailStep(steps, stepIndex)
      val shown = if (startsThread) subject ?: "" else ""
      return CuratedDraft(stepIndex, startsThread, shown, body, shown, body, source, prompt = prompt, model = model)
    }

    /** The member's own starting point: the step's words (`outreachMemberDraftStates`); a CRM template's step has none. */
    fun member(steps: List<SequenceStep>, stepIndex: Int): CuratedDraft? {
      val step = steps.getOrNull(stepIndex)?.takeIf { it.kind == "email" } ?: return null
      return of(stepIndex, step.subject, if (step.templateId != null) "" else step.body, steps, "member")
    }
  }
}

/*---------- the routes ----------*/

/** The mail gateway in front of the person's domain (`enrollments/gateway`). */
suspend fun OutreachApi.enrollmentGateway(enrollmentId: String): JsonObject? = post("enrollments/gateway", mapOf("enrollmentId" to enrollmentId))

/** What the composer opens with (`enrollments/thread`). */
suspend fun OutreachApi.enrollmentThread(enrollmentId: String) = OutreachReplyThread(post("enrollments/thread", mapOf("enrollmentId" to enrollmentId)))

/** Sends the member's answer in the thread; the key makes a resend the same answer (`enrollments/reply`). */
suspend fun OutreachApi.reply(enrollmentId: String, body: String, answerId: String, replyKey: String): Pair<String, Boolean> {
  val answer = post("enrollments/reply", mapOf("enrollmentId" to enrollmentId, "body" to body, "answerId" to answerId, "replyKey" to replyKey))
  return answer.text("sentTo").orEmpty() to ((answer?.get("alreadySent") as? JsonPrimitive)?.booleanOrNull == true)
}

/** The workspace's AI draft of the next email step for this person (`curate/draft`): nothing is stored. */
suspend fun OutreachApi.curateDraft(enrollmentId: String, stepIndex: Int, steps: List<SequenceStep>): CuratedDraft? {
  val answer = post("curate/draft", mapOf("enrollmentId" to enrollmentId, "stepIndexes" to listOf(stepIndex)))
  val draft = (answer?.get("drafts") as? JsonArray).orEmpty().mapNotNull { it as? JsonObject }
    .firstOrNull { (it["stepIndex"] as? JsonPrimitive)?.doubleOrNull?.toInt() == stepIndex } ?: return null
  return CuratedDraft.of(stepIndex, draft.text("subject"), draft.text("body").orEmpty(), steps, "ai", answer.text("prompt"), answer.text("model"))
}

/** Stores the confirmed copy of one step, or clears it with null (`curate/save`). */
suspend fun OutreachApi.saveCurated(enrollmentId: String, stepIndex: Int, override: Map<String, Any?>?) {
  postKeepingNull("curate/save", mapOf("enrollmentId" to enrollmentId, "stepIndex" to stepIndex), "override", override)
}

private fun JsonArray?.orEmpty(): List<JsonElement> = this ?: emptyList()

/** A Gmail thread, opened in the mailbox's own account (`outreachGmailThreadUrl`). */
fun outreachGmailThreadUrl(threadId: String, mailboxEmail: String?): String {
  fun encode(value: String) = buildString {
    for (byte in value.encodeToByteArray()) {
      val c = byte.toInt().toChar()
      if (c.isLetterOrDigit() && byte >= 0 || c in "-_.!~*'()") append(c) else append("%" + (byte.toInt() and 0xff).toString(16).uppercase().padStart(2, '0'))
    }
  }
  val account = mailboxEmail?.takeIf { it.isNotEmpty() }?.let { "?authuser=${encode(it)}" }.orEmpty()
  return "https://mail.google.com/mail/$account#all/${encode(threadId)}"
}

/** What the Mail gateway line says (`gatewaySentence`). */
fun outreachGatewaySentence(answer: JsonObject?, timeZone: String?): String {
  val intel = answer?.get("intel") as? JsonObject ?: return "Could not be looked up"
  val resolved = formatOutreachTime((intel["resolvedAtMs"] as? JsonPrimitive)?.doubleOrNull, timeZone)
  val status = intel.text("status")
  if (status == "no_mx" || status == "null_mx") return "${answer.text("domain") ?: "The domain"} takes no mail · looked up $resolved"
  val from = answer.text("sendingDomain")?.let { " from $it" }.orEmpty()
  val mx = (intel["mx"] as? JsonArray).orEmpty().mapNotNull { (it as? JsonPrimitive)?.contentOrNull }
  val gateway = intel.text("gateway") ?: "other"
  val parts = mutableListOf(OUTREACH_MAIL_GATEWAY_LABELS[gateway] ?: gateway, if (mx.isEmpty()) "no MX; delivered to its address record" else "MX ${mx.joinToString(", ")}")
  (answer["standing"] as? JsonObject)?.let { standing ->
    val delivered = (standing["delivered30"] as? JsonPrimitive)?.doubleOrNull?.toInt() ?: 0
    val blocked = (standing["blocked30"] as? JsonPrimitive)?.doubleOrNull?.toInt() ?: 0
    parts += "$delivered delivered, $blocked refused$from in the last 30 days"
  }
  parts += "looked up $resolved"
  return parts.joinToString(" · ")
}

/*---------- Details: Attestations and Campaigns (`enrollment-detail.tsx`'s facts) ----------*/

/** `OUTREACH_ATTESTATION_KINDS` with `OUTREACH_ATTESTATION_LABELS`, in the console's order. */
val OUTREACH_ATTESTATION_LABELS = listOf(
  "us_business_address" to "This is a US business address",
  "published_or_given" to "They or their company published this address, or they gave it to us",
  "verified_deliverable" to "This address was verified as deliverable",
)

/** The Attestations fact, one line each: "<label> — <member>, <time>"; empty for none (the page shows a dash). */
fun outreachAttestationLines(data: Map<String, Any?>, memberName: (String) -> String, formatTime: (Double?) -> String): List<String> {
  val attestations = data["attestations"].map().orEmpty()
  return OUTREACH_ATTESTATION_LABELS.mapNotNull { (kind, label) ->
    val entry = attestations[kind] ?: return@mapNotNull null
    val fields = entry.map().orEmpty()
    "$label — ${memberName(fields["uid"] as? String ?: "")}, ${formatTime(finite(fields["atMs"]))}"
  }
}

/** The Campaigns fact: each campaign's name, its id when the workspace no longer has it, a dash for none. */
fun outreachCampaignsFact(data: Map<String, Any?>, names: Map<String, String>): String {
  val ids = data["campaignIds"].list().filterIsInstance<String>().filter { it.isNotEmpty() }
  return if (ids.isEmpty()) "—" else ids.joinToString(", ") { names[it] ?: it }
}

/** A campaign's name as the console's container options read it (`emailCampaigns`' `name`): none for a retired one. */
fun outreachCampaignName(doc: FirestoreDoc?): String? =
  doc?.takeIf { it.data["deletedAt"] == null }?.let { (it.data["name"] as? String) ?: it.id }
