// Copyright 2026 Aglyn LLC
// SPDX-License-Identifier: Apache-2.0

package com.aglyn.plugins.email

import com.aglyn.contracts.Contracts
import com.aglyn.core.grouped
import com.aglyn.pluginhost.parseUtcDay
import com.aglyn.pluginhost.utcDay
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlin.math.abs
import kotlin.math.floor

/*
 * AN AUDIENCE'S FILTERS (AGL-4305; the Swift plugin's `AudienceFilterModels.swift` holds the same), ported from the
 * console: the stored rule's normalizer and the saved-view translation from `dynamic-list-rule.ts` (replayed from
 * function-cases.generated.json by AudienceFilterModelsTest), and the edit form's draft, its two conversions and the
 * sentences that read a rule back from `dynamic-list-rule-fields.tsx`. A rule is held as the plain values Firestore
 * stores, so what is saved is the shape the console writes.
 */

/** A stored rule (`orgs/{orgId}/lists/{listId}.rule`), as plain values. */
typealias AudienceRule = Map<String, Any?>

/** The silos a rule may draw people from, in the console's order (`DynamicListSource`). */
val AUDIENCE_SOURCES = listOf("contacts", "leads", "siteMembers", "formSubmissions")

/** How each silo reads on screen. */
val AUDIENCE_SOURCE_LABELS = mapOf("contacts" to "Contacts", "leads" to "Leads", "siteMembers" to "Site members", "formSubmissions" to "Form submissions")

/** The same silos, lower-cased for the middle of a sentence. */
val AUDIENCE_SOURCE_PHRASES =
  mapOf("contacts" to "contacts", "leads" to "leads", "siteMembers" to "site members", "formSubmissions" to "form submissions")

/** `DYNAMIC_LIST_CUSTOM_OPS`, in order. */
val AUDIENCE_CUSTOM_OPS = listOf("eq", "neq", "contains", "gt", "lt", "set", "unset")

/** The operators that compare against a value the clause carries. */
val AUDIENCE_VALUED_OPS = setOf("eq", "neq", "contains", "gt", "lt")

/** How each custom-field operator reads, as the verb of a clause. */
val AUDIENCE_CUSTOM_OP_LABELS = mapOf(
  "eq" to "is", "neq" to "is not", "contains" to "contains", "gt" to "is more than", "lt" to "is less than", "set" to "is set",
  "unset" to "is not set",
)

/** The core's capture sources in `CONTACT_SOURCE_LABELS` order; their words come from the contract. */
val AUDIENCE_CAPTURE_SOURCE_ORDER = listOf("form", "member", "order", "booking", "newsletter", "api", "manual", "import", "account")

/** `labelContactSource`: a core source by its label, then a plugin's declared door (`waiver` reads "Waiver signed"), any other word as itself. */
fun audienceSourceLabel(source: String): String = source.trim().let { Contracts.nativeContactSourceLabels[it] ?: it }

/** `listContactSourceOptions`: every source a filter can offer. */
fun audienceCaptureSourceOptions(): List<Pair<String, String>> {
  val labels = Contracts.nativeContactSourceLabels
  val ordered = AUDIENCE_CAPTURE_SOURCE_ORDER.filter { it in labels } + labels.keys.filter { it !in AUDIENCE_CAPTURE_SOURCE_ORDER }.sorted()
  return ordered.map { it to audienceSourceLabel(it) }
}

/** A lifecycle stage by its label. */
fun audienceStageLabel(stage: String): String = Contracts.contactLifecycleStageLabels[stage] ?: stage

/*---------- JavaScript's readings of a stored value ----------*/

/** `Number(value)` for the values a rule can hold; null where JavaScript answers NaN. */
private fun jsNumber(value: Any?, present: Boolean): Double? = when {
  !present -> null
  value == null -> 0.0
  value is Boolean -> if (value) 1.0 else 0.0
  value is Number -> value.toDouble()
  value is String -> value.trim().let { if (it.isEmpty()) 0.0 else it.toDoubleOrNull() }
  else -> null
}

/** A number as JavaScript writes it (`String(5)` is `5`, not `5.0`). */
fun audienceNumberText(value: Double): String =
  if (value.isFinite() && floor(value) == value && abs(value) < 1e21) value.toLong().toString() else value.toString()

/** `String(value ?? '')`. */
private fun jsString(value: Any?): String = when (value) {
  null -> ""
  is String -> value
  is Boolean -> value.toString()
  is Number -> audienceNumberText(value.toDouble())
  else -> value.toString()
}

/** The first [count] UTF-16 units of [text], as `String.prototype.slice` counts. */
private fun jsPrefix(text: String, count: Int) = if (text.length <= count) text else text.substring(0, count)

