package com.aglyn.plugins.marketplace

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlin.math.floor

/*
 * The Design Studio's model (AGL-4305), ported from the marketplace bundle's own (`libs/plugins/design-studio/src/lib/
 * model`): a template (its views, zones and palettes) made whole and safe as `cleanDesignTemplate` makes it, a shopper's
 * design as `cleanDesign` reads it, the order line's words (`designSummary`), and each view's print file (`viewPrintSvg`,
 * `recolorSvg`, `nestSvg`) with the print pack's zip (`zipStored`). DesignStudioCasesTest replays the console's own answers
 * (function-cases.generated.json); the Apple plugin's DesignStudioModel.swift is the same.
 */

/** The plugin's id in the platform's plugin storage, and on a cart line (`STORAGE_PLUGIN_ID`). */
const val DESIGN_STUDIO_PLUGIN_ID = "aglyn.design-studio"
/** The bundle's manifest id (`MANIFEST_ID`): an install answers to it or to the identity above. */
const val DESIGN_STUDIO_MANIFEST_ID = "design-studio"
const val DESIGN_TEMPLATES_COLLECTION = "templates"

enum class DesignZoneKind(val raw: String, val label: String) {
  TEXT("text", "Text (a name, a line)"),
  NUMBER("number", "Number"),
  LOGO("logo", "Logos"),
  COLOR("color", "Color fill"),
  IMAGE("image", "Picture or pattern");

  companion object {
    fun of(raw: String?): DesignZoneKind? = entries.firstOrNull { it.raw == raw }
  }
}

/** `DESIGN_TEMPLATE_LIMITS`. */
object DesignTemplateLimits {
  const val VIEWS = 12
  const val ZONES = 60
  const val PALETTES = 12
  const val COLORS = 48
  const val PRODUCTS = 50
  const val LOGOS_PER_ZONE = 12
  const val TEXT = 80
  const val NAME = 80
  const val MAX_INCHES = 600.0
}

data class DesignShowWhen(val option: String, val values: List<String>)
data class DesignColor(val name: String, val hex: String)
data class DesignPalette(val id: String, val name: String, val colors: List<DesignColor>)

/** Artwork that follows one of the product's choices: each value its own file, in the order they were given. */
data class DesignArtworkByChoice(val option: String, val files: List<Pair<String, String>>) {
  fun fileFor(value: String): String? = files.lastOrNull { it.first == value }?.second
  fun with(value: String, file: String): DesignArtworkByChoice =
    if (files.any { it.first == value }) copy(files = files.map { if (it.first == value) value to file else it }) else copy(files = files + (value to file))
}

data class DesignView(
  val id: String,
  val name: String,
  val artworkFileId: String? = null,
  val widthIn: Double,
  val heightIn: Double,
  val bleedIn: Double,
  val showWhen: DesignShowWhen? = null,
  val artworkByChoice: DesignArtworkByChoice? = null,
)

data class DesignZone(
  val id: String,
  val viewId: String,
  val kind: DesignZoneKind,
  val label: String,
  val x: Double,
  val y: Double,
  val width: Double,
  val height: Double,
  val rotation: Double,
  val required: Boolean,
  val showWhen: DesignShowWhen? = null,
  val maxLength: Double? = null,
  val fonts: List<String>? = null,
  val paletteId: String? = null,
  val maxLogos: Double? = null,
  val fillTargets: List<String>? = null,
  val placeholder: String? = null,
  val scale: Double? = null,
  val outline: Boolean? = null,
  val defaultColor: String? = null,
  val defaultOutline: String? = null,
)

data class DesignTemplateData(
  val name: String,
  val productIds: List<String>,
  val views: List<DesignView>,
  val zones: List<DesignZone>,
  val palettes: List<DesignPalette>,
  val requireLogoRights: Boolean,
)

// JavaScript's readings

/** `String.prototype.trim`: Unicode's whitespace and the byte-order mark. */
internal fun jsTrim(text: String): String = text.trim { it.isWhitespace() || it == '\uFEFF' || it == '\u00A0' }

/** The first [max] UTF-16 units, as `slice(0, max)` takes them. */
internal fun jsSlice(text: String, max: Int): String = if (text.length > max) text.substring(0, max) else text

/** `Number(value)` for what a stored template holds. */
internal fun jsNumber(value: JsonElement?): Double = when {
  value == null -> Double.NaN
  value is JsonNull -> 0.0
  value is JsonPrimitive && value.isString -> {
    val trimmed = jsTrim(value.content)
    when {
      trimmed.isEmpty() -> 0.0
      trimmed == "Infinity" || trimmed == "+Infinity" -> Double.POSITIVE_INFINITY
      trimmed == "-Infinity" -> Double.NEGATIVE_INFINITY
      trimmed.lowercase().let { "inf" in it || "nan" in it } -> Double.NaN
      else -> trimmed.toDoubleOrNull() ?: Double.NaN
    }
  }
  value is JsonPrimitive -> value.booleanOrNull?.let { if (it) 1.0 else 0.0 } ?: value.doubleOrNull ?: Double.NaN
  else -> Double.NaN
}

/** `Math.round`: halves go up. */
internal fun jsRound(value: Double): Double = floor(value + 0.5)

/** How JavaScript writes a number into text: no `.0` on a whole one, never an exponent for a small one. */
internal fun jsString(value: Double): String {
  if (value == floor(value) && kotlin.math.abs(value) < 1e21) return if (value == 0.0) "0" else value.toLong().toString()
  val text = value.toString()
  return if ("E" in text) java.math.BigDecimal(text).stripTrailingZeros().toPlainString() else text
}

/** JavaScript's `$` is the end of the text; Java's also matches before a final line break. */
private fun jsPattern(pattern: String, ignoreCase: Boolean = false): Regex {
  val fixed = if (pattern.endsWith("$") && !pattern.endsWith("\\$")) pattern.dropLast(1) + "\\z" else pattern
  return if (ignoreCase) Regex(fixed, RegexOption.IGNORE_CASE) else Regex(fixed)
}

