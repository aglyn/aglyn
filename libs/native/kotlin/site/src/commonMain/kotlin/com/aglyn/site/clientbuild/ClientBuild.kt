// Copyright 2026 Aglyn LLC
// SPDX-License-Identifier: Apache-2.0

package com.aglyn.site.clientbuild

import com.aglyn.core.ApiMethod
import com.aglyn.core.BundleWords
import com.aglyn.core.ConsoleApiClient
import com.aglyn.core.ConsoleApiError
import com.aglyn.core.jsonValue
import com.aglyn.site.sites.CreateSiteResult
import kotlinx.coroutines.CancellationException
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull

// BUILD FOR A CLIENT (AGL-3958, the console's `client-build-screen` and `app-utils/client-build.ts`), staff only: the
// one-screen build a workspace made with "Build for a client" lands on. The business details, the domain the owner wants
// (recorded, never bought here), the site with the photo link's QR, the build, then the preview to the owner's phone and
// the hand-off. Saved as it goes through `POST /api/admin/client-build`, so a reload, or a second phone, resumes at the
// first unfinished step. The Apple kit's ClientBuild.swift.

/** The screen (`/{org}/client-build`). */
const val SITE_CLIENT_BUILD_SCREEN = "site.clientBuild"

/** How often the photo step asks how many photos have arrived (`CLIENT_BUILD_PHOTO_POLL_MS`). */
const val CLIENT_BUILD_PHOTO_POLL_MS = 5_000L
/** How long typing must pause before a domain search is asked (`DOMAIN_SEARCH_DELAY_MS`). */
const val CLIENT_BUILD_DOMAIN_SEARCH_DELAY_MS = 500L
/** How long typing must pause before the site's address is checked (`SITE_ADDRESS_CHECK_DELAY_MS`). */
const val CLIENT_BUILD_ADDRESS_CHECK_DELAY_MS = 400L

/* ---------- the business details ---------- */

/** The intake's fields in the order they are asked (`FIELDS`), with the console's label, placeholder and bound. */
enum class ClientBuildField(val key: String, val label: String, val placeholder: String?, val limit: Int) {
  BUSINESS_NAME("businessName", "Business name", null, 120),
  WHAT_THEY_DO("whatTheyDo", "What they do", "A family plumbing business", 120),
  TOWNS("towns", "Towns they serve", "Austin, Round Rock and Pflugerville", 120),
  PHONE("phone", "Phone", null, 32),
  EMAIL("email", "Email", null, 254),
  HOURS("hours", "Hours", "Mon–Fri 8am–5pm, Sat by appointment", 200),
  OWNER_WORDS("ownerWords", "In the owner’s words", "What makes the business theirs, as they tell it", 1_500);

  val required: Boolean get() = this == BUSINESS_NAME || this == WHAT_THEY_DO
  val multiline: Boolean get() = this == OWNER_WORDS
}

/** What staff ask the owner, once (`ClientBuildIntake`), by field. */
data class ClientBuildIntake(val values: Map<ClientBuildField, String> = emptyMap()) {
  operator fun get(field: ClientBuildField): String = values[field].orEmpty()
  fun with(field: ClientBuildField, value: String) = copy(values = values + (field to value))
  val phone: String get() = get(ClientBuildField.PHONE)
  val email: String get() = get(ClientBuildField.EMAIL)
  val businessName: String get() = get(ClientBuildField.BUSINESS_NAME)
  fun json(): Map<String, String> = ClientBuildField.entries.associate { it.key to get(it) }

  companion object {
    fun of(vararg pairs: Pair<ClientBuildField, String>) = ClientBuildIntake(mapOf(*pairs))
    fun from(json: JsonElement?): ClientBuildIntake =
      ClientBuildIntake(ClientBuildField.entries.associateWith { (json as? JsonObject).str(it.key).orEmpty() })
  }
}

/** "1,500", as `toLocaleString('en-US')` writes a count. */
fun clientBuildCount(value: Int): String = value.toString().reversed().chunked(3).joinToString(",").reversed()

/** A phone as a text goes to it, E.164, or null (`normalizePhone`, US and Canada inferred). */
fun clientBuildPhone(input: String): String? {
  val raw = input.trim()
  if (raw.isEmpty()) return null
  if (raw.startsWith("+")) {
    val digits = raw.drop(1).filter { it in '0'..'9' }
    return if (digits.length in 8..15) "+$digits" else null
  }
  val digits = raw.filter { it in '0'..'9' }
  return when {
    digits.length == 10 -> "+1$digits"
    digits.length == 11 && digits.startsWith("1") -> "+$digits"
    else -> null
  }
}

private val EMAIL_PATTERN = Regex("^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$")

/** Why each answer cannot be used, beside it (`clientBuildIntakeErrors`); an answer that is fine has no entry. */
fun clientBuildIntakeErrors(intake: ClientBuildIntake): Map<ClientBuildField, String> {
  val errors = linkedMapOf<ClientBuildField, String>()
  for (field in ClientBuildField.entries) {
    if (intake[field].trim().length > field.limit) errors[field] = "Keep this under ${clientBuildCount(field.limit)} characters."
  }
  if (intake.businessName.isBlank()) errors.getOrPut(ClientBuildField.BUSINESS_NAME) { "Name the business." }
  if (intake[ClientBuildField.WHAT_THEY_DO].isBlank()) errors.getOrPut(ClientBuildField.WHAT_THEY_DO) { "Say what the business does." }
  val phone = intake.phone.trim()
  val email = intake.email.trim()
  if (phone.isNotEmpty() && clientBuildPhone(phone) == null) errors.getOrPut(ClientBuildField.PHONE) { "Type a phone number with its area code." }
  if (email.isNotEmpty() && !EMAIL_PATTERN.matches(email)) errors.getOrPut(ClientBuildField.EMAIL) { "Type an email address like name@example.com." }
  if (phone.isEmpty() && email.isEmpty()) errors.getOrPut(ClientBuildField.PHONE) { "Add a phone or an email, so the owner gets the preview." }
  return errors
}