/** A number as Firestore's web SDK stores it: a safe integer as an integer, anything else as a double. */
fun audienceStoredNumber(value: Double): Any =
  if (floor(value) == value && abs(value) <= 9_007_199_254_740_991.0 && !(value == 0.0 && 1.0 / value < 0)) value.toLong() else value

private fun asStringArray(value: Any?): List<String> =
  (value as? List<*>)?.map { jsString(it).trim() }?.filter { it.isNotEmpty() && it.length <= 120 }?.take(50) ?: emptyList()

private fun asPositiveNumber(block: Map<String, Any?>, key: String): Double? =
  jsNumber(block[key], key in block)?.takeIf { it.isFinite() && it >= 0 }

/** `normalizeContainerIds`: strings only, trimmed, de-duplicated, at most twenty. */
private fun normalizeContainerIds(raw: Any?): List<String> {
  val seen = mutableListOf<String>()
  for (entry in raw as? List<*> ?: return seen) {
    val id = (entry as? String)?.trim() ?: continue
    if (id.isEmpty() || id in seen) continue
    seen += id
    if (seen.size >= 20) break
  }
  return seen
}

/** `normalizeContactFieldKey`: a custom field's stored key, or null. */
fun audienceFieldKey(input: Any?): String? {
  val key = jsString(input).trim().lowercase()
    .replace(Regex("""[\s-]+"""), "_")
    .replace(Regex("[^a-z0-9_]"), "")
    .replace(Regex("_+"), "_")
    .replace(Regex("^[^a-z]+"), "")
    .replace(Regex("_+$"), "")
    .take(40)
  return key.takeIf { Regex("^[a-z][a-z0-9_]{0,39}$").matches(it) }
}

@Suppress("UNCHECKED_CAST")
private fun asMap(value: Any?): Map<String, Any?> = value as? Map<String, Any?> ?: emptyMap()

/*---------- The stored rule ----------*/

/** `normalizeCustomClause`: a stored custom-field clause, or null. */
private fun normalizeCustomClause(raw: Any?): Map<String, Any?>? {
  val entry = asMap(raw)
  val key = audienceFieldKey(entry["key"]) ?: return null
  val op = (entry["op"] as? String)?.takeIf { it in AUDIENCE_CUSTOM_OPS } ?: return null
  if (op !in AUDIENCE_VALUED_OPS) return mapOf("key" to key, "op" to op)
  return when (val value = entry["value"]) {
    is String -> jsPrefix(value.trim(), 500).takeIf { it.isNotEmpty() }?.let { mapOf("key" to key, "op" to op, "value" to it) }
    is Boolean -> mapOf("key" to key, "op" to op, "value" to value)
    is Number -> value.toDouble().takeIf { it.isFinite() }?.let { mapOf("key" to key, "op" to op, "value" to audienceStoredNumber(it)) }
    else -> null
  }
}

/** `normalizeDimensions`: the filters shared by the rule and each of its OR branches. */
private fun normalizeDimensions(value: Map<String, Any?>): Map<String, Any?> {
  val out = linkedMapOf<String, Any?>()
  fun numbers(raw: Any?, keys: List<String>): Map<String, Any?> {
    val block = asMap(raw)
    return keys.mapNotNull { key -> asPositiveNumber(block, key)?.let { key to audienceStoredNumber(it) } }.toMap()
  }
  val references = Contracts.dynamicListMaxListReferences.toInt()
  val lists = listOf(
    "tags" to asStringArray(value["tags"]),
    "captureSources" to asStringArray(value["captureSources"]),
    "formNames" to asStringArray(value["formNames"]),
    "campaignIds" to normalizeContainerIds(value["campaignIds"]),
    "inListIds" to asStringArray(value["inListIds"]).take(references),
    "notInListIds" to asStringArray(value["notInListIds"]).take(references),
    "ownerUids" to asStringArray(value["ownerUids"]),
    "lifecycleStages" to asStringArray(value["lifecycleStages"]).filter { it in Contracts.nativeContactLifecycleStages },
    "companyIds" to asStringArray(value["companyIds"]),
  )
  for ((key, list) in lists) if (list.isNotEmpty()) out[key] = list
  for (key in listOf("createdAfterMs", "createdBeforeMs", "engagedWithinDays")) {
    asPositiveNumber(value, key)?.let { out[key] = audienceStoredNumber(it) }
  }
  numbers(value["behavior"], listOf("ordersCountAtLeast", "ltvCentsAtLeast", "lastPurchaseWithinDays", "noPurchaseForDays"))
    .takeIf { it.isNotEmpty() }?.let { out["behavior"] = it }
  numbers(value["engagement"], listOf("openedWithinDays", "clickedWithinDays", "notOpenedForDays", "notClickedForDays"))
    .takeIf { it.isNotEmpty() }?.let { out["engagement"] = it }
  val custom = (value["custom"] as? List<*>).orEmpty().take(Contracts.dynamicListMaxCustomClauses.toInt()).mapNotNull(::normalizeCustomClause)
  if (custom.isNotEmpty()) out["custom"] = custom
  return out
}

