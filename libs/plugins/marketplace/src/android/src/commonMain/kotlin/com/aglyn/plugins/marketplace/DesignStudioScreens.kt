package com.aglyn.plugins.marketplace

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.Checkbox
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import com.aglyn.pluginhost.NativePluginContext
import com.aglyn.pluginhost.rememberMemberPermissions
import com.aglyn.ui.AglynIcons
import com.aglyn.ui.AglynListItem
import com.aglyn.ui.ChipOption
import com.aglyn.ui.ChoiceChipRow
import com.aglyn.ui.LocalMediaPicker
import com.aglyn.ui.NoticeBanner
import com.aglyn.ui.OutlinedButton
import com.aglyn.ui.PickSource
import com.aglyn.ui.SectionCard
import com.aglyn.ui.SelectField
import com.aglyn.ui.SelectOption
import com.aglyn.ui.SkeletonList
import com.aglyn.ui.StatusChip
import com.aglyn.ui.StatusTone
import com.aglyn.ui.SwitchRow
import com.aglyn.ui.TextButton
import com.aglyn.ui.decodeImageBytes
import com.aglyn.ui.space
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlin.math.roundToInt

/*
 * The Design Studio's page in the apps (AGL-4305), the console's `DesignStudioTemplatesPage` and `TemplateEditor`: a
 * site's design templates, and one template's products, views and zones (placed on its artwork by dragging), palettes and
 * settings. Behind what the console's route asks first: the site runs the Design Studio, then `site.edit`. The Apple
 * plugin's DesignStudioViews.swift draws the same.
 */

const val MARKETPLACE_DESIGN_STUDIO_SCREEN = "marketplace.design-studio"

private const val REFUSED_DESIGN_STUDIO =
  "You don't have permission to open Design Studio. A member holding \"Manage members\" can grant it from Team."
private const val UNAVAILABLE_DESIGN_STUDIO =
  "This page isn't available. The plugin that provides it may be turned off for this site, or the page may have moved. Turn the plugin on under Plugins."

/** A new id for a view, zone or palette: the prefix and eight letters or digits. */
internal fun designNewId(prefix: String): String = prefix + (1..8).map { "abcdefghijklmnopqrstuvwxyz0123456789".random() }.joinToString("")

@Composable
internal fun DesignStudioScreen(context: NativePluginContext) {
  val hostId = context.hostId
  val permissions = rememberMemberPermissions(context)
  var installed by remember(hostId) { mutableStateOf<Boolean?>(null) }
  var records by remember(hostId) { mutableStateOf<List<PluginRecord>?>(null) }
  var error by remember(hostId) { mutableStateOf<String?>(null) }
  var openId by remember(hostId) { mutableStateOf<String?>(null) }
  var creating by remember { mutableStateOf(false) }
  var products by remember(hostId) { mutableStateOf<List<CatalogProduct>>(emptyList()) }
  val storage = remember(hostId) { hostId?.let { PluginStorageClient(context.api, it) } }
  val scope = rememberCoroutineScope()
  val allowed = permissions.can("site.edit")

  LaunchedEffect(hostId) {
    if (hostId == null) return@LaunchedEffect
    installed = runCatching { designStudioInstalled(context, hostId) }.getOrDefault(false)
  }
  LaunchedEffect(hostId, installed, allowed) {
    if (hostId == null || storage == null || installed != true || !allowed || records != null) return@LaunchedEffect
    products = loadCatalogProducts(context, hostId)
    try {
      records = storage.list(DESIGN_TEMPLATES_COLLECTION)
    } catch (failure: Exception) {
      error = storageProblem(failure)
    }
  }

  Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(space(2f)), verticalArrangement = Arrangement.spacedBy(space(2f))) {
    when {
      storage == null -> NoticeBanner("Open a site to see its design templates.", StatusTone.INFO)
      installed == null -> SkeletonList(4)
      installed == false -> NoticeBanner(
        UNAVAILABLE_DESIGN_STUDIO, StatusTone.WARNING, modifier = Modifier.testTag("design-studio-unavailable"),
        action = { TextButton(onClick = { context.navigate("core.plugins") }) { Text("Open Plugins") } },
      )
      !allowed -> NoticeBanner(REFUSED_DESIGN_STUDIO, StatusTone.WARNING, modifier = Modifier.testTag("design-studio-refused"))
      else -> {
        val open = records?.firstOrNull { it.id == openId }
        if (open != null) {
          DesignTemplateEditor(
            storage, open, products, onClose = { openId = null },
            onSaved = { saved -> records = records?.map { if (it.id == saved.id) saved else it } },
          )
        } else {
          Text(
            "A template is the artwork a shopper designs on: one view for each printed piece, and the spots they fill with a name, a number, logos or colors.",
            style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant,
          )
          Button(
            onClick = {
              scope.launch {
                creating = true
                try {
                  val record = storage.create(DESIGN_TEMPLATES_COLLECTION, cleanDesignTemplate(JsonObject(mapOf("name" to JsonPrimitive("New template")))).json)
                  records = listOf(record) + records.orEmpty()
                  openId = record.id
                } catch (failure: Exception) {
                  error = storageProblem(failure)
                } finally {
                  creating = false
                }
              }
            },
            enabled = !creating, modifier = Modifier.testTag("design-template-new"),
          ) { Text("New template") }
          error?.let { NoticeBanner(it, StatusTone.ERROR) }
          when {
            records == null && error == null -> SkeletonList(3)
            records?.isEmpty() == true -> NoticeBanner("No templates yet. Make one, then put a Design Studio on the product’s page in the site builder.", StatusTone.INFO)
          }
          records.orEmpty().forEach { record ->
            val template = cleanDesignTemplate(record.data)
            val names = template.productIds.mapNotNull { id -> products.firstOrNull { it.id == id }?.name }
            val counts = "${template.views.size} ${if (template.views.size == 1) "view" else "views"}, ${template.zones.size} ${if (template.zones.size == 1) "zone" else "zones"}"
            AglynListItem(
              title = template.name,
              supporting = counts + if (names.isEmpty()) " · no products yet" else " · ${names.joinToString(", ")}",
              trailing = { StatusChip(if (record.published) "Live" else "Draft", if (record.published) StatusTone.SUCCESS else StatusTone.NEUTRAL) },
              onClick = { openId = record.id },
              modifier = Modifier.testTag("design-template-${record.id}"),
            )
          }
        }
      }
    }
  }
}

