package com.aglyn.plugins.marketplace

import androidx.compose.runtime.Composable
import com.aglyn.core.ApiMethod
import com.aglyn.core.ConsoleApiClient
import com.aglyn.core.ConsoleApiError
import com.aglyn.core.FirestoreQuery
import com.aglyn.pluginhost.NativePluginContext
import com.aglyn.ui.PickedFile
import io.ktor.client.request.get
import io.ktor.client.statement.bodyAsText
import io.ktor.client.statement.readRawBytes
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.jsonPrimitive
import kotlin.io.encoding.Base64
import kotlin.io.encoding.ExperimentalEncodingApi

/*
 * What the Design Studio's pages reach (AGL-4305): the platform's plugin storage as the member (the console's
 * `ConsolePluginStorage` transport: `POST /api/plugin-storage`, files read from `/api/plugin-storage/file`), whether
 * the site runs the Design Studio (the console's realm installs, `/api/orgs/realm-plugins`), the store's products (the
 * console's `commerce.productCatalog`), and the print pack. The Apple twin is DesignStudioServices.swift.
 */

class PluginRecordFile(val id: String, val name: String, val contentType: String)

/** A record as a page sees it (`PluginRecordView`). */
class PluginRecord(value: JsonElement?) {
  private val fields = value as? JsonObject ?: JsonObject(emptyMap())
  val id: String = (fields["id"] as? JsonPrimitive)?.content.orEmpty()
  val published: Boolean = (fields["published"] as? JsonPrimitive)?.booleanOrNull == true
  val data: JsonElement = fields["data"] ?: JsonObject(emptyMap())
  val files: List<PluginRecordFile> = (fields["files"] as? JsonArray).orEmpty().mapNotNull { file ->
    val entry = file as? JsonObject ?: return@mapNotNull null
    val id = (entry["id"] as? JsonPrimitive)?.content ?: return@mapNotNull null
    PluginRecordFile(id, (entry["name"] as? JsonPrimitive)?.content ?: id, (entry["contentType"] as? JsonPrimitive)?.content ?: "application/octet-stream")
  }
}

/** A file read whole. */
class DesignFile(val bytes: ByteArray, val contentType: String)

/** One plugin's records and files on a site, as the signed-in member (`createPluginStorage` over the console's transport). */
class PluginStorageClient(private val api: ConsoleApiClient, private val hostId: String, private val pluginId: String = DESIGN_STUDIO_PLUGIN_ID) {
  private suspend fun call(action: String, extra: Map<String, JsonElement> = emptyMap()): JsonObject? {
    val body = JsonObject(mapOf("hostId" to JsonPrimitive(hostId), "pluginId" to JsonPrimitive(pluginId), "action" to JsonPrimitive(action)) + extra)
    return api.request("/api/plugin-storage", method = ApiMethod.POST, body = body) as? JsonObject
  }

  suspend fun list(collection: String): List<PluginRecord> =
    (call("list", mapOf("collection" to JsonPrimitive(collection), "includeDrafts" to JsonPrimitive(false)))?.get("records") as? JsonArray).orEmpty().map(::PluginRecord)

  suspend fun get(recordId: String): PluginRecord = PluginRecord(call("get", mapOf("recordId" to JsonPrimitive(recordId)))?.get("record"))

  suspend fun create(collection: String, data: JsonElement): PluginRecord =
    PluginRecord(call("create", mapOf("collection" to JsonPrimitive(collection), "data" to data))?.get("record"))

  suspend fun update(recordId: String, data: JsonElement, published: Boolean): PluginRecord =
    PluginRecord(call("update", mapOf("recordId" to JsonPrimitive(recordId), "data" to data, "published" to JsonPrimitive(published)))?.get("record"))

  suspend fun removeFile(recordId: String, fileId: String) {
    call("remove-file", mapOf("recordId" to JsonPrimitive(recordId), "fileId" to JsonPrimitive(fileId)))
  }