/* ---------- the domain ---------- */

/** What the owner chose on the Domain step (`ClientBuildDomain`): nothing is bought here. */
sealed interface ClientBuildDomain {
  val choice: String
  val name: String?
  fun json(): Map<String, Any?>

  data object Free : ClientBuildDomain {
    override val choice = "free"
    override val name: String? = null
    override fun json() = mapOf("choice" to "free")
  }

  data class Register(override val name: String, val firstYearUsd: Double, val renewalUsd: Double) : ClientBuildDomain {
    override val choice = "register"
    override fun json() = mapOf("choice" to "register", "name" to name, "firstYearUsd" to firstYearUsd, "renewalUsd" to renewalUsd)
  }

  data class Own(override val name: String) : ClientBuildDomain {
    override val choice = "own"
    override fun json() = mapOf("choice" to "own", "name" to name)
  }

  companion object {
    fun from(json: JsonElement?): ClientBuildDomain? {
      val obj = json as? JsonObject ?: return null
      return when (obj.str("choice")) {
        "free" -> Free
        "own" -> obj.str("name")?.let(::Own)
        "register" -> {
          val name = obj.str("name") ?: return null
          val first = obj.num("firstYearUsd") ?: return null
          val renewal = obj.num("renewalUsd") ?: return null
          Register(name, first, renewal)
        }
        else -> null
      }
    }
  }
}

private val DOMAIN_PATTERN = Regex("^(?=.{3,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\\.)+[a-z]{2,63}$")

/** A domain name as typed, normalized, or null when it is not one (`normalizeClientBuildDomainName`). */
fun normalizeClientBuildDomainName(raw: String?): String? {
  raw ?: return null
  val name = raw.trim().lowercase()
    .replace(Regex("^[a-z]+://"), "")
    .replace(Regex("^www\\."), "")
    .replace(Regex("[/?#].*$"), "")
    .replace(Regex("\\.$"), "")
  return name.takeIf { DOMAIN_PATTERN.matches(it) }
}

/** "$12.99" (`formatDomainUsd`). */
fun formatDomainUsd(amount: Double): String {
  val cents = kotlin.math.round(amount * 100).toLong()
  return "$${cents / 100}.${(cents % 100).toString().padStart(2, '0')}"
}

/** "$12.99 the first year, then $18.99 a year": both prices together, always (`domainPriceText`). */
fun domainPriceText(firstYearUsd: Double, renewalUsd: Double): String =
  if (firstYearUsd == renewalUsd) "${formatDomainUsd(firstYearUsd)} a year"
  else "${formatDomainUsd(firstYearUsd)} the first year, then ${formatDomainUsd(renewalUsd)} a year"

/** A business name as a first search: "Harbor Plumbing LLC" → "harborplumbing" (the domain step's `slugQuery`). */
fun clientBuildSlugQuery(name: String): String = name.lowercase()
  .replace(Regex("\\b(llc|inc|co|ltd)\\b\\.?"), "")
  .replace(Regex("[^a-z0-9]"), "")
  .take(40)

/** One name the domain search found (`PluginDomainSearchResult`). */
data class ClientBuildDomainResult(val name: String, val available: Boolean, val firstYearUsd: Double, val renewalUsd: Double) {
  companion object {
    fun from(json: JsonElement?): ClientBuildDomainResult? {
      val obj = json as? JsonObject ?: return null
      val name = obj.str("name") ?: return null
      return ClientBuildDomainResult(name, obj.bool("available") == true, obj.num("firstYearUsd") ?: 0.0, obj.num("renewalUsd") ?: 0.0)
    }
  }
}

/** What a domain search came to: the names, the provider being gone from this deployment, or the route's words. */
sealed interface ClientBuildDomainSearch {
  data class Results(val results: List<ClientBuildDomainResult>) : ClientBuildDomainSearch
  data object Unavailable : ClientBuildDomainSearch
  data class Failed(val message: String) : ClientBuildDomainSearch
}

/* ---------- the record ---------- */

/** The plans a build may propose, and what they are called (`PLAN_LABELS`). */
val CLIENT_BUILD_PLAN_LABELS: Map<String, String> = linkedMapOf("starter" to "Starter", "pro" to "Pro")

/** A domain the owner picked to register, as the intent carries it. */
data class ClientBuildIntentDomain(val name: String, val firstYearUsd: Double, val renewalUsd: Double)

/** What the owner is asked to buy, as the build leaves it for the hand-off (`ClientBuildIntent`). */
data class ClientBuildIntent(
  val plan: String = "starter",
  val addons: List<String> = listOf("siteCare"),
  val interval: String = "month",
  val coupon: String? = null,
  val domain: ClientBuildIntentDomain? = null,
  val existingDomain: String? = null,
) {
  companion object {
    fun from(json: JsonElement?): ClientBuildIntent {
      val obj = json as? JsonObject ?: return ClientBuildIntent()
      val domain = obj["domain"] as? JsonObject
      return ClientBuildIntent(
        plan = obj.str("plan")?.takeIf { it in CLIENT_BUILD_PLAN_LABELS } ?: "starter",
        addons = (obj["addons"] as? JsonArray).orEmpty().mapNotNull { (it as? JsonPrimitive)?.takeIf { p -> p.isString }?.content },
        interval = obj.str("interval") ?: "month",
        coupon = obj.str("coupon")?.takeIf { it.isNotEmpty() },
        domain = domain?.str("name")?.let { ClientBuildIntentDomain(it, domain.num("firstYearUsd") ?: 0.0, domain.num("renewalUsd") ?: 0.0) },
        existingDomain = obj.str("existingDomain"),
      )
    }
  }
}

