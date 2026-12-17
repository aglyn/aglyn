package com.aglyn.plugins.email

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.doubleOrNull

// The console's consent-group editor, as pure functions: `consent-group-editing.ts` (the draft and the whole next
// declaration it posts), `consent-group-review.ts` (what the review step says) and `consent-groups-api.ts` (how the
// route's refusals read). The route `/api/orgs/consent-groups` decides everything; the app only asks it to `preview`,
// `apply` and `continue`, as the console does.

const val CONSENT_GROUPS_ROUTE = "/api/orgs/consent-groups"
const val CONSENT_GROUP_NAME_MAX = 80

enum class ConsentGroupEditMode(val wire: String) { CREATE("create"), EDIT("edit"), DISSOLVE("dissolve") }

data class ConsentGroupDraft(val mode: ConsentGroupEditMode, val groupId: String?, val name: String, val hostIds: List<String>)

data class ConsentGroupDonor(
  val groupId: String, val name: String, val losing: List<String>, val remaining: List<String>,
  val dissolves: Boolean, val absorbed: Boolean,
)

data class ConsentGroupMove(val hostId: String, val fromGroupId: String, val fromName: String)

/** The console's `ConsentGroupDraftChange`: what a draft does to the declaration in force. */
data class ConsentGroupDraftChange(
  val kind: String,
  val groupId: String?,
  val name: String,
  val previousName: String?,
  val hostIds: List<String>,
  val previousHostIds: List<String>,
  val renamed: Boolean,
  val added: List<String>,
  val movedIn: List<ConsentGroupMove>,
  val removed: List<String>,
  val unselected: List<String>,
  val donors: List<ConsentGroupDonor>,
  val tooFewSites: Boolean,
  val empty: Boolean,
)

private fun sortedUnique(ids: List<String>) = ids.filter { it.isNotEmpty() }.toSortedSet().toList()

/** The console's `draftDisclosure`: what signup forms would say, once there is a name and two sites. */
fun draftDisclosure(name: String, hostIds: List<String>): String? {
  val trimmed = name.trim()
  if (trimmed.isEmpty() || hostIds.size < CONSENT_GROUP_MIN_SITES) return null
  return consentGroupDisclosure(trimmed, hostIds.size)
}

/** The console's `describeConsentGroupDraft`. */
fun describeConsentGroupDraft(current: List<ConsentGroupRow>, draft: ConsentGroupDraft): ConsentGroupDraftChange {
  val original = draft.groupId?.let { id -> current.firstOrNull { it.id == id } }
  val previousHostIds = original?.hostIds.orEmpty()
  val selected = sortedUnique(draft.hostIds)
  val unselected = previousHostIds.filter { it !in selected }
  val tooFewSites = draft.mode == ConsentGroupEditMode.EDIT && selected.size < CONSENT_GROUP_MIN_SITES
  if (draft.mode == ConsentGroupEditMode.DISSOLVE || tooFewSites) {
    return ConsentGroupDraftChange(
      "dissolve", draft.groupId, original?.name ?: draft.name.trim(), original?.name, emptyList(), previousHostIds, false,
      emptyList(), emptyList(), previousHostIds, if (draft.mode == ConsentGroupEditMode.DISSOLVE) previousHostIds else unselected,
      emptyList(), tooFewSites, original == null,
    )
  }
  val name = draft.name.trim()
  val chosen = selected.toSet()
  val before = previousHostIds.toSet()
  val donors = mutableListOf<ConsentGroupDonor>()
  val movedIn = mutableListOf<ConsentGroupMove>()
  for (group in current) {
    if (group.id == draft.groupId) continue
    val losing = group.hostIds.filter { it in chosen }
    if (losing.isEmpty()) continue
    val remaining = group.hostIds.filter { it !in chosen }
    donors += ConsentGroupDonor(group.id, group.name, losing, remaining, remaining.isNotEmpty() && remaining.size < CONSENT_GROUP_MIN_SITES, remaining.isEmpty())
    losing.forEach { movedIn += ConsentGroupMove(it, group.id, group.name) }
  }
  val moving = movedIn.map { it.hostId }.toSet()
  val added = selected.filter { it !in before && it !in moving }
  val renamed = original != null && name != original.name
  return ConsentGroupDraftChange(
    if (original == null) "create" else "edit", draft.groupId, name, original?.name, selected, previousHostIds, renamed,
    added, movedIn, unselected, unselected, donors, false,
    original != null && !renamed && added.isEmpty() && movedIn.isEmpty() && unselected.isEmpty(),
  )
}