  /** A file onto the record: a ticket, the signed upload, then finalize (`sendVisitorUpload`). */
  suspend fun upload(recordId: String, file: PickedFile): PluginRecordFile {
    val ticket = call(
      "ticket",
      mapOf(
        "recordId" to JsonPrimitive(recordId),
        "file" to JsonObject(mapOf("name" to JsonPrimitive(file.name), "contentType" to JsonPrimitive(file.mimeType), "size" to JsonPrimitive(file.bytes.size))),
      ),
    )
    val id = (ticket?.get("ticket") as? JsonPrimitive)?.content
    val upload = ticket?.get("upload") as? JsonObject
    val url = (upload?.get("url") as? JsonPrimitive)?.content
    if (id == null || url == null) throw ConsoleApiError(NOT_SENT, 0, null)
    val fields = (upload["fields"] as? JsonObject).orEmpty().entries.sortedBy { it.key }.associate { it.key to it.value.jsonPrimitive.content }
    api.postSignedForm(url, fields, file.name, file.mimeType, file.bytes)
    val done = call("finalize", mapOf("recordId" to JsonPrimitive(recordId), "ticket" to JsonPrimitive(id)))?.get("file") as? JsonObject
    val fileId = (done?.get("id") as? JsonPrimitive)?.content ?: throw ConsoleApiError(NOT_SENT, 0, null)
    return PluginRecordFile(fileId, (done["name"] as? JsonPrimitive)?.content ?: file.name, (done["contentType"] as? JsonPrimitive)?.content ?: file.mimeType)
  }

  /** One file's bytes, read as the member (a draft's files are not public); null when it cannot be read. */
  suspend fun readFile(recordId: String, fileId: String): DesignFile? = runCatching {
    val file = api.download("/api/plugin-storage/file", method = ApiMethod.GET, query = mapOf("hostId" to hostId, "record" to recordId, "file" to fileId))
    DesignFile(file.bytes, file.contentType)
  }.getOrNull()

  private companion object {
    const val NOT_SENT = "The file could not be sent. Check your connection and try again."
  }
}

/** The route's own words for a refused storage call, else the console's (`asResult`'s `NOT_REACHED`). */
fun storageProblem(error: Throwable): String =
  (error as? ConsoleApiError)?.takeIf { it.status != 0 && it.message.isNotBlank() }?.message ?: "This could not be saved. Check your connection and try again."

/** A content type without its parameters: `image/svg+xml; charset=utf-8` is an SVG. */
fun plainContentType(value: String): String = value.substringBefore(';').trim().lowercase()

/**
 * Whether the site's installs (the workspace's pins and its own) include the Design Studio, under any id it answers to:
 * the console registers its page only then.
 */
suspend fun designStudioInstalled(context: NativePluginContext, hostId: String): Boolean {
  val orgId = context.orgId ?: return false
  val body = context.api.request("/api/orgs/realm-plugins", query = mapOf("orgId" to orgId, "hostId" to hostId)) as? JsonObject
  return (body?.get("installs") as? JsonArray).orEmpty().any { install ->
    val fields = install as? JsonObject ?: return@any false
    listOf("identity", "pluginId").mapNotNull { (fields[it] as? JsonPrimitive)?.content }.any { it == DESIGN_STUDIO_PLUGIN_ID || it == DESIGN_STUDIO_MANIFEST_ID }
  }
}

/** The site's products, as commerce's catalog lists them to other plugins' pages (the first 200). */
suspend fun loadCatalogProducts(context: NativePluginContext, hostId: String): List<CatalogProduct> =
  runCatching { context.firestore.page(FirestoreQuery("hosts/$hostId/products", limit = 200)).docs }.getOrDefault(emptyList())
    .mapNotNull { catalogProduct(it.id, it.data) }

// Painting a view

/** A picture handed to the painter: its bytes and type. */
class PaintImage(val bytes: ByteArray, val contentType: String)

/** One zone as the canvas draws it, in pixels. */
data class PaintZone(
  val x: Double,
  val y: Double,
  val width: Double,
  val height: Double,
  val rotation: Double,
  val text: String? = null,
  val font: String? = null,
  val color: String = "#000000",
  val outline: String? = null,
  val scale: Double = 1.0,
  /** Logos and pictures, side by side; null keeps an empty slot (a file the record no longer has). */
  val files: List<PaintImage?> = emptyList(),
)

class PaintSpec(val width: Int, val height: Int, val ground: Boolean, val artwork: PaintImage?, val zones: List<PaintZone>)

