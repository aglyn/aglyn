package com.aglyn.plugins.email

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.longOrNull
import java.io.File
import kotlin.math.abs
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** The emails detail pages (AGL-4305): a template's report replayed from the console, and the rest of their models. */
class EmailDetailModelsTest {
  private val functions = Json.parseToJsonElement(
    File("../../../../native/contracts/function-cases.generated.json").readText(),
  ).jsonObject.getValue("functions").jsonObject

  private fun plain(element: JsonElement?): Any? = when (element) {
    null, JsonNull -> null
    is JsonObject -> element.mapValues { plain(it.value) }
    is JsonArray -> element.map(::plain)
    is JsonPrimitive -> if (element.isString) element.content else element.booleanOrNull ?: element.longOrNull ?: element.doubleOrNull
  }

  @Suppress("UNCHECKED_CAST")
  @Test
  fun templateReportCases() = functions.getValue("templateReport").jsonObject.getValue("cases").jsonArray.forEachIndexed { index, item ->
    val args = item.jsonObject.getValue("args").jsonArray
    val campaigns = (plain(args[0]) as List<Map<String, Any?>>).map {
      TemplateMessage(
        id = it["campaignId"] as String, subject = it["subject"] as String, status = it["status"] as String, audience = it["audience"] as String,
        listId = it["listId"] as String?, listName = it["listName"] as String?, stats = it["stats"] as Map<String, Any?>?,
        sentAtMs = (it["sentAtMs"] as Number?)?.toLong(), sortAtMs = null, campaignId = null,
      )
    }
    val got = templateReport(campaigns, truncated = args.size > 1 && (args[1] as? JsonPrimitive)?.booleanOrNull == true)
    val want = item.jsonObject.getValue("result").jsonObject
    fun long(key: String) = (want[key] as? JsonPrimitive)?.longOrNull
    val label = "case $index"
    assertEquals(long("sentCampaigns"), got.sentEmails.toLong(), label)
    assertEquals(long("totalCampaigns"), got.totalEmails.toLong(), label)
    assertEquals(long("recipients"), got.recipients, label)
    assertEquals(long("sent"), got.sent, label)
    assertEquals(long("delivered"), got.delivered, label)
    assertEquals(long("uniqueOpens"), got.uniqueOpens, label)
    assertEquals(long("uniqueClicks"), got.uniqueClicks, label)
    assertEquals(long("opens"), got.opens, label)
    assertEquals(long("bounced"), got.bounced, label)
    assertEquals(long("complained"), got.complained, label)
    assertEquals(long("unsubscribes"), got.unsubscribes, label)
    val caveats = want["caveats"]?.jsonArray.orEmpty().map { it.jsonObject }
    assertEquals(caveats.map { (it["id"] as JsonPrimitive).content }, got.caveats.map { it.id }, label)
    assertEquals(caveats.map { (it["message"] as JsonPrimitive).content }, got.caveats.map { it.message }, label)
    for ((key, rate) in want["rates"]?.jsonObject.orEmpty()) {
      val gotRate = got.rates[key]
      if (rate is JsonNull) {
        assertNull(gotRate, "$label $key")
      } else {
        val value = (rate.jsonObject["value"] as JsonPrimitive).doubleOrNull!!
        assertTrue(gotRate != null && abs(gotRate.value - value) < 1e-9, "$label $key")
        assertEquals((rate.jsonObject["denominatorLabel"] as JsonPrimitive).content, gotRate.denominatorLabel, "$label $key")
      }
    }
    val audiences = want["audiences"]?.jsonArray.orEmpty().map { it.jsonObject }
    assertEquals(audiences.map { (it["id"] as JsonPrimitive).content }, got.audiences.map { it.id }, label)
    assertEquals(audiences.map { (it["label"] as JsonPrimitive).content }, got.audiences.map { it.label }, label)
    assertEquals(audiences.map { (it["campaigns"] as JsonPrimitive).longOrNull }, got.audiences.map { it.emails.toLong() }, label)
    assertEquals(audiences.map { (it["addressed"] as JsonPrimitive).longOrNull }, got.audiences.map { it.addressed }, label)
  }

  @Test
  fun aSendTimeIsWhenItWentOutAndAHeldSendHasNone() {
    assertEquals(2000L, emailSendTimeMs(mapOf("sentAt" to 2000L, "sendAtMs" to 1000L)))
    assertEquals(1000L, emailSendTimeMs(mapOf("sendAtMs" to 1000L)))
    assertNull(emailSendTimeMs(mapOf("status" to "scheduled", "sendAtMs" to 1000L, "staffReview" to mapOf("state" to "held"))))
  }

  @Test
  fun provenanceSaysWhereAnInstalledTemplateCameFrom() {
    assertNull(templateProvenanceNote(mapOf("displayName" to "Mine")))
    val offered = templateProvenanceNote(mapOf("installedFrom" to mapOf("listingId" to "l1", "version" to "2", "standing" to "listed")))
    assertEquals(false, offered?.second)
    assertTrue(offered!!.first.startsWith("Installed from a marketplace listing version 2. Its content is versioned"))
    assertEquals(true, templateProvenanceNote(mapOf("installedFrom" to mapOf("listingId" to "l1", "standing" to "revoked")))?.second)
    assertTrue(templateProvenanceNote(mapOf("source" to mapOf("listingId" to "l1")))!!.first.contains("has not been checked here"))
  }

  @Test
  fun aSendingDomainSaysWhatItsStateMeans() {
    assertEquals("Verified", describeSendingDomain("verified", null, null, null).label)
    assertTrue(describeSendingDomain("failed", null, null, listOf("TXT:x")).text.contains("TXT:x"))
    assertEquals("Waiting for room", describeSendingDomain("requested", true, "at-capacity", null).label)
    assertEquals("Waiting on a signing key", describeSendingDomain("requested", true, null, null).label)
    assertEquals("Key request failed", describeSendingDomain("requested", true, "boom", null).label)
    assertTrue(sendingDomainRemovalText("a.com", "b.com", null).startsWith("The claim and the signing key are dropped"))
    assertTrue(sendingDomainRemovalText("a.com", "a.com", "a.com").contains("back to the shared address"))
    val record = SendingDomainRecord.of(
      Json.parseToJsonElement("""{"domain":"a.com","status":"records-issued","records":[{"type":"TXT","name":"a.com","value":"v=spf1","purpose":"spf"}]}"""),
    )
    assertEquals("Authorization", record?.records?.first()?.purposeLabel)
    assertEquals("Publish the records", record?.state?.label)
  }

  @Test
  fun consentGroupsAreTheOnesASendHonors() {
    val org = mapOf(
      "hosts" to mapOf("h1" to true, "h2" to true, "h3" to true, "h4" to true),
      "consentGroups" to mapOf(
        "brand" to mapOf("name" to "Brand", "hostIds" to listOf("h2", "h1")),
        "solo" to mapOf("name" to "Solo", "hostIds" to listOf("h3")),
        "h4" to mapOf("name" to "A site's id", "hostIds" to listOf("h3", "h4")),
      ),
    )
    assertEquals(listOf(ConsentGroupRow("brand", "Brand", listOf("h1", "h2"))), consentGroups(org))
    assertEquals(2, unusableConsentGroupCount(org))
    assertEquals("You'll receive marketing email from Brand, which covers 2 sites.", consentGroupDisclosure("Brand", 2))
    assertNull(consentGroupChange(org))
  }

  @Test
  fun emailSectionsIncludeConsentGroups() {
    assertEquals("email.consent-groups", EmailSection.CONSENT_GROUPS.screen)
  }
}