/** `normalizeDynamicListRule`: a stored rule coerced to the shape the sweep evaluates. */
fun normalizeAudienceRule(stored: Any?): AudienceRule {
  val value = asMap(stored)
  val rule = linkedMapOf<String, Any?>("sources" to asStringArray(value["sources"]).filter { it in AUDIENCE_SOURCES })
  jsString(value["segmentId"]).trim().takeIf { it.isNotEmpty() }?.let { rule["segmentId"] = it }
  jsString(value["viewId"]).trim().takeIf { it.isNotEmpty() }?.let { rule["viewId"] = it }
  if (value["negate"] == true) rule["negate"] = true
  rule.putAll(normalizeDimensions(value))
  // An empty OR branch matches everybody, so one would silently disable every branch beside it: dropped.
  val groups = (value["any"] as? List<*>).orEmpty().take(Contracts.dynamicListMaxGroups.toInt()).mapNotNull { raw ->
    val entry = asMap(raw)
    val group = normalizeDimensions(entry).toMutableMap()
    if (group.isEmpty()) return@mapNotNull null
    if (entry["negate"] == true) group["negate"] = true
    group
  }
  if (groups.isNotEmpty()) rule["any"] = groups
  return rule
}

/** `dynamicListRuleIsEmpty`: a rule that draws from no silo selects nobody. */
fun audienceRuleIsEmpty(rule: AudienceRule): Boolean = (rule["sources"] as? List<*>).isNullOrEmpty()

/*---------- A saved Contacts view as an audience ----------*/

/** One stored clause of a saved view (`CrmViewFilterClause`). */
data class AudienceViewClause(val field: String, val op: String, val value: String)

/** `normalizeCrmViewFilters`: a stored view's filters, held to the clause shape. */
fun audienceViewClauses(value: Any?): List<AudienceViewClause> {
  val array = value as? List<*> ?: return emptyList()
  fun text(raw: Any?, max: Int) = (raw as? String)?.let { jsPrefix(it.trim(), max) } ?: ""
  val clauses = mutableListOf<AudienceViewClause>()
  for (raw in array) {
    val entry = asMap(raw)
    val field = text(entry["field"], 80)
    val op = text(entry["op"], 40)
    val text = text(entry["value"], 500)
    if (field.isEmpty() || op.isEmpty()) continue
    if (text.isEmpty() && op != "isEmpty" && op != "isNotEmpty") continue
    clauses += AudienceViewClause(field, op, text)
    if (clauses.size >= Contracts.crmViewMaxFilters) break
  }
  return clauses
}

/** A view clause's day or instant, as `Date.parse` reads the filter bar's values. */
private fun viewInstant(text: String): Double? {
  if (Regex("""^\d{4}-\d{2}-\d{2}$""").matches(text)) return parseUtcDay(text)?.toDouble()
  return runCatching { kotlin.time.Instant.parse(text).toEpochMilliseconds().toDouble() }.getOrNull()
}

private val CUSTOM_VIEW_OPS = mapOf(
  "equals" to "eq", "is" to "eq", "=" to "eq", "doesNotEqual" to "neq", "!=" to "neq", "contains" to "contains", ">" to "gt", "<" to "lt",
  "isNotEmpty" to "set", "isEmpty" to "unset",
)

