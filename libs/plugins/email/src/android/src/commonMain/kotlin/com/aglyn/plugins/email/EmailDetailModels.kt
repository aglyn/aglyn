// Copyright 2026 Aglyn LLC
// SPDX-License-Identifier: Apache-2.0

package com.aglyn.plugins.email

import com.aglyn.core.FirestoreDoc
import com.aglyn.core.SendRate
import com.aglyn.core.sendRate
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull

/*
 * THE MODELS BEHIND THE EMAILS DETAIL PAGES (AGL-4305), ported from the
 * console and replayed by EmailDetailModelsTest (the Swift plugin's
 * `EmailDetailModels.swift` holds the same): a template's report over the
 * emails sent from it (`template-report.ts`), its provenance note
 * (`template-provenance.ts`), what a sending domain's state means
 * (`sending-domain-status.ts`), and the workspace's consent groups as the org
 * document declares them (`consent-groups.ts`).
 */

/*---------- A template's report ----------*/

/** One email sent from a template, as the console's report card reads it. */
data class TemplateMessage(
  val id: String,
  val subject: String,
  val status: String,
  val audience: String,
  val listId: String?,
  val listName: String?,
  val stats: Map<String, Any?>?,
  /** When it went out; null for one that has not (a draft, a scheduled or a canceled send). */
  val sentAtMs: Long?,
  /** The time the list orders by. */
  val sortAtMs: Long?,
  val campaignId: String?,
)

/** The console's `emailSendTimeMs`: when a send went out (`sentAt`), else when it is set to (`sendAtMs`); none while held for review. */
fun emailSendTimeMs(data: Map<String, Any?>): Long? {
  if ((data["staffReview"] as? Map<*, *>)?.get("state") == "held" && data["status"] == "scheduled") return null
  return millisOf(data["sentAt"])?.takeIf { it > 0 } ?: millisOf(data["sendAtMs"])?.takeIf { it > 0 }
}

@Suppress("UNCHECKED_CAST")
fun templateMessageOf(doc: FirestoreDoc): TemplateMessage {
  val status = doc.string("status") ?: "sent"
  val time = emailSendTimeMs(doc.data)
  return TemplateMessage(
    id = doc.id,
    subject = doc.string("subject")?.takeIf { it.isNotEmpty() } ?: "Untitled email",
    status = status,
    audience = doc.string("audience").orEmpty(),
    listId = doc.string("listId"),
    listName = doc.string("listName"),
    stats = doc.data["stats"] as? Map<String, Any?>,
    sentAtMs = if (status == "sent") time else null,
    sortAtMs = time,
    campaignId = doc.string("emailCampaignId"),
  )
}

/** Who an email went to, in the console's words (`emailAudienceLabel`): a list by the name the send recorded. */
fun emailAudienceLabel(audience: String, listId: String?, listName: String?): String = when (audience) {
  "leads" -> "All leads"
  "members" -> "All site members"
  "segment" -> "A contact segment"
  "manual" -> "Addresses typed into the composer"
  "list" -> listName?.takeIf { it.isNotEmpty() } ?: if (!listId.isNullOrEmpty()) "A list this send did not name" else "A list this send did not record"
  else -> audience
}

data class TemplateAudience(val id: String, val label: String, val emails: Int, val addressed: Long, val unnamed: Boolean)

data class TemplateReport(
  val sentEmails: Int,
  val totalEmails: Int,
  val recipients: Long,
  val sent: Long,
  val delivered: Long?,
  val opens: Long,
  val clicks: Long,
  val uniqueOpens: Long?,
  val uniqueClicks: Long?,
  val bounced: Long,
  val complained: Long,
  val unsubscribes: Long,
  val rates: Map<String, SendRate?>,
  val audiences: List<TemplateAudience>,
  val caveats: List<Caveat>,
)

/**
 * The console's `templateReport`: every email sent from one template, summed, with each rate taken only over the
 * emails that recorded what it divides by.
 */