internal fun jsTest(pattern: String, text: String, ignoreCase: Boolean = false): Boolean = jsPattern(pattern, ignoreCase).containsMatchIn(text)

/** `text.replace(/pattern/g, replace)`, the replacement made from the match's groups. */
internal fun jsReplace(text: String, pattern: String, ignoreCase: Boolean = false, replace: (List<String?>) -> String): String =
  jsPattern(pattern, ignoreCase).replace(text) { match -> replace(match.groups.map { it?.value }) }

internal fun jsReplace(text: String, pattern: String, with: String, ignoreCase: Boolean = false): String =
  jsReplace(text, pattern, ignoreCase) { with }

// The template, made whole (template.ts)

private const val DESIGN_HEX = "^#[0-9a-fA-F]{6}$"

private fun str(value: JsonElement?): String? = (value as? JsonPrimitive)?.takeIf { it.isString }?.content
private fun list(value: JsonElement?): List<JsonElement> = (value as? JsonArray) ?: emptyList()
private fun obj(value: JsonElement?): Map<String, JsonElement> = (value as? JsonObject) ?: emptyMap()
private fun isTrue(value: JsonElement?): Boolean = (value as? JsonPrimitive)?.takeIf { !it.isString }?.booleanOrNull == true
private fun isFalse(value: JsonElement?): Boolean = (value as? JsonPrimitive)?.takeIf { !it.isString }?.booleanOrNull == false

private fun cleanText(value: JsonElement?, max: Int): String = str(value)?.let { jsSlice(jsTrim(it), max) } ?: ""

private fun cleanNumber(value: JsonElement?, min: Double, max: Double, fallback: Double): Double {
  val parsed = jsNumber(value)
  return if (parsed.isFinite()) minOf(max, maxOf(min, parsed)) else fallback
}

private fun cleanId(value: JsonElement?): String? = str(value)?.takeIf { jsTest("^[A-Za-z0-9_-]{1,40}$", it) }

private fun cleanShowWhen(value: JsonElement?): DesignShowWhen? {
  if (value !is JsonObject && value !is JsonArray) return null
  val raw = obj(value)
  val option = cleanText(raw["option"], DesignTemplateLimits.NAME)
  val values = list(raw["values"]).map { cleanText(it, DesignTemplateLimits.NAME) }.filter { it.isNotEmpty() }.take(50)
  return if (option.isNotEmpty() && values.isNotEmpty()) DesignShowWhen(option, values) else null
}

private fun cleanPalette(value: JsonElement): DesignPalette? {
  val raw = obj(value)
  val id = cleanId(raw["id"]) ?: return null
  val colors = list(raw["colors"]).mapNotNull { entry ->
    val color = obj(entry)
    val hex = cleanText(color["hex"], 7)
    if (!jsTest(DESIGN_HEX, hex)) return@mapNotNull null
    val name = cleanText(color["name"], DesignTemplateLimits.NAME)
    DesignColor(name.ifEmpty { hex }, hex.lowercase())
  }
  return DesignPalette(id, cleanText(raw["name"], DesignTemplateLimits.NAME).ifEmpty { "Colors" }, colors.take(DesignTemplateLimits.COLORS))
}

private fun cleanArtworkByChoice(value: JsonElement?): DesignArtworkByChoice? {
  if (value !is JsonObject && value !is JsonArray) return null
  val raw = obj(value)
  val option = cleanText(raw["option"], DesignTemplateLimits.NAME)
  var files = DesignArtworkByChoice(option, emptyList())
  // The Apple kit reads a stored object's keys in their sorted order; so does this one.
  for ((key, file) in obj(raw["files"]).entries.sortedBy { it.key }.take(50)) {
    val name = cleanText(JsonPrimitive(key), DesignTemplateLimits.NAME)
    val id = cleanId(file)
    if (name.isNotEmpty() && id != null) files = files.with(name, id)
  }
  return if (option.isNotEmpty() && files.files.isNotEmpty()) files else null
}

private fun cleanView(value: JsonElement): DesignView? {
  val raw = obj(value)
  val id = cleanId(raw["id"]) ?: return null
  return DesignView(
    id = id,
    name = cleanText(raw["name"], DesignTemplateLimits.NAME).ifEmpty { "View" },
    artworkFileId = cleanId(raw["artworkFileId"]),
    widthIn = cleanNumber(raw["widthIn"], 0.5, DesignTemplateLimits.MAX_INCHES, 12.0),
    heightIn = cleanNumber(raw["heightIn"], 0.5, DesignTemplateLimits.MAX_INCHES, 12.0),
    bleedIn = cleanNumber(raw["bleedIn"], 0.0, 6.0, 0.125),
    showWhen = cleanShowWhen(raw["showWhen"]),
    artworkByChoice = cleanArtworkByChoice(raw["artworkByChoice"]),
  )
}

