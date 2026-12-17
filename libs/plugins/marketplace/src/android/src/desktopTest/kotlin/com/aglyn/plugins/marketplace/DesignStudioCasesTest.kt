package com.aglyn.plugins.marketplace

import kotlinx.coroutines.runBlocking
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
import org.jetbrains.skia.Image
import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** Replays the console's own answers (function-cases.generated.json) for the Design Studio's model; the Apple twin is DesignStudioTests. */
class DesignStudioCasesTest {
  private val functions = Json.parseToJsonElement(File(System.getProperty("aglyn.contractsDir"), "function-cases.generated.json").readText())
    .jsonObject.getValue("functions").jsonObject

  private fun cases(name: String): List<Pair<JsonArray, JsonElement>> =
    functions.getValue(name).jsonObject.getValue("cases").jsonArray.map { it.jsonObject.getValue("args").jsonArray to it.jsonObject.getValue("result") }
      .also { assertTrue(it.isNotEmpty(), name) }

  /** JSON with every number read as a number, so `12` and `12.0` are the same. */
  private fun plain(json: JsonElement?): Any? = when (json) {
    null, JsonNull -> null
    is JsonObject -> json.mapValues { plain(it.value) }
    is JsonArray -> json.map(::plain)
    is JsonPrimitive -> if (json.isString) json.content else json.booleanOrNull ?: json.doubleOrNull
  }

  private fun view(raw: JsonElement): DesignView = cleanDesignTemplate(JsonObject(mapOf("views" to JsonArray(listOf(raw))))).views.first()
  private fun strings(json: JsonElement): List<String> = json.jsonArray.map { it.jsonPrimitive.content }
  private fun str(json: JsonElement): String? = (json as? JsonPrimitive)?.takeIf { it.isString }?.content
  private fun ids(json: JsonElement): List<String> = json.jsonArray.map { it.jsonObject.getValue("id").jsonPrimitive.content }

  private fun asset(json: JsonElement?): PrintAsset? {
    val fields = json as? JsonObject ?: return null
    return if (str(fields.getValue("kind")) == "svg") PrintAsset.Svg(str(fields.getValue("text")).orEmpty()) else PrintAsset.Raster(str(fields.getValue("dataUrl")).orEmpty())
  }

  @Test
  fun cleanDesignTemplateIsTheConsoles() = cases("cleanDesignTemplate").forEach { (args, result) ->
    assertEquals(plain(result), plain(cleanDesignTemplate(args[0]).json), args.toString().take(200))
  }

  @Test
  fun showsForIsTheConsoles() = cases("showsFor").forEach { (args, result) ->
    val raw = args[0].jsonObject
    val showWhen = DesignShowWhen(raw.getValue("option").jsonPrimitive.content, strings(raw.getValue("values")))
    assertEquals(result.jsonPrimitive.booleanOrNull, showsFor(showWhen, designChoices(args[1])), args.toString())
  }

  @Test
  fun viewArtworkIsTheConsoles() {
    cases("viewArtworkFileId").forEach { (args, result) -> assertEquals(str(result), viewArtworkFileId(view(args[0]), designChoices(args[1])), args.toString()) }
    cases("viewArtworkFileIds").forEach { (args, result) -> assertEquals(strings(result), viewArtworkFileIds(view(args[0])), args.toString()) }
  }

  @Test
  fun visibleViewsAndLiveZonesAreTheConsoles() {
    // The console's answer is the template it was handed; the ids say which.
    cases("visibleViews").forEach { (args, result) ->
      assertEquals(ids(result), visibleViews(cleanDesignTemplate(args[0]), designChoices(args[1])).map { it.id })
    }
    cases("liveZones").forEach { (args, result) ->
      assertEquals(ids(result), liveZones(cleanDesignTemplate(args[0]), designChoices(args[1])).map { it.id })
    }
  }

  @Test
  fun cleanDesignIsTheConsoles() = cases("cleanDesign").forEach { (args, result) ->
    assertEquals(plain(result), plain(cleanDesign(args[0], cleanDesignTemplate(args[1])).json))
  }

  @Test
  fun zoneLetteringIsTheConsoles() {
    val template = cleanDesignTemplate(cases("cleanDesignTemplate").first().first[0])
    cases("zoneLettering").forEach { (args, result) ->
      val id = args[0].jsonObject.getValue("id").jsonPrimitive.content
      val drawn = zoneLettering(template.zones.first { it.id == id }, DesignZoneValue.of(args[1]))
      val got = buildMap {
        put("color", drawn.color)
        drawn.font?.let { put("font", it) }
        drawn.outline?.let { put("outline", it) }
      }
      assertEquals(plain(result), got)
    }
  }

  @Test
  fun summaryAndFontsAreTheConsoles() {
    for (name in listOf("designSummary", "designFonts")) {
      cases(name).forEach { (args, result) ->
        val template = cleanDesignTemplate(args[0])
        val design = cleanDesign(args[1], template)
        assertEquals(strings(result), if (name == "designSummary") designSummary(template, design) else designFonts(template, design), name)
      }
    }
  }

