package com.aglyn.plugins.email

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/**
 * The editor's port against what the console's own functions compute: `consent-group-native-fixture.json`, which
 * `consent-group-native-fixture.spec.ts` recomputes from `consent-group-editing.ts`, `consent-group-review.ts` and
 * `classifyConsentGroupsFailure`.
 */
class ConsentGroupEditingTest {
  private val fixture = Json.parseToJsonElement(File("../lib/components/consent-group-native-fixture.json").readText()).jsonObject
  private val current = fixture.getValue("current").jsonArray.map { group ->
    val raw = group.jsonObject
    ConsentGroupRow(raw.getValue("id").jsonPrimitive.content, raw.getValue("name").jsonPrimitive.content, raw.getValue("hostIds").jsonArray.map { it.jsonPrimitive.content })
  }
  private val names = fixture.getValue("names").jsonObject.mapValues { it.value.jsonPrimitive.content }
  private val preview = fixture.getValue("preview")

  private fun strings(values: List<String>) = JsonArray(values.map(::JsonPrimitive))

  private fun draft(raw: JsonObject) = ConsentGroupDraft(
    ConsentGroupEditMode.entries.first { it.wire == raw.getValue("mode").jsonPrimitive.content },
    raw["groupId"].text, raw.getValue("name").jsonPrimitive.content, raw.getValue("hostIds").jsonArray.map { it.jsonPrimitive.content },
  )

  private fun reviewJson(review: ConsentGroupReview) = JsonObject(
    mapOf(
      "title" to JsonPrimitive(review.title),
      "confirmLabel" to JsonPrimitive(review.confirmLabel),
      "sections" to JsonArray(
        review.sections.map { section ->
          JsonObject(
            mapOf(
              "id" to JsonPrimitive(section.id),
              "heading" to (section.heading?.let(::JsonPrimitive) ?: JsonNull),
              "items" to JsonArray(
                section.items.map {
                  JsonObject(mapOf("id" to JsonPrimitive(it.id), "text" to JsonPrimitive(it.text), "tone" to JsonPrimitive(if (it.warning) "warning" else "info")))
                },
              ),
            ),
          )
        },
      ),
    ),
  )

  @Test
  fun draftChangesDeclarationsErrorsAndReviewsMatchTheConsole() {
    for (case in fixture.getValue("cases").jsonArray.map { it.jsonObject }) {
      val draft = draft(case.getValue("draft").jsonObject)
      val change = describeConsentGroupDraft(current, draft)
      val expected = case.getValue("change").jsonObject
      val actual = buildMap<String, JsonElement> {
        put("kind", JsonPrimitive(change.kind))
        put("groupId", change.groupId?.let(::JsonPrimitive) ?: JsonNull)
        put("name", JsonPrimitive(change.name))
        if (expected.containsKey("previousName")) put("previousName", change.previousName?.let(::JsonPrimitive) ?: JsonNull)
        put("hostIds", strings(change.hostIds))
        put("previousHostIds", strings(change.previousHostIds))
        put("renamed", JsonPrimitive(change.renamed))
        put("added", strings(change.added))
        put(
          "movedIn",
          JsonArray(change.movedIn.map { JsonObject(mapOf("hostId" to JsonPrimitive(it.hostId), "fromGroupId" to JsonPrimitive(it.fromGroupId), "fromName" to JsonPrimitive(it.fromName))) }),
        )
        put("removed", strings(change.removed))
        put("unselected", strings(change.unselected))
        put(
          "donors",
          JsonArray(
            change.donors.map {
              JsonObject(
                mapOf(
                  "groupId" to JsonPrimitive(it.groupId), "name" to JsonPrimitive(it.name), "losing" to strings(it.losing),
                  "remaining" to strings(it.remaining), "dissolves" to JsonPrimitive(it.dissolves), "absorbed" to JsonPrimitive(it.absorbed),
                ),
              )
            },
          ),
        )
        put("tooFewSites", JsonPrimitive(change.tooFewSites))
        put("empty", JsonPrimitive(change.empty))
      }
      assertEquals(expected, JsonObject(actual), "change $draft")

      val (groups, edited) = buildConsentGroupDeclaration(current, draft)
      val declaration = JsonObject(
        mapOf("groups" to JsonArray(groups.map { it.json }), "editedIndex" to (edited?.let(::JsonPrimitive) ?: JsonNull)),
      )
      assertEquals(case.getValue("declaration"), declaration, "declaration $draft")

      val errors = validateConsentGroupDraft(current, draft)
      val errorJson = JsonObject(buildMap { errors.name?.let { put("name", JsonPrimitive(it)) }; errors.sites?.let { put("sites", JsonPrimitive(it)) } })
      assertEquals(case.getValue("errors"), errorJson, "errors $draft")

      val siteName = { id: String -> names[id] ?: id }
      assertEquals(case.getValue("review"), reviewJson(describeConsentGroupReview(change, preview, siteName, awaitsConfirmation = true)), "review $draft")
      assertEquals(
        case.getValue("reviewNoPreview"), reviewJson(describeConsentGroupReview(change, null, siteName, awaitsConfirmation = false)),
        "review without a preview $draft",
      )
    }
  }

  @Test
  fun refusalsSortLikeTheConsole() {
    for (raw in fixture.getValue("failures").jsonArray.map { it.jsonObject }) {
      val expected = raw.getValue("failure").jsonObject
      val failure = classifyConsentGroupsFailure(
        raw.getValue("status").jsonPrimitive.content.toInt(), raw["body"]?.takeIf { it !is JsonNull }, raw.getValue("action").jsonPrimitive.content,
      )
      assertEquals(expected["message"].text, failure.message, "$raw")
      val kind = when (failure) {
        is ConsentGroupsFailure.Invalid -> "invalid"
        is ConsentGroupsFailure.Stale -> "stale"
        is ConsentGroupsFailure.InFlight -> "in-flight"
        is ConsentGroupsFailure.TookEffect -> "took-effect"
        is ConsentGroupsFailure.Locked -> "locked"
        is ConsentGroupsFailure.Refused -> "refused"
      }
      assertEquals(expected["kind"].text, kind, "$raw")
      if (failure is ConsentGroupsFailure.InFlight) assertEquals(expected["changeId"].text, failure.changeId)
      if (failure is ConsentGroupsFailure.Refused) assertEquals(expected["status"].number?.toInt(), failure.status)
    }
  }

  @Test
  fun continueWaitsForTheGapTheLeaseAndTheSweep() {
    assertEquals(12_000, nextConsentGroupContinue(10_000, 9_000, null, "carry", null))
    assertEquals(21_000, nextConsentGroupContinue(10_000, 0, 20_000, "carry", null))
    assertEquals(365_000, nextConsentGroupContinue(10_000, 0, null, "sweep", 5_000))
  }

  @Test
  fun jobReadsDefensively() {
    val job = ConsentGroupJobView.of(mapOf("phase" to "rehome", "lease" to mapOf("untilMs" to 42L), "stalled" to true, "lastError" to mapOf("message" to "Boom")))
    assertEquals("rehome", job.phase)
    assertEquals(42L, job.leaseUntilMs)
    assertEquals("Boom", job.lastError)
    assertTrue(job.stalled && !job.finished)
    assertTrue(ConsentGroupJobView.of(mapOf("phase" to "canceled")).finished)
  }

  @Test
  fun issueMessagesNameTheSite() {
    assertEquals("Bakery can be in only one consent group.", consentGroupIssueMessage(ConsentGroupIssue("site-in-two-groups", 0, "h1")) { "Bakery" })
    assertEquals("January 1, 2026", longDate(1767268800000.0))
  }
}