/**
 * "Proposes Starter with Site Care, billed monthly, and harborplumbing.com ($11.25 the first year, then $18.99 a year),
 * bought by the owner after they subscribe." — the Send step's Hand off line.
 */
fun clientBuildHandoffSummary(intent: ClientBuildIntent): String = buildString {
  append("Proposes ${CLIENT_BUILD_PLAN_LABELS[intent.plan] ?: intent.plan}")
  if ("siteCare" in intent.addons) append(" with Site Care")
  append(
    when (intent.interval) {
      "yearMonthly" -> ", yearly paid monthly (a 12-month commitment)"
      "year" -> ", billed yearly"
      else -> ", billed monthly"
    },
  )
  intent.domain?.let { append(", and ${it.name} (${domainPriceText(it.firstYearUsd, it.renewalUsd)}), bought by the owner after they subscribe") }
  intent.existingDomain?.let { append(", connecting $it") }
  append(".")
}

/** The build as it is stored (`ClientBuildRecord`), as the route answers it. */
data class ClientBuildRecord(
  val intake: ClientBuildIntake = ClientBuildIntake(),
  val domain: ClientBuildDomain? = null,
  val intent: ClientBuildIntent = ClientBuildIntent(),
  val hostId: String? = null,
  val host: String? = null,
  val jobId: String? = null,
  val starter: Boolean = false,
  val previewSentAt: Double? = null,
) {
  companion object {
    fun from(json: JsonElement?): ClientBuildRecord? {
      val obj = json as? JsonObject ?: return null
      return ClientBuildRecord(
        intake = ClientBuildIntake.from(obj["intake"]),
        domain = ClientBuildDomain.from(obj["domain"]),
        intent = ClientBuildIntent.from(obj["intent"]),
        hostId = obj.str("hostId"),
        host = obj.str("host"),
        jobId = obj.str("jobId"),
        starter = obj.bool("starter") == true,
        previewSentAt = obj.num("previewSentAt"),
      )
    }
  }
}

/** The screen's steps, in order (`CLIENT_BUILD_STEPS`), each with its label (`STEP_LABELS`). */
enum class ClientBuildStep(val key: String, val label: String) {
  DETAILS("details", "Business details"),
  DOMAIN("domain", "Domain"),
  PHOTOS("photos", "Site and photos"),
  BUILD("build", "Build with AI"),
  SEND("send", "Send the preview"),
}

/** Where a stored build resumes: the first step it has not finished (`clientBuildResumeStep`). */
fun clientBuildResumeStep(record: ClientBuildRecord?): ClientBuildStep = when {
  record == null -> ClientBuildStep.DETAILS
  record.domain == null -> ClientBuildStep.DOMAIN
  record.hostId == null || (record.jobId == null && !record.starter) -> ClientBuildStep.PHOTOS
  else -> ClientBuildStep.SEND
}

/** A finished step's answer, in one line under its label (`StepSummary`). */
fun clientBuildStepSummary(step: ClientBuildStep, record: ClientBuildRecord?): String? = when (step) {
  ClientBuildStep.DETAILS -> record?.intake?.businessName
  ClientBuildStep.DOMAIN -> if (record?.domain == ClientBuildDomain.Free) "The free address for now" else record?.domain?.name
  ClientBuildStep.PHOTOS -> record?.host?.let { "Site $it" }
  ClientBuildStep.BUILD -> if (record?.jobId != null) "Started" else "The starter site"
  ClientBuildStep.SEND -> null
}?.takeIf { it.isNotEmpty() }

/** The address the site is going to live at, as the owner is told it (`clientBuildSiteAddress`). */
fun clientBuildSiteAddress(domain: ClientBuildDomain?, liveUrl: String?): String? {
  if (domain != null && domain != ClientBuildDomain.Free) domain.name?.let { return it }
  return liveUrl?.replace(Regex("^https?://"), "")
}

/** What this deployment can do for the build (`capabilities`): a domain search, a text and an email. */
data class ClientBuildCapabilities(val domainSearch: Boolean = false, val text: Boolean = false, val email: Boolean = false)

/** What a preview send came to, per channel (`PreviewOutcome`). */
data class ClientBuildPreviewOutcome(val emailed: Boolean, val text: String) {
  val sent: Boolean get() = emailed || text == "sent"
}

/** What the send came to, in one sentence (`previewOutcomeText`). */
fun clientBuildPreviewOutcomeText(outcome: ClientBuildPreviewOutcome, phone: String, email: String): String {
  val parts = buildList {
    if (outcome.text == "sent") add("Texted to $phone")
    if (outcome.emailed) add("emailed to $email")
  }
  val sent = if (parts.isEmpty()) "Nothing was sent." else "${parts.joinToString(" and ")}."
  val textProblem = when (outcome.text) {
    "invalid-number" -> " The phone number could not be texted."
    "suppressed" -> " That number has opted out of texts."
    "rate-limited" -> " Texts are paused for this workspace for a moment."
    "failed" -> " The text could not be sent."
    "unavailable" -> if (phone.isNotEmpty()) " Texting is not set up here." else ""
    else -> ""
  }
  val emailProblem = if (email.isNotEmpty() && !outcome.emailed) " The email could not be sent." else ""
  return sent.replaceFirstChar { it.uppercase() } + textProblem + emailProblem
}