private enum class EditorTab(val label: String) { VIEWS("Views and zones"), COLORS("Colors"), SETTINGS("Settings") }

@Composable
private fun DesignTemplateEditor(
  storage: PluginStorageClient,
  record: PluginRecord,
  products: List<CatalogProduct>,
  onClose: () -> Unit,
  onSaved: (PluginRecord) -> Unit,
) {
  // The template as last read or saved, the settings this app does not know included: a save keeps them.
  var stored by remember(record.id) { mutableStateOf(record.data) }
  var template by remember(record.id) { mutableStateOf(cleanDesignTemplate(record.data)) }
  var published by remember(record.id) { mutableStateOf(record.published) }
  var tab by remember { mutableStateOf(EditorTab.VIEWS) }
  var viewId by remember(record.id) { mutableStateOf(template.views.firstOrNull()?.id) }
  var zoneId by remember(record.id) { mutableStateOf<String?>(null) }
  val artwork = remember(record.id) { mutableStateMapOf<String, ByteArray>() }
  var uploading by remember { mutableStateOf(false) }
  var saving by remember { mutableStateOf(false) }
  var error by remember { mutableStateOf<String?>(null) }
  var dirty by remember { mutableStateOf(false) }
  var choosingProducts by remember { mutableStateOf(false) }
  val picker = LocalMediaPicker.current
  val painter = rememberDesignPainter()
  val scope = rememberCoroutineScope()

  fun update(next: DesignTemplateData) {
    template = next
    dirty = true
  }
  fun setView(next: DesignView) = update(template.copy(views = template.views.map { if (it.id == next.id) next else it }))
  fun setZone(next: DesignZone) = update(template.copy(zones = template.zones.map { if (it.id == next.id) next else it }))

  val choices = catalogChoices(products, template.productIds)
  val view = template.views.firstOrNull { it.id == viewId } ?: template.views.firstOrNull()
  val viewZones = view?.let { current -> template.zones.filter { it.viewId == current.id } }.orEmpty()
  val zone = viewZones.firstOrNull { it.id == zoneId }

  val artworkKey = template.views.joinToString(",") { viewArtworkFileIds(it).joinToString("+") }
  LaunchedEffect(record.id, artworkKey) {
    for (entry in template.views) {
      for (fileId in viewArtworkFileIds(entry)) {
        if (artwork.containsKey(fileId)) continue
        val file = storage.readFile(record.id, fileId) ?: continue
        designArtworkPicture(painter, file, entry.widthIn / maxOf(entry.heightIn, 0.001))?.let { artwork[fileId] = it }
      }
    }
  }

  fun uploadArtwork(value: String?) {
    val current = view ?: return
    scope.launch {
      val file = picker?.pick(PickSource.FILES, multiple = false)?.firstOrNull() ?: return@launch
      uploading = true
      error = null
      try {
        val sent = storage.upload(record.id, file)
        val byChoice = current.artworkByChoice
        setView(if (value != null && byChoice != null) current.copy(artworkByChoice = byChoice.with(value, sent.id)) else current.copy(artworkFileId = sent.id))
      } catch (failure: Exception) {
        error = (failure as? com.aglyn.core.ConsoleApiError)?.message?.takeIf { it.isNotBlank() } ?: "The file could not be sent. Check your connection and try again."
      } finally {
        uploading = false
      }
    }
  }

  fun save() = scope.launch {
    saving = true
    error = null
    try {
      val data = designTemplateToSave(stored, template)
      val saved = storage.update(record.id, data, published)
      // Artwork nothing in the template names any more is let go.
      val used = designFileIds(data)
      saved.files.filter { it.id !in used }.forEach { file -> scope.launch { runCatching { storage.removeFile(record.id, file.id) } } }
      stored = data
      template = cleanDesignTemplate(data)
      dirty = false
      onSaved(saved)
    } catch (failure: Exception) {
      error = storageProblem(failure)
    } finally {
      saving = false
    }
  }

  Column(verticalArrangement = Arrangement.spacedBy(space(2f))) {
    OutlinedTextField(
      template.name, { update(template.copy(name = it)) }, label = { Text("Template name") }, singleLine = true,
      modifier = Modifier.fillMaxWidth().testTag("design-template-name"),
    )
    SwitchRow(if (published) "Live on your site" else "Draft", published, { published = it; dirty = true }, modifier = Modifier.testTag("design-template-live"))
    Row(horizontalArrangement = Arrangement.spacedBy(space(1f)), verticalAlignment = Alignment.CenterVertically) {
      OutlinedButton(onClick = onClose, modifier = Modifier.testTag("design-template-back")) { Text("Back") }
      Button(onClick = { save() }, enabled = !saving && dirty, modifier = Modifier.testTag("design-template-save")) { Text(if (saving) "Saving…" else "Save") }
    }
    AglynListItem(
      title = "Products designed on this template",
      supporting = template.productIds.takeIf { it.isNotEmpty() }?.joinToString(", ") { id -> products.firstOrNull { it.id == id }?.name ?: "A product no longer in the store" }
        ?: "Put a Design Studio on these products’ page to use it.",
      onClick = { choosingProducts = true },
      modifier = Modifier.testTag("design-template-products"),
    )
    if (choosingProducts) {
      DesignProductsDialog(products, template.productIds, onDone = { ids -> update(template.copy(productIds = ids)); choosingProducts = false }, onDismiss = { choosingProducts = false })
    }
    error?.let { NoticeBanner(it, StatusTone.ERROR) }
    ChoiceChipRow(EditorTab.entries.map { ChipOption(it.name, it.label) }, tab.name, { picked -> tab = EditorTab.valueOf(picked) }, modifier = Modifier.testTag("design-template-tab"))
    when (tab) {
      EditorTab.VIEWS -> {
        FlowRow(horizontalArrangement = Arrangement.spacedBy(space(1f))) {
          template.views.forEach { entry ->
            val selected = entry.id == view?.id
            if (selected) Button(onClick = {}, modifier = Modifier.testTag("design-view-${entry.id}")) { Text(entry.name) }
            else OutlinedButton(onClick = { viewId = entry.id; zoneId = null }, modifier = Modifier.testTag("design-view-${entry.id}")) { Text(entry.name) }
          }
          TextButton(
            onClick = {
              val next = DesignView(designNewId("v"), "View ${template.views.size + 1}", widthIn = 12.0, heightIn = 12.0, bleedIn = 0.125)
              update(template.copy(views = template.views + next))
              viewId = next.id
            },
            enabled = template.views.size < DesignTemplateLimits.VIEWS, modifier = Modifier.testTag("design-view-add"),
          ) { Text("Add a view") }
        }
        if (view == null) {
          NoticeBanner("Add a view for each printed piece: a shirt’s front and back, a car’s sides, a tent’s roof and walls.", StatusTone.INFO)
        } else {
          val fileId = view.artworkFileId ?: viewArtworkFileIds(view).firstOrNull()
          DesignZoneCanvas(view, viewZones, fileId?.let { artwork[it] }, zone?.id, onSelect = { zoneId = it }) { id, box ->
            template.zones.firstOrNull { it.id == id }?.let { setZone(it.copy(x = box.x, y = box.y, width = box.width, height = box.height)) }
          }
          Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(space(1f))) {
            DesignZoneKind.entries.forEach { kind ->
              OutlinedButton(
                onClick = {
                  val label = when (kind) {
                    DesignZoneKind.NUMBER -> "Number"
                    DesignZoneKind.LOGO -> "Logo"
                    DesignZoneKind.COLOR -> "Color"
                    DesignZoneKind.IMAGE -> "Picture"
                    DesignZoneKind.TEXT -> "Name"
                  }
                  val next = DesignZone(
                    designNewId("z"), view.id, kind, label, x = 0.3, y = 0.3, width = 0.4, height = if (kind == DesignZoneKind.TEXT) 0.12 else 0.25,
                    rotation = 0.0, required = false,
                    maxLength = when (kind) { DesignZoneKind.NUMBER -> 3.0; DesignZoneKind.TEXT -> 20.0; else -> null },
                    maxLogos = if (kind == DesignZoneKind.LOGO) 1.0 else null,
                  )
                  update(template.copy(zones = template.zones + next))
                  zoneId = next.id
                },
                enabled = template.zones.size < DesignTemplateLimits.ZONES, modifier = Modifier.testTag("design-zone-add-${kind.raw}"),
              ) { Text("Add ${kind.label.substringBefore(" (").lowercase()}") }
            }
          }
          SectionCard("This view") {
            DesignViewFields(
              view, choices, uploading, onChange = ::setView, onArtwork = ::uploadArtwork,
              onRemove = {
                update(template.copy(views = template.views.filter { it.id != view.id }, zones = template.zones.filter { it.viewId != view.id }))
                viewId = null
              },
            )
          }
          SectionCard(if (zone == null) "Zones" else "This zone") {
            if (zone != null) {
              DesignZoneFields(zone, template.palettes, choices, onChange = ::setZone, onRemove = {
                update(template.copy(zones = template.zones.filter { it.id != zone.id }))
                zoneId = null
              })
            } else {
              Text(
                if (viewZones.isEmpty()) "Add a zone, then drag it where it prints." else "Pick a zone on the artwork to change it.",
                color = MaterialTheme.colorScheme.onSurfaceVariant,
              )
            }
          }
        }
      }
      EditorTab.COLORS -> {
        template.palettes.forEach { palette ->
          SectionCard(null) {
            DesignPaletteFields(
              palette,
              onChange = { next -> update(template.copy(palettes = template.palettes.map { if (it.id == next.id) next else it })) },
              onRemove = {
                update(
                  template.copy(
                    palettes = template.palettes.filter { it.id != palette.id },
                    zones = template.zones.map { if (it.paletteId == palette.id) it.copy(paletteId = null) else it },
                  ),
                )
              },
            )
          }
        }
        TextButton(
          onClick = {
            update(template.copy(palettes = template.palettes + DesignPalette(designNewId("p"), "Colors", listOf(DesignColor("Black", "#000000"), DesignColor("White", "#ffffff")))))
          },
          enabled = template.palettes.size < DesignTemplateLimits.PALETTES, modifier = Modifier.testTag("design-palette-add"),
        ) { Text("Add a palette") }
      }
      EditorTab.SETTINGS -> {
        SwitchRow("Ask shoppers to confirm they may use the logos they upload", template.requireLogoRights, { update(template.copy(requireLogoRights = it)) })
        Text(
          "Prices never come from a template. A design is bought at the product’s price, with the options and add-ons the shopper chose.",
          color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
      }
    }
  }
}

/** "Products designed on this template": the store's products to tick. */
@Composable
private fun DesignProductsDialog(products: List<CatalogProduct>, selected: List<String>, onDone: (List<String>) -> Unit, onDismiss: () -> Unit) {
  var picked by remember { mutableStateOf(selected) }
  androidx.compose.material3.AlertDialog(
    onDismissRequest = onDismiss,
    title = { Text("Products designed on this template") },
    text = {
      Column(Modifier.verticalScroll(rememberScrollState())) {
        val rows = products.map { it.id to it.name } + picked.filter { id -> products.none { it.id == id } }.map { it to "A product no longer in the store" }
        rows.forEach { (id, name) ->
          Row(Modifier.fillMaxWidth().clickable { picked = if (id in picked) picked - id else picked + id }.testTag("design-product-$id"), verticalAlignment = Alignment.CenterVertically) {
            Checkbox(id in picked, { picked = if (id in picked) picked - id else picked + id })
            Text(name)
          }
        }
      }
    },
    confirmButton = { TextButton(onClick = { onDone(picked) }) { Text("Done") } },
  )
}

// The zone canvas (zone-canvas.tsx)

/** One view's artwork with its zones drawn on it: drag a zone to move it, drag its corner to size it. */
@Composable
internal fun DesignZoneCanvas(
  view: DesignView,
  zones: List<DesignZone>,
  artwork: ByteArray?,
  selectedZoneId: String?,
  onSelect: (String) -> Unit,
  onChange: (String, PrintBox) -> Unit,
) {
  val aspect = (maxOf(view.widthIn, 0.01) / maxOf(view.heightIn, 0.01)).toFloat()
  val picture = remember(artwork) { artwork?.let(::decodeImageBytes) }
  BoxWithConstraints(
    Modifier.fillMaxWidth().heightIn(max = 520.dp).aspectRatio(aspect).clip(RoundedCornerShape(4.dp))
      .background(MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.4f)).border(1.dp, MaterialTheme.colorScheme.outlineVariant, RoundedCornerShape(4.dp))
      .testTag("design-zone-canvas"),
  ) {
    val density = LocalDensity.current
    val widthPx = constraints.maxWidth.toFloat().coerceAtLeast(1f)
    val heightPx = constraints.maxHeight.toFloat().coerceAtLeast(1f)
    if (picture != null) {
      Image(picture, contentDescription = null, contentScale = ContentScale.Fit, modifier = Modifier.fillMaxSize())
    } else {
      Text(
        "Add this view’s artwork to see it here.", color = MaterialTheme.colorScheme.onSurfaceVariant,
        modifier = Modifier.align(Alignment.Center).padding(space(2f)),
      )
    }
    zones.forEach { zone ->
      val selected = zone.id == selectedZoneId
      val tone = if (selected) MaterialTheme.colorScheme.primary else Color(0xFF9C27B0)
      var start by remember(zone.id) { mutableStateOf<DesignZone?>(null) }
      var drag by remember(zone.id) { mutableStateOf(androidx.compose.ui.geometry.Offset.Zero) }
      val current by androidx.compose.runtime.rememberUpdatedState(zone)
      fun clamp(value: Double, low: Double, high: Double) = minOf(high, maxOf(low, value))
      Box(
        Modifier
          .offset { IntOffset((zone.x * widthPx).roundToInt(), (zone.y * heightPx).roundToInt()) }
          .size(with(density) { (zone.width * widthPx).toFloat().toDp() }, with(density) { (zone.height * heightPx).toFloat().toDp() })
          .rotate(zone.rotation.toFloat())
          .background(tone.copy(alpha = if (selected) 0.12f else 0.08f))
          .border(BorderStroke(2.dp, tone))
          .clickable { onSelect(zone.id) }
          .pointerInput(zone.id, widthPx, heightPx) {
            detectDragGestures(
              onDragStart = { start = current; drag = androidx.compose.ui.geometry.Offset.Zero; onSelect(zone.id) },
              onDragEnd = { start = null },
              onDragCancel = { start = null },
            ) { change, amount ->
              change.consume()
              val from = start ?: return@detectDragGestures
              drag += amount
              onChange(
                zone.id,
                PrintBox(
                  round3(clamp(from.x + drag.x / widthPx, 0.0, 1 - from.width)), round3(clamp(from.y + drag.y / heightPx, 0.0, 1 - from.height)),
                  from.width, from.height,
                ),
              )
            }
          }
          .testTag("design-zone-${zone.id}"),
      ) {
        Text(zone.label, style = MaterialTheme.typography.labelSmall, modifier = Modifier.background(MaterialTheme.colorScheme.surface).padding(horizontal = 4.dp))
        if (selected) {
          var sizeStart by remember(zone.id) { mutableStateOf<DesignZone?>(null) }
          var sizeDrag by remember(zone.id) { mutableStateOf(androidx.compose.ui.geometry.Offset.Zero) }
          Box(
            Modifier.align(Alignment.BottomEnd).size(14.dp).background(tone, RoundedCornerShape(2.dp))
              .pointerInput(zone.id, widthPx, heightPx) {
                detectDragGestures(
                  onDragStart = { sizeStart = current; sizeDrag = androidx.compose.ui.geometry.Offset.Zero },
                  onDragEnd = { sizeStart = null },
                  onDragCancel = { sizeStart = null },
                ) { change, amount ->
                  change.consume()
                  val from = sizeStart ?: return@detectDragGestures
                  sizeDrag += amount
                  onChange(
                    zone.id,
                    PrintBox(
                      from.x, from.y, round3(clamp(from.width + sizeDrag.x / widthPx, 0.02, 1 - from.x)),
                      round3(clamp(from.height + sizeDrag.y / heightPx, 0.02, 1 - from.y)),
                    ),
                  )
                }
              }
              .testTag("design-zone-size-${zone.id}"),
          )
        }
      }
    }
  }
}

