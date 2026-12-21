package com.aglyn.plugins.businessphone

import com.aglyn.contracts.formatLocalDay
import com.aglyn.core.ApiMethod
import com.aglyn.core.ConsoleApiClient
import com.aglyn.core.ConsoleApiError
import com.aglyn.core.nowMillis
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlin.math.floor
import kotlin.math.max

/*
 * BUSINESS PHONE (the Apple plugin's `Phone.swift`, AGL-4305): the workspace's business number, its texts and calls,
 * as the console's Phone hub shows them (libs/plugins/phone/src/lib/components). Nothing is read from Firestore:
 * every read and write is a `/api/phone/...` route naming its org, exactly as the console's `usePhoneApi` calls
 * them, and the route answers the gates (release flag, `phone.use`, `phone.manage`, the `phone` add-on).
 */

const val PHONE_INBOX_SCREEN = "business-phone.inbox"
const val PHONE_CONVERSATION_SCREEN = "business-phone.conversation"
const val PHONE_CALLS_SCREEN = "business-phone.calls"
const val PHONE_SETUP_SCREEN = "business-phone.setup"
const val PHONE_SETTINGS_SCREEN = "business-phone.settings"

/** Longest text the composer sends: ten segments (`PHONE_MAX_BODY_CHARS`). */
const val PHONE_MAX_BODY_CHARS = 1600

/** How often an open inbox asks for new texts (the console's `POLL_MS`). */
const val PHONE_POLL_MS = 15_000L

/** The console's four sections, in its order (plugin.ts `orgNavItems[0].sections`). */
enum class PhoneSection(val key: String, val label: String, val icon: String) {
  INBOX("inbox", "Inbox", "inbox"),
  CALLS("calls", "Calls", "call"),
  SETUP("setup", "Setup", "construction"),
  SETTINGS("settings", "Settings", "settings");

  val screen: String get() = "business-phone.$key"
}

/*---------- pure rules (phone-rules.ts, phone-call-words.ts, phone-format.ts; function-cases.generated.json replays them) ----------*/

private val NORTH_AMERICAN = Regex("^\\+1([0-9]{3})([0-9]{3})([0-9]{4})$")

/** "(830) 555-0142" for a North American number, else the E.164 as is (`formatPhoneForDisplay`). */
fun formatPhoneForDisplay(e164: String): String {
  val match = NORTH_AMERICAN.matchEntire(e164) ?: return e164
  val (area, middle, last) = match.destructured
  return "($area) $middle-$last"
}

private val SPACE_RUN = Regex("[ \\t]{2,}")

/**
 * A saved reply's text with `{siteLink}` and `{businessName}` filled in; a placeholder with nothing to fill is left
 * out, never sent as a literal brace (`fillPhoneTemplate`).
 */
fun fillPhoneTemplate(body: String, siteLink: String?, businessName: String?): String {
  var text = body
  for ((key, value) in listOf("siteLink" to siteLink, "businessName" to businessName)) {
    text = text.replace("{$key}", value.orEmpty().trim())
  }
  return text.replace(SPACE_RUN, " ").trim()
}

/** The fields a texting registration cannot be submitted without, by the name the form shows (`missingComplianceFields`). */
fun missingComplianceFields(form: PhoneComplianceForm): List<String> = buildList {
  fun need(value: String, label: String) { if (value.isBlank()) add(label) }
  need(form.legalBusinessName, "Legal business name")
  if (form.businessType != "sole-proprietor") need(form.ein, "EIN")
  need(form.website, "Website")
  need(form.street, "Street address")
  need(form.city, "City")
  need(form.region, "State")
  need(form.postalCode, "ZIP code")
  need(form.contactFirstName, "Contact first name")
  need(form.contactLastName, "Contact last name")
  need(form.contactEmail, "Contact email")
  need(form.contactPhone, "Contact phone")
  need(form.useCaseDescription, "What your texts are for")
  need(form.optInDescription, "How customers agree to texts")
  if (form.sampleMessages.count { it.isNotBlank() } < 2) add("Two example texts")
}