/** The Send button's words (`SendStep`): again once sent, else by the channels that will carry it. */
fun clientBuildSendLabel(sending: Boolean, sentBefore: Boolean, channels: List<String>): String = when {
  sending -> "Sending…"
  sentBefore -> "Send the preview again"
  channels.size == 2 -> "Text and email the preview"
  channels.firstOrNull() == "text" -> "Text the preview"
  else -> "Email the preview"
}

/** The channels the preview can go by: the details given that this deployment can send to. */
fun clientBuildChannels(intake: ClientBuildIntake, capabilities: ClientBuildCapabilities): List<String> = listOfNotNull(
  "text".takeIf { intake.phone.isNotEmpty() && capabilities.text },
  "email".takeIf { intake.email.isNotEmpty() && capabilities.email },
)

/** Why the preview cannot be sent yet, or null (`blockedReason`). */
fun clientBuildSendBlocked(published: Boolean, channels: List<String>): String? = when {
  !published -> "The site is still being built."
  channels.isEmpty() -> "Neither texting nor email is set up here for the details given."
  else -> null
}

/* ---------- the routes ---------- */

/** What the typed site address came to (`useSiteAddress`'s availability). */
sealed interface ClientBuildAddressCheck {
  data object Idle : ClientBuildAddressCheck
  data object Checking : ClientBuildAddressCheck
  data object Available : ClientBuildAddressCheck
  data class Taken(val message: String, val suggestions: List<String>) : ClientBuildAddressCheck
}

/** What asking for the starter came to (`requestStarterSiteOutcome`). */
enum class ClientBuildStarterOutcome { PROVISIONED, UNCHANGED, FAILED }

/** `POST /api/admin/client-build` and the routes the build calls beside it, as the signed-in staff member. */
class ClientBuildApi(private val api: ConsoleApiClient, private val orgId: String) {
  private suspend fun call(vararg fields: Pair<String, Any?>): JsonElement? =
    api.request("/api/admin/client-build", ApiMethod.POST, jsonValue(mapOf("orgId" to orgId) + fields))

  /** The stored build (null before the first save) and what this deployment can do for it. */
  suspend fun load(): Pair<ClientBuildRecord?, ClientBuildCapabilities> {
    val answer = call("action" to "get") as? JsonObject
    val caps = answer?.get("capabilities") as? JsonObject
    return ClientBuildRecord.from(answer?.get("record")) to
      ClientBuildCapabilities(caps.bool("domainSearch") == true, caps.bool("text") == true, caps.bool("email") == true)
  }

  /** Saves the fields given over what is stored; answers the record as saved. */
  suspend fun save(vararg patch: Pair<String, Any?>): ClientBuildRecord =
    ClientBuildRecord.from((call("action" to "save", *patch) as? JsonObject)?.get("record"))
      ?: throw ConsoleApiError("The build could not be saved", 0, null)

  /** Searches the names a domain provider has; nothing is bought here. */
  suspend fun searchDomains(query: String): ClientBuildDomainSearch = try {
    val answer = call("action" to "search-domains", "query" to query) as? JsonObject
    ClientBuildDomainSearch.Results((answer?.get("results") as? JsonArray).orEmpty().mapNotNull(ClientBuildDomainResult::from))
  } catch (error: CancellationException) {
    throw error
  } catch (error: ConsoleApiError) {
    if ((error.body as? JsonObject).bool("unavailable") == true) ClientBuildDomainSearch.Unavailable
    else ClientBuildDomainSearch.Failed(if (error.status == 0) "The search failed. Try again." else error.message)
  } catch (error: Exception) {
    ClientBuildDomainSearch.Failed("The search failed. Try again.")
  }

  /** Texts and emails the owner the site's link. */
  suspend fun sendPreview(): ClientBuildPreviewOutcome {
    val answer = call("action" to "send-preview") as? JsonObject
    return ClientBuildPreviewOutcome(answer.bool("emailed") == true, answer.str("text") ?: "none")
  }

  /** Creates the site EMPTY (no `start`), as the build does: the photos land before any page. */
  suspend fun createSite(name: String, subdomain: String): CreateSiteResult = try {
    val answer = api.request(
      "/api/hosts/create", ApiMethod.POST, jsonValue(mapOf("displayName" to name, "subdomain" to subdomain, "orgId" to orgId)),
    ) as? JsonObject
    val hostId = answer.str("hostId")?.takeIf { it.isNotEmpty() }
      ?: throw ConsoleApiError(answer.str("error") ?: "The site could not be created", 0, null)
    CreateSiteResult.Created(hostId, answer.str("subdomain") ?: subdomain)
  } catch (error: ConsoleApiError) {
    if (error.status != 409) throw error
    val suggestions = ((error.body as? JsonObject)?.get("suggestions") as? JsonArray).orEmpty()
      .mapNotNull { (it as? JsonPrimitive)?.contentOrNull }
    CreateSiteResult.Refused(error.message, suggestions)
  }