// Fields

/** A number typed into a field (`Number(event.target.value)`). */
@Composable
private fun DesignNumberField(label: String, value: Double?, onValue: (Double?) -> Unit, modifier: Modifier = Modifier) {
  var text by remember(label) { mutableStateOf(value?.let(::jsString).orEmpty()) }
  LaunchedEffect(value) { if (text.toDoubleOrNull() != value) text = value?.let(::jsString).orEmpty() }
  OutlinedTextField(
    text, { typed -> text = typed; onValue(typed.trim().takeIf { it.isNotEmpty() }?.toDoubleOrNull()) },
    label = { Text(label) }, singleLine = true, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal), modifier = modifier,
  )
}

/** "Only show this when…": a choice of the template's products and the values that show it (`ShowWhenField`). */
@Composable
private fun DesignShowWhenField(value: DesignShowWhen?, choices: List<CatalogChoice>, onChange: (DesignShowWhen?) -> Unit) {
  SelectField(
    "Show",
    listOf(SelectOption("", "Always")) + choices.map { SelectOption(it.name, "When ${it.name} is…${if (it.addOn) " (add-on)" else ""}") },
    value?.option ?: "",
    { option ->
      val picked = choices.firstOrNull { it.name == option }
      onChange(if (!option.isNullOrEmpty() && picked != null) DesignShowWhen(option, picked.values.take(1)) else null)
    },
    modifier = Modifier.fillMaxWidth(),
    supporting = if (choices.isEmpty()) "Pick the template’s products to choose by their options." else null,
  )
  if (value != null) {
    Text("Any of", style = MaterialTheme.typography.labelMedium)
    val values = choices.firstOrNull { it.name == value.option }?.values ?: value.values
    FlowRow(horizontalArrangement = Arrangement.spacedBy(space(1f))) {
      values.forEach { option ->
        androidx.compose.material3.FilterChip(
          selected = option in value.values,
          onClick = {
            val next = if (option in value.values) value.values - option else value.values + option
            onChange(if (next.isEmpty()) null else value.copy(values = next))
          },
          label = { Text(option) },
        )
      }
    }
  }
}

