// Copyright 2026 Aglyn LLC
// SPDX-License-Identifier: Apache-2.0

package com.aglyn.plugins.email

import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.viewinterop.AndroidView

/**
 * The email's HTML in a WebView that runs no script, keeps nothing and goes nowhere: scripts and storage off, no file or
 * content access, no cache, loaded with no base URL (`about:blank`). The initial load does not pass through the client,
 * so every navigation the client is asked about comes after it and is refused.
 */
@Composable
actual fun EmailPreviewFrame(html: String, modifier: Modifier) {
  AndroidView(
    modifier = modifier,
    factory = { context ->
      WebView(context).apply {
        settings.javaScriptEnabled = false
        settings.javaScriptCanOpenWindowsAutomatically = false
        settings.domStorageEnabled = false
        settings.databaseEnabled = false
        settings.allowFileAccess = false
        settings.allowContentAccess = false
        settings.setSupportMultipleWindows(false)
        settings.cacheMode = WebSettings.LOAD_NO_CACHE
        isLongClickable = false
        webViewClient = object : WebViewClient() {
          override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean =
            !emailPreviewAllowsNavigation(request.url?.toString(), initialLoadStarted = true)
        }
      }
    },
    update = { view ->
      if (view.tag != html) {
        view.tag = html
        view.loadDataWithBaseURL(null, html, "text/html", "utf-8", null)
      }
    },
    onRelease = { view ->
      view.stopLoading()
      view.destroy()
    },
  )
}