  /** Whether the typed address is free (`POST /api/hosts/validate-name`). Advisory: an outage says nothing. */
  suspend fun checkAddress(subdomain: String): ClientBuildAddressCheck {
    val answer = try {
      api.request("/api/hosts/validate-name", ApiMethod.POST, jsonValue(mapOf("subdomain" to subdomain))) as? JsonObject
    } catch (error: CancellationException) {
      throw error
    } catch (error: Exception) {
      null
    } ?: return ClientBuildAddressCheck.Idle
    val taken = answer.bool("subdomainTaken") == true
    if (taken || answer.bool("subdomainBlocked") == true) {
      val suggestions = (answer["suggestions"] as? JsonArray).orEmpty().mapNotNull { (it as? JsonPrimitive)?.contentOrNull }
      return ClientBuildAddressCheck.Taken(if (taken) "That address is taken" else "That address is not available", suggestions)
    }
    return ClientBuildAddressCheck.Available
  }

  /**
   * Gives the site the starter (`POST /api/hosts/starter`, `requestStarterSiteOutcome`), in the style the guided start
   * chose for it when it chose one (AGL-4049).
   */
  suspend fun requestStarter(hostId: String, style: String? = null): ClientBuildStarterOutcome {
    val answer = try {
      val body = if (style.isNullOrEmpty()) mapOf("hostId" to hostId) else mapOf("hostId" to hostId, "style" to style)
      api.request("/api/hosts/starter", ApiMethod.POST, jsonValue(body)) as? JsonObject
    } catch (error: CancellationException) {
      throw error
    } catch (error: Exception) {
      null
    }
    return when (answer.bool("provisioned")) {
      true -> ClientBuildStarterOutcome.PROVISIONED
      false -> ClientBuildStarterOutcome.UNCHANGED
      null -> ClientBuildStarterOutcome.FAILED
    }
  }
}

/* ---------- the hand-off ---------- */

// The console's `StaffOrgOwnerHandoff` (AGL-3466, AGL-3956), opened on the build's intent (AGL-3958): the header copies
// the bundle checkout link or shows its QR (`StaffBundleLinkActions`, `POST /api/admin/bundle-link`, AGL-3955); the
// dialog carries the bundle picker with each add-on's price (`StaffBundleFields`), the domain line
// (`StaffBundleDomainFields`) and the one-time website build fee (`StaffBuildFeeFields`, AGL-4244).

/** What the outgoing owner keeps (`OWNER_HANDOFF_PREVIOUS_OWNER_LABELS`). */
val CLIENT_BUILD_PREVIOUS_OWNER_LABELS: List<Pair<String, String>> = listOf(
  "stay" to "Stay on as an admin after the handoff",
  "leave" to "Leave after the handoff",
)

/** `OWNER_HANDOFF_HINT`. */
const val CLIENT_BUILD_HANDOFF_HINT = "They become the owner once they accept. Nothing changes until then, and the invitation reserves no seat."

/** The cadences a bundle bills on, as the console's toggle names them. */
val CLIENT_BUILD_INTERVALS: List<Pair<String, String>> = listOf("year" to "Yearly", "yearMonthly" to "Yearly, paid monthly", "month" to "Monthly")

/** The longest note to the owner (`UPGRADE_PROPOSAL_NOTE_MAX`) and coupon (`BUNDLE_COUPON_MAX`). */
const val CLIENT_BUILD_NOTE_MAX = 500
const val CLIENT_BUILD_COUPON_MAX = 64

/** A number as JavaScript writes it in a template: 49, 12.5. */
internal fun bundleJsNumber(value: Double): String = if (value == kotlin.math.floor(value)) value.toLong().toString() else value.toString()

/** Whether a plan sells an add-on at all: priced, with a ceiling above zero (`planSellsAddon`). */
fun bundlePlanSells(kind: String, plan: String): Boolean =
  BundleWords.unitUsd[plan]?.get(kind) != null && (BundleWords.planMax[plan]?.get(kind) ?: 0) > 0

/** The add-ons a plan can carry: kinds it does not sell dropped, quantities held to its ceiling (`fitBundleAddonsToPlan`). */
fun fitBundleAddons(addons: Map<String, Int>, plan: String): Map<String, Int> = buildMap {
  for (kind in BundleWords.kinds) {
    val wanted = addons[kind] ?: 0
    if (wanted > 0 && bundlePlanSells(kind, plan)) put(kind, minOf(wanted, BundleWords.planMax[plan]?.get(kind) ?: 0))
  }
}

/** "Needs Pro or higher" beside an add-on the chosen plan does not sell, or null (the picker's `needsLabel`). */
fun bundleAddonNeeds(kind: String, plan: String): String? {
  if (bundlePlanSells(kind, plan)) return null
  val bigger = BundleWords.proposalPlans.dropWhile { it != plan }.drop(1)
  return bigger.firstOrNull { bundlePlanSells(kind, it) }?.let { "Needs ${BundleWords.planLabels[it] ?: it} or higher" }
}

/** The kinds the picker lists for a plan: what it sells, and what a bigger plan sells (shown off, with the plan). */
fun bundleListedAddons(plan: String): List<String> =
  BundleWords.kinds.filter { bundlePlanSells(it, plan) || bundleAddonNeeds(it, plan) != null }

/** "$49/mo", "$5/mo each", "5,000 credits a block · $10/mo each" (the picker's `priceLabel`); empty where unpriced. */
fun bundleAddonPriceLabel(kind: String, plan: String): String {
  val unit = BundleWords.unitUsd[plan]?.get(kind) ?: return ""
  val each = if (kind in BundleWords.toggles) "" else " each"
  return if (kind == "aiAddon") "${clientBuildCount(BundleWords.creditsPerBlock)} credits a block · $${bundleJsNumber(unit)}/mo each"
  else "$${bundleJsNumber(unit)}/mo$each"
}