/** A list of words typed one at a time (the console's free-entry chips): each removable, the next added on Done. */
@Composable
private fun DesignWordsField(label: String, helper: String, words: List<String>, onChange: (List<String>) -> Unit) {
  var typing by remember { mutableStateOf("") }
  fun add() {
    val word = typing.trim()
    if (word.isNotEmpty()) onChange(words + word)
    typing = ""
  }
  FlowRow(horizontalArrangement = Arrangement.spacedBy(space(1f))) {
    words.forEachIndexed { index, word ->
      androidx.compose.material3.InputChip(
        selected = false, onClick = { onChange(words.filterIndexed { at, _ -> at != index }) }, label = { Text(word) },
        trailingIcon = { Icon(AglynIcons.named("close"), contentDescription = "Remove $word", modifier = Modifier.size(16.dp)) },
      )
    }
  }
  OutlinedTextField(
    typing, { typing = it }, label = { Text(label) }, supportingText = { Text(helper) }, singleLine = true,
    keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done), keyboardActions = KeyboardActions(onDone = { add() }),
    modifier = Modifier.fillMaxWidth(),
  )
}

/** A text zone's starting color: one of its palette's, or black (`ColorDefault`). */
@Composable
private fun DesignColorDefault(label: String, value: String?, palettes: List<DesignPalette>, paletteId: String?, onChange: (String?) -> Unit) {
  val colors = palettes.firstOrNull { it.id == paletteId }?.colors ?: palettes.flatMap { it.colors }
  SelectField(
    label, listOf(SelectOption("", "Black")) + colors.distinctBy { it.hex }.map { SelectOption(it.hex, it.name) }, value ?: "",
    { onChange(it?.takeIf { hex -> hex.isNotEmpty() }) }, modifier = Modifier.fillMaxWidth(),
  )
}

