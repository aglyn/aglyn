package com.aglyn.plugins.commerce.products

import com.aglyn.contracts.COMMERCE_MAX_VARIANTS
import com.aglyn.contracts.ProductModifierGroup
import com.aglyn.contracts.ProductModifierOption
import com.aglyn.plugins.commerce.pos.POS_MAX_MODIFIER_GROUPS
import com.aglyn.plugins.commerce.pos.POS_MAX_MODIFIER_OPTIONS
import com.aglyn.plugins.commerce.orders.parseMoneyCents
import com.aglyn.plugins.commerce.pos.DEFAULT_WRITE_IN_LENGTH
import com.aglyn.plugins.commerce.pos.MAX_WRITE_IN_LENGTH
import com.aglyn.plugins.commerce.pos.WRITE_IN_KIND
import com.aglyn.plugins.commerce.pos.modifierGroupsProblem
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlin.uuid.ExperimentalUuidApi
import kotlin.uuid.Uuid

/*
 * A product's add-ons (AGL-4100), as the console's editor makes them
 * (product-add-ons-fields.component.tsx): groups of choices that are added to
 * the item and need no stock of their own, each free or adding to the price,
 * and costing more on a larger size where the product has sizes. A group is
 * offered at the register always, and on the product's page on the website
 * when "Show on the website" is on, which a new group starts with. A
 * write-in (write-ins) asks the customer to type an answer, such
 * as a name to print, an engraving or a cake message: one choice names and prices it.
 *
 * A draft keeps prices as typed. On save each group and choice is written over
 * its stored record, so what the apps do not edit (a choice's picture, its
 * note, what a combo includes) is kept as it was.
 */

/** One choice as the editor holds it: its prices in dollars as typed, the per-variant ones by variant id. */
data class AddOnChoiceDraft(
  val id: String,
  val name: String = "",
  val price: String = "",
  val byVariant: Map<String, String> = emptyMap(),
  /** Its picture card (AGL-4205): a picture from the media library, a short note, and what a combo includes, one per line as typed. */
  val imageUrl: String = "",
  val note: String = "",
  val includes: String = "",
  /** Priced in your quote: no price yet, so it is never sold, only sent with a free mockup request. */
  val quoted: Boolean = false,
)

/** A choice switched to "Priced in your quote" or back: switched on, it loses every price it had (the console's `withQuoted`). */
fun AddOnChoiceDraft.withQuoted(on: Boolean): AddOnChoiceDraft =
  if (on) copy(quoted = true, price = "", byVariant = emptyMap()) else copy(quoted = false)

/** A choice's note, at most this long (the console's `PRODUCT_CHOICE_NOTE_MAX`). */
const val PRODUCT_CHOICE_NOTE_MAX = 160

/** What a combo includes: at most this many items (`PRODUCT_COMBO_MAX_ITEMS`), each at most this long (`PRODUCT_COMBO_ITEM_MAX`). */
const val PRODUCT_COMBO_MAX_ITEMS = 12
const val PRODUCT_COMBO_ITEM_MAX = 80

/** What a combo includes as stored, as the console's `withChoiceCard` reads the typed lines: trimmed, cut, blanks dropped, at most 12. */
fun comboItems(text: String): List<String> =
  text.split("\n").map { it.trim().take(PRODUCT_COMBO_ITEM_MAX) }.filter { it.isNotEmpty() }.take(PRODUCT_COMBO_MAX_ITEMS)