/**
 * Paints a view as the console's `paintView` does: white ground, the artwork fitted, each zone's words (shrunk to fit) or
 * pictures (fitted, side by side). Android runs the console's canvas script in a WebView of the app's own that holds only
 * that script and the pictures it is handed; desktop draws with Skia.
 */
interface DesignPainter {
  /** The PNG of [spec], or null when it cannot be painted. */
  suspend fun paint(spec: PaintSpec): ByteArray?
}

@Composable
expect fun rememberDesignPainter(): DesignPainter

/** The console's `paintView`, kept as its own canvas script (DesignStudioServices.swift holds the same). */
internal val DESIGN_PAINT_SCRIPT = """
const load = (src) => new Promise((resolve) => {
  if (!src) return resolve(null)
  const image = new Image()
  image.onload = () => resolve(image)
  image.onerror = () => resolve(null)
  image.src = src
})
function contain(context, image, x, y, width, height) {
  const naturalWidth = image.naturalWidth || width
  const naturalHeight = image.naturalHeight || height
  const scale = Math.min(width / naturalWidth, height / naturalHeight)
  const drawnWidth = naturalWidth * scale
  const drawnHeight = naturalHeight * scale
  context.drawImage(image, x + (width - drawnWidth) / 2, y + (height - drawnHeight) / 2, drawnWidth, drawnHeight)
}
async function paint(spec) {
  const canvas = document.createElement('canvas')
  canvas.width = spec.width
  canvas.height = spec.height
  const context = canvas.getContext('2d')
  if (spec.ground) {
    context.fillStyle = '#ffffff'
    context.fillRect(0, 0, spec.width, spec.height)
  }
  const artwork = spec.artwork ? await load(spec.artwork) : null
  if (artwork) contain(context, artwork, 0, 0, spec.width, spec.height)
  for (const zone of spec.zones) {
    const box = { x: zone.x, y: zone.y, width: zone.width, height: zone.height }
    context.save()
    if (zone.rotation) {
      context.translate(box.x + box.width / 2, box.y + box.height / 2)
      context.rotate((zone.rotation * Math.PI) / 180)
      context.translate(-(box.x + box.width / 2), -(box.y + box.height / 2))
    }
    if (zone.text) {
      let size = box.height * 0.8 * zone.scale
      const family = zone.font ? '"' + zone.font + '", sans-serif' : 'sans-serif'
      const weight = zone.font ? 400 : 700
      context.font = weight + ' ' + size + 'px ' + family
      const measured = context.measureText(zone.text).width
      if (measured > box.width) {
        size = (size * box.width) / measured
        context.font = weight + ' ' + size + 'px ' + family
      }
      context.textAlign = 'center'
      context.textBaseline = 'middle'
      if (zone.outline) {
        context.lineJoin = 'round'
        context.lineWidth = size * 0.14
        context.strokeStyle = zone.outline
        context.strokeText(zone.text, box.x + box.width / 2, box.y + box.height / 2)
      }
      context.fillStyle = zone.color
      context.fillText(zone.text, box.x + box.width / 2, box.y + box.height / 2)
    }
    if (zone.files.length) {
      const slot = box.width / zone.files.length
      for (const [index, file] of zone.files.entries()) {
        const image = await load(file)
        if (image) contain(context, image, box.x + slot * index, box.y, slot, box.height)
      }
    }
    context.restore()
  }
  return canvas.toDataURL('image/png')
}
"""

/** A `data:` address of some bytes. */
@OptIn(ExperimentalEncodingApi::class)
fun dataUrl(bytes: ByteArray, contentType: String): String = "data:${plainContentType(contentType)};base64,${Base64.encode(bytes)}"