private fun cleanZone(value: JsonElement, views: Set<String>, palettes: Set<String>): DesignZone? {
  val raw = obj(value)
  val id = cleanId(raw["id"]) ?: return null
  val viewId = cleanId(raw["viewId"])?.takeIf { it in views } ?: return null
  val kind = DesignZoneKind.of(str(raw["kind"])) ?: return null
  val x = cleanNumber(raw["x"], 0.0, 1.0, 0.25)
  val y = cleanNumber(raw["y"], 0.0, 1.0, 0.25)
  var zone = DesignZone(
    id = id, viewId = viewId, kind = kind, label = cleanText(raw["label"], DesignTemplateLimits.NAME).ifEmpty { "Design" }, x = x, y = y,
    width = cleanNumber(raw["width"], 0.01, 1 - x, minOf(0.5, 1 - x)),
    height = cleanNumber(raw["height"], 0.01, 1 - y, minOf(0.25, 1 - y)),
    rotation = cleanNumber(raw["rotation"], -360.0, 360.0, 0.0), required = isTrue(raw["required"]),
    showWhen = cleanShowWhen(raw["showWhen"]),
  )
  val palette = cleanId(raw["paletteId"])
  if (palette != null && palette in palettes && kind != DesignZoneKind.LOGO && kind != DesignZoneKind.IMAGE) zone = zone.copy(paletteId = palette)
  if (kind == DesignZoneKind.TEXT || kind == DesignZoneKind.NUMBER) {
    val number = kind == DesignZoneKind.NUMBER
    val outline = isTrue(raw["outline"])
    val defaultColor = cleanText(raw["defaultColor"], 7)
    val defaultOutline = cleanText(raw["defaultOutline"], 7)
    zone = zone.copy(
      maxLength = jsRound(cleanNumber(raw["maxLength"], 1.0, if (number) 6.0 else DesignTemplateLimits.TEXT.toDouble(), if (number) 3.0 else 20.0)),
      fonts = list(raw["fonts"]).map { cleanText(it, DesignTemplateLimits.NAME) }.filter { it.isNotEmpty() }.take(20),
      placeholder = cleanText(raw["placeholder"], DesignTemplateLimits.TEXT).ifEmpty { null },
      scale = cleanNumber(raw["scale"], 0.5, 2.0, 1.0),
      outline = if (outline) true else null,
      defaultColor = defaultColor.takeIf { jsTest(DESIGN_HEX, it) }?.lowercase(),
      defaultOutline = defaultOutline.takeIf { outline && jsTest(DESIGN_HEX, it) }?.lowercase(),
    )
  }
  if (kind == DesignZoneKind.LOGO) {
    zone = zone.copy(maxLogos = jsRound(cleanNumber(raw["maxLogos"], 1.0, DesignTemplateLimits.LOGOS_PER_ZONE.toDouble(), 1.0)))
  }
  if (kind == DesignZoneKind.COLOR) {
    zone = zone.copy(fillTargets = list(raw["fillTargets"]).map { cleanText(it, 80) }.filter { jsTest("^[A-Za-z][A-Za-z0-9_:.-]*$", it) }.take(40))
  }
  return zone
}

private fun <T> unique(items: List<T?>, id: (T) -> String): List<T> {
  val seen = mutableSetOf<String>()
  return items.filterNotNull().filter { seen.add(id(it)) }
}

/** A template as stored or sent, made whole and safe (`cleanDesignTemplate`): unknown fields dropped, every number in range. */
fun cleanDesignTemplate(value: JsonElement?): DesignTemplateData {
  val raw = obj(value)
  val palettes = unique(list(raw["palettes"]).map(::cleanPalette)) { it.id }.take(DesignTemplateLimits.PALETTES)
  val views = unique(list(raw["views"]).map(::cleanView)) { it.id }.take(DesignTemplateLimits.VIEWS)
  val viewIds = views.map { it.id }.toSet()
  val paletteIds = palettes.map { it.id }.toSet()
  val zones = unique(list(raw["zones"]).map { cleanZone(it, viewIds, paletteIds) }) { it.id }.take(DesignTemplateLimits.ZONES)
  val productIds = mutableListOf<String>()
  for (entry in list(raw["productIds"])) {
    val id = cleanText(entry, 128)
    if (jsTest("^[^/]{1,128}$", id) && id !in productIds) productIds += id
  }
  return DesignTemplateData(
    name = cleanText(raw["name"], DesignTemplateLimits.NAME).ifEmpty { "Template" },
    productIds = productIds.take(DesignTemplateLimits.PRODUCTS), views = views, zones = zones, palettes = palettes,
    requireLogoRights = !isFalse(raw["requireLogoRights"]),
  )
}

private fun strings(values: List<String>) = JsonArray(values.map(::JsonPrimitive))

val DesignShowWhen.json: JsonElement get() = JsonObject(mapOf("option" to JsonPrimitive(option), "values" to strings(values)))

/** The template as it is stored: the shape `cleanDesignTemplate` answers. */
val DesignTemplateData.json: JsonElement
  get() {
    val views = views.map { view ->
      val fields = linkedMapOf<String, JsonElement>(
        "id" to JsonPrimitive(view.id), "name" to JsonPrimitive(view.name), "widthIn" to JsonPrimitive(view.widthIn),
        "heightIn" to JsonPrimitive(view.heightIn), "bleedIn" to JsonPrimitive(view.bleedIn),
      )
      view.artworkFileId?.let { fields["artworkFileId"] = JsonPrimitive(it) }
      view.showWhen?.let { fields["showWhen"] = it.json }
      view.artworkByChoice?.let { byChoice ->
        fields["artworkByChoice"] = JsonObject(
          mapOf("option" to JsonPrimitive(byChoice.option), "files" to JsonObject(byChoice.files.associate { it.first to JsonPrimitive(it.second) })),
        )
      }
      JsonObject(fields)
    }
    val zones = zones.map { zone ->
      val fields = linkedMapOf<String, JsonElement>(
        "id" to JsonPrimitive(zone.id), "viewId" to JsonPrimitive(zone.viewId), "kind" to JsonPrimitive(zone.kind.raw),
        "label" to JsonPrimitive(zone.label), "x" to JsonPrimitive(zone.x), "y" to JsonPrimitive(zone.y), "width" to JsonPrimitive(zone.width),
        "height" to JsonPrimitive(zone.height), "rotation" to JsonPrimitive(zone.rotation), "required" to JsonPrimitive(zone.required),
      )
      zone.showWhen?.let { fields["showWhen"] = it.json }
      zone.paletteId?.let { fields["paletteId"] = JsonPrimitive(it) }
      zone.maxLength?.let { fields["maxLength"] = JsonPrimitive(it) }
      zone.maxLogos?.let { fields["maxLogos"] = JsonPrimitive(it) }
      zone.scale?.let { fields["scale"] = JsonPrimitive(it) }
      zone.fonts?.let { fields["fonts"] = strings(it) }
      zone.fillTargets?.let { fields["fillTargets"] = strings(it) }
      zone.placeholder?.let { fields["placeholder"] = JsonPrimitive(it) }
      zone.outline?.let { fields["outline"] = JsonPrimitive(it) }
      zone.defaultColor?.let { fields["defaultColor"] = JsonPrimitive(it) }
      zone.defaultOutline?.let { fields["defaultOutline"] = JsonPrimitive(it) }
      JsonObject(fields)
    }
    val palettes = palettes.map { palette ->
      JsonObject(
        mapOf(
          "id" to JsonPrimitive(palette.id), "name" to JsonPrimitive(palette.name),
          "colors" to JsonArray(palette.colors.map { JsonObject(mapOf("name" to JsonPrimitive(it.name), "hex" to JsonPrimitive(it.hex))) }),
        ),
      )
    }
    return JsonObject(
      mapOf(
        "name" to JsonPrimitive(name), "productIds" to strings(productIds), "views" to JsonArray(views), "zones" to JsonArray(zones),
        "palettes" to JsonArray(palettes), "requireLogoRights" to JsonPrimitive(requireLogoRights),
      ),
    )
  }