fun templateReport(messages: List<TemplateMessage>, truncated: Boolean): TemplateReport {
  fun stat(m: TemplateMessage, key: String): Long = (m.stats?.get(key) as? Number)?.toLong() ?: 0L
  fun has(m: TemplateMessage, key: String): Boolean = m.stats?.containsKey(key) == true
  fun total(list: List<TemplateMessage>, key: String): Long = list.sumOf { stat(it, key) }
  fun across(quantity: String, covered: Int, all: Int) =
    if (covered == all) "$quantity across $covered ${if (covered == 1) "campaign" else "campaigns"}" else "$quantity across $covered of $all campaigns"
  fun rate(top: Long?, bottom: Long?, label: String): SendRate? = if (top == null || bottom == null) null else sendRate(top, bottom, label)

  val sentMessages = messages.filter { it.sentAtMs != null }
  val all = sentMessages.size
  val withDelivery = sentMessages.filter { has(it, "delivered") }
  val withUniqueOpens = withDelivery.filter { has(it, "uniqueOpens") }
  val withClickTracking = withDelivery.filter { it.stats?.get("clickTracked") == true && has(it, "uniqueClicks") }
  val withOpenersAndClicks = withClickTracking.filter { has(it, "uniqueOpens") }

  val sent = total(sentMessages, "sent")
  val delivered = if (withDelivery.isEmpty()) null else total(withDelivery, "delivered")
  val uniqueOpens = if (withUniqueOpens.isEmpty()) null else total(withUniqueOpens, "uniqueOpens")
  val uniqueClicks = if (withClickTracking.isEmpty()) null else total(withClickTracking, "uniqueClicks")
  val bounced = total(sentMessages, "bounced")
  val rates = mapOf(
    "delivery" to delivered?.let { rate(it, total(withDelivery, "sent"), across("sent", withDelivery.size, all)) },
    "open" to rate(uniqueOpens, if (withUniqueOpens.isEmpty()) null else total(withUniqueOpens, "delivered"), across("delivered", withUniqueOpens.size, all)),
    "click" to rate(uniqueClicks, if (withClickTracking.isEmpty()) null else total(withClickTracking, "delivered"), across("delivered", withClickTracking.size, all)),
    "clickToOpen" to rate(
      if (withOpenersAndClicks.isEmpty()) null else total(withOpenersAndClicks, "uniqueClicks"),
      if (withOpenersAndClicks.isEmpty()) null else total(withOpenersAndClicks, "uniqueOpens"),
      across("unique openers", withOpenersAndClicks.size, all),
    ),
    "bounce" to rate(bounced, sent, across("sent", all, all)),
    "complaint" to rate(if (withDelivery.isEmpty()) null else total(withDelivery, "complained"), delivered, across("delivered", withDelivery.size, all)),
    "unsubscribe" to rate(if (withDelivery.isEmpty()) null else total(withDelivery, "unsubscribes"), delivered, across("delivered", withDelivery.size, all)),
  )

  val caveats = buildList {
    if (all == 0) {
      add(
        Caveat(
          "no-campaigns",
          if (messages.isEmpty()) "This design has never been sent, so there is nothing to measure."
          else "No campaign using this design has been sent yet, so there is nothing to measure. The campaigns below are scheduled or were canceled before they went out.",
        ),
      )
    } else if (withDelivery.size < all) {
      add(
        Caveat(
          "delivery-partial",
          "${all - withDelivery.size} of $all campaigns using this design recorded no delivery events, so they are left out of every rate taken over delivered — open, click, complaint and unsubscribe. Their counts are still included above.",
        ),
      )
    }
    if (all > 0 && withClickTracking.size < withDelivery.size) {
      add(
        Caveat(
          "click-tracking-partial",
          "${withDelivery.size - withClickTracking.size} of these campaigns did not record carrying an HTML part. Click tracking rewrites links in the HTML, so those sends report zero clicks whatever recipients did, and they are left out of the click rates rather than counted as sends nobody clicked.",
        ),
      )
    }
    if (truncated) {
      add(Caveat("campaigns-truncated", "This design has been used by more campaigns than one read returns, so every total here is a floor — the real figures are at least this large."))
    }
    if (sentMessages.any { it.stats?.get("audienceSizeTruncated") == true }) {
      add(Caveat("audience-truncated", "At least one of these sends stopped audience resolution at its read ceiling, so the audience figures it contributed are floors."))
    }
  }

  val rows = LinkedHashMap<String, TemplateAudience>()
  for (m in sentMessages) {
    val isList = m.audience == "list"
    if (isList && m.listId == null) continue
    val id = if (isList) "list:${m.listId}" else m.audience
    val addressed = stat(m, "recipients")
    val existing = rows[id]
    if (existing != null) {
      val name = m.listName?.takeIf { it.isNotEmpty() }
      rows[id] = existing.copy(
        emails = existing.emails + 1,
        addressed = existing.addressed + addressed,
        label = if (existing.unnamed && name != null) name else existing.label,
        unnamed = existing.unnamed && name == null,
      )
      continue
    }
    rows[id] = TemplateAudience(id, emailAudienceLabel(m.audience, m.listId, m.listName), 1, addressed, isList && m.listName.isNullOrEmpty())
  }

  return TemplateReport(
    sentEmails = all,
    totalEmails = messages.size,
    recipients = total(sentMessages, "recipients"),
    sent = sent,
    delivered = delivered,
    opens = total(sentMessages, "opens"),
    clicks = total(sentMessages, "clicks"),
    uniqueOpens = uniqueOpens,
    uniqueClicks = uniqueClicks,
    bounced = bounced,
    complained = total(sentMessages, "complained"),
    unsubscribes = total(sentMessages, "unsubscribes"),
    rates = rates,
    audiences = rows.values.sortedWith(compareByDescending<TemplateAudience> { it.addressed }.thenBy { it.label }),
    caveats = caveats,
  )
}