/** How a call reads in the Inbox, the call log and the CRM timeline (`describeCallForTimeline`). */
fun describeCallForTimeline(call: PhoneCall): String {
  // `Math.round` rounds a half up.
  val seconds = call.durationSec ?: 0.0
  val minutes = if (seconds != 0.0) max(1, floor(seconds / 60 + 0.5).toInt()) else 0
  if (call.status == "voicemail") {
    val transcript = call.voicemail?.transcript
    return if (!transcript.isNullOrEmpty()) "Voicemail: $transcript" else "Left a voicemail"
  }
  if (call.status == "missed" || call.status == "no-answer") return "Missed call"
  val way = if (call.direction == "inbound") "Incoming call" else "Outgoing call"
  return if (minutes > 0) "$way, $minutes min" else way
}

/**
 * "2:41 PM" today, "Mon 2:41 PM" this week, "Nov 3" before (`formatPhoneTime`), in the device's zone as the
 * console's browser reads its own ([timeZone] for a test).
 */
fun formatPhoneTime(atMs: Double, nowMs: Double = nowMillis().toDouble(), timeZone: String? = null): String {
  if (atMs == 0.0) return ""
  val at = atMs.toLong()
  val time = formatLocalDay(at, "h:mm a", timeZone)
  if (formatLocalDay(at, "yyyy-MM-dd", timeZone) == formatLocalDay(nowMs.toLong(), "yyyy-MM-dd", timeZone)) return time
  if (nowMs - atMs < 6.0 * 24 * 60 * 60 * 1000) return "${formatLocalDay(at, "EEE", timeZone)} $time"
  return formatLocalDay(at, "MMM d", timeZone)
}

/** The word an outbound text's line ends with (the Inbox's `statusWord`). */
fun phoneStatusWord(status: String): String = when (status) {
  "delivered" -> "Delivered"
  "failed", "undelivered" -> "Not delivered"
  "queued" -> "Sending"
  else -> "Sent"
}

/** The texting registration's state, as Setup's card subheader reads it (`STATUS_WORDS`). */
val PHONE_COMPLIANCE_STATUS_WORDS = mapOf(
  "draft" to "Not sent yet",
  "submitted" to "Sent to the carriers",
  "in-review" to "Carriers are reviewing it",
  "approved" to "Approved: texts deliver",
  "rejected" to "Not approved",
)

/** Minutes after midnight as the hours field's "09:00" (Settings' `toClock`). */
fun toClock(minute: Int): String {
  val hours = (minute / 60) % 24
  return "${hours.toString().padStart(2, '0')}:${(minute % 60).toString().padStart(2, '0')}"
}

/** "09:30" as minutes after midnight; anything unreadable counts as 0 (Settings' `fromClock`). */
fun fromClock(value: String): Int {
  val parts = value.split(':').map { part -> part.trim().let { if (it.isEmpty()) 0.0 else it.toDoubleOrNull() } }
  val h = parts.getOrNull(0)?.takeIf { it.isFinite() } ?: 0.0
  val m = parts.getOrNull(1)?.takeIf { it.isFinite() } ?: 0.0
  return (h * 60 + m).toInt()
}

/** A port request's state, as Setup's list reads it. */
fun phonePortStatusWord(status: String): String = if (status == "submitted") "requested" else status.replaceFirst("-", " ")

/** The weekday names Settings lists, Sunday first. */
val PHONE_DAYS = listOf("Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday")

/** The business types the registration offers, in the console's order. */
val PHONE_BUSINESS_TYPES = listOf(
  "llc" to "LLC", "corporation" to "Corporation", "partnership" to "Partnership", "nonprofit" to "Nonprofit",
  "sole-proprietor" to "Sole proprietor",
)

/*---------- shapes (phone.types.ts, as the routes answer them) ----------*/

internal fun JsonElement?.obj(): JsonObject? = this as? JsonObject
internal fun JsonObject?.str(key: String): String? = (this?.get(key) as? JsonPrimitive)?.takeIf { it.isString }?.contentOrNull
internal fun JsonObject?.text(key: String): String = str(key).orEmpty()
internal fun JsonObject?.num(key: String): Double? = (this?.get(key) as? JsonPrimitive)?.takeIf { !it.isString }?.doubleOrNull
internal fun JsonObject?.bool(key: String): Boolean? = (this?.get(key) as? JsonPrimitive)?.takeIf { !it.isString }?.booleanOrNull
internal fun JsonObject?.arr(key: String): List<JsonElement> = (this?.get(key) as? JsonArray).orEmpty()
internal fun JsonObject?.strings(key: String): List<String> = arr(key).mapNotNull { (it as? JsonPrimitive)?.takeIf { p -> p.isString }?.content }

