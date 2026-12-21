package com.aglyn.plugins.commerce.pos

import com.aglyn.ui.StatusTone
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull

/*
 * DECIDING SALES TAX BEFORE THE FIRST SALE (AGL-4061).
 *
 * A store that never chose how it handles sales tax has every sale refused by
 * the server. The refusal stays; these say so before any tap: the Card readers
 * screen's "Sales tax" row and the notice above Charge. The answer is the
 * server's (`taxDecided` and `canDecideTax` on the readers status and the
 * register context), the same one every sale is refused on. Twin of the Apple
 * app's `SalesTaxStep.swift` and the console's `commerce-tax-step.ts`.
 */

/** The Aglyn app's Taxes screen (`commerce.tax`, screens/commerce-store.screens.json), which this app reaches too. */
const val COMMERCE_TAX_SCREEN = "commerce.tax"

const val DECIDE_SALES_TAX_LABEL = "Decide sales tax"
const val ASK_OWNER_SALES_TAX_TEXT = "Ask the store owner to set up sales tax."
const val REGISTER_TAX_UNDECIDED_TEXT = "This store has not set up sales tax yet, so the register can’t take a sale."

/** What the server says about the store's sales tax, as the register and Card readers read it. */
data class SalesTaxStanding(
  /** The store has decided; null when the server does not say (an older console), which draws nothing. */
  val decided: Boolean? = null,
  /** This person may decide it ("Edit the site", the permission that writes the store's tax settings). */
  val canDecide: Boolean = false,
  /**
   * Decided, but the register refuses every sale anyway (AGL-2145: Stripe Tax, or Manual with no store address), in the
   * server's refusal words; null when the register can take a sale.
   */
  val refusal: String? = null,
) {
  /** Not yet one the register can sell under: undecided, or decided on something it refuses. Worth asking again. */
  val needsDeciding: Boolean get() = decided == false || (decided == true && refusal != null)
}

/** `taxDecided` and `canDecideTax` from a readers status or register context answer. */
internal fun readSalesTaxStanding(record: Map<String, JsonElement>): SalesTaxStanding =
  SalesTaxStanding(
    decided = (record["taxDecided"] as? JsonPrimitive)?.takeIf { !it.isString }?.booleanOrNull,
    canDecide = record["canDecideTax"].bool(),
    refusal = record["taxRefusal"].str()?.takeIf { it.isNotEmpty() },
  )

/** The Card readers screen's "Sales tax" row. Information only: card readiness and Tap to Pay never read it. */
data class SalesTaxRow(val ready: Boolean, val detail: String?, val decides: Boolean) {
  val chip: String get() = if (ready) "Ready" else "Needed"
  val tone: StatusTone get() = if (ready) StatusTone.SUCCESS else StatusTone.WARNING

  companion object {
    /** Null while the server does not say. */
    fun of(standing: SalesTaxStanding): SalesTaxRow? {
      val decided = standing.decided ?: return null
      val refusal = standing.refusal
      return when {
        decided && refusal != null -> SalesTaxRow(ready = false, detail = refusal, decides = standing.canDecide)
        decided -> SalesTaxRow(ready = true, detail = null, decides = false)
        standing.canDecide ->
          SalesTaxRow(ready = false, detail = "Decide how this store handles sales tax before its first sale.", decides = true)
        else -> SalesTaxRow(ready = false, detail = ASK_OWNER_SALES_TAX_TEXT, decides = false)
      }
    }
  }
}

/** The register's notice above Charge while the store has not decided; null once it has, or while the server does not say. */
data class RegisterTaxNotice(val text: String, val decides: Boolean) {
  companion object {
    fun of(standing: SalesTaxStanding): RegisterTaxNotice? {
      val refusal = standing.refusal
      if (standing.decided == true && refusal != null) return RegisterTaxNotice(refusal, decides = standing.canDecide)
      if (standing.decided != false) return null
      return if (standing.canDecide) {
        RegisterTaxNotice("$REGISTER_TAX_UNDECIDED_TEXT Decide how it handles sales tax first.", decides = true)
      } else {
        RegisterTaxNotice("$REGISTER_TAX_UNDECIDED_TEXT $ASK_OWNER_SALES_TAX_TEXT", decides = false)
      }
    }
  }
}
