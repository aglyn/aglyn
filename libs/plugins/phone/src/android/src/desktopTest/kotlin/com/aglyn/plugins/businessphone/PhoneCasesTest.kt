package com.aglyn.plugins.businessphone

import com.aglyn.core.ConsoleApiError
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.put
import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** Replays the console's own answers (function-cases.generated.json) through the Business phone plugin's ports. */
class PhoneCasesTest {
  private val functions = Json.parseToJsonElement(
    File("../../../../native/contracts/function-cases.generated.json").readText(),
  ).jsonObject.getValue("functions").jsonObject

  private fun cases(name: String): List<Pair<List<JsonElement>, JsonElement>> {
    val list = functions.getValue(name).jsonObject.getValue("cases").jsonArray.map { c ->
      val o = c.jsonObject
      o.getValue("args").jsonArray.toList() to (o["result"] ?: JsonNull)
    }
    assertTrue(list.isNotEmpty(), "no cases for $name")
    return list
  }

  private fun JsonElement.string(): String? = (this as? JsonPrimitive)?.takeIf { it.isString }?.content

  private fun json(text: String): JsonElement = Json.parseToJsonElement(text)

  @Test
  fun formatPhoneForDisplayIsTheConsoles() {
    for ((args, result) in cases("formatPhoneForDisplay")) assertEquals(result.string(), formatPhoneForDisplay(args[0].string()!!), args.toString())
  }

  @Test
  fun fillPhoneTemplateIsTheConsoles() {
    for ((args, result) in cases("fillPhoneTemplate")) {
      val links = args[1] as? JsonObject
      assertEquals(result.string(), fillPhoneTemplate(args[0].string()!!, links?.get("siteLink")?.string(), links?.get("businessName")?.string()), args.toString())
    }
  }

  @Test
  fun missingComplianceFieldsIsTheConsoles() {
    for ((args, result) in cases("missingComplianceFields")) {
      assertEquals(result.jsonArray.map { it.string() }, missingComplianceFields(PhoneComplianceForm.of(args[0])), args.toString())
    }
  }

  @Test
  fun describeCallIsTheConsoles() {
    for ((args, result) in cases("describeCallForTimeline")) assertEquals(result.string(), describeCallForTimeline(PhoneCall.of(args[0])), args.toString())
  }

  @Test
  fun formatPhoneTimeReadsAsTheConsole() {
    val day = 24 * 60 * 60 * 1000.0
    val nov3 = 1_793_696_700_000.0 // 2026-11-03 09:05 UTC, a Tuesday
    assertEquals("", formatPhoneTime(0.0, nov3, "UTC"))
    assertEquals("9:05 AM", formatPhoneTime(nov3, nov3 + 60_000, "UTC"))
    assertEquals("Tue 9:05 AM", formatPhoneTime(nov3, nov3 + 2 * day, "UTC"))
    assertEquals("Nov 3", formatPhoneTime(nov3, nov3 + 30 * day, "UTC"))
  }

  @Test
  fun statusWords() {
    assertEquals("Delivered", phoneStatusWord("delivered"))
    assertEquals("Not delivered", phoneStatusWord("failed"))
    assertEquals("Not delivered", phoneStatusWord("undelivered"))
    assertEquals("Sending", phoneStatusWord("queued"))
    assertEquals("Sent", phoneStatusWord("sent"))
    assertEquals("Sent", phoneStatusWord("received"))
    assertEquals(
      mapOf(
        "draft" to "Not sent yet", "submitted" to "Sent to the carriers", "in-review" to "Carriers are reviewing it",
        "approved" to "Approved: texts deliver", "rejected" to "Not approved",
      ),
      PHONE_COMPLIANCE_STATUS_WORDS,
    )
    assertEquals("requested", phonePortStatusWord("submitted"))
    assertEquals("in progress", phonePortStatusWord("in-progress"))
  }

  @Test
  fun clock() {
    assertEquals("09:00", toClock(540))
    assertEquals("17:30", toClock(1050))
    assertEquals("00:00", toClock(1440))
    assertEquals(540, fromClock("09:00"))
    assertEquals(1050, fromClock("17:30"))
    assertEquals(0, fromClock(""))
    assertEquals(540, fromClock("9"))
    assertEquals(0, fromClock("ab:cd"))
    for (minute in 0 until 1440 step 15) assertEquals(minute, fromClock(toClock(minute)))
  }