/** `dynamicListDimensionsForCrmView`: a view's filters as one AND-block, and the clauses that could not be. */
fun audienceViewTranslation(filters: List<AudienceViewClause>): Pair<Map<String, Any?>, List<AudienceViewClause>> {
  val dimensions = linkedMapOf<String, Any?>()
  val unsupported = mutableListOf<AudienceViewClause>()
  val behavior = linkedMapOf<String, Any?>()
  val custom = mutableListOf<Map<String, Any?>>()
  fun extend(key: String, values: List<String>) {
    dimensions[key] = (dimensions[key] as? List<*>).orEmpty().map { it as String } + values
  }
  val day = 86_400_000.0
  for (clause in filters) {
    val value = clause.value.trim()
    val values: List<String>? = when (clause.op) {
      "isAnyOf" -> value.split(',').map { it.trim() }.filter { it.isNotEmpty() }
      "equals", "is", "contains" -> if (value.isEmpty()) emptyList() else listOf(value)
      else -> null
    }
    val prefix = "custom_"
    if (clause.field.startsWith(prefix) && clause.field.length > prefix.length) {
      val key = audienceFieldKey(clause.field.substring(prefix.length))
      val op = CUSTOM_VIEW_OPS[clause.op]
      if (key != null && op != null) {
        custom += if (op == "set" || op == "unset") mapOf("key" to key, "op" to op) else mapOf("key" to key, "op" to op, "value" to value)
      } else {
        unsupported += clause
      }
      continue
    }
    var carried = false
    when (clause.field) {
      "tags" -> if (!values.isNullOrEmpty()) { extend("tags", values.map { it.lowercase() }); carried = true }
      "source" -> if (!values.isNullOrEmpty() && values.all { it in Contracts.nativeContactSourceLabels }) { extend("captureSources", values); carried = true }
      "ownerUid" -> if (!values.isNullOrEmpty()) { extend("ownerUids", values); carried = true }
      "lifecycleStage" -> if (!values.isNullOrEmpty() && values.all { it in Contracts.nativeContactLifecycleStages }) {
        extend("lifecycleStages", values)
        carried = true
      }
      "companyId" -> if (!values.isNullOrEmpty()) { extend("companyIds", values); carried = true }
      "createdAt" -> viewInstant(value)?.let { at ->
        carried = true
        when (clause.op) {
          "after" -> dimensions["createdAfterMs"] = audienceStoredNumber(at + day)
          "onOrAfter" -> dimensions["createdAfterMs"] = audienceStoredNumber(at)
          "before" -> dimensions["createdBeforeMs"] = audienceStoredNumber(at)
          "onOrBefore" -> dimensions["createdBeforeMs"] = audienceStoredNumber(at + day)
          "is" -> {
            dimensions["createdAfterMs"] = audienceStoredNumber(at)
            dimensions["createdBeforeMs"] = audienceStoredNumber(at + day)
          }
          else -> carried = false
        }
      }
      "ordersCount", "ltvCents" -> {
        val amount = jsNumber(value, true)
        if (amount != null && amount.isFinite() && (clause.op == ">=" || clause.op == ">")) {
          behavior[if (clause.field == "ordersCount") "ordersCountAtLeast" else "ltvCentsAtLeast"] =
            audienceStoredNumber(if (clause.op == ">") amount + 1 else amount)
          carried = true
        }
      }
    }
    if (!carried) unsupported += clause
  }
  if (behavior.isNotEmpty()) dimensions["behavior"] = behavior
  if (custom.isNotEmpty()) dimensions["custom"] = custom
  return dimensions to unsupported
}

/** Whether the audience picker offers a saved view: only one whose every filter an audience can carry. */
fun audienceViewIsOffered(filters: Any?): Boolean = audienceViewTranslation(audienceViewClauses(filters)).second.isEmpty()

/*---------- The edit form's draft ----------*/

/** A custom clause's value, typed as the field types it. */
sealed interface AudienceValue {
  data class Text(val string: String) : AudienceValue
  data class Num(val number: Double) : AudienceValue
  data class Flag(val flag: Boolean) : AudienceValue

  /** `String(value)`. */
  val text: String
    get() = when (this) {
      is Text -> string
      is Num -> audienceNumberText(number)
      is Flag -> flag.toString()
    }

  val plain: Any
    get() = when (this) {
      is Text -> string
      is Num -> number
      is Flag -> flag
    }

  companion object {
    fun of(raw: Any?): AudienceValue? = when (raw) {
      is Boolean -> Flag(raw)
      is Number -> Num(raw.toDouble())
      is String -> Text(raw)
      else -> null
    }
  }
}

/** One custom-field condition as the form holds it. */
data class AudienceCustomClause(val key: String, val op: String, val value: AudienceValue? = null) {
  val plain: Map<String, Any?> get() = buildMap {
    put("key", key)
    put("op", op)
    value?.let { put("value", it.plain) }
  }
}

/** How the filters combine (`DynamicListRuleMatch`). */
enum class AudienceMatch(val label: String) {
  ALL("All of the filters below"),
  ANY("Any one of the filters below"),
  NONE("Nobody matching all of them"),
}

/** `DynamicListRuleDraft`: the rule as the controls hold it — what was typed, not what it means. */
data class AudienceRuleDraft(
  val sources: List<String> = listOf("contacts"),
  val match: AudienceMatch = AudienceMatch.ALL,
  val segmentId: String = "",
  val viewId: String = "",
  val tags: String = "",
  val captureSources: List<String> = emptyList(),
  val formNames: String = "",
  val campaignIds: List<String> = emptyList(),
  /** `yyyy-mm-dd`, read as UTC. */
  val createdAfter: String = "",
  val createdBefore: String = "",
  val ordersCountAtLeast: String = "",
  /** Whole currency units; [audienceDraftToRule] is the only place this becomes cents. */
  val ltvAtLeast: String = "",
  val lastPurchaseWithinDays: String = "",
  val noPurchaseForDays: String = "",
  val openedWithinDays: String = "",
  val clickedWithinDays: String = "",
  val notOpenedForDays: String = "",
  val notClickedForDays: String = "",
  val inListIds: List<String> = emptyList(),
  val notInListIds: List<String> = emptyList(),
  val ownerUids: List<String> = emptyList(),
  val lifecycleStages: List<String> = emptyList(),
  val companyIds: List<String> = emptyList(),
  val custom: List<AudienceCustomClause> = emptyList(),
  val engagedWithinDays: String = "",
)