data class PhoneNumber(val id: String, val e164: String, val kind: String, val hostId: String, val label: String) {
  companion object {
    fun of(raw: JsonElement?): PhoneNumber {
      val o = raw.obj()
      return PhoneNumber(o.text("id"), o.text("e164"), o.str("kind") ?: "local", o.text("hostId"), o.text("label"))
    }
  }
}

data class PhoneAvailableNumber(val e164: String, val locality: String?, val region: String?) {
  companion object {
    fun of(raw: JsonElement?): PhoneAvailableNumber {
      val o = raw.obj()
      return PhoneAvailableNumber(o.text("e164"), o.str("locality"), o.str("region"))
    }
  }
}

data class PhoneThread(
  val id: String,
  val theirs: String,
  val contactName: String?,
  val lastMessageAtMs: Double,
  val lastMessagePreview: String,
  val lastDirection: String,
  val unread: Int,
  val optedOut: Boolean,
  val archived: Boolean,
) {
  /** The name the CRM matched, else the number. */
  val title: String get() = contactName ?: formatPhoneForDisplay(theirs)

  companion object {
    fun of(raw: JsonElement?): PhoneThread {
      val o = raw.obj()
      return PhoneThread(
        o.text("id"), o.text("theirs"), o?.get("contact").obj().str("name")?.ifEmpty { null }, o.num("lastMessageAtMs") ?: 0.0,
        o.text("lastMessagePreview"), o.text("lastDirection"), (o.num("unread") ?: 0.0).toInt(), o.bool("optedOut") == true,
        o.bool("archived") == true,
      )
    }
  }
}

private val WHITESPACE_RUN = Regex("\\s+")

data class PhoneMessage(
  val id: String,
  val direction: String,
  val body: String,
  val mediaUrls: List<String>,
  val status: String,
  val atMs: Double,
  val byName: String?,
) {
  /** "2:41 PM", and for a text the team sent "· Sam Delivered" (the console's line under a bubble). */
  fun line(nowMs: Double = nowMillis().toDouble(), timeZone: String? = null): String {
    val time = formatPhoneTime(atMs, nowMs, timeZone)
    if (direction != "outbound") return time
    return time + " · ${byName.orEmpty()} ${phoneStatusWord(status)}".replace(WHITESPACE_RUN, " ")
  }

  companion object {
    fun of(raw: JsonElement?): PhoneMessage {
      val o = raw.obj()
      return PhoneMessage(o.text("id"), o.text("direction"), o.text("body"), o.strings("mediaUrls"), o.text("status"), o.num("atMs") ?: 0.0, o.str("byName"))
    }
  }
}

data class PhoneVoicemail(val durationSec: Double, val transcript: String?, val transcriptStatus: String?)

data class PhoneCall(
  val id: String,
  val direction: String,
  val theirs: String,
  val status: String,
  val startedAtMs: Double,
  val durationSec: Double?,
  val contactName: String?,
  val voicemail: PhoneVoicemail?,
) {
  /** The call log's "What happened": Voicemail for a voicemail, else how the call reads. */
  val whatHappened: String get() = if (status == "voicemail") "Voicemail" else describeCallForTimeline(this)

  /** A voicemail's transcript, "Transcribing…" while it is written out, else its length. */
  val voicemailLine: String?
    get() {
      val mail = voicemail ?: return null
      if (!mail.transcript.isNullOrEmpty()) return mail.transcript
      if (mail.transcriptStatus == "pending") return "Transcribing…"
      return "${mail.durationSec.toLong()} second message"
    }

  companion object {
    fun of(raw: JsonElement?): PhoneCall {
      val o = raw.obj()
      val mail = o?.get("voicemail").obj()
      return PhoneCall(
        o.text("id"), o.text("direction"), o.text("theirs"), o.text("status"), o.num("startedAtMs") ?: 0.0, o.num("durationSec"),
        o?.get("contact").obj().str("name")?.ifEmpty { null },
        mail?.let { PhoneVoicemail(it.num("durationSec") ?: 0.0, it.str("transcript"), it.str("transcriptStatus")) },
      )
    }
  }
}

data class PhoneOpenSpan(val day: Int, val openMinute: Int, val closeMinute: Int) {
  val stored: Map<String, Any?> get() = mapOf("day" to day, "openMinute" to openMinute, "closeMinute" to closeMinute)
}