// What a save stores (AGL-4354)

/** The pieces of a template that are lists, and what tells one of a list from another. */
private val designListKeys = mapOf("views" to "id", "zones" to "id", "palettes" to "id", "colors" to "hex")

/**
 * What a save stores: the stored template with only what the person changed in it. The app reads a template into the
 * fields it knows, and a save replaces the whole record, so storing that reading would erase every setting this version
 * does not know. Three readings are compared instead: the record, what the app read from it, and that reading as edited.
 * What the edit left alone keeps its stored value, at every level; views, zones and palettes are matched by id, colors by
 * hex. The Apple plugin's `designTemplateToSave` is the same.
 */
fun designTemplateToSave(stored: JsonElement, edited: DesignTemplateData): JsonElement {
  val before = cleanDesignTemplate(stored)
  // Cleaned like a stored template, so the two readings differ only where the person changed something.
  val after = cleanDesignTemplate(edited.json)
  val merged = mergeDesign(stored, before.json, after.json, null) as? JsonObject ?: return after.json
  // A zone this app could not show goes with its view.
  val removedViews = before.views.map { it.id }.toSet() - after.views.map { it.id }.toSet()
  val zones = merged["zones"] as? JsonArray ?: return merged
  return JsonObject(merged + ("zones" to JsonArray(zones.filter { str(obj(it)["viewId"]) !in removedViews })))
}

private fun mergeDesign(stored: JsonElement?, before: JsonElement?, after: JsonElement?, key: String?): JsonElement? {
  if (before == after) return stored
  if (stored is JsonObject && before is JsonObject && after is JsonObject) {
    val fields = LinkedHashMap(stored)
    for (name in before.keys + after.keys) {
      val next = mergeDesign(stored[name], before[name], after[name], name)
      if (next == null) fields.remove(name) else fields[name] = next
    }
    return JsonObject(fields)
  }
  val name = designListKeys[key]
  if (name != null && stored is JsonArray && before is JsonArray && after is JsonArray) return mergeDesignList(stored, before, after, name)
  return after
}

private fun mergeDesignList(stored: JsonArray, before: JsonArray, after: JsonArray, name: String): JsonArray {
  fun mark(item: JsonElement): String? = str(obj(item)[name])?.let { if (name == "hex") jsTrim(it).lowercase() else it }
  // Each stored piece and the app's reading of it, in order. A piece the app could not read is `unread`: never shown, so
  // nobody removed it. A second piece under a name already read is dropped, as the reading drops it.
  val source = mutableMapOf<Int, Int>()
  val unread = mutableListOf<Int>()
  val marks = before.map(::mark)
  stored.forEachIndexed { at, item ->
    val itemMark = mark(item)
    val reading = marks.indices.firstOrNull { it !in source && itemMark != null && marks[it] == itemMark }
    if (reading != null) source[reading] = at else if (itemMark == null || itemMark !in marks) unread += at
  }
  // Each piece now and the reading it came from: one left alone first, since two colors may share a hex.
  val origin = mutableMapOf<Int, Int>()
  val taken = mutableSetOf<Int>()
  for (same in listOf<(Int, Int) -> Boolean>({ was, now -> before[was] == after[now] }, { was, now -> marks[was] == mark(after[now]) })) {
    for (at in after.indices) {
      if (at in origin) continue
      val reading = before.indices.firstOrNull { it !in taken && same(it, at) } ?: continue
      origin[at] = reading
      taken += reading
    }
  }
  val out = after.mapIndexed { at, item ->
    val reading = origin[at]
    val from = reading?.let { source[it] }
    if (reading == null || from == null) item to null else (mergeDesign(stored[from], before[reading], item, null) ?: item) to from
  }.toMutableList()
  for (at in unread) out.add(out.indexOfLast { (it.second ?: Int.MAX_VALUE) < at } + 1, stored[at] to at)
  return JsonArray(out.map { it.first })
}

/** Every text a stored template holds, so a file any setting names is found, one this app does not know included. */
fun designFileIds(value: JsonElement): Set<String> = when (value) {
  is JsonArray -> value.flatMap(::designFileIds).toSet()
  is JsonObject -> value.values.flatMap(::designFileIds).toSet()
  is JsonPrimitive -> setOfNotNull(str(value))
}

/** The product's choices: each variant option's chosen value, and each add-on group's chosen options. */
typealias DesignChoices = Map<String, List<String>>

/** A stored `choices` object: a value, or a list of them. */
fun designChoices(value: JsonElement?): DesignChoices = obj(value).mapNotNull { (key, entry) ->
  when (entry) {
    is JsonArray -> key to entry.mapNotNull { str(it) }
    else -> str(entry)?.let { key to listOf(it) }
  }
}.toMap()