  @Test
  fun printFileIsTheConsoles() {
    cases("nestSvg").forEach { (args, result) ->
      val box = args[1].jsonObject.mapValues { it.value.jsonPrimitive.doubleOrNull ?: 0.0 }
      assertEquals(str(result), nestSvg(str(args[0]).orEmpty(), PrintBox(box.getValue("x"), box.getValue("y"), box.getValue("width"), box.getValue("height")), str(args[2]).orEmpty()))
    }
    cases("recolorSvg").forEach { (args, result) ->
      val fills = args[1].jsonObject.entries.sortedBy { it.key }.map { it.key to it.value.jsonPrimitive.content }
      assertEquals(str(result), recolorSvg(str(args[0]).orEmpty(), fills))
    }
    cases("viewPrintSvg").forEach { (args, result) ->
      val input = args[0].jsonObject
      val template = cleanDesignTemplate(input["template"])
      val design = cleanDesign(input["design"], template)
      val viewId = input.getValue("view").jsonObject.getValue("id").jsonPrimitive.content
      val files = (input["files"] as? JsonObject).orEmpty().mapNotNull { (key, value) -> asset(value)?.let { key to it } }.toMap()
      assertEquals(str(result), viewPrintSvg(template, design, template.views.first { it.id == viewId }, asset(input["artwork"]), files))
    }
    cases("safeFileName").forEach { (args, result) -> assertEquals(str(result), safeFileName(str(args[0]).orEmpty())) }
  }

  @Test
  fun crc32IsTheConsoles() = cases("crc32").forEach { (args, result) ->
    val bytes = args[0].jsonArray.map { it.jsonPrimitive.content.toInt().toByte() }.toByteArray()
    assertEquals(result.jsonPrimitive.content.toDouble().toLong(), crc32(bytes))
  }

  /** The zip opens: each entry's local header, the central directory and its end, stored, with each file's CRC. */
  @Test
  fun zipStoredLaysOutAStoredZip() {
    val zip = zipStored(listOf(ZipEntry("README.txt", "hello".encodeToByteArray()), ZipEntry("print/Front.svg", ByteArray(0))), ZipStamp(2026, 12, 17, 9, 30, 8))
    fun u16(at: Int) = (zip[at].toInt() and 0xff) or ((zip[at + 1].toInt() and 0xff) shl 8)
    fun u32(at: Int) = u16(at).toLong() or (u16(at + 2).toLong() shl 16)
    assertEquals(0x04034b50L, u32(0))
    assertEquals(0, u16(8))
    assertEquals((9 shl 11) or (30 shl 5) or 4, u16(10))
    assertEquals(((2026 - 1980) shl 9) or (12 shl 5) or 17, u16(12))
    assertEquals(907060870L, u32(14))
    assertEquals("README.txt", zip.copyOfRange(30, 40).decodeToString())
    assertEquals("hello", zip.copyOfRange(40, 45).decodeToString())
    val end = zip.size - 22
    assertEquals(0x06054b50L, u32(end))
    assertEquals(2, u16(end + 8))
    val central = u32(end + 16).toInt()
    assertEquals(0x02014b50L, u32(central))
    assertEquals((end - central).toLong(), u32(end + 12))
    // And the JDK's own reader opens it.
    val names = java.util.zip.ZipInputStream(zip.inputStream()).use { stream -> generateSequence { stream.nextEntry?.name }.toList() }
    assertEquals(listOf("README.txt", "print/Front.svg"), names)
  }

  @Test
  fun catalogChoicesMergeByName() {
    val a = catalogProduct("a", mapOf("name" to "Tee", "options" to listOf(mapOf("name" to "Color", "values" to listOf("Red", "Blue"))), "modifierGroups" to listOf(mapOf("name" to "Back print", "options" to listOf(mapOf("name" to "Yes"))))))
    val b = catalogProduct("b", mapOf("name" to "Hoodie", "options" to listOf(mapOf("name" to "Color", "values" to listOf("Blue", "Green")))))
    assertNull(catalogProduct("c", mapOf("name" to "Gone", "status" to "archived")))
    val choices = catalogChoices(listOfNotNull(a, b), listOf("a", "b"))
    assertEquals(listOf("Color", "Back print"), choices.map { it.name })
    assertEquals(listOf("Red", "Blue", "Green"), choices.first().values)
    assertTrue(choices.last().addOn)
  }

  @Test
  fun designRefsReadTheLinesDesigns() {
    val extensions = """[{"pluginId":"aglyn.design-studio","ref":"d1","title":"Design","summary":[],"files":[]},{"pluginId":"other","ref":"x","title":"X","summary":[],"files":[]}]"""
    assertEquals(listOf("d1"), designRefs(extensions))
    assertEquals(emptyList(), designRefs(null))
  }

  /** The desktop painter draws a view: white ground, an SVG's parts, a zone's words, at the size asked. */
  @Test
  fun skiaPaintsAView() = runBlocking {
    val svg = """<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 50"><rect id="body" width="100" height="50" fill="#ff0000"/></svg>"""
    val png = SkiaDesignPainter.paint(
      PaintSpec(200, 100, ground = true, artwork = PaintImage(svg.encodeToByteArray(), "image/svg+xml"), zones = listOf(PaintZone(20.0, 20.0, 160.0, 40.0, 0.0, text = "GOVER", color = "#001f5b"))),
    )
    assertNotNull(png)
    val image = Image.makeFromEncoded(png)
    assertEquals(200, image.width)
    assertEquals(100, image.height)
  }
}
