package com.aglyn.screens

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.unit.dp
import com.aglyn.core.ApiMethod
import com.aglyn.core.ConsoleApiClient
import com.aglyn.ui.AglynIcons
import com.aglyn.ui.decodeImageBytes
import kotlinx.coroutines.CancellationException

/**
 * A picture a console route answers with, for an `image` block that says `"auth": "console"` (AGL-4305): the route is not
 * public (the staff Reader start-up screen's `?preview=`), so it is fetched as the signed-in person, as the console's
 * `authorizedFetch` does. The token only ever goes to the console: `src` must be a path on it under `/api/`, never an
 * address on another host, or nothing is fetched. The Apple kit's ConsoleImage.swift.
 */
object ConsoleImageSource {
  /** The route and query an `auth: "console"` block's `src` asks for, or null when it is not a console API path. */
  fun request(src: String): Pair<String, Map<String, String>>? {
    val trimmed = src.trim()
    if (!trimmed.startsWith("/api/") || trimmed.startsWith("//") || '\\' in trimmed || '#' in trimmed) return null
    val path = trimmed.substringBefore('?')
    if (path.split('/').any { it == ".." || it == "." }) return null
    val query = trimmed.substringAfter('?', "").split('&').filter { it.isNotEmpty() }.associate { pair ->
      decode(pair.substringBefore('=')) to decode(pair.substringAfter('=', ""))
    }
    return path to query
  }

  /** The picture's bytes, fetched with the person's token; null when [src] is not a console API path. */
  suspend fun load(src: String, api: ConsoleApiClient): ByteArray? {
    val (path, query) = request(src) ?: return null
    return api.download(path, method = ApiMethod.GET, query = query).bytes
  }

  private fun decode(value: String): String {
    val bytes = mutableListOf<Byte>()
    var index = 0
    while (index < value.length) {
      val c = value[index]
      when {
        c == '+' -> { bytes += ' '.code.toByte(); index++ }
        c == '%' && index + 2 < value.length && value.substring(index + 1, index + 3).toIntOrNull(16) != null -> {
          bytes += value.substring(index + 1, index + 3).toInt(16).toByte()
          index += 3
        }
        else -> { bytes.addAll(c.toString().encodeToByteArray().toList()); index++ }
      }
    }
    return bytes.toByteArray().decodeToString()
  }
}

/**
 * The picture at a console route ([ConsoleImageSource]), drawn to fit; a placeholder while it loads or when there is none.
 * Public for a plugin screen that shows a console-route picture, such as an order line's design preview.
 */
@Composable
fun ConsoleImage(src: String, api: ConsoleApiClient, description: String?, modifier: Modifier = Modifier) {
  val shown by produceState<Result<ImageBitmap?>?>(null, src) {
    value = try {
      Result.success(ConsoleImageSource.load(src, api)?.let(::decodeImageBytes))
    } catch (error: Exception) {
      if (error is CancellationException) throw error
      Result.failure(error)
    }
  }
  val bitmap = shown?.getOrNull()
  if (bitmap != null) {
    Image(bitmap, description, modifier, contentScale = ContentScale.Fit)
  } else {
    Box(modifier.background(MaterialTheme.colorScheme.surfaceVariant), contentAlignment = Alignment.Center) {
      if (shown == null) CircularProgressIndicator(Modifier.size(24.dp), strokeWidth = 2.dp)
      else Icon(AglynIcons.named("image"), description, Modifier.size(32.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant)
    }
  }
}