/** [spec] as the paint script reads it. */
internal fun PaintSpec.scriptJson(): JsonElement {
  fun image(picture: PaintImage?): JsonElement = picture?.let { JsonPrimitive(dataUrl(it.bytes, it.contentType)) } ?: kotlinx.serialization.json.JsonNull
  return JsonObject(
    mapOf(
      "width" to JsonPrimitive(maxOf(1, width)), "height" to JsonPrimitive(maxOf(1, height)), "ground" to JsonPrimitive(ground),
      "artwork" to image(artwork),
      "zones" to JsonArray(
        zones.map { zone ->
          JsonObject(
            buildMap {
              put("x", JsonPrimitive(zone.x)); put("y", JsonPrimitive(zone.y)); put("width", JsonPrimitive(zone.width)); put("height", JsonPrimitive(zone.height))
              put("rotation", JsonPrimitive(zone.rotation)); put("color", JsonPrimitive(zone.color)); put("scale", JsonPrimitive(zone.scale))
              put("files", JsonArray(zone.files.map(::image)))
              zone.text?.let { put("text", JsonPrimitive(it)) }
              zone.font?.let { put("font", JsonPrimitive(it)) }
              zone.outline?.let { put("outline", JsonPrimitive(it)) }
            },
          )
        },
      ),
    ),
  )
}

/** A view's artwork as a picture the screen can show: a PNG or JPEG as it is, an SVG painted [pixels] wide. */
suspend fun designArtworkPicture(painter: DesignPainter, file: DesignFile, aspect: Double, pixels: Int = 1200): ByteArray? {
  if (plainContentType(file.contentType) != "image/svg+xml") return file.bytes
  val height = jsRound(pixels / maxOf(aspect, 0.001)).toInt()
  return painter.paint(PaintSpec(pixels, height, ground = false, artwork = file.let { PaintImage(it.bytes, it.contentType) }, zones = emptyList()))
}

/** One view painted as the shopper sees it, [pixels] wide (`paintView`). */
suspend fun paintDesignView(
  painter: DesignPainter, view: DesignView, zones: List<DesignZone>, design: DesignData, artwork: PaintImage?, pictures: Map<String, PaintImage>, pixels: Int,
): ByteArray? {
  val width = pixels.toDouble()
  val height = jsRound(width * view.heightIn / view.widthIn)
  val painted = zones.mapNotNull { zone ->
    val value = design.values[zone.id]
    var paint = PaintZone(zone.x * width, zone.y * height, zone.width * width, zone.height * height, zone.rotation)
    val text = value?.text
    if ((zone.kind == DesignZoneKind.TEXT || zone.kind == DesignZoneKind.NUMBER) && !text.isNullOrEmpty()) {
      val drawn = zoneLettering(zone, value)
      paint = paint.copy(text = text, font = drawn.font, color = drawn.color, outline = drawn.outline, scale = zone.scale ?: 1.0)
    }
    val ids = value?.fileIds
    if ((zone.kind == DesignZoneKind.LOGO || zone.kind == DesignZoneKind.IMAGE) && !ids.isNullOrEmpty()) paint = paint.copy(files = ids.map { pictures[it] })
    paint.takeIf { it.text != null || it.files.isNotEmpty() }
  }
  return painter.paint(PaintSpec(pixels, height.toInt(), ground = true, artwork = artwork, zones = painted))
}

// The print pack (order-line.tsx)

/** A design opened from an order line: its record, its template and what it holds. */
class LoadedDesign(val record: PluginRecord, val template: DesignTemplateData, val templateRecord: PluginRecord, val design: DesignData)

sealed interface LoadDesignOutcome {
  data class Loaded(val design: LoadedDesign) : LoadDesignOutcome
  data class Refused(val words: String) : LoadDesignOutcome
}

/** `loadDesign`: the design's record, then the template it was made on. */
suspend fun loadDesign(storage: PluginStorageClient, ref: String): LoadDesignOutcome {
  val record = try {
    storage.get(ref)
  } catch (error: Exception) {
    return LoadDesignOutcome.Refused(storageProblem(error))
  }
  val templateId = (record.data as? JsonObject)?.get("templateId")?.let { (it as? JsonPrimitive)?.content }.orEmpty()
  val templateRecord = runCatching { storage.get(templateId) }.getOrNull()
    ?: return LoadDesignOutcome.Refused("The template this design was made on is gone, so it can’t be drawn.")
  val template = cleanDesignTemplate(templateRecord.data)
  return LoadDesignOutcome.Loaded(LoadedDesign(record, template, templateRecord, cleanDesign(record.data, template)))
}

private fun asset(file: DesignFile): PrintAsset =
  if (plainContentType(file.contentType) == "image/svg+xml") PrintAsset.Svg(file.bytes.decodeToString()) else PrintAsset.Raster(dataUrl(file.bytes, file.contentType))