/** Whether a `showWhen` holds for the product's choices (`showsFor`). */
fun showsFor(showWhen: DesignShowWhen?, choices: DesignChoices): Boolean =
  showWhen == null || (choices[showWhen.option] ?: emptyList()).any { it in showWhen.values }

/** The artwork file a view shows for the shopper's choices (`viewArtworkFileId`). */
fun viewArtworkFileId(view: DesignView, choices: DesignChoices): String? {
  view.artworkByChoice?.let { byChoice ->
    for (value in choices[byChoice.option] ?: emptyList()) byChoice.fileFor(value)?.let { return it }
  }
  return view.artworkFileId
}

/** Every artwork file a view may show (`viewArtworkFileIds`). */
fun viewArtworkFileIds(view: DesignView): List<String> =
  (listOf(view.artworkFileId) + (view.artworkByChoice?.files?.map { it.second } ?: emptyList())).filterNotNull().distinct()

/** The views a shopper sees for their choices, in the template's order (`visibleViews`). */
fun visibleViews(template: DesignTemplateData, choices: DesignChoices): List<DesignView> = template.views.filter { showsFor(it.showWhen, choices) }

// A shopper's design (design.ts)

data class DesignZoneValue(
  val text: String? = null,
  val font: String? = null,
  val color: String? = null,
  val outline: String? = null,
  val fileIds: List<String>? = null,
) {
  val json: JsonElement
    get() = JsonObject(
      buildMap {
        text?.let { put("text", JsonPrimitive(it)) }
        font?.let { put("font", JsonPrimitive(it)) }
        color?.let { put("color", JsonPrimitive(it)) }
        outline?.let { put("outline", JsonPrimitive(it)) }
        fileIds?.let { put("fileIds", strings(it)) }
      },
    )

  companion object {
    fun of(value: JsonElement?): DesignZoneValue {
      val raw = obj(value)
      return DesignZoneValue(str(raw["text"]), str(raw["font"]), str(raw["color"]), str(raw["outline"]), (raw["fileIds"] as? JsonArray)?.mapNotNull { str(it) })
    }
  }
}

data class DesignData(
  val templateId: String,
  val productId: String,
  val choices: DesignChoices,
  /** The choices as stored: a variant option's value as text, an add-on group's as a list. */
  val storedChoices: Map<String, JsonElement> = emptyMap(),
  val values: Map<String, DesignZoneValue>,
  val logoRights: Boolean,
  val title: String? = null,
) {
  /** The design as `cleanDesign` answers it. */
  val json: JsonElement
    get() = JsonObject(
      buildMap {
        put("templateId", JsonPrimitive(templateId))
        put("productId", JsonPrimitive(productId))
        put("choices", JsonObject(storedChoices))
        put("values", JsonObject(this@DesignData.values.mapValues { it.value.json }))
        put("logoRights", JsonPrimitive(logoRights))
        title?.let { put("title", JsonPrimitive(it)) }
      },
    )
}

private fun designText(value: JsonElement?, max: Int): String =
  str(value)?.let { jsSlice(jsTrim(jsReplace(it, "(?U)\\s+", " ")), max) } ?: ""

private fun paletteHas(template: DesignTemplateData, zone: DesignZone, hex: String): Boolean {
  val palette = zone.paletteId?.let { id -> template.palettes.firstOrNull { it.id == id } } ?: return true
  return palette.colors.any { it.hex == hex.lowercase() }
}

/** A design as stored or sent, made safe against its template (`cleanDesign`). */
fun cleanDesign(value: JsonElement?, template: DesignTemplateData): DesignData {
  val raw = obj(value)
  val rawValues = obj(raw["values"])
  val choices = linkedMapOf<String, List<String>>()
  val stored = linkedMapOf<String, JsonElement>()
  for ((key, entry) in obj(raw["choices"]).entries.sortedBy { it.key }.take(30)) {
    val name = designText(JsonPrimitive(key), 80)
    if (name.isEmpty()) continue
    if (entry is JsonArray) {
      val values = entry.map { designText(it, 80) }.filter { it.isNotEmpty() }.take(20)
      if (values.isNotEmpty()) {
        choices[name] = values
        stored[name] = strings(values)
      }
    } else {
      val chosen = designText(entry, 80)
      if (chosen.isNotEmpty()) {
        choices[name] = listOf(chosen)
        stored[name] = JsonPrimitive(chosen)
      }
    }
  }
  val values = linkedMapOf<String, DesignZoneValue>()
  for (zone in template.zones) {
    val entry = rawValues[zone.id] as? JsonObject ?: continue
    var next = DesignZoneValue()
    val lettered = zone.kind == DesignZoneKind.TEXT || zone.kind == DesignZoneKind.NUMBER
    val pictured = zone.kind == DesignZoneKind.LOGO || zone.kind == DesignZoneKind.IMAGE
    if (lettered) {
      val typed = designText(entry["text"], (zone.maxLength ?: 80.0).toInt())
      if (typed.isNotEmpty() && (zone.kind == DesignZoneKind.TEXT || jsTest("^[0-9]+$", typed))) next = next.copy(text = typed)
      val font = designText(entry["font"], 80)
      if (font.isNotEmpty() && (zone.fonts.isNullOrEmpty() || font in zone.fonts)) next = next.copy(font = font)
    }
    if (!pictured) {
      val color = designText(entry["color"], 7)
      if (jsTest(DESIGN_HEX, color) && paletteHas(template, zone, color)) next = next.copy(color = color.lowercase())
    }
    if (zone.outline == true && lettered) {
      val outline = designText(entry["outline"], 7)
      if (jsTest(DESIGN_HEX, outline) && paletteHas(template, zone, outline)) next = next.copy(outline = outline.lowercase())
    }
    if (pictured) {
      val max = if (zone.kind == DesignZoneKind.LOGO) (zone.maxLogos ?: 1.0).toInt() else 1
      val ids = list(entry["fileIds"]).mapNotNull { str(it) }.filter { jsTest("^[A-Za-z0-9_-]{1,128}$", it) }
      if (ids.isNotEmpty()) next = next.copy(fileIds = ids.take(max))
    }
    if (next != DesignZoneValue()) values[zone.id] = next
  }
  return DesignData(
    templateId = designText(raw["templateId"], 128), productId = designText(raw["productId"], 128), choices = choices,
    storedChoices = stored, values = values, logoRights = isTrue(raw["logoRights"]), title = designText(raw["title"], 80).ifEmpty { null },
  )
}

