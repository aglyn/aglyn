package com.aglyn.plugins.ai

import com.aglyn.pluginhost.HostFirstRunIntake
import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue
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
import kotlinx.serialization.json.jsonPrimitive

/**
 * The guided start a client build opens replays the console's own answers (`ai-site-start.ts`, `ai-site-start-steps.ts`,
 * `ai-site-details.ts`, `ai-site-kinds.ts`, `ai-site-job.ts`) from `functionCases` in
 * libs/native/contracts/function-cases.generated.json; the Apple plugin replays the same file.
 */
class AiSiteStartModelTest {
  private val functions = Json.parseToJsonElement(File("../../../../native/contracts/function-cases.generated.json").readText())
    .jsonObject.getValue("functions").jsonObject

  private fun cases(name: String) = functions.getValue(name).jsonObject.getValue("cases").jsonArray.map { it.jsonObject }
    .also { assertTrue(it.isNotEmpty(), name) }

  private fun args(case: JsonObject) = case.getValue("args").jsonArray

  private fun str(element: JsonElement?): String? = (element as? JsonPrimitive)?.takeIf { it !is JsonNull && it.isString }?.content

  private fun intake(json: JsonElement): HostFirstRunIntake {
    val o = json.jsonObject
    fun f(key: String) = str(o[key]).orEmpty()
    return HostFirstRunIntake(f("businessName"), f("whatTheyDo"), f("towns"), f("phone"), f("email"), f("hours"), f("ownerWords"))
  }

  private val answerKeys = setOf("siteType", "audience", "example", "style", "kind", "pages", "submissions", "welcomeEmail", "inspiration", "starterLook")

  private fun answers(json: JsonElement): AiSiteStartAnswers {
    val o = json.jsonObject
    return AiSiteStartAnswers(
      siteType = str(o["siteType"]).orEmpty(),
      audience = str(o["audience"]).orEmpty(),
      example = str(o["example"]),
      style = str(o["style"]),
      kind = str(o["kind"]),
      pages = (o["pages"] as? JsonPrimitive)?.doubleOrNull?.toInt() ?: 5,
      submissions = str(o["submissions"]) ?: "inbox",
      welcomeEmail = (o["welcomeEmail"] as? JsonPrimitive)?.booleanOrNull ?: true,
      extras = o.filterKeys { it !in answerKeys }.mapValues { str(it.value).orEmpty() },
    )
  }

  /** Whole numbers as the console writes them, so `5` and `5.0` compare equal. */
  private fun canonical(element: JsonElement): JsonElement = when (element) {
    is JsonObject -> JsonObject(element.toSortedMap().mapValues { canonical(it.value) })
    is JsonArray -> JsonArray(element.map(::canonical))
    is JsonPrimitive -> if (!element.isString && element !is JsonNull) {
      element.booleanOrNull?.let { JsonPrimitive(it) } ?: element.doubleOrNull?.let { JsonPrimitive(it) } ?: element
    } else element
  }

  private fun range(result: JsonElement) = result.jsonObject.let {
    AiCreditRange(it.getValue("likely").jsonPrimitive.content.toDouble().toInt(), it.getValue("p90").jsonPrimitive.content.toDouble().toInt(), it.getValue("ceiling").jsonPrimitive.content.toDouble().toInt())
  }

  private fun answersJson(answers: AiSiteStartAnswers): JsonObject {
    val map = linkedMapOf<String, JsonElement>(
      "siteType" to JsonPrimitive(answers.siteType), "audience" to JsonPrimitive(answers.audience),
      "example" to (answers.example?.let(::JsonPrimitive) ?: JsonNull), "style" to (answers.style?.let(::JsonPrimitive) ?: JsonNull),
      "kind" to (answers.kind?.let(::JsonPrimitive) ?: JsonNull), "pages" to JsonPrimitive(answers.pages),
      "submissions" to JsonPrimitive(answers.submissions), "welcomeEmail" to JsonPrimitive(answers.welcomeEmail),
    )
    for (key in aiSiteStartExtraKeys) map[key] = JsonPrimitive(answers.extra(key))
    return JsonObject(map)
  }

  @Test
  fun answersFromAClientBuildMatchTheConsole() {
    for (case in cases("aiSiteStartAnswersFromClientBuild")) {
      val expected = case.getValue("result").jsonObject.filterKeys { it != "inspiration" && it != "starterLook" }
      assertEquals(canonical(JsonObject(expected)), canonical(answersJson(aiSiteStartAnswersFromClientBuild(intake(args(case)[0])))), "$case")
    }
  }