/** One group of the whole next declaration; a new group has no id. */
data class ConsentGroupEntry(val id: String?, val name: String, val hostIds: List<String>) {
  val json: JsonObject
    get() = JsonObject(
      buildMap {
        id?.let { put("id", JsonPrimitive(it)) }
        put("name", JsonPrimitive(name))
        put("hostIds", JsonArray(hostIds.map(::JsonPrimitive)))
      },
    )
}

/** The console's `buildConsentGroupDeclaration`: the WHOLE next declaration, and where the edited group sits in it. */
fun buildConsentGroupDeclaration(current: List<ConsentGroupRow>, draft: ConsentGroupDraft): Pair<List<ConsentGroupEntry>, Int?> {
  val change = describeConsentGroupDraft(current, draft)
  val taken = if (change.kind == "dissolve") emptySet() else change.hostIds.toSet()
  val groups = mutableListOf<ConsentGroupEntry>()
  for (group in current) {
    if (group.id == draft.groupId) continue
    val hostIds = group.hostIds.filter { it !in taken }
    if (hostIds.size < CONSENT_GROUP_MIN_SITES) continue
    groups += ConsentGroupEntry(group.id, group.name, hostIds)
  }
  if (change.kind == "dissolve") return groups to null
  groups += ConsentGroupEntry(draft.groupId, change.name, change.hostIds)
  return groups to groups.size - 1
}

data class ConsentGroupDraftErrors(val name: String? = null, val sites: String? = null)

/** The console's `validateConsentGroupDraft`: only what can be checked without asking the route. */
fun validateConsentGroupDraft(current: List<ConsentGroupRow>, draft: ConsentGroupDraft): ConsentGroupDraftErrors {
  val change = describeConsentGroupDraft(current, draft)
  if (change.kind == "dissolve") return ConsentGroupDraftErrors()
  val name = when {
    change.name.isEmpty() -> "Give the group a name. Signup forms show it."
    change.name.length > CONSENT_GROUP_NAME_MAX -> "Keep the name to $CONSENT_GROUP_NAME_MAX characters or fewer."
    buildConsentGroupDeclaration(current, draft).first.any {
      it.id != draft.groupId && it.id != null && it.name.lowercase() == change.name.lowercase()
    } -> "Another consent group already has this name."
    else -> null
  }
  val sites = when {
    change.hostIds.size < CONSENT_GROUP_MIN_SITES -> "Choose at least two sites."
    change.hostIds.size > CONSENT_GROUP_MAX_SITES -> "A consent group can include at most $CONSENT_GROUP_MAX_SITES sites."
    change.kind == "edit" && change.previousHostIds.none { it in change.hostIds } ->
      "Keep at least one of this group’s sites, or create a new group for these sites instead."
    else -> null
  }
  return ConsentGroupDraftErrors(name, sites)
}

// The route's refusals

data class ConsentGroupIssue(val code: String, val groupIndex: Int? = null, val hostId: String? = null)

val CONSENT_GROUP_ISSUE_MESSAGES = mapOf(
  "malformed" to "This change couldn’t be read. Reload the page and try again.",
  "name-empty" to "Give the group a name. Signup forms show it, so it can’t be blank.",
  "name-too-long" to "Keep the name to $CONSENT_GROUP_NAME_MAX characters or fewer.",
  "name-duplicate" to "Another consent group already has this name.",
  "too-few-sites" to "A consent group needs at least two sites.",
  "too-many-sites" to "A consent group can include at most $CONSENT_GROUP_MAX_SITES sites.",
  "unknown-site" to "One of these sites is no longer part of your organization.",
  "site-in-two-groups" to "A site can be in only one consent group.",
  "unknown-group" to "This consent group no longer exists. Close this and start again.",
  "group-replaced" to "Every site in this group would be replaced. Create a new group for these sites instead.",
  "duplicate-group" to "The same consent group appears twice. Reload the page and try again.",
  "no-change" to "Nothing has changed yet.",
)