data class PhoneTemplate(val id: String, val label: String, val body: String) {
  val stored: Map<String, Any?> get() = mapOf("id" to id, "label" to label, "body" to body)
}

/**
 * Phone's settings as the status route answers them; what Settings edits is overlaid on the rest when it saves, as
 * the console posts back the whole object it was given.
 */
data class PhoneSettings(
  val raw: JsonObject,
  val timeZone: String,
  val hours: List<PhoneOpenSpan>,
  val forwardTo: List<String>,
  val ringSeconds: Double,
  val voicemailGreeting: String,
  val closedGreeting: String,
  val voicemailTranscription: Boolean,
  val missedCallText: String,
  val templates: List<PhoneTemplate>,
) {
  fun span(day: Int): PhoneOpenSpan? = hours.firstOrNull { it.day == day }

  /** A day ticked (9:00–17:00, as the console ticks one) or cleared, the list kept in day order. */
  fun withSpan(day: Int, span: PhoneOpenSpan?): PhoneSettings =
    copy(hours = (hours.filter { it.day != day } + listOfNotNull(span)).sortedBy { it.day })

  val stored: JsonObject
    get() = JsonObject(
      raw + com.aglyn.core.firestoreJson(
        mapOf(
          "timeZone" to timeZone, "hours" to hours.map { it.stored }, "forwardTo" to forwardTo, "ringSeconds" to ringSeconds,
          "voicemailGreeting" to voicemailGreeting, "closedGreeting" to closedGreeting, "voicemailTranscription" to voicemailTranscription,
          "missedCallText" to missedCallText, "templates" to templates.map { it.stored },
        ),
      ).obj().orEmpty(),
    )

  companion object {
    fun of(raw: JsonElement?): PhoneSettings {
      val o = raw.obj()
      return PhoneSettings(
        o ?: JsonObject(emptyMap()),
        o.text("timeZone"),
        o.arr("hours").map { val s = it.obj(); PhoneOpenSpan((s.num("day") ?: 0.0).toInt(), (s.num("openMinute") ?: 0.0).toInt(), (s.num("closeMinute") ?: 0.0).toInt()) },
        o.strings("forwardTo"),
        o.num("ringSeconds") ?: 25.0,
        o.text("voicemailGreeting"),
        o.text("closedGreeting"),
        o.bool("voicemailTranscription") == true,
        o.text("missedCallText"),
        o.arr("templates").map { val t = it.obj(); PhoneTemplate(t.text("id"), t.text("label"), t.text("body")) },
      )
    }
  }
}

/**
 * A texting registration's form (`PhoneComplianceForm`). Read from a stored form, a missing field reads empty, as the
 * console's rules read an absent one.
 */