data class ZoneLettering(val font: String?, val color: String, val outline: String?)

/** How a text or number zone's letters are drawn (`zoneLettering`): the shopper's picks, else the template's defaults. */
fun zoneLettering(zone: DesignZone, value: DesignZoneValue?): ZoneLettering = ZoneLettering(
  font = value?.font ?: zone.fonts?.firstOrNull(),
  color = value?.color ?: zone.defaultColor ?: "#000000",
  outline = if (zone.outline == true) value?.outline ?: zone.defaultOutline else null,
)

/** The zones that count for the shopper's choices (`liveZones`). */
fun liveZones(template: DesignTemplateData, choices: DesignChoices): List<DesignZone> {
  val views = visibleViews(template, choices).map { it.id }.toSet()
  return template.zones.filter { it.viewId in views && showsFor(it.showWhen, choices) }
}

private fun filled(zone: DesignZone, value: DesignZoneValue?): Boolean = when {
  value == null -> false
  zone.kind == DesignZoneKind.TEXT || zone.kind == DesignZoneKind.NUMBER -> !value.text.isNullOrEmpty()
  zone.kind == DesignZoneKind.COLOR -> !value.color.isNullOrEmpty()
  else -> !value.fileIds.isNullOrEmpty()
}

private fun colorName(template: DesignTemplateData, zone: DesignZone, hex: String): String =
  template.palettes.firstOrNull { it.id == zone.paletteId }?.colors?.firstOrNull { it.hex == hex }?.name ?: hex

/** The lines an order shows under the product (`designSummary`): one per filled zone, in the template's words. */
fun designSummary(template: DesignTemplateData, design: DesignData): List<String> {
  val lines = mutableListOf<String>()
  for (zone in liveZones(template, design.choices)) {
    val value = design.values[zone.id]
    if (value == null || !filled(zone, value)) continue
    when (zone.kind) {
      DesignZoneKind.TEXT, DesignZoneKind.NUMBER -> {
        val drawn = zoneLettering(zone, value)
        val hasColor = !value.color.isNullOrEmpty() || !zone.defaultColor.isNullOrEmpty()
        val extras = listOf(
          drawn.font ?: "", if (hasColor) colorName(template, zone, drawn.color) else "",
          drawn.outline?.let { "${colorName(template, zone, it)} outline" } ?: "",
        ).filter { it.isNotEmpty() }
        lines += "${zone.label}: ${value.text.orEmpty()}${if (extras.isEmpty()) "" else " (${extras.joinToString(", ")})"}"
      }
      DesignZoneKind.COLOR -> lines += "${zone.label}: ${colorName(template, zone, value.color.orEmpty())}"
      else -> {
        val count = value.fileIds?.size ?: 0
        lines += "${zone.label}: ${if (count == 1) "1 file" else "$count files"}"
      }
    }
  }
  return lines.take(12)
}

// Color fills (recolor.ts)

/** The SVG with each named part filled (`recolorSvg`): [fills] pairs a part's id with `#rrggbb`. */
fun recolorSvg(svg: String, fills: List<Pair<String, String>>): String {
  var out = svg
  for ((id, hex) in fills) {
    if (!jsTest(DESIGN_HEX, hex) || !jsTest("^[A-Za-z][A-Za-z0-9_:.-]*$", id)) continue
    val escaped = Regex.escape(id)
    out = jsReplace(out, "<([a-zA-Z][\\w:-]*)([^>]*?\\sid=[\"']$escaped[\"'][^>]*?)(/?)>") { groups ->
      var attrs = jsReplace(groups[2].orEmpty(), "\\sfill=[\"'][^\"']*[\"']", "")
      attrs = jsReplace(attrs, "(\\sstyle=[\"'][^\"']*?)fill\\s*:\\s*[^;\"']+;?") { it[1].orEmpty() }
      "<${groups[1].orEmpty()}$attrs fill=\"$hex\"${groups[3].orEmpty()}>"
    }
  }
  return out
}

// A view's print file (print-file.ts)

/** A file the print file places: an SVG's text, or a picture as a `data:` address. */
sealed interface PrintAsset {
  data class Svg(val text: String) : PrintAsset
  data class Raster(val dataUrl: String) : PrintAsset
}

private fun escapeText(value: String): String =
  value.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace("\"", "&quot;")

data class PrintBox(val x: Double, val y: Double, val width: Double, val height: Double)

/** An SVG document's root, placed in a box of the page (`nestSvg`): its own prolog and size dropped. */
fun nestSvg(svg: String, box: PrintBox, fit: String): String {
  var body = jsReplace(svg, "<\\?xml[^>]*\\?>", "")
  body = jsTrim(jsReplace(body, "<!DOCTYPE[^>]*>", "", ignoreCase = true))
  val open = Regex("<svg\\b([^>]*)>", RegexOption.IGNORE_CASE).find(body) ?: return ""
  val given = open.groupValues[1]
  val attrs = jsTrim(jsReplace(given, "\\s(x|y|width|height|preserveAspectRatio)=(\"[^\"]*\"|'[^']*')", ""))
  var viewBox = ""
  if (!jsTest("viewBox=", attrs)) {
    fun size(name: String) = Regex("\\s$name=[\"']([\\d.]+)").find(given)?.groupValues?.get(1)
    val width = size("width")
    val height = size("height")
    if (!width.isNullOrEmpty() && !height.isNullOrEmpty()) viewBox = " viewBox=\"0 0 $width $height\""
  }
  val aspect = if (fit == "none") "none" else "xMidYMid $fit"
  val rest = body.substring(open.range.last + 1)
  return "<svg $attrs$viewBox x=\"${jsString(box.x)}\" y=\"${jsString(box.y)}\" width=\"${jsString(box.width)}\" height=\"${jsString(box.height)}\" preserveAspectRatio=\"$aspect\">$rest"
}