/** The console's `consentGroupIssueMessage`. */
fun consentGroupIssueMessage(issue: ConsentGroupIssue, siteName: ((String) -> String)? = null): String {
  val site = issue.hostId?.let { id -> siteName?.invoke(id) }.orEmpty()
  if (site.isNotEmpty() && issue.code == "unknown-site") return "$site is no longer part of your organization."
  if (site.isNotEmpty() && issue.code == "site-in-two-groups") return "$site can be in only one consent group."
  return CONSENT_GROUP_ISSUE_MESSAGES[issue.code] ?: "This change can’t be made as it stands. Check the name and sites and try again."
}

/** The console's `ConsentGroupsFailure`. */
sealed class ConsentGroupsFailure(open val message: String) {
  data class Invalid(override val message: String, val errors: List<ConsentGroupIssue>) : ConsentGroupsFailure(message)
  data class Stale(override val message: String, val current: JsonObject?) : ConsentGroupsFailure(message)
  data class InFlight(override val message: String, val changeId: String?) : ConsentGroupsFailure(message)
  data class TookEffect(override val message: String) : ConsentGroupsFailure(message)
  data class Locked(override val message: String) : ConsentGroupsFailure(message)
  data class Refused(val status: Int, override val message: String) : ConsentGroupsFailure(message)
}

internal fun JsonElement?.at(key: String): JsonElement? = (this as? JsonObject)?.get(key)
internal val JsonElement?.text: String? get() = (this as? JsonPrimitive)?.takeIf { it.isString }?.content
internal val JsonElement?.number: Double? get() = (this as? JsonPrimitive)?.takeIf { !it.isString }?.doubleOrNull
internal val JsonElement?.flag: Boolean? get() = (this as? JsonPrimitive)?.takeIf { !it.isString }?.booleanOrNull
internal val JsonElement?.items: List<JsonElement>? get() = this as? JsonArray

/** The console's `classifyConsentGroupsFailure`. */
fun classifyConsentGroupsFailure(status: Int, body: JsonElement?, action: String): ConsentGroupsFailure {
  val said = body.at("error").text.orEmpty()
  return when (status) {
    400 -> {
      val errors = body.at("errors").items.orEmpty().mapNotNull { issue ->
        val code = issue.at("code").text ?: return@mapNotNull null
        ConsentGroupIssue(code, issue.at("groupIndex").number?.toInt(), issue.at("hostId").text)
      }
      ConsentGroupsFailure.Invalid(
        errors.firstOrNull()?.let { consentGroupIssueMessage(it) } ?: said.ifEmpty { "This change can’t be made as it stands." }, errors,
      )
    }
    409 -> when {
      action == "cancel" -> ConsentGroupsFailure.TookEffect("This change already took effect, so it can’t be stopped now. It will finish on its own.")
      body is JsonObject && body.containsKey("current") ->
        ConsentGroupsFailure.Stale("Someone else changed consent groups while you were editing.", body["current"] as? JsonObject)
      else -> ConsentGroupsFailure.InFlight("Finishing the last change. You can make another once it’s done.", body.at("changeId").text)
    }
    423 -> {
      // `lockdownRefusalText` over the copy the server sends with a pause: its title, unless the message opens with it.
      val title = body.at("title").text?.trim().orEmpty().ifEmpty { "Temporarily unavailable" }
      val message = body.at("message").text?.trim().orEmpty()
        .ifEmpty { "This is temporarily paused while we work on something. Nothing you have created is affected — please try again shortly." }
      ConsentGroupsFailure.Locked(if (message.lowercase().startsWith(title.lowercase())) message else "$title — $message")
    }
    401 -> ConsentGroupsFailure.Refused(status, "Your session has ended. Sign in again to change consent groups.")
    403 -> ConsentGroupsFailure.Refused(
      status,
      if (body.at("reason").text == "email-unverified") "Verify your email address to change consent groups."
      else said.ifEmpty { "You don’t have permission to change consent groups." },
    )
    404 -> ConsentGroupsFailure.Refused(status, said.ifEmpty { "This organization could not be found." })
    else -> ConsentGroupsFailure.Refused(status, said.ifEmpty { "Something went wrong. Try again in a moment." })
  }
}