@Composable
private fun DesignZoneFields(zone: DesignZone, palettes: List<DesignPalette>, choices: List<CatalogChoice>, onChange: (DesignZone) -> Unit, onRemove: () -> Unit) {
  val lettered = zone.kind == DesignZoneKind.TEXT || zone.kind == DesignZoneKind.NUMBER
  Column(verticalArrangement = Arrangement.spacedBy(space(1f))) {
    Row(verticalAlignment = Alignment.CenterVertically) {
      OutlinedTextField(zone.label, { onChange(zone.copy(label = it)) }, label = { Text("What the shopper reads") }, singleLine = true, modifier = Modifier.weight(1f))
      IconButton(onClick = onRemove) { Icon(AglynIcons.named("delete"), contentDescription = "Remove ${zone.label}") }
    }
    SelectField("Kind", DesignZoneKind.entries.map { SelectOption(it.raw, it.label) }, zone.kind.raw, { raw -> DesignZoneKind.of(raw)?.let { onChange(zone.copy(kind = it)) } }, modifier = Modifier.fillMaxWidth())
    if (lettered) {
      DesignNumberField(if (zone.kind == DesignZoneKind.NUMBER) "Most digits" else "Most characters", zone.maxLength, { onChange(zone.copy(maxLength = it?.takeIf { n -> n != 0.0 })) }, Modifier.fillMaxWidth())
      OutlinedTextField(zone.placeholder.orEmpty(), { onChange(zone.copy(placeholder = it)) }, label = { Text("Shown until the shopper types") }, singleLine = true, modifier = Modifier.fillMaxWidth())
      SwitchRow("The shopper also picks an outline color", zone.outline == true, { onChange(zone.copy(outline = if (it) true else null)) })
      DesignWordsField(
        "Fonts allowed", "As your site’s theme names them; the first one is where the letters start. Leave empty to allow the theme’s fonts.",
        zone.fonts.orEmpty(),
      ) { onChange(zone.copy(fonts = it)) }
    }
    if (zone.kind == DesignZoneKind.LOGO) {
      DesignNumberField("How many logos", zone.maxLogos ?: 1.0, { onChange(zone.copy(maxLogos = it?.takeIf { n -> n != 0.0 } ?: 1.0)) }, Modifier.fillMaxWidth())
      Text("If logos cost extra, add a matching add-on to the product: the price is always the product’s own.", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
    if (zone.kind == DesignZoneKind.COLOR) {
      DesignWordsField("Artwork parts it colors", "The names of the parts in the view’s SVG artwork, as your designer named the layers.", zone.fillTargets.orEmpty()) {
        onChange(zone.copy(fillTargets = it))
      }
    }
    if (zone.kind != DesignZoneKind.LOGO && zone.kind != DesignZoneKind.IMAGE) {
      SelectField(
        "Colors to pick from", listOf(SelectOption("", "Any color")) + palettes.map { SelectOption(it.id, it.name) }, zone.paletteId ?: "",
        { onChange(zone.copy(paletteId = it?.takeIf { id -> id.isNotEmpty() })) }, modifier = Modifier.fillMaxWidth(),
      )
    }
    if (lettered) {
      DesignColorDefault("Letters start as", zone.defaultColor, palettes, zone.paletteId) { onChange(zone.copy(defaultColor = it)) }
      if (zone.outline == true) DesignColorDefault("Outline starts as", zone.defaultOutline, palettes, zone.paletteId) { onChange(zone.copy(defaultOutline = it)) }
    }
    SwitchRow("The shopper must fill it in", zone.required, { onChange(zone.copy(required = it)) })
    DesignShowWhenField(zone.showWhen, choices) { onChange(zone.copy(showWhen = it)) }
  }
}

@Composable
private fun DesignViewFields(
  view: DesignView,
  choices: List<CatalogChoice>,
  uploading: Boolean,
  onChange: (DesignView) -> Unit,
  /** Pick a file for the view's artwork, or for one choice's artwork when a value is named. */
  onArtwork: (String?) -> Unit,
  onRemove: () -> Unit,
) {
  val byChoice = view.artworkByChoice
  Column(verticalArrangement = Arrangement.spacedBy(space(1f))) {
    Row(verticalAlignment = Alignment.CenterVertically) {
      OutlinedTextField(view.name, { onChange(view.copy(name = it)) }, label = { Text("View name") }, singleLine = true, modifier = Modifier.weight(1f))
      IconButton(onClick = onRemove) { Icon(AglynIcons.named("delete"), contentDescription = "Remove ${view.name}") }
    }
    Row(horizontalArrangement = Arrangement.spacedBy(space(1f))) {
      DesignNumberField("Width (in)", view.widthIn, { onChange(view.copy(widthIn = it ?: 0.0)) }, Modifier.weight(1f))
      DesignNumberField("Height (in)", view.heightIn, { onChange(view.copy(heightIn = it ?: 0.0)) }, Modifier.weight(1f))
      DesignNumberField("Bleed (in)", view.bleedIn, { onChange(view.copy(bleedIn = it ?: 0.0)) }, Modifier.weight(1f))
    }
    OutlinedButton(onClick = { onArtwork(null) }, enabled = !uploading, modifier = Modifier.testTag("design-view-artwork")) {
      Text(if (uploading) "Adding…" else if (view.artworkFileId != null) "Replace artwork" else "Add artwork (SVG, PNG or JPEG)")
    }
    SelectField(
      "Artwork changes with", listOf(SelectOption("", "Nothing: the same artwork for every choice")) + choices.map { SelectOption(it.name, it.name) },
      byChoice?.option ?: "",
      { option -> onChange(view.copy(artworkByChoice = option?.takeIf { it.isNotEmpty() }?.let { DesignArtworkByChoice(it, emptyList()) })) },
      modifier = Modifier.fillMaxWidth(),
      supporting = "A colorway or material the shopper picks: give each choice its own artwork. Choices with none show the artwork above.",
    )
    if (byChoice != null) {
      val values = choices.firstOrNull { it.name == byChoice.option }?.values ?: byChoice.files.map { it.first }
      values.forEach { value ->
        Row(verticalAlignment = Alignment.CenterVertically) {
          Text(value, Modifier.weight(1f))
          TextButton(onClick = { onArtwork(value) }, enabled = !uploading) { Text(if (byChoice.fileFor(value) != null) "Replace" else "Add artwork") }
        }
      }
    }
    DesignShowWhenField(view.showWhen, choices) { onChange(view.copy(showWhen = it)) }
  }
}

/** `#rrggbb` as a color. */
private fun designColor(hex: String): Color = Color(0xFF000000 or (hex.removePrefix("#").toLongOrNull(16) ?: 0L))

@Composable
private fun DesignPaletteFields(palette: DesignPalette, onChange: (DesignPalette) -> Unit, onRemove: () -> Unit) {
  Column(verticalArrangement = Arrangement.spacedBy(space(1f))) {
    Row(verticalAlignment = Alignment.CenterVertically) {
      OutlinedTextField(palette.name, { onChange(palette.copy(name = it)) }, label = { Text("Palette name") }, singleLine = true, modifier = Modifier.weight(1f))
      IconButton(onClick = onRemove) { Icon(AglynIcons.named("delete"), contentDescription = "Remove ${palette.name}") }
    }
    palette.colors.forEachIndexed { index, color ->
      Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(space(1f))) {
        Box(Modifier.size(28.dp).background(designColor(color.hex), RoundedCornerShape(6.dp)).border(1.dp, MaterialTheme.colorScheme.outlineVariant, RoundedCornerShape(6.dp)))
        com.aglyn.ui.ColorField(
          "${color.name} color", color.hex,
          { hex -> onChange(palette.copy(colors = palette.colors.mapIndexed { at, entry -> if (at == index) entry.copy(hex = hex) else entry })) },
          modifier = Modifier.weight(1f),
        )
        OutlinedTextField(
          color.name, { name -> onChange(palette.copy(colors = palette.colors.mapIndexed { at, entry -> if (at == index) entry.copy(name = name) else entry })) },
          label = { Text("Color name") }, singleLine = true, modifier = Modifier.weight(1f),
        )
        IconButton(onClick = { onChange(palette.copy(colors = palette.colors.filterIndexed { at, _ -> at != index })) }) {
          Icon(AglynIcons.named("delete"), contentDescription = "Remove ${color.name}")
        }
      }
    }
    TextButton(onClick = { onChange(palette.copy(colors = palette.colors + DesignColor("New color", "#000000"))) }, enabled = palette.colors.size < DesignTemplateLimits.COLORS) {
      Text("Add a color")
    }
  }
}