data class PhoneComplianceForm(
  val raw: JsonObject = JsonObject(emptyMap()),
  val kind: String = "a2p10dlc",
  val legalBusinessName: String = "",
  val ein: String = "",
  val businessType: String = "",
  val website: String = "",
  val street: String = "",
  val city: String = "",
  val region: String = "",
  val postalCode: String = "",
  val country: String = "US",
  val contactFirstName: String = "",
  val contactLastName: String = "",
  val contactEmail: String = "",
  val contactPhone: String = "",
  val useCaseDescription: String = "",
  val sampleMessages: List<String> = emptyList(),
  val optInDescription: String = "",
  val monthlyVolume: Double = 1000.0,
) {
  val stored: JsonObject
    get() = JsonObject(
      raw + com.aglyn.core.firestoreJson(
        mapOf(
          "kind" to kind, "legalBusinessName" to legalBusinessName, "ein" to ein, "businessType" to businessType, "website" to website,
          "street" to street, "city" to city, "region" to region, "postalCode" to postalCode, "country" to country,
          "contactFirstName" to contactFirstName, "contactLastName" to contactLastName, "contactEmail" to contactEmail,
          "contactPhone" to contactPhone, "useCaseDescription" to useCaseDescription, "sampleMessages" to sampleMessages,
          "optInDescription" to optInDescription, "monthlyVolume" to monthlyVolume,
        ),
      ).obj().orEmpty(),
    )

  companion object {
    /** The console's `EMPTY_FORM`: an LLC, two empty example texts, 1,000 texts a month. */
    val EMPTY = PhoneComplianceForm(businessType = "llc", sampleMessages = listOf("", ""))

    fun of(raw: JsonElement?): PhoneComplianceForm {
      val o = raw.obj()
      return PhoneComplianceForm(
        raw = o ?: JsonObject(emptyMap()),
        kind = o.str("kind") ?: "a2p10dlc",
        legalBusinessName = o.text("legalBusinessName"), ein = o.text("ein"), businessType = o.text("businessType"),
        website = o.text("website"), street = o.text("street"), city = o.text("city"), region = o.text("region"),
        postalCode = o.text("postalCode"), country = o.str("country") ?: "US", contactFirstName = o.text("contactFirstName"),
        contactLastName = o.text("contactLastName"), contactEmail = o.text("contactEmail"), contactPhone = o.text("contactPhone"),
        useCaseDescription = o.text("useCaseDescription"),
        sampleMessages = o.arr("sampleMessages").map { (it as? JsonPrimitive)?.takeIf { p -> p.isString }?.content.orEmpty() },
        optInDescription = o.text("optInDescription"), monthlyVolume = o.num("monthlyVolume") ?: 1000.0,
      )
    }

    /** `{ ...EMPTY_FORM, ...saved.form, kind }`: the saved form over the empty one, its kind following the number. */
    fun editing(saved: JsonElement?, numberKind: String): PhoneComplianceForm {
      val stored = saved.obj()
      var form = EMPTY
      if (!stored.isNullOrEmpty()) {
        form = of(stored)
        if (!stored.containsKey("businessType")) form = form.copy(businessType = "llc")
        if (!stored.containsKey("sampleMessages")) form = form.copy(sampleMessages = listOf("", ""))
      }
      return form.copy(kind = if (numberKind == "tollFree") "tollFree" else "a2p10dlc")
    }
  }
}

data class PhonePort(val id: String, val numbers: List<String>, val status: String) {
  /** "(830) 555-0142: requested". */
  val line: String get() = "${numbers.joinToString(", ") { formatPhoneForDisplay(it) }}: ${phonePortStatusWord(status)}"

  companion object {
    fun of(raw: JsonElement?): PhonePort {
      val o = raw.obj()
      return PhonePort(o.text("id"), o.strings("numbers"), o.text("status"))
    }
  }
}

/** What `phone/status` answers: the hub reads it once and hands it to the section. */
data class PhoneStatus(
  val configured: Boolean,
  val numbers: List<PhoneNumber>,
  val complianceStatus: String?,
  val complianceForm: JsonElement?,
  val rejectionReason: String?,
  val settings: PhoneSettings,
  val ports: List<PhonePort>,
  val myCell: String?,
  /** The server's `phone.manage` answer for the signed-in member. */
  val canManage: Boolean,
) {
  /** The workspace's business number: the console's `status.numbers[0]`. */
  val number: PhoneNumber? get() = numbers.firstOrNull()

  companion object {
    fun of(raw: JsonElement?): PhoneStatus {
      val o = raw.obj()
      val compliance = o?.get("compliance").obj()
      return PhoneStatus(
        o.bool("configured") == true,
        o.arr("numbers").map(PhoneNumber::of),
        compliance.str("status"),
        compliance?.get("form"),
        compliance.str("rejectionReason"),
        PhoneSettings.of(o?.get("settings")),
        o.arr("ports").map(PhonePort::of),
        o.str("myCell"),
        o.bool("canManage") == true,
      )
    }
  }
}

/** One open conversation: its texts and the calls with the same number, in time order. */
data class PhoneConversation(val thread: PhoneThread, val messages: List<PhoneMessage>, val calls: List<PhoneCall>) {
  sealed class Entry(val key: String, val atMs: Double) {
    class Message(val message: PhoneMessage) : Entry("m-${message.id}", message.atMs)
    class Call(val call: PhoneCall) : Entry("c-${call.id}", call.startedAtMs)
  }

  /** Stable on equal times, as the console's sort is. */
  val timeline: List<Entry>
    get() = (messages.map { Entry.Message(it) } + calls.map { Entry.Call(it) }).sortedBy { it.atMs }
}

/*---------- routes ----------*/

/** A Phone route's refusal, with the stable reason the hub branches on (`PhoneRouteError`). */
class PhoneRouteError(override val message: String, val reason: String, val status: Int) : Exception(message)