// The review step

data class ConsentGroupReviewItem(val id: String, val text: String, val warning: Boolean = false)
data class ConsentGroupReviewSection(val id: String, val heading: String?, val items: List<ConsentGroupReviewItem>)
data class ConsentGroupReview(val title: String, val confirmLabel: String, val sections: List<ConsentGroupReviewSection>)

/** `Intl.ListFormat('en-US', { style: 'long', type: 'conjunction' })`. */
fun joinNames(names: List<String>): String = when (names.size) {
  0 -> ""
  1 -> names[0]
  2 -> "${names[0]} and ${names[1]}"
  else -> names.dropLast(1).joinToString(", ") + ", and " + names.last()
}

private fun countText(value: Int): String {
  val digits = kotlin.math.abs(value).toString().reversed().chunked(3).joinToString(",").reversed()
  return if (value < 0) "-$digits" else digits
}

private fun people(value: Int) = "${countText(value)} ${if (value == 1) "person" else "people"}"

val CONSENT_GROUP_ESTIMATE_TEXT = mapOf(
  "instant" to "This takes effect right away.",
  "under-a-minute" to "This should take less than a minute.",
  "minutes" to "This will take a few minutes.",
  "long" to "This will take a while — longer for organizations with many contacts.",
)

private val CAPTURE_SURFACE_NAMES = mapOf("form" to "signup forms", "newsletter" to "newsletter signups")
private val FOLDED_LINE_IDS = setOf("crm.combine", "crm.copy", "crm.figures", "crm.refusals", "crm.grants", "crm.visibility")
private val MONTHS = listOf("January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December")

private fun participantLines(preview: JsonElement?) = preview.at("participants").items.orEmpty().flatMap { it.at("lines").items.orEmpty() }
private fun lineCount(preview: JsonElement?, id: String) = participantLines(preview).firstOrNull { it.at("id").text == id }?.at("count").number?.toInt()
private fun sumOf(entries: List<JsonElement>?, value: (JsonElement) -> Double?): Int =
  entries.orEmpty().sumOf { entry -> value(entry)?.takeIf { it.isFinite() } ?: 0.0 }.toInt()

/** `Intl.DateTimeFormat('en-US', { month: 'long', day: 'numeric', year: 'numeric' })`, in UTC as the tests read it. */
internal fun longDate(epochMs: Double): String {
  val days = kotlin.math.floor(epochMs / 86_400_000).toLong()
  // Civil from days (Howard Hinnant's algorithm).
  val z = days + 719468
  val era = (if (z >= 0) z else z - 146096) / 146097
  val doe = z - era * 146097
  val yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365
  val doy = doe - (365 * yoe + yoe / 4 - yoe / 100)
  val mp = (5 * doy + 2) / 153
  val day = doy - (153 * mp + 2) / 5 + 1
  val month = if (mp < 10) mp + 3 else mp - 9
  val year = yoe + era * 400 + if (month <= 2) 1 else 0
  return "${MONTHS[(month - 1).toInt()]} $day, $year"
}

private fun confirmLabel(change: ConsentGroupDraftChange): String {
  if (change.kind == "create") return "Create group"
  if (change.kind == "dissolve") return "Dissolve group"
  val joining = change.added.size + change.movedIn.size
  val leaving = change.removed.size
  return when {
    change.renamed && joining == 0 && leaving == 0 -> "Rename group"
    !change.renamed && joining > 0 && leaving == 0 -> if (joining == 1) "Add site" else "Add sites"
    !change.renamed && leaving > 0 && joining == 0 -> if (leaving == 1) "Remove site" else "Remove sites"
    else -> "Apply changes"
  }
}

private fun reviewTitle(change: ConsentGroupDraftChange) = when (change.kind) {
  "create" -> "Create “${change.name}”"
  "dissolve" -> "Dissolve “${change.name}”"
  else -> "Change “${change.previousName ?: change.name}”"
}