/** One group as the editor holds it. `online` absent reads as register only, as the console reads it. */
data class AddOnGroupDraft(
  val id: String,
  val name: String = "",
  val min: Int = 0,
  val max: Int = 1,
  val online: Boolean? = null,
  val choices: List<AddOnChoiceDraft> = emptyList(),
  /** `"text"` makes the group a write-in (write-ins): one field the customer types into. */
  val kind: String? = null,
  /** A write-in's longest answer, 1 to 40 characters. */
  val maxLength: Int? = null,
  /** A write-in that takes numbers only, such as a number. */
  val digitsOnly: Boolean? = null,
  /** Print the group's name before the choice on the order ("Size: M"). */
  val nameOnOrder: Boolean? = null,
) {
  /** Whether a pick is required before the item can be added. */
  val required: Boolean get() = min > 0

  /** Whether the group is a write-in the customer types. */
  val isWriteIn: Boolean get() = kind == WRITE_IN_KIND
}

@OptIn(ExperimentalUuidApi::class)
private fun newAddOnId(prefix: String): String = prefix + Uuid.random().toHexString().take(8)

/** A new group, as the console makes one: optional, pick one, shown on the website, with one empty choice. */
fun newAddOnGroup(mintId: (String) -> String = ::newAddOnId): AddOnGroupDraft =
  AddOnGroupDraft(id = mintId("g"), online = true, choices = listOf(AddOnChoiceDraft(id = mintId("o"))))

/**
 * A new write-in (write-ins), as the console's `newWriteInGroup`: one field the customer types into, such as
 * a name to print or an engraving. Required, shown on the website, free until the merchant sets what it adds.
 */
fun newWriteInGroup(mintId: (String) -> String = ::newAddOnId): AddOnGroupDraft = AddOnGroupDraft(
  id = mintId("g"), kind = WRITE_IN_KIND, min = 1, max = 1, maxLength = DEFAULT_WRITE_IN_LENGTH, online = true,
  choices = listOf(AddOnChoiceDraft(id = mintId("o"))),
)

/** A write-in renamed (`withWriteInName`): its one choice carries the same name, so every reader that names a pick by its choice names the field. */
fun AddOnGroupDraft.withWriteInName(name: String): AddOnGroupDraft =
  copy(name = name, choices = choices.mapIndexed { at, choice -> if (at == 0) choice.copy(name = name) else choice })

/** A typed "Longest answer", as the console keeps it: a whole number from 1 to 40; anything unreadable is 1. */
fun writeInLengthOf(text: String): Int = (text.filter(Char::isDigit).toIntOrNull() ?: 1).coerceIn(1, MAX_WRITE_IN_LENGTH)

fun newAddOnChoice(mintId: (String) -> String = ::newAddOnId): AddOnChoiceDraft = AddOnChoiceDraft(id = mintId("o"))

/** "Price by size" where the product varies by one option, else "Price by variant", as the console says it. */
fun priceByLabel(options: List<OptionDraft>): String {
  val named = options.filter { it.name.isNotBlank() }
  return if (named.size == 1) "Price by ${named[0].name.trim().lowercase()}" else "Price by variant"
}

private fun dollarsText(cents: Double?): String =
  cents?.takeIf { it > 0 }?.let { value -> kotlin.math.round(value).toLong().let { "${it / 100}.${(it % 100).toString().padStart(2, '0')}" } }.orEmpty()

/** The add-ons a stored product has, as drafts. */
fun addOnDrafts(data: Map<String, Any?>): List<AddOnGroupDraft> =
  (data["modifierGroups"] as? List<*>).orEmpty().mapNotNull { entry ->
    val group = entry as? Map<*, *> ?: return@mapNotNull null
    val id = group["id"] as? String ?: return@mapNotNull null
    AddOnGroupDraft(
      id = id,
      name = group["name"] as? String ?: "",
      min = (group["min"] as? Number)?.toInt() ?: 0,
      max = (group["max"] as? Number)?.toInt() ?: 1,
      online = group["online"] as? Boolean,
      kind = group["kind"] as? String,
      maxLength = (group["maxLength"] as? Number)?.toInt(),
      digitsOnly = group["digitsOnly"] as? Boolean,
      nameOnOrder = group["nameOnOrder"] as? Boolean,
      choices = (group["options"] as? List<*>).orEmpty().mapNotNull { raw ->
        val option = raw as? Map<*, *> ?: return@mapNotNull null
        AddOnChoiceDraft(
          id = option["id"] as? String ?: return@mapNotNull null,
          name = option["name"] as? String ?: "",
          price = dollarsText((option["priceCents"] as? Number)?.toDouble()),
          byVariant = (option["priceCentsByVariant"] as? Map<*, *>).orEmpty().mapNotNull { (key, value) ->
            val variant = key as? String ?: return@mapNotNull null
            variant to dollarsText((value as? Number)?.toDouble()).ifEmpty { "0.00" }
          }.toMap(),
          imageUrl = option["imageUrl"] as? String ?: "",
          note = option["note"] as? String ?: "",
          includes = (option["includes"] as? List<*>).orEmpty().filterIsInstance<String>().joinToString("\n"),
          quoted = option["quoted"] == true,
        )
      },
    )
  }