/*---------- A template's provenance ----------*/

/**
 * The console's `templateProvenance`: where an installed template came from, and whether its publisher still offers it,
 * read off the document itself. Null for a template this workspace made; the second value says to warn.
 */
fun templateProvenanceNote(data: Map<String, Any?>): Pair<String, Boolean>? {
  fun stamp(key: String) = data[key] as? Map<*, *>
  val installed = stamp("installedFrom")
  val listing = (installed?.get("listingId") as? String) ?: (stamp("marketplace")?.get("listingId") as? String) ?: (stamp("source")?.get("listingId") as? String)
  if (listing.isNullOrEmpty()) return null
  val rawVersion = installed?.get("version") ?: stamp("marketplace")?.get("version") ?: stamp("source")?.get("version")
  val versionText = when (rawVersion) {
    is String -> rawVersion.ifEmpty { null }
    is Long, is Int -> rawVersion.toString()
    is Double -> if (rawVersion % 1.0 == 0.0) rawVersion.toLong().toString() else rawVersion.toString()
    else -> null
  }
  val version = versionText?.let { " version $it" }.orEmpty()
  return when (installed?.get("standing") as? String ?: "") {
    "withdrawn", "rejected", "killed", "revoked" ->
      "Installed from a marketplace listing$version, which its publisher no longer offers. It still sends exactly as it is here, but it will not receive updates and cannot be reinstalled." to true
    "offered", "listed", "verified" ->
      "Installed from a marketplace listing$version. Its content is versioned by its publisher, so an update can change what this template looks like." to false
    else ->
      "Installed from a marketplace listing$version. Whether its publisher still offers it has not been checked here — this page reads the template, not the listing." to false
  }
}

/*---------- A sending domain's state ----------*/

/** A domain state's tone, by name, so the model stays free of the UI module. */
enum class DomainTone { NEUTRAL, INFO, SUCCESS, WARNING, ERROR }

data class SendingDomainState(val label: String, val tone: DomainTone, val text: String, val sending: Boolean)

/** The issue error stored while the mail provider is at its limit on sending domains (`SENDING_DOMAIN_AT_CAPACITY`). */
const val SENDING_DOMAIN_AT_CAPACITY = "at-capacity"

/** The console's `describeSendingDomain`: what a domain's state means for the person publishing its records. */
fun describeSendingDomain(status: String, pendingProvider: Boolean?, issueError: String?, missing: List<String>?): SendingDomainState = when (status) {
  "verified" -> SendingDomainState(
    "Verified", DomainTone.SUCCESS,
    "Every required record is published and we can see it. Mail from this site can leave on this domain, signed as you.", true,
  )
  "records-issued" -> SendingDomainState(
    "Publish the records", DomainTone.INFO,
    "The records below are yours to add at whoever hosts your DNS. They usually take a few minutes to spread, sometimes longer — add them, then press Check DNS. Nothing sends on this domain until they are live.",
    false,
  )
  "failed" -> SendingDomainState(
    "Records not found", DomainTone.WARNING,
    if (missing.isNullOrEmpty()) "We looked, and the required records are not published yet. Add them exactly as shown below and check again."
    else "We looked, and these records are not published yet: ${missing.joinToString(", ")}. Add them exactly as shown below and check again.",
    false,
  )
  else -> when {
    issueError == SENDING_DOMAIN_AT_CAPACITY -> SendingDomainState(
      "Waiting for room", DomainTone.INFO,
      "This domain has been asked for and is waiting. We are at our mail provider’s limit on sending domains, so it has not been created yet — nothing here is broken and nothing at your DNS host is involved. This site keeps sending its receipts and account email on the shared address meanwhile; campaigns wait with the domain. Request records will keep answering the same way until we have room, and a domain you own instead of this one is never held this way.",
      false,
    )
    pendingProvider != false && issueError.isNullOrEmpty() -> SendingDomainState(
      "Waiting on a signing key", DomainTone.INFO,
      "This domain is claimed, but no signing key has been issued for it yet, so there is nothing to publish. This one is on us, not on your DNS — nothing you can change at your registrar will move it. Press Request records to try again.",
      false,
    )
    else -> SendingDomainState(
      "Key request failed", DomainTone.ERROR,
      "The mail provider did not issue a signing key for this domain (${issueError.orEmpty()}). The claim is kept, so retrying costs nothing and creates no second domain — press Request records. If it keeps failing, this is ours to fix, not your DNS.",
      false,
    )
  }
}