private fun place(asset: PrintAsset, box: PrintBox, fit: String): String = when (asset) {
  is PrintAsset.Svg -> nestSvg(asset.text, box, fit)
  is PrintAsset.Raster -> {
    val aspect = if (fit == "none") "none" else "xMidYMid $fit"
    "<image href=\"${asset.dataUrl}\" x=\"${jsString(box.x)}\" y=\"${jsString(box.y)}\" width=\"${jsString(box.width)}\" height=\"${jsString(box.height)}\" preserveAspectRatio=\"$aspect\"/>"
  }
}

internal fun round3(value: Double): Double = jsRound(value * 1000) / 1000

/** The color fills a design puts on one view's artwork, in the template's order. */
fun viewFills(template: DesignTemplateData, design: DesignData, viewId: String): List<Pair<String, String>> {
  val fills = mutableListOf<Pair<String, String>>()
  for (zone in liveZones(template, design.choices)) {
    if (zone.viewId != viewId || zone.kind != DesignZoneKind.COLOR) continue
    val color = design.values[zone.id]?.color ?: continue
    for (target in zone.fillTargets ?: emptyList()) {
      val at = fills.indexOfFirst { it.first == target }
      if (at >= 0) fills[at] = target to color else fills += target to color
    }
  }
  return fills
}

/** The print file of one view, as SVG text, in inches (`viewPrintSvg`). */
fun viewPrintSvg(template: DesignTemplateData, design: DesignData, view: DesignView, artwork: PrintAsset?, files: Map<String, PrintAsset>): String {
  val bleed = view.bleedIn
  val pageWidth = round3(view.widthIn + bleed * 2)
  val pageHeight = round3(view.heightIn + bleed * 2)
  val zones = liveZones(template, design.choices).filter { it.viewId == view.id }
  val parts = mutableListOf<String>()
  if (artwork != null) {
    val recolored = if (artwork is PrintAsset.Svg) PrintAsset.Svg(recolorSvg(artwork.text, viewFills(template, design, view.id))) else artwork
    parts += place(recolored, PrintBox(0.0, 0.0, pageWidth, pageHeight), "none")
  }
  for (zone in zones) {
    val value = design.values[zone.id] ?: continue
    val box = PrintBox(
      round3(bleed + zone.x * view.widthIn), round3(bleed + zone.y * view.heightIn),
      round3(zone.width * view.widthIn), round3(zone.height * view.heightIn),
    )
    val turn = if (zone.rotation != 0.0) {
      " transform=\"rotate(${jsString(zone.rotation)} ${jsString(round3(box.x + box.width / 2))} ${jsString(round3(box.y + box.height / 2))})\""
    } else ""
    val text = value.text
    if ((zone.kind == DesignZoneKind.TEXT || zone.kind == DesignZoneKind.NUMBER) && !text.isNullOrEmpty()) {
      val fontSize = round3(box.height * 0.8 * (zone.scale ?: 1.0))
      val wide = text.length * fontSize * 0.6 > box.width
      val drawn = zoneLettering(zone, value)
      val outline = drawn.outline?.let {
        " stroke=\"$it\" stroke-width=\"${jsString(round3(fontSize * 0.14))}\" stroke-linejoin=\"round\" paint-order=\"stroke\""
      } ?: ""
      parts += "<g$turn><text x=\"${jsString(round3(box.x + box.width / 2))}\" y=\"${jsString(round3(box.y + box.height / 2))}\" text-anchor=\"middle\" dominant-baseline=\"central\"" +
        " font-family=\"${escapeText(drawn.font ?: "sans-serif")}\" font-weight=\"${if (drawn.font != null) 400 else 700}\" font-size=\"${jsString(fontSize)}\" fill=\"${drawn.color}\"$outline" +
        "${if (wide) " textLength=\"${jsString(box.width)}\" lengthAdjust=\"spacingAndGlyphs\"" else ""}>${escapeText(text)}</text></g>"
    }
    val ids = value.fileIds
    if ((zone.kind == DesignZoneKind.LOGO || zone.kind == DesignZoneKind.IMAGE) && !ids.isNullOrEmpty()) {
      val slot = box.width / ids.size
      val placed = ids.mapIndexed { index, file ->
        val asset = files[file] ?: return@mapIndexed ""
        place(asset, PrintBox(round3(box.x + slot * index), box.y, round3(slot), box.height), if (zone.kind == DesignZoneKind.IMAGE) "slice" else "meet")
      }
      parts += "<g$turn>${placed.joinToString("")}</g>"
    }
  }
  val title = escapeText("${template.name}: ${view.name} (${jsString(view.widthIn)} x ${jsString(view.heightIn)} in, ${jsString(bleed)} in bleed)")
  return "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n" +
    "<svg xmlns=\"http://www.w3.org/2000/svg\" xmlns:xlink=\"http://www.w3.org/1999/xlink\" width=\"${jsString(pageWidth)}in\" height=\"${jsString(pageHeight)}in\" viewBox=\"0 0 ${jsString(pageWidth)} ${jsString(pageHeight)}\">\n" +
    "<title>$title</title>\n" + parts.joinToString("\n") + "\n</svg>\n"
}

/** A file name a print shop's folder can hold (`safeFileName`). */
fun safeFileName(value: String): String = jsSlice(jsReplace(jsReplace(value, "[^A-Za-z0-9 ._-]+", ""), "(?U)\\s+", "-"), 60).ifEmpty { "file" }