  @Test
  fun messageLineAndCallWords() {
    assertEquals(" · Sam Delivered", PhoneMessage.of(json("""{"id":"m","direction":"outbound","status":"delivered","atMs":0,"byName":"Sam"}""")).line())
    assertEquals(" · Sending", PhoneMessage.of(json("""{"id":"m","direction":"outbound","status":"queued","atMs":0}""")).line())
    assertEquals("", PhoneMessage.of(json("""{"id":"m","direction":"inbound","status":"received","atMs":0}""")).line())
    val pending = PhoneCall.of(json("""{"id":"c","status":"voicemail","voicemail":{"durationSec":12,"transcriptStatus":"pending"}}"""))
    assertEquals("Voicemail", pending.whatHappened)
    assertEquals("Transcribing…", pending.voicemailLine)
    assertEquals("12 second message", PhoneCall.of(json("""{"id":"c","status":"voicemail","voicemail":{"durationSec":12,"transcriptStatus":"failed"}}""")).voicemailLine)
    val missed = PhoneCall.of(json("""{"id":"c","status":"missed","direction":"inbound"}"""))
    assertEquals("Missed call", missed.whatHappened)
    assertNull(missed.voicemailLine)
  }

  @Test
  fun complianceFormEditing() {
    val empty = PhoneComplianceForm.editing(null, "local")
    assertEquals("a2p10dlc", empty.kind)
    assertEquals("llc", empty.businessType)
    assertEquals(listOf("", ""), empty.sampleMessages)
    assertEquals(1000.0, empty.monthlyVolume)
    val saved = PhoneComplianceForm.editing(json("""{"kind":"a2p10dlc","legalBusinessName":"Juniper","businessType":"nonprofit"}"""), "tollFree")
    assertEquals("tollFree", saved.kind)
    assertEquals("Juniper", saved.legalBusinessName)
    assertEquals("nonprofit", saved.businessType)
    assertEquals(listOf("", ""), saved.sampleMessages)
  }

  @Test
  fun settingsRoundTrip() {
    var settings = PhoneSettings.of(
      json(
        """{"timeZone":"America/Chicago","hours":[],"ringDuringHours":"cells","forwardTo":["+18305550142"],"ringSeconds":25,
        "voicemailGreeting":"Hi","closedGreeting":"Closed","voicemailTranscription":true,"missedCallText":"",
        "templates":[{"id":"website","label":"Website","body":"{siteLink}"}],"updatedAtMs":1}""",
      ),
    )
    settings = settings.withSpan(3, PhoneOpenSpan(3, 540, 1020)).withSpan(1, PhoneOpenSpan(1, 540, 1020))
    assertEquals(listOf(1, 3), settings.hours.map { it.day })
    settings = settings.withSpan(3, null)
    assertEquals(listOf(1), settings.hours.map { it.day })
    val stored = settings.stored
    assertEquals("cells", stored["ringDuringHours"]?.string())
    assertEquals(1.0, (stored["updatedAtMs"] as JsonPrimitive).content.toDouble())
    assertEquals(540.0, ((stored["hours"] as JsonArray)[0] as JsonObject)["openMinute"].let { (it as JsonPrimitive).content.toDouble() })
    assertEquals("Website", ((stored["templates"] as JsonArray)[0] as JsonObject)["label"]?.string())
  }

  @Test
  fun statusReadsCanManageAndFirstNumber() {
    val status = PhoneStatus.of(
      json(
        """{"configured":true,"hasAccount":true,"canManage":false,"myCell":"+18305550199",
        "numbers":[{"id":"n1","e164":"+18305550100","kind":"local","hostId":"h1","label":"Front desk"}],
        "compliance":{"status":"rejected","rejectionReason":"Website does not load","form":{"legalBusinessName":"Juniper"}},
        "settings":{"timeZone":"America/Chicago"},"ports":[{"id":"p1","numbers":["+18305550142"],"status":"in-progress"}]}""",
      ),
    )
    assertFalse(status.canManage)
    assertEquals("n1", status.number?.id)
    assertEquals("rejected", status.complianceStatus)
    assertEquals("Website does not load", status.rejectionReason)
    assertEquals("(830) 555-0142: in progress", status.ports.first().line)
  }

  @Test
  fun routeErrorReasons() {
    val body = buildJsonObject { put("error", "Phone is an add-on."); put("reason", "entitlement") }
    val entitlement = phoneRouteError(ConsoleApiError("x", 403, body))
    assertEquals("entitlement", entitlement.reason)
    assertEquals("Phone is an add-on.", entitlement.message)
    assertEquals("not-found", phoneRouteError(ConsoleApiError("x", 404, body)).reason)
    val bare = phoneRouteError(ConsoleApiError("x", 500, null))
    assertEquals("unreachable", bare.reason)
    assertEquals("Phone could not be reached. Try again.", bare.message)
  }

  @Test
  fun timelineIsInTimeOrder() {
    val conversation = PhoneConversation(
      PhoneThread.of(json("""{"id":"t"}""")),
      listOf(PhoneMessage.of(json("""{"id":"a","atMs":30}""")), PhoneMessage.of(json("""{"id":"b","atMs":10}"""))),
      listOf(PhoneCall.of(json("""{"id":"c","startedAtMs":20}"""))),
    )
    assertEquals(listOf("m-b", "c-c", "m-a"), conversation.timeline.map { it.key })
  }
}