/** `splitRuleList`: comma-separated free text, trimmed, blanks dropped. */
fun audienceSplitList(value: String): List<String> = value.split(',').map { it.trim() }.filter { it.isNotEmpty() }

private fun number(block: Map<String, Any?>, key: String): Double? = (block[key] as? Number)?.toDouble()

private fun nested(block: Map<String, Any?>, group: String, key: String): Double? = number(asMap(block[group]), key)

/** `ruleToDraft`: a stored rule as the controls show it — the union of every filter in it, wherever it is carried. */
fun audienceRuleToDraft(rule: AudienceRule): AudienceRuleDraft {
  val blocks = listOf(rule) + (rule["any"] as? List<*>).orEmpty().map(::asMap)
  fun first(read: (Map<String, Any?>) -> Double?): Double? = blocks.firstNotNullOfOrNull(read)
  fun list(key: String): List<String> = blocks.flatMap { (it[key] as? List<*>).orEmpty().map { entry -> entry.toString() } }.distinct()
  fun text(read: (Map<String, Any?>) -> Double?): String = first(read)?.let(::audienceNumberText) ?: ""
  fun day(key: String): String = first { number(it, key) }?.takeIf { it.isFinite() }?.let { utcDay(it.toLong()) } ?: ""
  val custom = blocks.flatMap { (it["custom"] as? List<*>).orEmpty().map(::asMap) }
    .map { AudienceCustomClause(it["key"] as? String ?: "", it["op"] as? String ?: "", AudienceValue.of(it["value"])) }
    .distinct()
  return AudienceRuleDraft(
    sources = (rule["sources"] as? List<*>).orEmpty().map { it.toString() },
    match = when {
      !(rule["any"] as? List<*>).isNullOrEmpty() -> AudienceMatch.ANY
      rule["negate"] == true -> AudienceMatch.NONE
      else -> AudienceMatch.ALL
    },
    segmentId = rule["segmentId"] as? String ?: "",
    viewId = rule["viewId"] as? String ?: "",
    tags = list("tags").joinToString(", "),
    captureSources = list("captureSources"),
    formNames = list("formNames").joinToString(", "),
    campaignIds = list("campaignIds"),
    createdAfter = day("createdAfterMs"),
    createdBefore = day("createdBeforeMs"),
    ordersCountAtLeast = text { nested(it, "behavior", "ordersCountAtLeast") },
    ltvAtLeast = first { nested(it, "behavior", "ltvCentsAtLeast") }?.let { audienceNumberText(it / 100) } ?: "",
    lastPurchaseWithinDays = text { nested(it, "behavior", "lastPurchaseWithinDays") },
    noPurchaseForDays = text { nested(it, "behavior", "noPurchaseForDays") },
    openedWithinDays = text { nested(it, "engagement", "openedWithinDays") },
    clickedWithinDays = text { nested(it, "engagement", "clickedWithinDays") },
    notOpenedForDays = text { nested(it, "engagement", "notOpenedForDays") },
    notClickedForDays = text { nested(it, "engagement", "notClickedForDays") },
    inListIds = list("inListIds"),
    notInListIds = list("notInListIds"),
    ownerUids = list("ownerUids"),
    lifecycleStages = list("lifecycleStages"),
    companyIds = list("companyIds"),
    custom = custom,
    engagedWithinDays = text { number(it, "engagedWithinDays") },
  )
}

/** `typedNumber`: a typed number, or nothing — an empty box is not zero. */
private fun typedNumber(value: String): Double? = value.trim().takeIf { it.isNotEmpty() }?.toDoubleOrNull()?.takeIf { it.isFinite() && it >= 0 }