/** A counted add-on's field label: "Aglyn AI credit blocks", "Extra site". */
fun bundleCountedLabel(kind: String): String {
  val label = BundleWords.labels[kind] ?: kind
  return if (kind == "aiAddon") "${label}s" else label
}

/** A promotion code as a link carries it, or null (`normalizeBundleCoupon`). */
fun normalizeBundleCoupon(raw: String?): String? =
  raw?.trim()?.takeIf { it.isNotEmpty() && it.length <= CLIENT_BUILD_COUPON_MAX && Regex("^[A-Za-z0-9_-]+$").matches(it) }

/** "billed yearly" (`billingTermCadence`). */
fun bundleCadence(interval: String): String = when (interval) {
  "year" -> "billed yearly"
  "yearMonthly" -> "billed monthly on a 12-month commitment"
  else -> "billed monthly"
}

/** "Starter with Site Care and 2 × Extra site, billed yearly, code BOOTH25" (`describeBundle`). */
fun describeBundle(plan: String, addons: Map<String, Int>, interval: String?, coupon: String?): String {
  val parts = BundleWords.kinds.mapNotNull { kind ->
    val quantity = addons[kind] ?: 0
    val label = BundleWords.labels[kind] ?: kind
    if (quantity <= 0) null else if (quantity > 1) "$quantity × $label" else label
  }
  val joined = when (parts.size) {
    0 -> ""
    1 -> " with ${parts[0]}"
    else -> " with ${parts.dropLast(1).joinToString(", ")} and ${parts.last()}"
  }
  val cadence = interval?.let { ", ${bundleCadence(it)}" }.orEmpty()
  val code = coupon?.takeIf { it.isNotEmpty() }?.let { ", code $it" }.orEmpty()
  return "${BundleWords.planLabels[plan] ?: plan}$joined$cadence$code"
}

/** `BUILD_FEE_DEFAULT_LABEL`, `BUILD_FEE_LABEL_MAX`. */
const val BUILD_FEE_DEFAULT_LABEL = "Website build"
const val BUILD_FEE_LABEL_MAX = 120

/** Dollars as staff type them ("350", "$1,250.50") as whole cents; null when blank, NaN otherwise (`buildFeeCentsFromDollars`). */
fun buildFeeCents(dollars: String): Double? {
  val cleaned = dollars.replace(Regex("[$,\\s]"), "")
  if (cleaned.isEmpty()) return null
  if (!Regex("^\\d+(\\.\\d{1,2})?$").matches(cleaned)) return Double.NaN
  return kotlin.math.round(cleaned.toDouble() * 100)
}

/** Why typed dollars cannot be a fee, or null when they can or are blank (`buildFeeDraftProblem`). */
fun buildFeeProblem(amount: String, label: String): String? {
  val cents = buildFeeCents(amount) ?: return null
  if (cents == 0.0) return null
  if (cents.isNaN() || cents != kotlin.math.floor(cents)) return "The build fee must be a whole number of cents"
  if (cents < 100 || cents > 5_000_000) return "The build fee must be between $1 and $50,000"
  if (label.replace(Regex("\\s+"), " ").trim().length > BUILD_FEE_LABEL_MAX) return "The build fee’s label is at most $BUILD_FEE_LABEL_MAX characters"
  return null
}

/** "$350" or "$1,250.50" (`formatBuildFeeUsd`). */
fun formatBuildFeeUsd(cents: Long): String {
  val rest = kotlin.math.abs(cents % 100)
  val whole = clientBuildCount((cents / 100).toInt())
  return if (rest == 0L) "$$whole" else "$$whole.${rest.toString().padStart(2, '0')}"
}

/** "Website build, $350 one time" (`describeBuildFee`). */
fun describeBuildFee(cents: Long, label: String): String = "$label, ${formatBuildFeeUsd(cents)} one time"

/** The plan line and a fee still due together (`withBuildFee`). */
fun withBuildFee(summary: String, cents: Long?, label: String): String =
  if (cents != null && cents > 0) "$summary, plus ${describeBuildFee(cents, label)}" else summary

/** A Charge for work project as the warning reads it (`ChargeForWorkProjectSummary`). */
data class ChargeForWorkProject(val title: String, val status: String, val priceUsd: Double)

/** `SITE_CARE_PROJECT_STATUS_LABELS`. */
private val CHARGE_FOR_WORK_STATUS_LABELS = mapOf(
  "quoted" to "Quoted", "accepted" to "Accepted, not invoiced", "invoiced" to "Invoice sent", "deposit-paid" to "Deposit paid",
  "launched" to "Launched, balance invoiced", "paid" to "Paid", "refunded" to "Refunded",
)

/** The warning beside a build fee when the workspace has an open Charge for work quote (`chargeForWorkOverlapWarning`). */
fun chargeForWorkOverlapWarning(projects: List<ChargeForWorkProject>): String? {
  val open = projects.filter { it.status == "quoted" || it.status == "accepted" }
  if (open.isEmpty()) return null
  val named = open.joinToString("; ") { project ->
    val status = CHARGE_FOR_WORK_STATUS_LABELS[project.status] ?: project.status
    "${project.title} ${formatBuildFeeUsd(kotlin.math.round(project.priceUsd * 100).toLong())} (${status.lowercase()})"
  }
  return if (open.size == 1) {
    "This workspace has an open Charge for work quote, $named. If it is the same build, withdraw it so the client is not billed twice."
  } else {
    "This workspace has open Charge for work quotes: $named. If one is the same build, withdraw it so the client is not billed twice."
  }
}

