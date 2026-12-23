package com.aglyn.plugins.marketplace

import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import com.aglyn.pluginhost.LocalSlotProps
import com.aglyn.pluginhost.NativePluginContext
import com.aglyn.ui.LocalFileExporter
import com.aglyn.ui.NoticeBanner
import com.aglyn.ui.OutlinedButton
import com.aglyn.ui.StatusTone
import com.aglyn.ui.TextButton
import com.aglyn.ui.decodeImageBytes
import com.aglyn.ui.space
import kotlinx.coroutines.launch
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

/*
 * Under an order line that carries a design (AGL-4305), the console's `DesignOrderLine`: Open design (the picture the
 * customer saved, the design's lines and whether they confirmed the logo rights) and Download print pack (one print SVG
 * and one picture per side, the customer's files, the fonts and a note, zipped, handed to the share sheet or a Save
 * dialog). The order page hands its line through the `orderLine` zone's props; the Apple twin is DesignOrderLine.swift.
 */

/** The design records an order line's `lineExtensions` prop names. */
internal fun designRefs(extensions: String?): List<String> = runCatching {
  (Json.parseToJsonElement(extensions ?: "[]") as? JsonArray).orEmpty().mapNotNull { entry ->
    val fields = entry as? JsonObject ?: return@mapNotNull null
    if ((fields["pluginId"] as? JsonPrimitive)?.content != DESIGN_STUDIO_PLUGIN_ID) null else (fields["ref"] as? JsonPrimitive)?.content
  }
}.getOrDefault(emptyList())

/** The device's clock, as a zip stamps it. */
private fun zipStampNow(): ZipStamp {
  val now = java.time.LocalDateTime.now()
  return ZipStamp(now.year, now.monthValue, now.dayOfMonth, now.hour, now.minute, now.second)
}

@Composable
internal fun DesignOrderLineWidget(context: NativePluginContext) {
  val props = LocalSlotProps.current
  val refs = designRefs(props["lineExtensions"])
  val hostId = context.hostId
  if (refs.isEmpty() || hostId == null) return
  val storage = remember(hostId) { PluginStorageClient(context.api, hostId) }
  val painter = rememberDesignPainter()
  val exporter = LocalFileExporter.current
  val scope = rememberCoroutineScope()
  var busy by remember { mutableStateOf<String?>(null) }
  var error by remember { mutableStateOf<String?>(null) }
  var open by remember { mutableStateOf<LoadedDesign?>(null) }
  var preview by remember { mutableStateOf<ByteArray?>(null) }
  val orderLabel = "Order ${props["orderNumber"].orEmpty()}, ${props["lineName"].orEmpty()}".trim()

  fun view(ref: String) = scope.launch {
    busy = "view:$ref"
    error = null
    val outcome = loadDesign(storage, ref)
    busy = null
    when (outcome) {
      is LoadDesignOutcome.Refused -> error = outcome.words
      is LoadDesignOutcome.Loaded -> {
        preview = null
        open = outcome.design
        outcome.design.record.files.lastOrNull { it.name == "preview.png" }?.let { file -> preview = storage.readFile(outcome.design.record.id, file.id)?.bytes }
      }
    }
  }

  fun download(ref: String, given: LoadedDesign? = null) = scope.launch {
    busy = "pack:$ref"
    error = null
    try {
      val loaded = given ?: when (val outcome = loadDesign(storage, ref)) {
        is LoadDesignOutcome.Refused -> { error = outcome.words; return@launch }
        is LoadDesignOutcome.Loaded -> outcome.design
      }
      val zip = zipStored(buildDesignPack(storage, painter, loaded, orderLabel), zipStampNow())
      if (exporter == null) error = "The print pack could not be made. Try again."
      else exporter.export("${safeFileName("$orderLabel ${loaded.template.name}")}.zip", "application/zip", zip)
      open = null
    } catch (failure: Exception) {
      error = "The print pack could not be made. Try again."
    } finally {
      busy = null
    }
  }

  Column(Modifier.padding(start = space(2f)), verticalArrangement = Arrangement.spacedBy(space(1f))) {
    refs.forEach { ref ->
      FlowRow(horizontalArrangement = Arrangement.spacedBy(space(1f))) {
        OutlinedButton(onClick = { view(ref) }, enabled = busy == null, modifier = Modifier.testTag("design-open-$ref")) {
          Text(if (busy == "view:$ref") "Opening…" else "Open design")
        }
        Button(onClick = { download(ref) }, enabled = busy == null, modifier = Modifier.testTag("design-pack-$ref")) {
          Text(if (busy == "pack:$ref") "Making the print pack…" else "Download print pack")
        }
      }
    }
    error?.let { NoticeBanner(it, StatusTone.ERROR) }
  }

  open?.let { loaded ->
    AlertDialog(
      onDismissRequest = { open = null },
      title = { Text(loaded.template.name) },
      text = {
        Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(space(1.5f))) {
          preview?.let(::decodeImageBytes)?.let { picture ->
            Image(picture, "${loaded.template.name} as the customer designed it", Modifier.fillMaxWidth().heightIn(max = 480.dp), contentScale = ContentScale.Fit)
          }
          Column(verticalArrangement = Arrangement.spacedBy(2.dp)) { designSummary(loaded.template, loaded.design).forEach { Text(it) } }
          Text(
            if (loaded.design.logoRights) "The customer confirmed they may use the logos they sent." else "No logo rights confirmation on this design.",
            style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
          )
        }
      },
      dismissButton = { TextButton(onClick = { open = null }) { Text("Close") } },
      confirmButton = {
        TextButton(onClick = { download(loaded.record.id, loaded) }, enabled = busy == null, modifier = Modifier.testTag("design-sheet-pack")) { Text("Download print pack") }
      },
    )
  }
}
