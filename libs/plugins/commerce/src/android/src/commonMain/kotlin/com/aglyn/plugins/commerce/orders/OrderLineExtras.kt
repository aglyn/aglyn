package com.aglyn.plugins.commerce.orders

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.aglyn.contracts.ContractJsonFormat
import com.aglyn.contracts.LineExtensionView
import com.aglyn.contracts.OrderLineItem
import com.aglyn.pluginhost.NativePluginContext
import com.aglyn.pluginhost.SlotWidgets
import com.aglyn.screens.ConsoleImage
import com.aglyn.screens.ConsoleImageSource
import com.aglyn.ui.RemoteImage
import com.aglyn.ui.space
import kotlinx.serialization.builtins.ListSerializer

/**
 * Under a line, what a plugin added to it (AGL-4305), as the console's order dialog shows it: each extension's picture,
 * title and lines, then the plugins' `orderLine` zone with the line handed over (the Design Studio's Open design and
 * Download print pack sit there). The Apple twin is `OrderLineExtras` in OrderDetailView.swift.
 */
@Composable
internal fun OrderLineExtras(context: NativePluginContext, orderId: String, number: String, line: OrderLineItem) {
  val extensions = line.extensions.orEmpty()
  extensions.forEach { entry ->
    Row(Modifier.padding(start = space(2f), top = space(0.5f)).testTag("order-line-extension-${entry.ref}"), horizontalArrangement = Arrangement.spacedBy(space(1.5f))) {
      entry.previewUrl?.let { src ->
        // A plugin's record file (`/api/plugin-storage/file`) is not public: fetched as the signed-in person.
        if (ConsoleImageSource.request(src) != null) ConsoleImage(src, context.api, entry.title, Modifier.size(56.dp))
        else RemoteImage(src, entry.title, Modifier.size(56.dp))
      }
      Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
        Text(entry.title, style = MaterialTheme.typography.bodySmall, fontWeight = FontWeight.Bold)
        entry.summary.forEach { Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant) }
      }
    }
  }
  SlotWidgets(
    context, "orderLine",
    props = mapOf(
      "orderId" to orderId, "orderNumber" to number, "lineName" to line.name,
      "lineExtensions" to ContractJsonFormat.encodeToString(ListSerializer(LineExtensionView.serializer()), extensions),
    ),
  )
}
