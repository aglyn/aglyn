package com.aglyn.screens

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/**
 * Refunds in billing history (AGL-4331): Stripe leaves a refunded invoice `paid`, so the owner's Invoices list and the
 * staff workspace's Invoices list read `refundedCents` against `paidCents` the way the console's `invoiceStatusChip`
 * (billing-refunds.ts) does: a refund outranks paid, a whole one reads Refunded in error, a part Partly refunded with
 * the amount in warning. Each refund is its own row in a Refunds list, with the receipt that shows it.
 */
class InvoiceRefundsTest {
  private val root: File = generateSequence(File("").absoluteFile) { it.parentFile }
    .first { File(it, "libs/native/screens").isDirectory }

  private fun spec(file: String, id: String) =
    ScreenSpec.parseFile(File(root, "libs/native/screens/$file").readText()).first { it.id == id }

  private fun row(json: String): JsonElement = ScreenContext.withItem(JsonObject(emptyMap()), Json.parseToJsonElement(json))

  /** The badges a row shows, as (text, tone), the way both renderers pick them. */
  private fun badges(list: BlockSpec, scope: JsonElement): List<Pair<String, String?>> =
    list.raw.arr("badges").mapNotNull { element ->
      val badge = element as JsonObject
      if (!ScreenValues.condition(badge.str("when"), scope)) return@mapNotNull null
      val text = ScreenValues.render(badge.str("text") ?: "", scope)
      val tones = badge["tones"] as? JsonObject
      val tone = if (tones != null) (tones[text] ?: tones["*"])?.let { (it as JsonPrimitive).content } else badge.str("tone")
      if (text.isEmpty()) null else text to tone
    }

  private val paid = """{"number":"A-1","status":"paid","currency":"usd","paidCents":1918,"refundedCents":0,"refunds":[]}"""
  private val whole = """{"number":"A-2","status":"paid","currency":"usd","paidCents":1918,"refundedCents":1918,"receiptUrl":"https://pay.stripe.com/r/1",
    "refunds":[{"id":"re_1","amountCents":1918,"currency":"usd","created":"2026-12-17T10:00:00Z","status":"succeeded","receiptUrl":"https://pay.stripe.com/r/1"}]}"""
  private val part = """{"number":"A-3","status":"paid","currency":"usd","paidCents":4900,"refundedCents":500,"receiptUrl":"https://pay.stripe.com/r/2",
    "refunds":[{"id":"re_2","amountCents":500,"currency":"usd","created":"2026-12-16T10:00:00Z","status":"pending","receiptUrl":"https://pay.stripe.com/r/2"}]}"""
  /** A route from before #3150 sends no refund fields at all: the list reads as it always did. */
  private val older = """{"number":"A-4","status":"open","currency":"usd"}"""

  private fun invoicesList(file: String, id: String) =
    spec(file, id).blocks.first { it.type == "list" && (it.raw.str("title") == "Invoices" || it.raw.str("load") == "invoices") }

  @Test
  fun aRefundOutranksPaidOnBothInvoiceLists() {
    for ((file, id) in listOf("billing.screens.json" to "core.billing.invoices", "staff.screens.json" to "core.staff.org")) {
      val list = invoicesList(file, id)
      assertEquals(listOf("Paid" to "success"), badges(list, row(paid)), id)
      assertEquals(listOf("Refunded" to "error"), badges(list, row(whole)), id)
      assertEquals(listOf("Partly refunded · " + ScreenValues.formatted(JsonPrimitive(500), "cents/item.currency", row(part)) to "warning"), badges(list, row(part)), id)
      assertEquals(listOf("Open" to "warning"), badges(list, row(older)), id)
    }
  }

  @Test
  fun theRefundRowsListEachRefundUnderItsInvoice() {
    for ((file, id, items) in listOf(
      Triple("billing.screens.json", "core.billing.invoices", "data.invoices.invoices"),
      Triple("staff.screens.json", "core.staff.org", "data.billing.invoices"),
    )) {
      val list = spec(file, id).blocks.first { it.type == "list" && it.raw.str("title") == "Refunds" }
      assertEquals("refunds", list.raw.str("flatten"))
      assertEquals(items, list.raw.str("items"))
      val invoices = (Json.parseToJsonElement("[$paid,$whole,$part]") as JsonArray).toList()
      val path = items.split(".")
      fun nest(level: Int): JsonElement =
        if (level == path.size) JsonArray(invoices) else JsonObject(mapOf(path[level] to nest(level + 1)))
      val context = nest(0)
      assertTrue(ScreenValues.condition(list.raw.str("when"), context), id)
      var unrefunded: JsonElement = JsonArray(listOf(Json.parseToJsonElement(paid)))
      for (key in path.reversed()) unrefunded = JsonObject(mapOf(key to unrefunded))
      assertTrue(!ScreenValues.condition(list.raw.str("when"), unrefunded), id)
      val rows = ScreenValues.flatten(invoices, "refunds")
      assertEquals(2, rows.size)
      val first = ScreenContext.withItem(context, rows[0])
      assertEquals("Refund · A-2", ScreenValues.render(list.raw.str("primary") ?: "", first))
      assertTrue(ScreenValues.render(list.raw.str("trailing") ?: "", first).startsWith("−"), id)
      assertEquals(listOf("Refund" to "info"), badges(list, first))
      assertEquals(listOf("Refund pending" to "warning"), badges(list, ScreenContext.withItem(context, rows[1])))
      val receipt = list.raw.arr("actions").mapNotNull { ActionSpec.parse(it) }.single()
      assertEquals("Refund receipt", receipt.label)
    }
  }
}
