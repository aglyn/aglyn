package com.aglyn.plugins.email

import com.aglyn.contracts.Contracts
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
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** An audience's filters (AGL-4305): the stored rule replayed from the console, and the edit form's draft and sentences. */
class AudienceFilterModelsTest {
  private val functions = Json.parseToJsonElement(
    File("../../../../native/contracts/function-cases.generated.json").readText(),
  ).jsonObject.getValue("functions").jsonObject

  private fun plain(element: JsonElement?): Any? = when (element) {
    null, JsonNull -> null
    is JsonObject -> element.mapValues { plain(it.value) }
    is JsonArray -> element.map(::plain)
    is JsonPrimitive -> if (element.isString) element.content else element.booleanOrNull ?: element.longOrNull ?: element.doubleOrNull
  }

  private fun cases(name: String) = functions.getValue(name).jsonObject.getValue("cases").jsonArray.map { item ->
    item.jsonObject.getValue("args").jsonArray.map(::plain) to plain(item.jsonObject["result"])
  }

  /** Two plain values equal as JSON reads them: numbers by value, booleans apart from numbers. */
  private fun same(a: Any?, b: Any?): Boolean = when {
    a is Map<*, *> && b is Map<*, *> -> a.size == b.size && a.all { (k, v) -> b.containsKey(k) && same(v, b[k]) }
    a is List<*> && b is List<*> -> a.size == b.size && a.indices.all { same(a[it], b[it]) }
    a is Number && b is Number -> a.toDouble() == b.toDouble()
    else -> a == b
  }

  @Test
  fun normalizeIsTheConsoles() = cases("normalizeDynamicListRule").forEachIndexed { index, (args, result) ->
    val got = normalizeAudienceRule(args.firstOrNull())
    assertTrue(same(got, result), "case $index: $got != $result")
  }

  @Suppress("UNCHECKED_CAST")
  @Test
  fun isEmptyIsTheConsoles() = cases("dynamicListRuleIsEmpty").forEachIndexed { index, (args, result) ->
    assertEquals(result, audienceRuleIsEmpty(args.firstOrNull() as? Map<String, Any?> ?: emptyMap()), "case $index")
  }

  @Test
  fun viewTranslationIsTheConsoles() {
    fun clauses(raw: Any?) = (raw as? List<*>).orEmpty().map {
      val clause = it as Map<*, *>
      AudienceViewClause(clause["field"] as String, clause["op"] as String, clause["value"] as? String ?: "")
    }
    cases("dynamicListDimensionsForCrmView").forEachIndexed { index, (args, result) ->
      val (dimensions, unsupported) = audienceViewTranslation(clauses(args.firstOrNull()))
      val want = result as Map<*, *>
      assertTrue(same(dimensions, want["dimensions"]), "case $index: $dimensions")
      assertEquals(clauses(want["unsupported"]), unsupported, "case $index")
    }
    // A stored view is held to the clause shape first: trimmed, and a valued operator with no value dropped.
    assertEquals(
      listOf(AudienceViewClause("tags", "isAnyOf", "a")),
      audienceViewClauses(listOf(mapOf("field" to " tags ", "op" to "isAnyOf", "value" to " a "), mapOf("field" to "tags", "op" to "equals", "value" to ""), mapOf("op" to "is"))),
    )
    assertTrue(audienceViewIsOffered(listOf(mapOf("field" to "tags", "op" to "isAnyOf", "value" to "vip"))))
    assertFalse(audienceViewIsOffered(listOf(mapOf("field" to "name", "op" to "contains", "value" to "a"))))
  }

  @Test
  fun captureSourcesAreTheContracts() {
    assertEquals(Contracts.contactSourceLabels.keys, AUDIENCE_CAPTURE_SOURCE_ORDER.toSet())
    assertEquals(Contracts.contactSourceLabels["form"], audienceCaptureSourceOptions().first().second)
    assertEquals("somethingElse", audienceSourceLabel("somethingElse"))
  }

  /** A plugin's capture door reads as the plugin declared it, is offered after the core's, and its saved views are offered. */
  @Test
  fun aPluginsCaptureSourceReadsByItsLabelAndItsViewsAreOffered() {
    assertEquals("Waiver signed", audienceSourceLabel("waiver"))
    assertEquals("waiver" to "Waiver signed", audienceCaptureSourceOptions().last())
    assertTrue(audienceViewIsOffered(listOf(mapOf("field" to "source", "op" to "isAnyOf", "value" to "waiver"))))
    assertFalse(audienceViewIsOffered(listOf(mapOf("field" to "source", "op" to "isAnyOf", "value" to "nobody"))))
  }

  private val filled = AudienceRuleDraft(tags = "vip, wholesale, ", createdAfter = "2026-01-01", ltvAtLeast = "500")

