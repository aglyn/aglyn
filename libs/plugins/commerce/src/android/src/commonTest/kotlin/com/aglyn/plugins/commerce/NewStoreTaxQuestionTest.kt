package com.aglyn.plugins.commerce

import kotlinx.serialization.json.Json
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * "Do you charge sales tax?" in the app's Create site (AGL-4061): the console's question, validation and answer, word for
 * word (`commerce-tax-step.ts`). Twin of the Apple app's `NewStoreTaxQuestionTests`.
 */
class NewStoreTaxQuestionTest {
  @Test
  fun theWordsAreTheConsoles() {
    assertEquals("Do you charge sales tax?", NewStoreTaxCopy.QUESTION)
    assertEquals(listOf("No", "A fixed rate", "Stripe Tax"), NewStoreTaxChoice.entries.map(NewStoreTaxCopy::title))
    // The register refuses Stripe Tax in person (AGL-2145), and the answer says so.
    assertTrue(NewStoreTaxCopy.STRIPE_HELP.endsWith("The register can’t calculate it for an in-person sale."))
  }

  @Test
  fun noAndStripeTaxAreSentAsChosen() {
    assertEquals(Json.parseToJsonElement("""{"choice":"none"}"""), NewStoreTaxAnswer(NewStoreTaxChoice.NONE).json)
    assertEquals(Json.parseToJsonElement("""{"choice":"stripe"}"""), NewStoreTaxAnswer(NewStoreTaxChoice.STRIPE).json)
  }

  @Test
  fun aFixedRateIsSentOnlyOnceItCanBeSaved() {
    var answer = NewStoreTaxAnswer(NewStoreTaxChoice.MANUAL)
    assertEquals("Enter a rate above 0 and up to 100, like 8.25.", answer.problem)
    assertNull(answer.json)
    answer = answer.copy(pct = "825")
    assertEquals("Enter a rate above 0 and up to 100, like 8.25.", answer.problem)
    answer = answer.copy(pct = "8.25")
    assertEquals("Enter the two-letter country code, like US.", answer.problem)
    answer = answer.copy(country = "us", state = "T-X")
    assertEquals("Enter the state code, like TX, or leave it blank.", answer.problem)
    answer = answer.copy(state = " tx ")
    assertNull(answer.problem)
    assertEquals(
      Json.parseToJsonElement("""{"choice":"manual","pct":"8.25","country":"US","state":"TX"}"""),
      answer.json,
    )
  }
}