/** `draftDimensions`: each filter of the draft as the smallest block it can live in. */
private fun draftBlocks(draft: AudienceRuleDraft): List<Map<String, Any?>> = buildList {
  audienceSplitList(draft.tags).takeIf { it.isNotEmpty() }?.let { add(mapOf("tags" to it)) }
  if (draft.captureSources.isNotEmpty()) add(mapOf("captureSources" to draft.captureSources))
  audienceSplitList(draft.formNames).takeIf { it.isNotEmpty() }?.let { add(mapOf("formNames" to it)) }
  if (draft.campaignIds.isNotEmpty()) add(mapOf("campaignIds" to draft.campaignIds))
  if (draft.createdAfter.isNotEmpty()) parseUtcDay(draft.createdAfter)?.let { add(mapOf("createdAfterMs" to it.toDouble())) }
  if (draft.createdBefore.isNotEmpty()) parseUtcDay(draft.createdBefore)?.let { add(mapOf("createdBeforeMs" to it.toDouble())) }
  typedNumber(draft.ordersCountAtLeast)?.let { add(mapOf("behavior" to mapOf("ordersCountAtLeast" to it))) }
  // Whole units in, cents out — rounded as `Math.round` rounds.
  typedNumber(draft.ltvAtLeast)?.let { add(mapOf("behavior" to mapOf("ltvCentsAtLeast" to floor(it * 100 + 0.5)))) }
  typedNumber(draft.lastPurchaseWithinDays)?.let { add(mapOf("behavior" to mapOf("lastPurchaseWithinDays" to it))) }
  typedNumber(draft.noPurchaseForDays)?.let { add(mapOf("behavior" to mapOf("noPurchaseForDays" to it))) }
  typedNumber(draft.openedWithinDays)?.let { add(mapOf("engagement" to mapOf("openedWithinDays" to it))) }
  typedNumber(draft.clickedWithinDays)?.let { add(mapOf("engagement" to mapOf("clickedWithinDays" to it))) }
  typedNumber(draft.notOpenedForDays)?.let { add(mapOf("engagement" to mapOf("notOpenedForDays" to it))) }
  typedNumber(draft.notClickedForDays)?.let { add(mapOf("engagement" to mapOf("notClickedForDays" to it))) }
  if (draft.inListIds.isNotEmpty()) add(mapOf("inListIds" to draft.inListIds))
  if (draft.notInListIds.isNotEmpty()) add(mapOf("notInListIds" to draft.notInListIds))
  if (draft.ownerUids.isNotEmpty()) add(mapOf("ownerUids" to draft.ownerUids))
  if (draft.lifecycleStages.isNotEmpty()) add(mapOf("lifecycleStages" to draft.lifecycleStages))
  if (draft.companyIds.isNotEmpty()) add(mapOf("companyIds" to draft.companyIds))
  typedNumber(draft.engagedWithinDays)?.let { add(mapOf("engagedWithinDays" to it)) }
  // One block per condition row, so "any one of the filters" reads each row as a filter of its own.
  for (clause in draft.custom) add(mapOf("custom" to listOf(clause.plain)))
}

/** `mergeDimensions`: the blocks as one AND-block, `behavior` and `engagement` merged at depth and `custom` joined. */
private fun mergeBlocks(blocks: List<Map<String, Any?>>): Map<String, Any?> {
  val merged = linkedMapOf<String, Any?>()
  for (block in blocks) for ((key, value) in block) {
    merged[key] = when (key) {
      "behavior", "engagement" -> asMap(merged[key]) + asMap(value)
      "custom" -> (merged[key] as? List<*>).orEmpty() + (value as? List<*>).orEmpty()
      else -> value
    }
  }
  return merged
}

/** `draftToRule`: what the controls mean, coerced by the function the sweep reads the rule through. */
fun audienceDraftToRule(draft: AudienceRuleDraft): AudienceRule {
  val blocks = draftBlocks(draft)
  val input = linkedMapOf<String, Any?>("sources" to draft.sources)
  if (draft.segmentId.isNotEmpty()) input["segmentId"] = draft.segmentId
  if (draft.viewId.isNotEmpty()) input["viewId"] = draft.viewId
  if (draft.match == AudienceMatch.ANY) {
    input["any"] = blocks
  } else {
    input.putAll(mergeBlocks(blocks))
    // `none` over no filters would exclude everyone, so the flag is written only when there is something to invert.
    if (draft.match == AudienceMatch.NONE && blocks.isNotEmpty()) input["negate"] = true
  }
  return normalizeAudienceRule(input)
}

/*---------- The rule, read back ----------*/

/** `DynamicListRuleNames`: names for the ids a rule stores, so a clause names an audience rather than an id. */
data class AudienceRuleNames(
  val lists: Map<String, String> = emptyMap(),
  val segments: Map<String, String> = emptyMap(),
  val views: Map<String, String> = emptyMap(),
  val campaigns: Map<String, String> = emptyMap(),
  val members: Map<String, String> = emptyMap(),
  val companies: Map<String, String> = emptyMap(),
  val fields: Map<String, String> = emptyMap(),
)

private fun named(id: String, names: Map<String, String>) = names[id]?.takeIf { it.isNotEmpty() } ?: id

private fun describeCustomClause(raw: Map<String, Any?>, names: AudienceRuleNames): String {
  val op = raw["op"] as? String ?: ""
  val field = named(raw["key"] as? String ?: "", names.fields)
  val verb = AUDIENCE_CUSTOM_OP_LABELS[op] ?: op
  if (op == "set" || op == "unset") return "$field $verb"
  val value = AudienceValue.of(raw["value"])?.text ?: ""
  return if (op == "neq") "$field $verb $value (a blank does not count)" else "$field $verb $value"
}