/** A bundle as staff choose it (`BundleDraft`), with its optional build fee as typed. */
data class ClientBuildBundleDraft(
  val plan: String,
  val interval: String,
  val addons: Map<String, Int>,
  val coupon: String,
  val feeAmount: String = "",
  val feeLabel: String = "",
) {
  /** A plan picked: the add-ons refitted to it. */
  fun withPlan(next: String) = copy(plan = next, addons = fitBundleAddons(addons, next))

  /** One add-on's quantity, held to the plan's ceiling; none removes it. */
  fun withQuantity(kind: String, quantity: Int) =
    copy(addons = if (quantity > 0) addons + (kind to minOf(quantity, BundleWords.planMax[plan]?.get(kind) ?: 0)) else addons - kind)

  val feeProblem: String? get() = buildFeeProblem(feeAmount, feeLabel)

  /** The fee as the routes take it, or null when the amount is blank (`buildFeeDraftBody`). */
  val fee: Pair<Long, String>? get() = buildFeeCents(feeAmount)?.takeIf { !it.isNaN() }?.let { it.toLong() to feeLabel.trim() }

  /** "Starter with Site Care, billed yearly", from the body. */
  val summary: String get() = describeBundle(plan, fitBundleAddons(addons, plan), interval, coupon.trim())

  /** The draft as the routes take it (`bundleDraftBody`): add-ons fitted, an empty coupon and no fee left out. */
  fun body(): Map<String, Any?> = buildMap {
    put("plan", plan)
    put("addons", fitBundleAddons(addons, plan))
    put("interval", interval)
    coupon.trim().takeIf { it.isNotEmpty() }?.let { put("coupon", it) }
    fee?.let { (cents, label) -> put("buildFee", mapOf("amountCents" to cents, "label" to label)) }
  }

  /** The proposal the invitation carries: the body and a note. */
  fun proposal(note: String): Map<String, Any?> = body() + listOfNotNull(note.trim().takeIf { it.isNotEmpty() }?.let { "note" to it })

  /** The confirmation's bundle words: "Handoff with Starter with Site Care, billed yearly, plus Website build, $350 one time". */
  val handoffWhat: String get() = "Handoff with ${withBuildFee(summary, fee?.first, fee?.second.orEmpty())}"

  companion object {
    /** The draft the build left for its hand-off (`bundleDraftFromClientBuildIntent`): no fee, which is never a default. */
    fun from(intent: ClientBuildIntent) = ClientBuildBundleDraft(
      plan = intent.plan,
      interval = intent.interval,
      addons = fitBundleAddons(intent.addons.associateWith { 1 }, intent.plan),
      coupon = normalizeBundleCoupon(intent.coupon).orEmpty(),
    )
  }
}

/** A domain chosen with the owner, as staff type it (`BundleDomainDraft`). */
data class ClientBuildBundleDomain(val name: String = "", val firstYear: String = "", val renewal: String = "", val hostId: String = "") {
  /** Why the domain cannot go on a link yet, or null (`bundleDomainProblem`). */
  val problem: String? get() {
    val typed = name.trim()
    if (typed.isEmpty()) return null
    if (normalizeBundleDomain(typed) == null) return "Enter a domain name, like example.com"
    if (!(cents(firstYear) > 0) || !(cents(renewal) > 0)) return "Enter both prices from the domain search"
    if (hostId.isEmpty()) return "Choose the site the domain is for"
    return null
  }

  /** The domain as the mint route takes it, or null when none is chosen (`bundleDomainBody`). */
  val body: Map<String, Any?>? get() = name.trim().takeIf { it.isNotEmpty() }?.let {
    mapOf("name" to it, "firstYearCents" to cents(firstYear), "renewalCents" to cents(renewal), "hostId" to hostId)
  }

  companion object {
    internal fun cents(dollars: String): Double {
      val cleaned = dollars.replace(Regex("[$,\\s]"), "")
      if (cleaned.isEmpty()) return 0.0
      return cleaned.toDoubleOrNull()?.let { kotlin.math.round(it * 100) } ?: Double.NaN
    }

    private fun fixed2(value: Double): String {
      val cents = kotlin.math.round(value * 100).toLong()
      return "${cents / 100}.${(cents % 100).toString().padStart(2, '0')}"
    }

    /** The domain line the build left (`bundleDomainFromClientBuildIntent`): the name to register with both prices. */
    fun from(intent: ClientBuildIntent, hostId: String?): ClientBuildBundleDomain {
      val domain = intent.domain ?: return ClientBuildBundleDomain()
      return ClientBuildBundleDomain(domain.name, fixed2(domain.firstYearUsd), fixed2(domain.renewalUsd), hostId.orEmpty())
    }
  }
}

/** A domain name as a bundle carries it, or null (`normalizeBundleDomain`). */
fun normalizeBundleDomain(raw: String): String? {
  val name = raw.trim().lowercase().replace(Regex("^https?://"), "").replace(Regex("/.*$"), "").removeSuffix(".")
  if (name.isEmpty() || name.length > 253) return null
  val labels = name.split(".")
  if (labels.size < 2) return null
  val ok = labels.all { Regex("^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$").matches(it) }
  return name.takeIf { ok && Regex("^[a-z]{2,63}$").matches(labels.last()) }
}

/** "$15.99" (`formatBundleCents`). */
internal fun formatBundleCents(cents: Double): String {
  val whole = kotlin.math.max(0.0, kotlin.math.round(cents)).toLong()
  return "$${whole / 100}.${(whole % 100).toString().padStart(2, '0')}"
}