/** The font families a design prints with, once each (`designFonts`). */
fun designFonts(template: DesignTemplateData, design: DesignData): List<String> = liveZones(template, design.choices)
  .filter { (it.kind == DesignZoneKind.TEXT || it.kind == DesignZoneKind.NUMBER) && !design.values[it.id]?.text.isNullOrEmpty() }
  .mapNotNull { zoneLettering(it, design.values[it.id]).font }
  .distinct()

// The print pack's zip (zip.ts)

private val crcTable: IntArray = IntArray(256) { n ->
  var c = n
  repeat(8) { c = if (c and 1 != 0) (0xedb88320.toInt() xor (c ushr 1)) else c ushr 1 }
  c
}

fun crc32(bytes: ByteArray): Long {
  var crc = -1
  for (byte in bytes) crc = crcTable[(crc xor byte.toInt()) and 0xff] xor (crc ushr 8)
  return (crc xor -1).toLong() and 0xffffffffL
}

class ZipEntry(val name: String, val bytes: ByteArray)

/** The date and time a zip stamps each entry with, as the device's clock reads it. */
data class ZipStamp(val year: Int, val month: Int, val day: Int, val hour: Int, val minute: Int, val second: Int)

/** The bytes of a zip holding the entries, stored as they are (`zipStored`). */
fun zipStored(entries: List<ZipEntry>, now: ZipStamp): ByteArray {
  val time = ((now.hour shl 11) or (now.minute shl 5) or (now.second shr 1)) and 0xffff
  val date = (((now.year - 1980) shl 9) or (now.month shl 5) or now.day) and 0xffff
  val locals = java.io.ByteArrayOutputStream()
  val centrals = java.io.ByteArrayOutputStream()
  fun java.io.ByteArrayOutputStream.u16(value: Int) { write(value and 0xff); write((value ushr 8) and 0xff) }
  fun java.io.ByteArrayOutputStream.u32(value: Long) { u16((value and 0xffff).toInt()); u16(((value ushr 16) and 0xffff).toInt()) }
  var offset = 0L
  for (entry in entries) {
    val name = entry.name.encodeToByteArray()
    val crc = crc32(entry.bytes)
    val size = entry.bytes.size.toLong()
    locals.u32(0x04034b50L); locals.u16(20); locals.u16(0x0800); locals.u16(0); locals.u16(time); locals.u16(date)
    locals.u32(crc); locals.u32(size); locals.u32(size); locals.u16(name.size); locals.u16(0)
    locals.write(name); locals.write(entry.bytes)
    centrals.u32(0x02014b50L); centrals.u16(20); centrals.u16(20); centrals.u16(0x0800); centrals.u16(0); centrals.u16(time); centrals.u16(date)
    centrals.u32(crc); centrals.u32(size); centrals.u32(size); centrals.u16(name.size); centrals.u16(0); centrals.u16(0); centrals.u16(0); centrals.u16(0)
    centrals.u32(0); centrals.u32(offset)
    centrals.write(name)
    offset += 30 + name.size + size
  }
  val end = java.io.ByteArrayOutputStream()
  end.u32(0x06054b50L); end.u16(0); end.u16(0); end.u16(entries.size); end.u16(entries.size)
  end.u32(centrals.size().toLong()); end.u32(offset); end.u16(0)
  return locals.toByteArray() + centrals.toByteArray() + end.toByteArray()
}

// The store's products (commerce's `productCatalogEntry`, read by `catalog.ts`)

data class CatalogProduct(val id: String, val name: String, val options: List<Pair<String, List<String>>>, val addOns: List<Pair<String, List<String>>>)

/** A product document as a picker reads it; null for one it should not list (`productCatalogEntry`). */
fun catalogProduct(id: String, doc: Map<String, Any?>): CatalogProduct? {
  if (doc["deletedAt"] != null) return null
  if (doc["status"] == "archived") return null
  fun text(value: Any?) = jsTrim(value as? String ?: value?.toString() ?: "")
  val options = (doc["options"] as? List<*> ?: emptyList<Any?>()).mapNotNull { entry ->
    val option = entry as? Map<*, *>
    val name = text(option?.get("name"))
    val values = (option?.get("values") as? List<*> ?: emptyList<Any?>()).filterIsInstance<String>().filter { it.isNotBlank() }
    if (name.isNotEmpty() && values.isNotEmpty()) name to values else null
  }
  val addOns = (doc["modifierGroups"] as? List<*> ?: emptyList<Any?>()).mapNotNull { entry ->
    val group = entry as? Map<*, *>
    val name = text(group?.get("name"))
    val choices = (group?.get("options") as? List<*> ?: emptyList<Any?>()).map { text((it as? Map<*, *>)?.get("name")) }.filter { it.isNotEmpty() }
    if (name.isNotEmpty() && choices.isNotEmpty()) name to choices else null
  }
  return CatalogProduct(id, text(doc["name"]).ifEmpty { "Untitled product" }, options, addOns)
}

/** A choice a piece can depend on: a variant option or an add-on group, with its values (`CatalogChoice`). */
data class CatalogChoice(val name: String, val addOn: Boolean, val values: List<String>)

/** The choices of the given products, merged by name, values in first-seen order (`catalogChoices`). */
fun catalogChoices(products: List<CatalogProduct>, productIds: List<String>): List<CatalogChoice> {
  val choices = mutableListOf<CatalogChoice>()
  fun add(name: String, addOn: Boolean, values: List<String>) {
    var at = choices.indexOfFirst { it.name == name }
    if (at < 0) { choices += CatalogChoice(name, addOn, emptyList()); at = choices.size - 1 }
    choices[at] = choices[at].copy(values = (choices[at].values + values).distinct())
  }
  for (product in products) {
    if (product.id !in productIds) continue
    product.options.forEach { add(it.first, false, it.second) }
    product.addOns.forEach { add(it.first, true, it.second) }
  }
  return choices
}