  @Test
  fun theClientBriefNoteAndInputsMatchTheConsole() {
    for (case in cases("aiSiteStartClientBrief")) assertEquals(str(case["result"]), aiSiteStartClientBrief(intake(args(case)[0])))
    for (case in cases("aiSiteStartClientNote")) assertEquals(str(case["result"]), aiSiteStartClientNote(intake(args(case)[0])))
    for (case in cases("aiSiteStartClientInputs")) {
      val given = args(case).getOrNull(1)?.takeIf { it !is JsonNull }?.let(::answers)
      assertEquals(canonical(case.getValue("result")), canonical(JsonObject(aiSiteStartClientInputs(intake(args(case)[0]), given))), "$case")
    }
  }

  @Test
  fun inputsAndTheKindOfSiteMatchTheConsole() {
    for (case in cases("aiSiteStartInputs")) {
      assertEquals(canonical(case.getValue("result")), canonical(JsonObject(aiSiteStartInputs(answers(args(case)[0])))), "${args(case)[0]}")
    }
  }

  @Test
  fun briefRefusalAndStepErrorsMatchTheConsole() {
    for (case in cases("aiSiteStartBrief")) assertEquals(str(case["result"]), aiSiteStartBrief(answers(args(case)[0])), "$case")
    for (case in cases("aiSiteStartRefusal")) {
      val pages = args(case)[0].jsonObject["pages"]?.jsonPrimitive?.doubleOrNull ?: 5.0
      if (pages % 1.0 != 0.0) continue // A page count is a whole number natively.
      val freeTaste = args(case).getOrNull(1)?.jsonObject?.get("freeTaste")?.jsonPrimitive?.booleanOrNull ?: false
      assertEquals(str(case["result"]), aiSiteStartRefusal(answers(args(case)[0]), freeTaste), "$case")
    }
    for (case in cases("aiSiteStartStepErrors")) {
      val step = AiSiteStartStep.of(str(args(case)[0]).orEmpty())!!
      val freeTaste = args(case).getOrNull(2)?.jsonObject?.get("freeTaste")?.jsonPrimitive?.booleanOrNull ?: false
      val got = aiSiteStartStepErrors(step, answers(args(case)[1]), freeTaste).map { (field, problem) ->
        JsonObject(mapOf("code" to JsonPrimitive(problem.code), "field" to JsonPrimitive(field), "message" to JsonPrimitive(problem.message)))
      }
      assertEquals(canonical(case.getValue("result")), canonical(JsonArray(got)), "$case")
    }
  }

  @Test
  fun detailsMatchTheConsole() {
    for (case in cases("aiSiteHoursSentence")) assertEquals(str(case["result"]), aiSiteHoursSentence(str(args(case)[0]).orEmpty()), "$case")
    for (case in cases("aiSiteSocialLinks")) {
      val expected = (case["result"] as? JsonArray)?.map { str(it).orEmpty() }
      assertEquals(expected, aiSiteSocialLinks(str(args(case)[0]).orEmpty()), "$case")
    }
  }

  @Test
  fun creditRangesMatchTheConsole() {
    for (case in cases("aiSiteCreditRange")) {
      val options = args(case).getOrNull(1)?.jsonObject
      val got = aiSiteCreditRange(
        args(case)[0].jsonPrimitive.content.toDouble().toInt(), options?.get("welcomeEmail")?.jsonPrimitive?.booleanOrNull ?: false,
        str(options?.get("siteKind")),
      )
      assertEquals(range(case.getValue("result")), got, "$case")
    }
    for (case in cases("aiFreeSiteCreditRange")) {
      val got = aiFreeSiteCreditRange(args(case)[0].jsonPrimitive.content.toDouble().toInt(), str(args(case).getOrNull(1)?.jsonObject?.get("siteKind")))
      assertEquals(range(case.getValue("result")), got, "$case")
    }
    for (case in cases("aiCreditRangeText")) assertEquals(str(case["result"]), aiCreditRangeText(range(args(case)[0])), "$case")
  }

  @Test
  fun theJobBodyCarriesTheBriefAndAutoConfirm() {
    val intake = HostFirstRunIntake(businessName = "Harbor Plumbing", whatTheyDo = "Emergency plumbing", towns = "Austin")
    val body = aiSiteStartJobBody("org1", "host1", aiSiteStartAnswersFromClientBuild(intake), intake)
    assertEquals("site", str(body["kind"]))
    val inputs = body.getValue("inputs").jsonObject
    assertEquals(true, inputs.getValue("autoConfirm").jsonPrimitive.booleanOrNull)
    assertEquals("Harbor Plumbing", str(inputs["businessName"]))
    assertEquals("Austin", str(inputs["city"]))
    assertTrue(str(body["brief"])!!.endsWith("The business is called Harbor Plumbing. It serves Austin."))
  }
}