private fun fileExtension(type: String): String =
  mapOf("image/svg+xml" to "svg", "image/png" to "png", "image/jpeg" to "jpg", "image/webp" to "webp", "application/pdf" to "pdf")[type] ?: "bin"

/** A Google font's files at the weights the print file uses, when it is one (`googleFontFiles`). */
private suspend fun googleFontFiles(family: String): List<ZipEntry> = runCatching {
  val http = com.aglyn.core.defaultHttpClient()
  try {
    val encoded = java.net.URLEncoder.encode(family, "UTF-8")
    val css = http.get("https://fonts.googleapis.com/css2?family=$encoded:wght@400;700&display=block")
    if (css.status.value != 200) return@runCatching emptyList()
    val urls = Regex("url\\((https://fonts\\.gstatic\\.com/[^)]+)\\)").findAll(css.bodyAsText()).map { it.groupValues[1] }.distinct().take(6).toList()
    urls.mapIndexedNotNull { index, link ->
      val font = http.get(link)
      if (font.status.value != 200) return@mapIndexedNotNull null
      ZipEntry("fonts/${safeFileName(family)}-${index + 1}.${link.substringAfterLast('.')}", font.readRawBytes())
    }
  } finally {
    http.close()
  }
}.getOrDefault(emptyList())

/** Every file of the print pack (`buildPack`): an SVG and a PNG per view, the shopper's files, the fonts, a note. */
suspend fun buildDesignPack(storage: PluginStorageClient, painter: DesignPainter, loaded: LoadedDesign, orderLabel: String): List<ZipEntry> {
  val record = loaded.record
  val template = loaded.template
  val design = loaded.design
  val entries = mutableListOf<ZipEntry>()
  val assets = mutableMapOf<String, PrintAsset>()
  val pictures = mutableMapOf<String, PaintImage>()
  for (file in record.files) {
    val read = storage.readFile(record.id, file.id) ?: continue
    assets[file.id] = asset(read)
    pictures[file.id] = PaintImage(read.bytes, read.contentType)
    if (file.name != "preview.png") {
      val base = safeFileName(jsReplace(file.name, "\\.[^.]+$", ""))
      entries += ZipEntry("customer-files/$base.${fileExtension(plainContentType(file.contentType))}", read.bytes)
    }
  }
  for (view in visibleViews(template, design.choices)) {
    val artworkFile = viewArtworkFileId(view, design.choices)?.let { storage.readFile(loaded.templateRecord.id, it) }
    val base = safeFileName(view.name)
    val svg = viewPrintSvg(template, design, view, artworkFile?.let(::asset), assets)
    entries += ZipEntry("print/$base.svg", svg.encodeToByteArray())
    val zones = template.zones.filter { it.viewId == view.id }
    paintDesignView(painter, view, zones, design, artworkFile?.let { PaintImage(it.bytes, it.contentType) }, pictures, 2400)?.let {
      entries += ZipEntry("preview/$base.png", it)
    }
  }
  val fonts = designFonts(template, design)
  val included = mutableListOf<String>()
  for (family in fonts) {
    val files = googleFontFiles(family)
    if (files.isNotEmpty()) included += family
    entries += files
  }
  val own = fonts.filter { it !in included }
  val lines = listOf("${template.name} — $orderLabel", "") + designSummary(template, design) + listOf(
    "",
    "print/      one SVG per printed piece, at its real size in inches with bleed. Text is live text.",
    "preview/    a picture of each piece, as the customer saw it.",
    "customer-files/  the logos and pictures the customer sent, as sent.",
    if (included.isEmpty()) "" else "fonts/      ${included.joinToString(", ")}. Install them before opening the SVGs.",
    if (own.isEmpty()) "" else "Your own fonts: ${own.joinToString(", ")}. Install your copy before opening the SVGs.",
    if (design.logoRights) "The customer confirmed they may use the logos they sent." else "",
  )
  val note = lines.filterIndexed { index, line -> line.isNotEmpty() || (index > 0 && lines[index - 1].isNotEmpty()) }
  entries += ZipEntry("README.txt", (note.joinToString("\n") + "\n").encodeToByteArray())
  return entries
}
