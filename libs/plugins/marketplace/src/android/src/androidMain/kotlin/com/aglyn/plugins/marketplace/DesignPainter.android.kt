package com.aglyn.plugins.marketplace

import android.annotation.SuppressLint
import android.content.Context
import android.util.Base64
import android.webkit.JavascriptInterface
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalContext
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap

/**
 * Android paints a view with the console's own canvas script, in a WebView of the app's own that is never shown: it holds
 * only that script and the pictures it is handed (as `data:` addresses), loads nothing else and reaches no network, so an
 * SVG drawn as a picture never runs.
 */
@Composable
actual fun rememberDesignPainter(): DesignPainter {
  val context = LocalContext.current
  val painter = remember(context) { WebDesignPainter(context.applicationContext) }
  DisposableEffect(painter) { onDispose { painter.close() } }
  return painter
}

private class WebDesignPainter(private val context: Context) : DesignPainter {
  private var web: WebView? = null
  private val ready = CompletableDeferred<Unit>()
  private val pending = ConcurrentHashMap<String, CompletableDeferred<String?>>()
  private val turn = Mutex()

  inner class Bridge {
    @JavascriptInterface
    fun done(id: String, result: String?) {
      pending.remove(id)?.complete(result)
    }
  }

  @SuppressLint("SetJavaScriptEnabled", "JavascriptInterface")
  private fun page(): WebView = web ?: WebView(context).also { view ->
    view.settings.javaScriptEnabled = true
    view.settings.allowFileAccess = false
    view.settings.allowContentAccess = false
    view.settings.blockNetworkLoads = true
    view.addJavascriptInterface(Bridge(), "AglynPaint")
    view.webViewClient = object : WebViewClient() {
      override fun onPageFinished(view: WebView?, url: String?) {
        ready.complete(Unit)
      }

      override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean = true
    }
    view.loadDataWithBaseURL(null, "<!DOCTYPE html><html><body><script>$DESIGN_PAINT_SCRIPT</script></body></html>", "text/html", "utf-8", null)
    web = view
  }

  override suspend fun paint(spec: PaintSpec): ByteArray? = turn.withLock {
    val view = withContext(Dispatchers.Main) { page() }
    ready.await()
    val id = UUID.randomUUID().toString()
    val answer = CompletableDeferred<String?>()
    pending[id] = answer
    val call = "paint(${spec.scriptJson()}).then(function (r) { AglynPaint.done('$id', r) }, function () { AglynPaint.done('$id', null) })"
    withContext(Dispatchers.Main) { view.evaluateJavascript(call, null) }
    val url = answer.await() ?: return@withLock null
    runCatching { Base64.decode(url.substringAfter(','), Base64.DEFAULT) }.getOrNull()
  }

  fun close() {
    web?.let { view -> view.post { view.destroy() } }
    web = null
  }
}