/** The console's `describeConsentGroupReview`; [preview] is the route's `preview` answer, null while it is counted. */
fun describeConsentGroupReview(
  change: ConsentGroupDraftChange, preview: JsonElement?, siteName: (String) -> String, awaitsConfirmation: Boolean,
): ConsentGroupReview {
  fun names(ids: List<String>) = joinNames(ids.map(siteName))
  val group = change.name
  val joining = change.added + change.movedIn.map { it.hostId }
  val joins = change.kind == "create" || joining.isNotEmpty()
  val dissolving = change.kind == "dissolve"
  val leaving = if (dissolving) change.previousHostIds else change.removed
  val crm = participantLines(preview).any { (it.at("id").text ?: "").startsWith("crm.") }
  val summary = mutableListOf<ConsentGroupReviewItem>()
  val forms = mutableListOf<ConsentGroupReviewItem>()
  val consent = mutableListOf<ConsentGroupReviewItem>()
  val optOuts = mutableListOf<ConsentGroupReviewItem>()
  val records = mutableListOf<ConsentGroupReviewItem>()
  val other = mutableListOf<ConsentGroupReviewItem>()
  fun MutableList<ConsentGroupReviewItem>.say(id: String, text: String, warning: Boolean = false) = add(ConsentGroupReviewItem(id, text, warning))

  // What changes
  if (change.kind == "create") summary.say("summary.create", "Create $group with ${names(change.hostIds)}.")
  if (change.tooFewSites) {
    summary.say(
      "summary.too-few",
      if (change.unselected.isEmpty()) "A consent group needs at least two sites, so this dissolves $group."
      else "A consent group needs at least two sites. Removing ${names(change.unselected)} dissolves $group.",
      warning = true,
    )
  } else if (dissolving) summary.say("summary.dissolve", "Dissolve $group.")
  if (change.renamed) summary.say("summary.rename", "Rename ${change.previousName} to $group.")
  if (change.kind == "edit" && change.added.isNotEmpty()) summary.say("summary.add", "Add ${names(change.added)} to $group.")
  for (move in change.movedIn) summary.say("summary.move.${move.hostId}", "Move ${siteName(move.hostId)} from ${move.fromName} to $group.")
  if (change.kind == "edit" && change.removed.isNotEmpty()) summary.say("summary.remove", "Remove ${names(change.removed)} from $group.")
  for (donor in change.donors) {
    if (donor.absorbed) {
      summary.say("summary.absorb.${donor.groupId}", "${donor.name} will be merged into $group, so ${donor.name} stops existing.")
    } else if (donor.dissolves) {
      summary.say(
        "summary.donor-dissolve.${donor.groupId}",
        "Moving ${names(donor.losing)} dissolves ${donor.name}, because a consent group needs at least two sites. ${names(donor.remaining)} will send on its own.",
        warning = true,
      )
    }
  }

  // Signup forms
  if (!dissolving) {
    val found = preview.at("disclosures").items.orEmpty().firstOrNull { entry ->
      val after = entry.at("after").text
      if (after.isNullOrEmpty()) return@firstOrNull false
      if (entry.at("groupId").text == change.groupId) return@firstOrNull true
      val hosts = entry.at("hostIds").items ?: return@firstOrNull false
      hosts.size == change.hostIds.size && hosts.all { it.text in change.hostIds }
    }?.at("after").text
    val disclosure = found ?: draftDisclosure(group, change.hostIds)
    if (disclosure != null && (joins || change.renamed || change.removed.isNotEmpty())) {
      forms.say(
        "forms.disclosure",
        if (change.kind == "create") "Signup forms on these sites will say: “$disclosure”" else "Signup forms on $group’s sites will say: “$disclosure”",
      )
    }
    if (change.renamed) {
      forms.say(
        "forms.rename",
        "Signup forms and preference pages will show $group from now on. People who already signed up saw ${change.previousName}; their records keep it.",
      )
    }
    val surfaces = preview.at("capturesDisclosing").items.orEmpty().mapNotNull { it.text }.map { CAPTURE_SURFACE_NAMES[it] ?: it }.filter { it.isNotEmpty() }
    if (joins && surfaces.isNotEmpty()) {
      forms.say(
        "forms.surfaces",
        "Only ${joinNames(surfaces)} show this name for now. Anywhere else someone signs up, their consent is recorded for the one site they used.",
      )
    }
  }
  if (leaving.isNotEmpty()) {
    forms.say(
      "forms.leave",
      if (dissolving || leaving.size > 1) "${names(leaving)} will each send on their own again; their signup forms will stop naming $group."
      else "${names(leaving)} will send on its own again; its signup forms will stop naming $group.",
    )
  }

  // Who may be emailed
  if (change.kind == "create") {
    consent.say(
      "consent.forward",
      "People who signed up before now agreed to hear from one site. They are not shared; only people who sign up after this change, on a form that shows this name, are.",
    )
  } else if (joins) {
    consent.say(
      "consent.forward",
      "People who signed up before now keep what they agreed to: nobody who signed up on ${names(joining)} is shared with $group’s other sites, or the other way around. Only people who sign up after this change, on a form that shows this name, are.",
    )
  }
  for (donor in change.donors) {
    if (donor.absorbed) continue
    consent.say(
      "consent.kept.${donor.groupId}",
      "${names(donor.losing)} can still email the people who signed up to ${donor.name} while ${if (donor.losing.size == 1) "it was" else "they were"} part of it.",
    )
  }
  if (leaving.isNotEmpty()) {
    val who = lineCount(preview, "crm.grants")?.let { "the ${people(it)}" } ?: "the people"
    consent.say(
      "consent.kept",
      if (dissolving || leaving.size > 1) "Each site can still email $who who signed up to $group while it was part of it."
      else "${names(leaving)} can still email $who who signed up to $group while it was part of it.",
    )
  }

  // Refusals
  if (joins) {
    val inherited = sumOf(preview.at("inherited").items) { it.at("refusals").number }
    val onRecord = if (preview != null) " (${countText(inherited)} ${if (inherited == 1) "opt-out" else "opt-outs"} on record)" else ""
    optOuts.say(
      "opt-outs.inherit",
      "Anyone who unsubscribed from, opted out on, or declined email from any of these sites will stop getting marketing email from all of them$onRecord.",
    )
    if (awaitsConfirmation) optOuts.say("opt-outs.confirmation", "A confirmation one site is waiting for will hold the other sites’ email on that topic.")
  }
  val separations = mutableListOf<Pair<String, String>>()
  if (dissolving) {
    separations += "opt-outs.dissolve" to "Everyone who opted out on any of $group’s sites stays opted out on every one of them"
  } else if (change.removed.size == 1) {
    val site = siteName(change.removed[0])
    separations += "opt-outs.leave" to "Everyone who opted out on any of $group’s sites stays opted out on $site, and everyone who opted out on $site stays opted out on $group’s other sites"
  } else if (change.removed.size > 1) {
    separations += "opt-outs.leave" to "Everyone who opted out on any of $group’s sites stays opted out on each site that leaves, and everyone who opted out on a site that leaves stays opted out on the rest"
  }
  for (donor in change.donors) {
    if (donor.absorbed) continue
    separations += "opt-outs.donor.${donor.groupId}" to
      "Everyone who opted out on any of ${donor.name}’s sites stays opted out on ${names(donor.losing)}, and everyone who opted out on ${names(donor.losing)} stays opted out on ${names(donor.remaining)}"
  }
  val carries = preview.at("carries").items
  val copied = sumOf(carries) { (it.at("siteSuppressions").number ?: 0.0) + (it.at("topicOptOuts").number ?: 0.0) + (it.at("retainedRefusals").number ?: 0.0) } +
    (lineCount(preview, "crm.refusals") ?: 0)
  val paces = sumOf(carries) { it.at("paces").number }
  val copiedNote = if (preview == null) "" else
    "${countText(copied)} ${if (copied == 1) "opt-out" else "opt-outs"} copied" +
      (if (paces > 0) ", and ${countText(paces)} email frequency ${if (paces == 1) "choice" else "choices"} kept" else "")
  if (separations.size == 1) {
    optOuts.say(separations[0].first, "${separations[0].second}${if (copiedNote.isEmpty()) "" else " ($copiedNote)"}.")
  } else if (separations.size > 1) {
    for ((id, text) in separations) optOuts.say(id, "$text.")
    if (copiedNote.isNotEmpty()) optOuts.say("opt-outs.total", "In all: $copiedNote.")
  }
  val holds = sumOf(preview.at("pendingHolds").items) { it.at("count").number }
  if (holds > 0 && (leaving.isNotEmpty() || change.donors.isNotEmpty())) {
    optOuts.say(
      "opt-outs.pending",
      if (leaving.size == 1 && !dissolving && change.donors.isEmpty()) "${people(holds)} waiting to confirm on ${names(leaving)} will no longer hold $group’s email, and vice versa."
      else "${people(holds)} waiting to confirm on one of these sites will no longer hold the email of the sites it separates from.",
    )
  }

  // CRM records
  if (crm && joins) {
    val combined = lineCount(preview, "crm.combine")
    val keeper = if (change.kind == "create") "the record from the site that met the person first" else "$group’s record"
    records.say(
      "records.combine",
      "The CRM records these sites keep about the same person will be combined into one record, visible to everyone who works on any of these sites. Where two records disagree about one value, such as the owner or stage, $keeper is kept." +
        (combined?.let { " This combines records for ${people(it)}." } ?: ""),
    )
  }
  if (crm && leaving.isNotEmpty()) {
    val met = lineCount(preview, "crm.copy")?.let { "the ${people(it)}" } ?: "the people"
    records.say(
      "records.copy",
      if (dissolving || leaving.size > 1) "Each site keeps a copy of the CRM record for $met it met itself."
      else "${names(leaving)} keeps a copy of the CRM record for $met it met itself. $group keeps its records, including order totals for people who also bought elsewhere.",
    )
    val seen = lineCount(preview, "crm.visibility")
    if (seen != null && seen > 0) {
      records.say(
        "records.visibility",
        if (dissolving || leaving.size > 1) "Each site will still see the ${people(seen)} it met only through $group’s other sites, without their CRM details."
        else "${names(leaving)} will still see ${people(seen)} it met only through $group’s other sites, without their CRM details.",
      )
    }
  }
  if (crm && dissolving) {
    val figures = lineCount(preview, "crm.figures")
    if (figures == null || figures > 0) {
      records.say(
        "records.figures",
        figures?.let { "Order totals for ${people(it)} who bought on more than one of these sites can’t be split and will be removed." }
          ?: "Order totals for people who bought on more than one of these sites can’t be split and will be removed.",
        warning = true,
      )
    }
  }
  if (joins) {
    val partial = preview.at("partialAccessMembers").number?.toInt() ?: 0
    if (partial > 0) {
      records.say(
        "records.partial-access",
        "${countText(partial)} team ${if (partial == 1) "member" else "members"} can open only some of these sites. They’ll keep seeing only those sites’ records.",
      )
    }
    val forward = preview.at("forwardPolicyWarning") as? JsonObject
    if (forward != null) {
      val hostIds = forward["hostIds"].items?.mapNotNull { it.text } ?: joining
      val before = forward["enforceFromMs"].number?.let { " before ${longDate(it)}" } ?: ""
      records.say(
        "records.forward",
        "${names(hostIds.ifEmpty { change.hostIds })} will be able to email people these sites captured$before without a recorded opt-in.",
        warning = true,
      )
    }
  }

  // Anything else the plugins reported, as they wrote it
  for (line in participantLines(preview)) {
    val id = line.at("id").text ?: continue
    val text = line.at("text").text
    if (id in FOLDED_LINE_IDS || text.isNullOrEmpty()) continue
    other.say("line.$id", text, warning = line.at("severity").text == "warning")
  }
  if (preview.at("participants").items.orEmpty().any { it.at("lines") is JsonNull }) {
    other.say("line.unanswered", "Part of this change couldn’t be counted ahead of time. It still runs, and nobody who opted out starts getting email.")
  }
  val discarded = preview.at("discarded").items.orEmpty().mapNotNull { it.text }.filter { it.isNotEmpty() }
  if (discarded.isNotEmpty()) {
    val one = discarded.size == 1
    other.say(
      "discarded",
      "${if (one) "One saved consent group" else "${countText(discarded.size)} saved consent groups"} can’t be used — no name, too few or too many sites, or a site another group also claims — so nothing honors ${if (one) "it" else "them"} today. This change removes ${if (one) "it" else "them"}: ${joinNames(discarded)}.",
    )
  }

  // How long
  val timing = mutableListOf<ConsentGroupReviewItem>()
  preview.at("estimate").text?.let { CONSENT_GROUP_ESTIMATE_TEXT[it] }?.let { timing.say("timing.estimate", it) }
  timing.say("timing.leave", "You can leave this page; it finishes on its own.")

  return ConsentGroupReview(
    reviewTitle(change), confirmLabel(change),
    listOf(
      ConsentGroupReviewSection("summary", null, summary),
      ConsentGroupReviewSection("forms", "Signup forms", forms),
      ConsentGroupReviewSection("consent", "Who can be emailed", consent),
      ConsentGroupReviewSection("opt-outs", "Opt-outs", optOuts),
      ConsentGroupReviewSection("records", "CRM records and access", records),
      ConsentGroupReviewSection("other", "Also", other),
      ConsentGroupReviewSection("timing", null, timing),
    ).filter { it.items.isNotEmpty() },
  )
}