/** Cents from a typed price: empty is free; anything else must be a number of dollars. */
private fun addOnCents(text: String): Double? = if (text.isBlank()) 0.0 else parseMoneyCents(text)?.toDouble()

/** The groups as the contract holds them; a price that is not a number reads as -1, which the check refuses. */
fun addOnGroups(drafts: List<AddOnGroupDraft>): List<ProductModifierGroup> =
  drafts.map { group ->
    ProductModifierGroup(
      id = group.id,
      max = group.max.toDouble(),
      min = group.min.toDouble(),
      name = group.name,
      online = group.online,
      kind = group.kind,
      maxLength = group.maxLength?.toDouble(),
      digitsOnly = group.digitsOnly,
      nameOnOrder = group.nameOnOrder,
      options = group.choices.map { choice ->
        val byVariant = choice.byVariant.filterValues { it.isNotBlank() }.mapValues { addOnCents(it.value) ?: -1.0 }
        ProductModifierOption(
          id = choice.id,
          name = choice.name,
          priceCents = if (choice.quoted) 0.0 else addOnCents(choice.price) ?: -1.0,
          priceCentsByVariant = if (choice.quoted) null else byVariant.ifEmpty { null },
          quoted = if (choice.quoted) true else null,
        )
      },
    )
  }

/** Why the add-ons cannot be saved, in the console's words, or null. */
fun checkAddOns(drafts: List<AddOnGroupDraft>): String? = if (drafts.isEmpty()) null else modifierGroupsProblem(addOnGroups(drafts))

fun AddOnGroupDraft.withChoiceAdded(mintId: (String) -> String = ::newAddOnId): AddOnGroupDraft =
  if (choices.size >= POS_MAX_MODIFIER_OPTIONS) this else copy(choices = choices + newAddOnChoice(mintId))

/** The group without choice `index`; "at most" never asks for more choices than are left. */
fun AddOnGroupDraft.withChoiceRemoved(index: Int): AddOnGroupDraft {
  val left = choices.filterIndexed { at, _ -> at != index }
  return copy(choices = left, max = max.coerceAtMost(left.size).coerceAtLeast(1), min = min.coerceAtMost(left.size))
}

/** A choice with its price on one variant set, or cleared to the choice's own price when left empty. */
fun AddOnChoiceDraft.withVariantPrice(variantId: String, text: String): AddOnChoiceDraft =
  copy(byVariant = if (text.isBlank()) byVariant - variantId else byVariant + (variantId to text))

fun canAddAddOnGroup(drafts: List<AddOnGroupDraft>): Boolean = drafts.size < POS_MAX_MODIFIER_GROUPS

/**
 * The `modifierGroups` a save sends: each group and choice over its stored
 * record, so fields the apps do not edit are kept.
 */