/** "example.com — $15.99 first year, renews yearly at $15.99" (`bundleDomainLine`). */
fun bundleDomainLine(name: String, firstYearCents: Double, renewalCents: Double): String =
  "$name — ${formatBundleCents(firstYearCents)} first year, renews yearly at ${formatBundleCents(renewalCents)}"

/** A link the mint route made: where it goes, until when, and what it proposes, as the QR sheet says it. */
data class MintedBundleLink(
  val url: String,
  val expiresAt: Double,
  val summary: String,
  val domainLine: String?,
  val buildFeeLine: String?,
  val droppedAddons: Boolean,
) {
  companion object {
    /** The route's answer read as the console's `mint` reads it. */
    fun from(answer: JsonElement?, draft: ClientBuildBundleDraft): MintedBundleLink? {
      val obj = answer as? JsonObject ?: return null
      val url = obj.str("url") ?: return null
      val intent = obj["intent"] as? JsonObject
      val addons = (intent?.get("addons") as? JsonObject).orEmpty().mapValues { (it.value as? JsonPrimitive)?.doubleOrNull?.toInt() ?: 0 }
      val domain = obj["domain"] as? JsonObject
      val fee = obj["buildFee"] as? JsonObject
      return MintedBundleLink(
        url = url,
        expiresAt = obj.num("expiresAt") ?: 0.0,
        summary = describeBundle(intent.str("plan") ?: draft.plan, addons, intent.str("interval"), intent.str("coupon")),
        domainLine = domain.str("name")?.let { bundleDomainLine(it, domain.num("firstYearCents") ?: 0.0, domain.num("renewalCents") ?: 0.0) },
        buildFeeLine = fee.num("amountCents")?.let { describeBuildFee(it.toLong(), fee.str("label").orEmpty()) },
        droppedAddons = (obj["droppedAddons"] as? JsonArray).orEmpty().isNotEmpty(),
      )
    }
  }
}

/** Whether an address can be invited (the dialog's `EMAIL_PATTERN`). */
fun clientBuildEmailValid(email: String): Boolean = EMAIL_PATTERN.matches(email.trim())

/** Sends the hand-off with its proposal; answers the confirmation the console's snackbar says. */
suspend fun sendClientBuildHandoff(
  api: ConsoleApiClient, orgId: String, email: String, previousOwner: String, draft: ClientBuildBundleDraft, note: String,
): String {
  val answer = api.request(
    "/api/orgs/invites", ApiMethod.POST,
    jsonValue(
      mapOf(
        "orgId" to orgId, "action" to "create", "email" to email.trim().lowercase(), "role" to "owner",
        "handoff" to mapOf("previousOwner" to previousOwner), "proposal" to draft.proposal(note),
      ),
    ),
  ) as? JsonObject
  val shown = email.trim()
  return if (answer.bool("emailed") == true) "${draft.handoffWhat} sent to $shown — email sent"
  else "${draft.handoffWhat} sent to $shown — they'll see it when they sign in"
}

/** Whether this deployment sells domains (`GET /api/admin/bundle-link`); false when the read fails. */
suspend fun clientBuildDomainsAvailable(api: ConsoleApiClient): Boolean = try {
  (api.request("/api/admin/bundle-link") as? JsonObject).bool("domainsAvailable") == true
} catch (error: CancellationException) {
  throw error
} catch (_: Exception) {
  false
}

/** The workspace's Charge for work projects (`GET /api/admin/site-care/projects`); empty when the read fails. */
suspend fun clientBuildChargeForWorkProjects(api: ConsoleApiClient, orgId: String): List<ChargeForWorkProject> = try {
  ((api.request("/api/admin/site-care/projects", query = mapOf("orgId" to orgId)) as? JsonObject)?.get("projects") as? JsonArray).orEmpty()
    .mapNotNull { view ->
      val project = (view as? JsonObject)?.get("project") as? JsonObject
      project.str("title")?.let { ChargeForWorkProject(it, project.str("status").orEmpty(), (project?.get("quote") as? JsonObject).num("priceUsd") ?: 0.0) }
    }
} catch (error: CancellationException) {
  throw error
} catch (_: Exception) {
  emptyList()
}

/** Mints a fresh bundle link (`POST /api/admin/bundle-link`): one workspace, 24 hours, audited with the staff uid. */
suspend fun mintClientBuildBundleLink(
  api: ConsoleApiClient, orgId: String, draft: ClientBuildBundleDraft, domain: ClientBuildBundleDomain,
): Result<MintedBundleLink> = try {
  val body = draft.body() + ("orgId" to orgId) + listOfNotNull(domain.body?.let { "domain" to it })
  MintedBundleLink.from(api.request("/api/admin/bundle-link", ApiMethod.POST, jsonValue(body)), draft)
    ?.let { Result.success(it) } ?: Result.failure(IllegalStateException("The bundle link could not be made"))
} catch (error: CancellationException) {
  throw error
} catch (error: ConsoleApiError) {
  Result.failure(IllegalStateException(((error.body as? JsonObject).str("error")) ?: "The bundle link could not be made"))
} catch (_: Exception) {
  Result.failure(IllegalStateException("The bundle link could not be made"))
}

private fun JsonObject?.str(key: String): String? = (this?.get(key) as? JsonPrimitive)?.takeIf { it.isString }?.content
private fun JsonObject?.num(key: String): Double? = (this?.get(key) as? JsonPrimitive)?.takeIf { !it.isString }?.doubleOrNull
private fun JsonObject?.bool(key: String): Boolean? = (this?.get(key) as? JsonPrimitive)?.takeIf { !it.isString }?.booleanOrNull