// The change in flight

/** The console's `CONSENT_GROUP_PHASE_TEXT`. */
val CONSENT_GROUP_PHASE_TEXT = mapOf(
  "carry" to (
    "Copying opt-outs — nothing has changed yet" to
      "Opt-outs are being copied onto every site that will stop sharing them, so nobody who opted out can be emailed after the change. Until this finishes, your consent groups work exactly as they did."
    ),
  "rehome" to (
    "In effect — combining CRM records" to
      "Every send already follows your new consent groups. The CRM records these sites keep are being combined or copied, so some may show under their old group for a little while."
    ),
  "sweep" to ("Finishing up" to "A last pass for anything written while the change ran. You can make another change once this finishes."),
)

const val CONSENT_GROUP_CONTINUE_GAP_MS = 3_000L
const val CONSENT_GROUP_SWEEP_DELAY_MS = 6 * 60_000L

/** The console's `readConsentGroupChangeJob`. */
data class ConsentGroupJobView(
  val phase: String?, val leaseUntilMs: Long?, val stalled: Boolean, val lastError: String?, val failures: Int, val finished: Boolean,
) {
  companion object {
    fun of(data: Map<String, Any?>?): ConsentGroupJobView {
      val job = data.orEmpty()
      val phase = job["phase"] as? String
      val lastError = job["lastError"]
      return ConsentGroupJobView(
        phase = phase,
        leaseUntilMs = ((job["lease"] as? Map<*, *>)?.get("untilMs") as? Number)?.toLong(),
        stalled = job["stalled"] == true,
        lastError = lastError as? String ?: (lastError as? Map<*, *>)?.get("message") as? String,
        failures = (job["failures"] as? Number)?.toInt() ?: 0,
        finished = job["done"] == true || job["finishedAtMs"] is Number || job["canceledAtMs"] is Number || phase == "done" || phase == "canceled",
      )
    }
  }
}

/** When the next `continue` may go: a gap after the last call, past another runner's lease, and not before the sweep. */
fun nextConsentGroupContinue(nowMs: Long, lastCallMs: Long, leaseUntilMs: Long?, phase: String, declaredAtMs: Long?): Long {
  var at = maxOf(nowMs, lastCallMs + CONSENT_GROUP_CONTINUE_GAP_MS)
  if (leaseUntilMs != null && leaseUntilMs > nowMs) at = maxOf(at, leaseUntilMs + 1_000)
  if (phase == "sweep" && declaredAtMs != null && declaredAtMs > 0) at = maxOf(at, declaredAtMs + CONSENT_GROUP_SWEEP_DELAY_MS)
  return at
}