/** The console's `INCONCLUSIVE_CHECK`: a DNS check that could not run (the route's 503), beside the state, never instead. */
const val INCONCLUSIVE_CHECK_TEXT =
  "DNS unreachable. We could not reach DNS to run that check, so nothing has changed — not the records, and not this domain’s state. This is our lookup failing, not a problem with your zone. Try again in a few minutes."

/** The console's `describeSendingDomainRemoval`: what removing a domain does to the site reading it. */
fun sendingDomainRemovalText(domain: String, selected: String?, platformDomain: String?): String {
  val inUse = domain.isNotEmpty() && selected == domain
  val ours = domain.isNotEmpty() && platformDomain == domain
  return when {
    !inUse ->
      "The claim and the signing key are dropped. The DNS records stay in your zone — nothing is changed at your registrar — and you can add the domain again later, which issues a new key."
    ours ->
      "This site is currently sending as $domain. Removing it moves all of this site’s email back to the shared address, whose delivery reputation is pooled with the other sites on it — so campaigns there are held to tighter complaint and bounce limits. Nothing in your own DNS is involved — we published these records and we remove them."
    else ->
      "This site is currently sending as $domain. Removing the domain does not move it onto another address — not the one this site is issued, and not the shared address. It stops this site sending at all, receipts included, until you choose another identity. The DNS records stay in your zone; nothing is changed at your registrar."
  }
}

private fun JsonElement?.jObj(): JsonObject? = this as? JsonObject
private fun JsonObject?.jStr(key: String): String? = (this?.get(key) as? JsonPrimitive)?.takeIf { it.isString }?.contentOrNull
private fun JsonObject?.jBool(key: String): Boolean? = (this?.get(key) as? JsonPrimitive)?.booleanOrNull

/** One DNS record a sending domain asks to be published. */
data class SendingDnsRecord(val type: String, val name: String, val value: String, val priority: Int?, val purpose: String, val required: Boolean, val note: String) {
  val id: String get() = "$type:$name"

  /** What the record is for, in the console's words. */
  val purposeLabel: String get() = when (purpose) {
    "spf" -> "Authorization"
    "dkim" -> "Signing key"
    "return-path" -> "Bounce routing"
    else -> "DMARC policy"
  }

  /** The line the console prints: type, name, and where it points. */
  val line: String get() {
    val target = priority?.let { "$it $value" } ?: value
    return "$type  $name  →  ${target.ifEmpty { "(not issued yet)" }}"
  }

  companion object {
    fun of(value: JsonElement?): SendingDnsRecord? {
      val o = value.jObj() ?: return null
      val type = o.jStr("type") ?: return null
      val name = o.jStr("name") ?: return null
      return SendingDnsRecord(
        type, name, o.jStr("value").orEmpty(),
        (o["priority"] as? JsonPrimitive)?.doubleOrNull?.toInt()?.takeIf { it > 0 },
        o.jStr("purpose").orEmpty(), o.jBool("required") != false, o.jStr("note").orEmpty(),
      )
    }
  }
}

/** One sending domain as `GET /api/email/sending-domains` answers it. */
data class SendingDomainRecord(
  val domain: String,
  val status: String,
  val pendingProvider: Boolean?,
  val issueError: String?,
  val missing: List<String>,
  val records: List<SendingDnsRecord>,
  val dmarcPolicy: String?,
  val dmarcConsequence: String?,
  val dmarcSuggestion: SendingDnsRecord?,
) {
  val state: SendingDomainState get() = describeSendingDomain(status, pendingProvider ?: (status == "requested"), issueError, missing)

  companion object {
    fun of(value: JsonElement?): SendingDomainRecord? {
      val o = value.jObj() ?: return null
      val domain = o.jStr("domain") ?: return null
      return SendingDomainRecord(
        domain = domain,
        status = o.jStr("status") ?: "requested",
        pendingProvider = o.jBool("pendingProvider"),
        issueError = o.jStr("lastIssueError"),
        missing = (o["lastMissing"] as? JsonArray).orEmpty().mapNotNull { (it as? JsonPrimitive)?.contentOrNull },
        records = (o["records"] as? JsonArray).orEmpty().mapNotNull { SendingDnsRecord.of(it) },
        dmarcPolicy = o["dmarc"].jObj().jStr("policy"),
        dmarcConsequence = o["dmarc"].jObj().jStr("consequence"),
        dmarcSuggestion = SendingDnsRecord.of(o["dmarcSuggestion"]),
      )
    }
  }
}

