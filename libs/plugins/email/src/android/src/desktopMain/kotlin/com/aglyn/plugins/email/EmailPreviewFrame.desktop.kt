// Copyright 2026 Aglyn LLC
// SPDX-License-Identifier: Apache-2.0

package com.aglyn.plugins.email

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier

/**
 * The desktop has no web view that can draw an email with scripts off (the plain web view's WebView2 is Windows only,
 * and offers the page in the browser elsewhere), and this HTML has no address to open. So it shows the email's words,
 * in the same fixed frame with its own scroll; nothing in the markup is run or followed.
 */
@Composable
actual fun EmailPreviewFrame(html: String, modifier: Modifier) {
  val text = remember(html) { emailPreviewText(html) }
  Box(modifier.verticalScroll(rememberScrollState())) {
    SelectionContainer { Text(text, style = MaterialTheme.typography.bodyMedium) }
  }
}
