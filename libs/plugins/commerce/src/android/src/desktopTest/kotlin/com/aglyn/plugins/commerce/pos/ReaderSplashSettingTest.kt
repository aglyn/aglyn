package com.aglyn.plugins.commerce.pos

import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject

/**
 * The reader start-up setting on Card readers (AGL-4305): the artwork check replays the console's own
 * `posReaderSplashArtworkProblem` from libs/native/contracts/function-cases.generated.json (the Apple plugin replays the
 * same file); the status reads as the console's `PosReaderSplashSetting` shows it.
 */
class ReaderSplashSettingTest {
  private val functions = Json.parseToJsonElement(File("../../../../native/contracts/function-cases.generated.json").readText())
    .jsonObject.getValue("functions").jsonObject

  private fun text(e: JsonElement?): String? = (e as? JsonPrimitive)?.takeIf { it.isString }?.content
  private fun num(e: JsonElement?): Double? = (e as? JsonPrimitive)?.takeIf { !it.isString }?.doubleOrNull

  @Test
  fun theArtworkCheckIsTheConsoles() {
    val cases = functions.getValue("posReaderSplashArtworkProblem").jsonObject.getValue("cases").jsonArray.map { it.jsonObject }
    assertTrue(cases.isNotEmpty())
    for (case in cases) {
      val facts = case.getValue("args").jsonArray.first().jsonObject
      val problem = readerSplashArtworkProblem(
        text(facts["contentType"]),
        num(facts["bytes"])?.toLong(),
        width = num(facts["width"])?.toInt() ?: 0,
        height = num(facts["height"])?.toInt() ?: 0,
      )
      assertEquals(text(case["result"]), problem, facts.toString())
    }
  }

  private fun json(text: String) = Json.parseToJsonElement(text)

  @Test
  fun theStatusReadsAsTheCardShowsIt() {
    val none = ReaderSplashStatus.from(JsonObject(emptyMap()))
    assertFalse(none.available)
    assertEquals("platform", none.effectiveChoice)
    assertEquals(ReaderSplashStatus(), ReaderSplashStatus.from(JsonNull))

    val logo = ReaderSplashStatus.from(
      json("""{"available":true,"effectiveChoice":"logo","whiteLabel":false,"productName":"Aglyn","logoUrl":"https://cdn.example/logo.png","locationReady":true,"appliedAtMs":1700000000000}"""),
    )
    assertEquals("https://cdn.example/logo.png", logo.preview(null))
    assertEquals("Sent to your readers then. Readers update within about ten minutes.", logo.footnote { "then" })
    assertEquals("Saved. Your readers show it within about ten minutes.", readerSplashSavedMessage(logo))

    val image = ReaderSplashStatus.from(
      json("""{"available":true,"effectiveChoice":"image","image":{"mediaScope":"org:o1","mediaId":"m1","url":"https://cdn.example/splash.png"},"locationReady":false}"""),
    )
    assertEquals(ReaderSplashStatus.Picked("org:o1", "m1", "https://cdn.example/splash.png"), image.image)
    assertEquals("https://cdn.example/splash.png", image.preview(null))
    assertEquals("https://cdn.example/new.png", image.preview("https://cdn.example/new.png"))
    assertEquals("Your readers show it once you add your first one.", image.footnote { "" })
    assertEquals("Saved. Your readers show it once you add one.", readerSplashSavedMessage(image))

    val platform = ReaderSplashStatus.from(json("""{"available":true,"effectiveChoice":"platform","locationReady":true}"""))
    assertNull(platform.preview("x"))
    assertEquals("Readers update within about ten minutes of a change.", platform.footnote { "" })

    // A missing logo is already said by the notice above, so its problem is not repeated.
    assertNull(ReaderSplashStatus.from(json("""{"available":true,"effectiveChoice":"logo","logoUrl":null,"problem":"No logo"}""")).shownProblem)
    assertEquals("Stripe refused", ReaderSplashStatus.from(json("""{"available":true,"effectiveChoice":"image","problem":"Stripe refused"}""")).shownProblem)
  }
}