fun addOnsJson(drafts: List<AddOnGroupDraft>, stored: JsonElement?): JsonArray {
  val storedGroups = (stored as? JsonArray).orEmpty().mapNotNull { it as? JsonObject }
  fun idOf(record: JsonObject) = (record["id"] as? JsonPrimitive)?.content
  val choiceCards = drafts.flatMap { group -> group.choices.map { (group.id to it.id) to it } }.toMap()
  return JsonArray(
    addOnGroups(drafts).map { group ->
      val storedGroup = storedGroups.firstOrNull { idOf(it) == group.id }
      val storedOptions = (storedGroup?.get("options") as? JsonArray).orEmpty().mapNotNull { it as? JsonObject }
      val fields = storedGroup?.toMutableMap() ?: mutableMapOf()
      fields["id"] = JsonPrimitive(group.id)
      fields["name"] = JsonPrimitive(group.name.trim())
      fields["min"] = JsonPrimitive(group.min.toLong())
      fields["max"] = JsonPrimitive(group.max.toLong())
      group.online?.let { fields["online"] = JsonPrimitive(it) }
      // A write-in (write-ins) and a group named on the order: each kept only when it says something.
      group.kind?.let { fields["kind"] = JsonPrimitive(it) } ?: fields.remove("kind")
      val writeIn = group.kind == WRITE_IN_KIND
      group.maxLength?.takeIf { writeIn }?.let { fields["maxLength"] = JsonPrimitive(it.toLong()) } ?: fields.remove("maxLength")
      group.digitsOnly?.takeIf { writeIn }?.let { fields["digitsOnly"] = JsonPrimitive(it) } ?: fields.remove("digitsOnly")
      group.nameOnOrder?.let { fields["nameOnOrder"] = JsonPrimitive(it) } ?: fields.remove("nameOnOrder")
      fields["options"] = JsonArray(
        group.options.map { option ->
          val choice = storedOptions.firstOrNull { idOf(it) == option.id }?.toMutableMap() ?: mutableMapOf()
          choice["id"] = JsonPrimitive(option.id)
          choice["name"] = JsonPrimitive(option.name.trim())
          choice["priceCents"] = JsonPrimitive(option.priceCents.toLong())
          val byVariant = option.priceCentsByVariant
          if (byVariant.isNullOrEmpty()) choice.remove("priceCentsByVariant")
          else choice["priceCentsByVariant"] = JsonObject(byVariant.mapValues { JsonPrimitive(it.value.toLong()) })
          // Priced in your quote: no price of its own in any currency either.
          if (option.quoted == true) {
            choice["quoted"] = JsonPrimitive(true)
            choice.remove("fixedPriceCents")
          } else choice.remove("quoted")
          // The picture card, as the console's `withChoiceCard` writes it: each kept only when it says something.
          val card = choiceCards[group.id to option.id]
          if (card != null) {
            val url = card.imageUrl.trim()
            if (url.isEmpty()) choice.remove("imageUrl") else choice["imageUrl"] = JsonPrimitive(url)
            val note = card.note.trim().take(PRODUCT_CHOICE_NOTE_MAX)
            if (note.isEmpty()) choice.remove("note") else choice["note"] = JsonPrimitive(note)
            val items = comboItems(card.includes)
            if (items.isEmpty()) choice.remove("includes") else choice["includes"] = JsonArray(items.map(::JsonPrimitive))
          }
          JsonObject(choice)
        },
      )
      JsonObject(fields)
    },
  )
}

/**
 * More combinations than a product holds (AGL-4100), in the console's words:
 * the count, and the way out, since the values typed are kept, not dropped.
 */
fun variantMatrixProblem(options: List<OptionDraft>): String? {
  val count = variantCountOf(options)
  if (count <= COMMERCE_MAX_VARIANTS) return null
  val shown = count.toString().reversed().chunked(3).joinToString(",").reversed()
  return "These options make $shown combinations, and a product holds at most $COMMERCE_MAX_VARIANTS. Keep as options only " +
    "what you stock separately, and move the rest to Add-ons: they combine without a limit, can be required, and can cost more on " +
    "some options. A choice the customer types, such as a name to print, is a write-in."
}