/** `describeDimensions`: one AND-block as clauses, each naming a filter that is set. */
private fun describeDimensions(rule: Map<String, Any?>, names: AudienceRuleNames): List<String> = buildList {
  fun strings(key: String) = (rule[key] as? List<*>).orEmpty().map { it.toString() }
  fun n(value: Double) = audienceNumberText(value)
  if (strings("tags").isNotEmpty()) add("Tagged any of: ${strings("tags").joinToString(", ")}.")
  if (strings("captureSources").isNotEmpty()) add("Captured by: ${strings("captureSources").joinToString(", ") { audienceSourceLabel(it) }}.")
  if (strings("formNames").isNotEmpty()) add("Submitted any of: ${strings("formNames").joinToString(", ")}.")
  if (strings("campaignIds").isNotEmpty()) {
    add("Filed under any of these campaigns: ${strings("campaignIds").joinToString(", ") { named(it, names.campaigns) }} — contacts and form submissions only.")
  }
  number(rule, "createdAfterMs")?.let { add("Created on or after ${utcDay(it.toLong())}.") }
  number(rule, "createdBeforeMs")?.let { add("Created before ${utcDay(it.toLong())}.") }
  nested(rule, "behavior", "ordersCountAtLeast")?.let { add("At least ${n(it)} orders.") }
  nested(rule, "behavior", "ltvCentsAtLeast")?.let { add("Spent at least ${n(it / 100)}.") }
  nested(rule, "behavior", "lastPurchaseWithinDays")?.let { add("Bought within the last ${n(it)} days.") }
  nested(rule, "behavior", "noPurchaseForDays")?.let { add("Has bought nothing for ${n(it)} days.") }
  nested(rule, "engagement", "openedWithinDays")?.let { add("Opened one of your emails in the last ${n(it)} days.") }
  nested(rule, "engagement", "clickedWithinDays")?.let { add("Clicked a link in one of your emails in the last ${n(it)} days.") }
  nested(rule, "engagement", "notOpenedForDays")?.let { add("Has opened nothing for ${n(it)} days, or never opened anything.") }
  nested(rule, "engagement", "notClickedForDays")?.let { add("Has clicked nothing for ${n(it)} days, or never clicked anything.") }
  if (strings("inListIds").isNotEmpty()) add("Already on: ${strings("inListIds").joinToString(", ") { named(it, names.lists) }}.")
  if (strings("notInListIds").isNotEmpty()) add("Not on: ${strings("notInListIds").joinToString(", ") { named(it, names.lists) }}.")
  if (strings("ownerUids").isNotEmpty()) add("Owned by: ${strings("ownerUids").joinToString(", ") { named(it, names.members) }}.")
  if (strings("lifecycleStages").isNotEmpty()) add("In stage: ${strings("lifecycleStages").joinToString(", ") { audienceStageLabel(it) }}.")
  if (strings("companyIds").isNotEmpty()) add("At company: ${strings("companyIds").joinToString(", ") { named(it, names.companies) }}.")
  number(rule, "engagedWithinDays")?.let { add("Opened or clicked one of your campaigns in the last ${n(it)} days.") }
  for (clause in (rule["custom"] as? List<*>).orEmpty()) add("${describeCustomClause(asMap(clause), names)}.")
}

/** `describeDynamicListRule`: the rule, in the sentences the console reads it back in. */
fun describeAudienceRule(rule: AudienceRule, names: AudienceRuleNames = AudienceRuleNames()): List<String> = buildList {
  val sources = (rule["sources"] as? List<*>).orEmpty().map { it.toString() }
  add(
    if (sources.isEmpty()) "Draws from nothing, so it matches nobody."
    else "Draws from ${sources.joinToString(", ") { AUDIENCE_SOURCE_PHRASES[it] ?: it }}.",
  )
  (rule["segmentId"] as? String)?.takeIf { it.isNotEmpty() }?.let { add("Reuses saved segment ${named(it, names.segments)}.") }
  (rule["viewId"] as? String)?.takeIf { it.isNotEmpty() }?.let { add("Reuses saved view ${named(it, names.views)}.") }
  val own = describeDimensions(rule, names)
  if (rule["negate"] == true && own.isNotEmpty()) {
    add("Excludes anyone matching all of: ${own.joinToString("; ") { it.removeSuffix(".") }}.")
  } else {
    addAll(own)
  }
  val branches = (rule["any"] as? List<*>).orEmpty().map(::asMap).mapNotNull { group ->
    val inner = describeDimensions(group, names)
    if (inner.isEmpty()) return@mapNotNull null
    val joined = inner.joinToString(" and ") { it.removeSuffix(".").lowercase() }
    if (group["negate"] == true) "not ($joined)" else joined
  }
  if (branches.isNotEmpty()) add("And at least one of these: ${branches.joinToString("; or ")}.")
}

