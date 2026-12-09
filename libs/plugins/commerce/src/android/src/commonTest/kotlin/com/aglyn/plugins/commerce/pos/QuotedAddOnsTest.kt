package com.aglyn.plugins.commerce.pos

import com.aglyn.contracts.ModifierSelection
import com.aglyn.contracts.ProductModifierGroup
import com.aglyn.contracts.ProductModifierOption
import com.aglyn.plugins.commerce.orders.quoteModifierOptionLabel
import com.aglyn.plugins.commerce.products.AddOnChoiceDraft
import com.aglyn.plugins.commerce.products.AddOnGroupDraft
import com.aglyn.plugins.commerce.products.addOnsJson
import com.aglyn.plugins.commerce.products.withQuoted
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

/** Mirrors `a choice priced in your quote` in product-modifiers.spec.ts: no price of its own, never rung up at $0. */
class QuotedAddOnsTest {
  private val back = ProductModifierOption(id = "back", name = "Full back wall", priceCents = 0.0, quoted = true)
  private val side = ProductModifierOption(id = "side", name = "Side wall", priceCents = 7500.0)
  private val walls = ProductModifierGroup(id = "walls", name = "Walls", min = 0.0, max = 2.0, online = true, options = listOf(back, side))

  @Test
  fun savesWithNoPriceAndIsRefusedWithAny() {
    assertNull(modifierGroupsProblem(listOf(walls)))
    val refusal = "“Full back wall” is priced in your quote, so it takes no price: set it to $0 or turn off Priced in your quote"
    assertEquals(refusal, modifierGroupsProblem(listOf(walls.copy(options = listOf(back.copy(priceCents = 15000.0))))))
    assertEquals(refusal, modifierGroupsProblem(listOf(walls.copy(options = listOf(back.copy(priceCentsByVariant = mapOf("large" to 9000.0)))))))
  }

  @Test
  fun isRefusedAtTheRegisterAndAddsNothing() {
    assertEquals(0L, modifierOptionPriceCents(back, "large"))
    val picks = listOf(ModifierSelection("walls", "back"), ModifierSelection("walls", "side"))
    assertEquals(
      ResolvedModifiers.Refused("Full back wall is priced in a quote: make a quote for it instead."),
      resolveLineModifiers("Canopy", listOf(walls), picks),
    )
    val sold = resolveLineModifiers("Canopy", listOf(walls), listOf(picks[1])) as ResolvedModifiers.Ok
    assertEquals(7500L, sold.extraCents)
  }

  @Test
  fun ridesAStaffQuoteAtNoPrice() {
    val chosen = resolveLineModifiers("Canopy", listOf(walls), listOf(ModifierSelection("walls", "back")), allowQuoted = true) as ResolvedModifiers.Ok
    assertEquals(0L, chosen.extraCents)
    assertEquals("Full back wall", chosen.modifiers.single().name)
    assertEquals("Full back wall (priced in your quote)", quoteModifierOptionLabel(back, null))
  }

  @Test
  fun theEditorsSwitchClearsEveryPrice() {
    val choice = AddOnChoiceDraft(id = "back", name = "Full back wall", price = "150", byVariant = mapOf("large" to "200")).withQuoted(true)
    val stored = JsonArray(listOf(JsonObject(mapOf("id" to JsonPrimitive("walls"), "options" to JsonArray(listOf(
      JsonObject(mapOf("id" to JsonPrimitive("back"), "fixedPriceCents" to JsonObject(mapOf("CAD" to JsonPrimitive(20000))))),
    ))))))
    val json = addOnsJson(listOf(AddOnGroupDraft(id = "walls", name = "Walls", min = 0, max = 1, online = true, choices = listOf(choice))), stored)
    val option = json[0].jsonObject["options"]!!.jsonArray[0].jsonObject
    assertEquals(JsonPrimitive(true), option["quoted"])
    assertEquals(JsonPrimitive(0L), option["priceCents"])
    assertNull(option["priceCentsByVariant"])
    assertNull(option["fixedPriceCents"])
  }
}