  @Test
  fun allOfTheFiltersIsOneBlock() {
    val rule = audienceDraftToRule(filled)
    assertTrue(
      same(rule, mapOf("sources" to listOf("contacts"), "tags" to listOf("vip", "wholesale"), "createdAfterMs" to 1_767_225_600_000L, "behavior" to mapOf("ltvCentsAtLeast" to 50000))),
      "$rule",
    )
    assertTrue(rule["createdAfterMs"] is Long, "a whole number is stored as an integer, as the web SDK stores it")
    assertEquals(listOf("Draws from contacts.", "Tagged any of: vip, wholesale.", "Created on or after 2026-01-01.", "Spent at least 500."), describeAudienceRule(rule))
  }

  @Test
  fun nobodyMatchingIsOneNegatedClause() {
    val rule = audienceDraftToRule(filled.copy(match = AudienceMatch.NONE))
    assertEquals(true, rule["negate"])
    assertEquals(
      listOf("Draws from contacts.", "Excludes anyone matching all of: Tagged any of: vip, wholesale; Created on or after 2026-01-01; Spent at least 500."),
      describeAudienceRule(rule),
    )
    // `none` over no filters writes no flag: it would exclude everyone.
    assertNull(audienceDraftToRule(AudienceRuleDraft(match = AudienceMatch.NONE))["negate"])
  }

  @Test
  fun anyOneOfTheFiltersIsABranchEach() {
    val rule = audienceDraftToRule(filled.copy(match = AudienceMatch.ANY))
    assertTrue(
      same(
        rule,
        mapOf(
          "sources" to listOf("contacts"),
          "any" to listOf(mapOf("tags" to listOf("vip", "wholesale")), mapOf("createdAfterMs" to 1_767_225_600_000L), mapOf("behavior" to mapOf("ltvCentsAtLeast" to 50000))),
        ),
      ),
      "$rule",
    )
    assertEquals(
      listOf("Draws from contacts.", "And at least one of these: tagged any of: vip, wholesale; or created on or after 2026-01-01; or spent at least 500."),
      describeAudienceRule(rule),
    )
  }

  @Test
  fun customConditionsReadAsTheConsoleReadsThem() {
    val rule = audienceDraftToRule(
      AudienceRuleDraft(
        sources = emptyList(),
        custom = listOf(
          AudienceCustomClause("plan", "neq", AudienceValue.Text("free")),
          AudienceCustomClause("seats", "gt", AudienceValue.Num(10.0)),
          AudienceCustomClause("renewal", "unset"),
          // An unfinished row is not a condition until a value is typed.
          AudienceCustomClause("x", "eq", AudienceValue.Text("")),
        ),
      ),
    )
    assertEquals(3, (rule["custom"] as List<*>).size)
    assertEquals(
      listOf("Draws from nothing, so it matches nobody.", "Plan is not free (a blank does not count).", "seats is more than 10.", "renewal is not set."),
      describeAudienceRule(rule, AudienceRuleNames(fields = mapOf("plan" to "Plan"))),
    )
    assertTrue(audienceRuleIsEmpty(rule))
  }

  @Test
  fun everyDimensionIsDescribedInTheConsolesOrder() {
    val rule = normalizeAudienceRule(
      mapOf(
        "sources" to listOf("contacts", "formSubmissions"), "segmentId" to "s1", "viewId" to "v1", "captureSources" to listOf("form", "order"),
        "formNames" to listOf("Contact us"), "campaignIds" to listOf("c1"), "createdBeforeMs" to 1_772_323_200_000L,
        "behavior" to mapOf("ordersCountAtLeast" to 3, "lastPurchaseWithinDays" to 30, "noPurchaseForDays" to 90),
        "engagement" to mapOf("openedWithinDays" to 7, "clickedWithinDays" to 14, "notOpenedForDays" to 60, "notClickedForDays" to 61),
        "inListIds" to listOf("l1"), "notInListIds" to listOf("l2"), "ownerUids" to listOf("u1"), "lifecycleStages" to listOf("customer"),
        "companyIds" to listOf("co1"), "engagedWithinDays" to 21,
      ),
    )
    val names = AudienceRuleNames(
      lists = mapOf("l1" to "Regulars"), segments = mapOf("s1" to "VIPs"), views = mapOf("v1" to "Hot"), campaigns = mapOf("c1" to "Spring"),
      members = mapOf("u1" to "Dana"), companies = mapOf("co1" to "Acme"),
    )
    assertEquals(
      listOf(
        "Draws from contacts, form submissions.", "Reuses saved segment VIPs.", "Reuses saved view Hot.",
        "Captured by: ${audienceSourceLabel("form")}, ${audienceSourceLabel("order")}.", "Submitted any of: Contact us.",
        "Filed under any of these campaigns: Spring — contacts and form submissions only.", "Created before 2026-03-01.",
        "At least 3 orders.", "Bought within the last 30 days.", "Has bought nothing for 90 days.",
        "Opened one of your emails in the last 7 days.", "Clicked a link in one of your emails in the last 14 days.",
        "Has opened nothing for 60 days, or never opened anything.", "Has clicked nothing for 61 days, or never clicked anything.",
        "Already on: Regulars.", "Not on: l2.", "Owned by: Dana.", "In stage: ${audienceStageLabel("customer")}.", "At company: Acme.",
        "Opened or clicked one of your campaigns in the last 21 days.",
      ),
      describeAudienceRule(rule, names),
    )
  }