/*---------- Finding people for a fixed audience ----------*/

/**
 * What `email/list-rule-preview` found (`FoundPeople` in `list-members-panel.tsx`): how many the filters matched, the
 * batch one add can carry, and the same consent readout the typed path reads.
 */
data class FoundPeople(
  /** People the filters matched — NOT the length of [emails]. */
  val matched: Long = 0,
  /** [emails] is one batch of a larger match. */
  val truncated: Boolean = false,
  /** False when the scan hit its budget, so [matched] is itself a floor. */
  val complete: Boolean = true,
  val emails: List<String> = emptyList(),
  /** The hard refusals only, as "input — summary": an address that merely needs the attestation is not one. */
  val refusals: List<String> = emptyList(),
  val optedIn: Long = 0,
  val needAttestation: Long = 0,
  val refused: Long = 0,
) {
  /** The people one add can put on the list: the opted in, and those the attestation covers. */
  val enrollable: Long get() = optedIn + needAttestation

  companion object {
    fun of(answer: JsonElement?): FoundPeople {
      val body = answer as? JsonObject ?: return FoundPeople()
      fun primitive(element: JsonElement?) = element as? JsonPrimitive
      fun count(key: String) = primitive(body[key])?.doubleOrNull?.toLong() ?: 0L
      return FoundPeople(
        matched = count("matched"),
        truncated = primitive(body["truncated"])?.booleanOrNull == true,
        complete = primitive(body["complete"])?.booleanOrNull != false,
        emails = (body["emails"] as? JsonArray).orEmpty().mapNotNull { primitive(it)?.takeIf { p -> p.isString }?.content },
        refusals = (body["verdicts"] as? JsonArray).orEmpty().mapNotNull { verdict ->
          val entry = verdict as? JsonObject ?: return@mapNotNull null
          primitive(entry["refusal"])?.contentOrNull?.takeIf { it.isNotEmpty() } ?: return@mapNotNull null
          "${primitive(entry["input"])?.contentOrNull.orEmpty()} — ${primitive(entry["summary"])?.contentOrNull.orEmpty()}"
        },
        optedIn = count("optedIn"),
        needAttestation = count("needAttestation"),
        refused = count("refused"),
      )
    }
  }
}

/** How many the search found, as the console's alert says it. */
fun foundPeopleText(found: FoundPeople): String =
  (if (found.matched == 1L) "1 person matches" else "${grouped(found.matched)} people match") +
    (if (found.truncated) " — this batch covers the first ${found.emails.size}. Add them, then search again for the rest." else "") +
    (if (found.complete) "" else " The search stopped at its read budget, so this is at least that many rather than exactly.")

/** The consent readout over a candidate set, before anyone is added. */
fun foundConsentText(found: FoundPeople): String = listOfNotNull(
  found.optedIn.takeIf { it > 0 }?.let { "$it already opted in" },
  found.needAttestation.takeIf { it > 0 }?.let { "$it with no opt-in on record" },
  found.refused.takeIf { it > 0 }?.let { "$it cannot be added at all" },
).joinToString(" · ")

/** The one assertion that covers the batch, naming the number it covers. */
fun attestationText(count: Long): String =
  "I have permission to send marketing email to the $count ${if (count == 1L) "person" else "people"} above with no opt-in on record. This is recorded against my account, with the date."

/** What an add did, in the snackbar's words. */
fun addedPeopleText(added: Long): String = if (added == 1L) "One person added" else "$added people added"

/** The addresses an add did not enrol, each with why (`results` of `email/list-members-add`). */
fun notAddedLines(answer: JsonElement?): List<String> =
  ((answer as? JsonObject)?.get("results") as? JsonArray).orEmpty().mapNotNull { result ->
    val entry = result as? JsonObject ?: return@mapNotNull null
    if ((entry["enrolled"] as? JsonPrimitive)?.booleanOrNull == true) return@mapNotNull null
    "${(entry["input"] as? JsonPrimitive)?.contentOrNull.orEmpty()} — not added. ${(entry["error"] as? JsonPrimitive)?.contentOrNull.orEmpty()}"
  }

/*---------- An audience's page (AGL-4305) ----------*/

/**
 * The audience card's count, in the console's words (`list-detail-card`): "Counting subscribers…" until the server
 * answers (or when it could not), "1 subscriber", else the grouped number ("1,234 subscribers").
 */
fun subscriberCountText(count: Long?): String = when (count) {
  null -> "Counting subscribers…"
  1L -> "1 subscriber"
  else -> "${grouped(count)} subscribers"
}
