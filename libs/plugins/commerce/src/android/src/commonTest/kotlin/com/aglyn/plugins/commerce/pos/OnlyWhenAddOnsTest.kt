package com.aglyn.plugins.commerce.pos

import com.aglyn.contracts.ModifierSelection
import com.aglyn.contracts.ProductModifierGroup
import com.aglyn.contracts.ProductModifierGroupCondition
import com.aglyn.contracts.ProductModifierOption
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertIs
import kotlin.test.assertNull

/**
 * A group offered only with a choice in an earlier group. Mirrors "only show when" in product-builder-steps.spec.tsx:
 * hidden until its choice is picked, not asked while hidden, a pick in it refused, its picks dropped with the choice.
 */
class OnlyWhenAddOnsTest {
  private val walls = ProductModifierGroup(
    id = "walls", name = "Walls", min = 0.0, max = 1.0, online = true,
    options = listOf(
      ProductModifierOption(id = "none", name = "No wall", priceCents = 0.0),
      ProductModifierOption(id = "back", name = "Back wall", priceCents = 9000.0),
    ),
  )
  private val print = ProductModifierGroup(
    id = "print", name = "Wall print", min = 1.0, max = 1.0, online = true,
    options = listOf(ProductModifierOption(id = "one", name = "One side", priceCents = 5000.0)),
    showWhen = ProductModifierGroupCondition(groupId = "walls", optionIds = listOf("back")),
  )
  private fun pick(group: String, option: String) = ModifierSelection(group, option)

  @Test
  fun waitsForItsChoice() {
    assertEquals(listOf("walls"), shownModifierGroups(listOf(walls, print), emptyList()).map { it.id })
    assertEquals(listOf("walls"), shownModifierGroups(listOf(walls, print), listOf(pick("walls", "none"))).map { it.id })
    assertEquals(listOf("walls", "print"), shownModifierGroups(listOf(walls, print), listOf(pick("walls", "back"))).map { it.id })
    assertEquals(listOf(pick("walls", "none")), withoutHiddenPicks(listOf(walls, print), listOf(pick("walls", "none"), pick("print", "one"))))
  }

  @Test
  fun savesOnlyOnAnEarlierGroupOfItsChoices() {
    assertNull(modifierGroupsProblem(listOf(walls, print)))
    assertEquals("“Wall print” can only depend on a group of choices above it", modifierGroupsProblem(listOf(print, walls)))
    val stale = print.copy(showWhen = ProductModifierGroupCondition("walls", listOf("gone")))
    assertEquals("Choose which “Walls” choices show “Wall print”", modifierGroupsProblem(listOf(walls, stale)))
  }

  @Test
  fun isAskedOnlyWhenShownAndRefusedWhenNot() {
    assertIs<ResolvedModifiers.Ok>(resolveLineModifiers("Tent", listOf(walls, print), emptyList()))
    assertEquals(
      ResolvedModifiers.Refused("Choose wall print for Tent."),
      resolveLineModifiers("Tent", listOf(walls, print), listOf(pick("walls", "back"))),
    )
    assertEquals(
      ResolvedModifiers.Refused("Wall print on Tent goes with Back wall."),
      resolveLineModifiers("Tent", listOf(walls, print), listOf(pick("print", "one"))),
    )
    val both = resolveLineModifiers("Tent", listOf(walls, print), listOf(pick("walls", "back"), pick("print", "one")))
    assertIs<ResolvedModifiers.Ok>(both)
    assertEquals(14000L, both.extraCents)
  }

  @Test
  fun readsTheConditionFromTheProduct() {
    val groups = modifierGroupsFrom(
      listOf(
        mapOf("id" to "walls", "name" to "Walls", "min" to 0, "max" to 1, "options" to listOf(mapOf("id" to "back", "name" to "Back wall", "priceCents" to 9000))),
        mapOf(
          "id" to "print", "name" to "Wall print", "min" to 1, "max" to 1,
          "showWhen" to mapOf("groupId" to "walls", "optionIds" to listOf("back")),
          "options" to listOf(mapOf("id" to "one", "name" to "One side", "priceCents" to 5000)),
        ),
      ),
    )
    assertEquals(ProductModifierGroupCondition("walls", listOf("back")), groups.last().showWhen)
  }
}