  @Test
  fun aStoredRuleOpensAsTheUnionOfItsFilters() {
    val rule = normalizeAudienceRule(
      mapOf(
        "sources" to listOf("contacts"), "tags" to listOf("vip"), "behavior" to mapOf("ltvCentsAtLeast" to 1234),
        "any" to listOf(
          mapOf("tags" to listOf("vip", "gold"), "negate" to true),
          mapOf("custom" to listOf(mapOf("key" to "plan", "op" to "eq", "value" to "pro"))),
          mapOf("custom" to listOf(mapOf("key" to "plan", "op" to "eq", "value" to "pro")), "createdAfterMs" to 1_767_225_600_000L),
        ),
      ),
    )
    val draft = audienceRuleToDraft(rule)
    assertEquals(AudienceMatch.ANY, draft.match)
    assertEquals("vip, gold", draft.tags)
    assertEquals("12.34", draft.ltvAtLeast)
    assertEquals("2026-01-01", draft.createdAfter)
    assertEquals(listOf(AudienceCustomClause("plan", "eq", AudienceValue.Text("pro"))), draft.custom)
    assertEquals(AudienceMatch.NONE, audienceRuleToDraft(normalizeAudienceRule(mapOf("sources" to listOf("leads"), "negate" to true, "tags" to listOf("a")))).match)
  }

  @Test
  fun aDraftSurvivesASaveAndReopen() {
    val draft = filled.copy(
      sources = listOf("contacts", "leads"), segmentId = "s1", captureSources = listOf("form"), campaignIds = listOf("c1"), ordersCountAtLeast = "2",
      notClickedForDays = "30", inListIds = listOf("l1"), ownerUids = listOf("u1"), lifecycleStages = listOf("lead"), companyIds = listOf("co1"),
      engagedWithinDays = "14",
      custom = listOf(AudienceCustomClause("seats", "lt", AudienceValue.Num(5.0)), AudienceCustomClause("vip", "eq", AudienceValue.Flag(true))),
    )
    assertEquals(draft.copy(tags = "vip, wholesale"), audienceRuleToDraft(audienceDraftToRule(draft)))
  }

  @Test
  fun foundPeopleReadsTheRoutesAnswer() {
    val found = FoundPeople.of(
      Json.parseToJsonElement(
        """{"matched":2400,"truncated":true,"complete":false,"emails":["a@x.test","b@x.test"],
        "verdicts":[{"input":"a@x.test","refusal":null,"requiresAttestation":true,"summary":"No opt-in on record"},
        {"input":"b@x.test","refusal":"suppressed","requiresAttestation":false,"summary":"On the suppression list"}],
        "optedIn":0,"needAttestation":1,"refused":1}""",
      ),
    )
    assertEquals(listOf("b@x.test — On the suppression list"), found.refusals)
    assertEquals(1L, found.enrollable)
    assertEquals(
      "2,400 people match — this batch covers the first 2. Add them, then search again for the rest. The search stopped at its read budget, so this is at least that many rather than exactly.",
      foundPeopleText(found),
    )
    assertEquals("1 with no opt-in on record · 1 cannot be added at all", foundConsentText(found))
    assertEquals("1 person matches", foundPeopleText(FoundPeople(matched = 1)))
    assertTrue(FoundPeople.of(null).complete)
  }

  @Test
  fun theAddsWords() {
    assertEquals(
      "I have permission to send marketing email to the 1 person above with no opt-in on record. This is recorded against my account, with the date.",
      attestationText(1),
    )
    assertTrue(attestationText(3).contains("the 3 people above"))
    assertEquals("One person added", addedPeopleText(1))
    assertEquals("0 people added", addedPeopleText(0))
    assertEquals(
      listOf("b@x.test — not added. Suppressed."),
      notAddedLines(Json.parseToJsonElement("""{"results":[{"input":"a@x.test","enrolled":true},{"input":"b@x.test","enrolled":false,"error":"Suppressed."}]}""")),
    )
  }

  /** The audience card's count reads as the console's (AGL-4305). */
  @Test
  fun theSubscriberCountReadsAsTheConsolesCard() {
    assertEquals("Counting subscribers…", subscriberCountText(null))
    assertEquals("0 subscribers", subscriberCountText(0))
    assertEquals("1 subscriber", subscriberCountText(1))
    assertEquals("1,234 subscribers", subscriberCountText(1234))
  }
}