/** How the console's `readAnswer` reads a refusal: the route's `error`, and `not-found` for a 404, else its `reason`. */
fun phoneRouteError(error: Throwable): PhoneRouteError = when (error) {
  is PhoneRouteError -> error
  is ConsoleApiError -> {
    val body = error.body.obj()
    PhoneRouteError(
      body.str("error") ?: "Phone could not be reached. Try again.",
      if (error.status == 404) "not-found" else body.str("reason") ?: "unreachable",
      error.status,
    )
  }
  else -> PhoneRouteError(error.message ?: error.toString(), "unreachable", 0)
}

/** Phone's routes for one workspace, as the console's `usePhoneApi` calls them: a GET names the org in its query, a POST in its body. */
class PhoneApi(private val api: ConsoleApiClient, val orgId: String) {
  private suspend fun get(route: String, query: Map<String, Any?> = emptyMap()): JsonObject? = try {
    api.request("/api/$route", query = mapOf("orgId" to orgId) + query).obj()
  } catch (error: Exception) {
    if (error is kotlinx.coroutines.CancellationException) throw error
    throw phoneRouteError(error)
  }

  private suspend fun post(route: String, fields: Map<String, Any?>): JsonObject? = try {
    api.request("/api/$route", ApiMethod.POST, JsonObject(fieldsJson(fields + ("orgId" to orgId)))).obj()
  } catch (error: Exception) {
    if (error is kotlinx.coroutines.CancellationException) throw error
    throw phoneRouteError(error)
  }

  private fun fieldsJson(fields: Map<String, Any?>): Map<String, JsonElement> =
    fields.filterValues { it != null }.mapValues { (_, value) ->
      value as? JsonElement ?: com.aglyn.core.firestoreJson(value)
    }

  suspend fun status(): PhoneStatus = PhoneStatus.of(get("phone/status"))

  suspend fun searchNumbers(kind: String, areaCode: String): List<PhoneAvailableNumber> =
    post("phone/numbers/search", mapOf("kind" to kind, "areaCode" to areaCode.ifEmpty { null })).arr("numbers").map(PhoneAvailableNumber::of)

  suspend fun buyNumber(e164: String, kind: String, hostId: String, label: String) {
    post("phone/numbers/buy", mapOf("e164" to e164, "kind" to kind, "hostId" to hostId, "label" to label))
  }

  suspend fun releaseNumber(numberId: String) { post("phone/numbers/release", mapOf("numberId" to numberId)) }

  suspend fun threads(archived: Boolean): List<PhoneThread> =
    get("phone/threads", if (archived) mapOf("archived" to "1") else emptyMap()).arr("threads").map(PhoneThread::of)

  suspend fun thread(threadId: String): PhoneConversation {
    val answer = get("phone/thread", mapOf("threadId" to threadId))
    return PhoneConversation(PhoneThread.of(answer?.get("thread")), answer.arr("messages").map(PhoneMessage::of), answer.arr("calls").map(PhoneCall::of))
  }

  suspend fun archiveThread(threadId: String, archived: Boolean) { post("phone/thread/archive", mapOf("threadId" to threadId, "archived" to archived)) }

  /** A reply in a conversation (`threadId`), or a new text (`to` from `numberId`); answers the conversation's id. */
  suspend fun send(body: String, threadId: String? = null, to: String? = null, numberId: String? = null): String? =
    post("phone/messages/send", mapOf("body" to body, "threadId" to threadId, "to" to to, "numberId" to numberId))?.get("thread").obj().str("id")

  suspend fun saveSettings(settings: PhoneSettings): PhoneSettings = PhoneSettings.of(post("phone/settings", mapOf("settings" to settings.stored))?.get("settings"))

  suspend fun saveCompliance(form: PhoneComplianceForm, submit: Boolean) { post("phone/compliance", mapOf("form" to form.stored, "submit" to submit)) }

  suspend fun refreshCompliance() { post("phone/compliance/refresh", emptyMap()) }

  suspend fun requestPort(fields: Map<String, Any?>) { post("phone/ports", fields) }

  suspend fun calls(): List<PhoneCall> = get("phone/calls").arr("calls").map(PhoneCall::of)

  suspend fun placeCall(to: String, memberCell: String, numberId: String) {
    post("phone/calls/place", mapOf("to" to to, "memberCell" to memberCell, "numberId" to numberId))
  }
}