/*---------- Consent groups ----------*/

/** The fewest and most sites a consent group may hold (`CONSENT_GROUP_MIN_HOSTS`, `MAX_SCOPE_HOSTS`). */
const val CONSENT_GROUP_MIN_SITES = 2
const val CONSENT_GROUP_MAX_SITES = 30

data class ConsentGroupRow(val id: String, val name: String, val hostIds: List<String>)

/**
 * The console's `readConsentGroups` and `listConsentGroups`: the org's declared groups a send honors, by name. A group
 * with no name, too few or too many sites, an id that is a site's, or a site another group also claims is left out.
 */
fun consentGroups(org: Map<String, Any?>?): List<ConsentGroupRow> {
  val raw = org?.get("consentGroups") as? Map<*, *> ?: return emptyList()
  val siteIds = mutableSetOf<String>()
  when (val hosts = org["hosts"]) {
    is List<*> -> siteIds += hosts.filterIsInstance<String>().filter { it.isNotEmpty() }
    is Map<*, *> -> siteIds += hosts.keys.filterIsInstance<String>().filter { it.isNotEmpty() }
  }
  for (value in raw.values) {
    for (id in ((value as? Map<*, *>)?.get("hostIds") as? List<*>).orEmpty()) {
      val trimmed = id.toString().trim()
      if (trimmed.isNotEmpty()) siteIds += trimmed
    }
  }
  val usable = raw.mapNotNull { (key, value) ->
    val id = key as? String ?: return@mapNotNull null
    val group = value as? Map<*, *> ?: return@mapNotNull null
    if (id.isEmpty() || id in siteIds) return@mapNotNull null
    val name = (group["name"] as? String).orEmpty().trim()
    if (name.isEmpty()) return@mapNotNull null
    val hosts = (group["hostIds"] as? List<*>).orEmpty().map { it.toString().trim() }.filter { it.isNotEmpty() }.toSortedSet().toList()
    if (hosts.size < CONSENT_GROUP_MIN_SITES || hosts.size > CONSENT_GROUP_MAX_SITES) return@mapNotNull null
    ConsentGroupRow(id, name, hosts)
  }
  val claims = usable.flatMap { it.hostIds }.groupingBy { it }.eachCount()
  return usable.filter { group -> group.hostIds.none { (claims[it] ?: 0) > 1 } }
    .sortedWith(compareBy<ConsentGroupRow> { it.name.lowercase() }.thenBy { it.id })
}

/** The console's `unusableConsentGroupCount`: groups saved on the org that no send honors. */
fun unusableConsentGroupCount(org: Map<String, Any?>?): Int {
  val raw = org?.get("consentGroups") as? Map<*, *> ?: return 0
  val usable = consentGroups(org).map { it.id }.toSet()
  return raw.keys.count { it !in usable }
}

/** The console's `consentGroupDisclosure`: what a group's signup forms say. */
fun consentGroupDisclosure(name: String, sites: Int): String? =
  if (name.isEmpty() || sites < CONSENT_GROUP_MIN_SITES) null else "You'll receive marketing email from $name, which covers $sites sites."

/** A consent-group change in flight (`consentGroupsChange` on the org): its id, its phase and the sites it moves. */
data class ConsentGroupChange(val changeId: String, val phase: String, val hostIds: List<String>, val declaredAtMs: Long? = null)

fun consentGroupChange(org: Map<String, Any?>?): ConsentGroupChange? {
  val marker = org?.get("consentGroupsChange") as? Map<*, *> ?: return null
  val id = (marker["changeId"] as? String)?.takeIf { it.isNotEmpty() } ?: return null
  return ConsentGroupChange(
    id, marker["phase"] as? String ?: "", (marker["hostIds"] as? List<*>).orEmpty().filterIsInstance<String>(),
    (marker["declaredAtMs"] as? Number)?.toLong(),
  )
}
