// Copyright 2026 Aglyn LLC
// SPDX-License-Identifier: Apache-2.0

package com.aglyn.plugins.email

import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import com.aglyn.pluginhost.NativePluginContext
import com.aglyn.ui.NoticeBanner
import com.aglyn.ui.SectionCard
import com.aglyn.ui.StatusTone
import kotlinx.coroutines.CancellationException
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull

/*
 * ONE TEMPLATE'S PREVIEW (AGL-4305; the Swift plugin's `EmailTemplatePreview.swift`): the console's template page
 * draws the email as an inbox receives it (`EmailDesignPreview`), by running the send path's own renderer. This app
 * cannot run that code, so `GET /api/email/template-preview` runs it on the server and this draws the HTML it answers,
 * read only. Not the Besigner.
 *
 * The HTML is written by the site's editors, or a marketplace publisher on an installed template, and may hold a
 * custom-HTML block, so it is drawn as the console's EMPTY-sandbox frame draws it: scripts off, no base URL, nothing
 * kept, and no navigation beyond the initial load — a tapped link goes nowhere. The desktop has no such web view, so
 * it shows the email's words (`EmailPreviewFrame`).
 */

const val TEMPLATE_PREVIEW_ROUTE = "/api/email/template-preview"

/** The console's template page's empty message. */
const val TEMPLATE_PREVIEW_EMPTY_MESSAGE = "This template has nothing in it yet. Open it in the besigner to build the email."

/** One line under the frame; [warn] for the one the console draws in its warning colour. */
data class PreviewNote(val text: String, val warn: Boolean = false)

/** What `GET /api/email/template-preview` answers for one template. */
data class EmailTemplatePreviewAnswer(
  /** The email as an inbox receives it, or null when there is nothing to draw. */
  val html: String?,
  /** The template's own subject line; empty when each email supplies one. */
  val subject: String,
  /** Product blocks in the design, which a preview does not resolve. */
  val productBlocks: Int,
  /** A reusable block the design places could not be loaded, so it is not drawn. */
  val componentsFailed: Boolean,
) {
  /** The line above the frame, as the console's preview words it. */
  val subjectLine: String
    get() = if (subject.isEmpty()) {
      "This template carries no subject line of its own — each email supplies one."
    } else {
      "Subject: $subject"
    }

  /** The lines under the frame, in the console's order and words. */
  val notes: List<PreviewNote>
    get() = buildList {
      add(PreviewNote("Rendered by the same code that builds the mail. Merge tokens are left standing — a real send fills them from each recipient."))
      if (productBlocks > 0) {
        add(
          PreviewNote(
            "$productBlocks product ${if (productBlocks == 1) "block is" else "blocks are"} not drawn here — each resolves against the catalog when an email sends, so what it shows depends on the product at that moment.",
          ),
        )
      }
      if (componentsFailed) add(PreviewNote("A reusable block in this email could not be loaded, so it is not drawn here.", warn = true))
    }

  companion object {
    fun of(value: JsonElement?): EmailTemplatePreviewAnswer {
      val obj = value as? JsonObject
      fun field(key: String) = obj?.get(key) as? JsonPrimitive
      return EmailTemplatePreviewAnswer(
        html = field("html")?.takeIf { it.isString }?.contentOrNull?.ifEmpty { null },
        subject = field("subject")?.takeIf { it.isString }?.contentOrNull.orEmpty(),
        productBlocks = (field("productBlocks")?.doubleOrNull ?: 0.0).toInt().coerceAtLeast(0),
        componentsFailed = field("componentsFailed")?.booleanOrNull == true,
      )
    }
  }
}

/**
 * Whether the preview's web view may follow a navigation: only the one the initial load makes with no base URL
 * (`about:blank`), and only before it has started. Links, redirects, refreshes and frames are all refused.
 */
fun emailPreviewAllowsNavigation(url: String?, initialLoadStarted: Boolean): Boolean {
  if (initialLoadStarted) return false
  return url == null || url == "about:blank"
}

private val DROPPED_BLOCKS = Regex("<(head|style|script|title)\\b[^>]*>.*?</\\1\\s*>", setOf(RegexOption.IGNORE_CASE, RegexOption.DOT_MATCHES_ALL))
private val COMMENTS = Regex("<!--.*?-->", RegexOption.DOT_MATCHES_ALL)
private val LINE_BREAKS = Regex("<(br|/p|/div|/tr|/h[1-6]|/li|/table)\\b[^>]*>", RegexOption.IGNORE_CASE)
private val TAGS = Regex("<[^>]*>")
private val NUMERIC_ENTITY = Regex("&#(x?)([0-9a-fA-F]+);")
private val NAMED_ENTITIES = mapOf("&nbsp;" to " ", "&lt;" to "<", "&gt;" to ">", "&quot;" to "\"", "&#39;" to "'", "&apos;" to "'", "&zwnj;" to "")

/**
 * The email's words, for a surface with no web view to draw it in: the markup and the hidden preheader's padding
 * dropped, a line per block, and blank runs collapsed. Nothing in the HTML is run or followed.
 */
fun emailPreviewText(html: String): String {
  var text = COMMENTS.replace(DROPPED_BLOCKS.replace(html, ""), "")
  text = LINE_BREAKS.replace(text, "\n")
  text = TAGS.replace(text, "")
  for ((entity, value) in NAMED_ENTITIES) text = text.replace(entity, value)
  text = NUMERIC_ENTITY.replace(text) { match ->
    val code = match.groupValues[2].toIntOrNull(if (match.groupValues[1].isEmpty()) 10 else 16)
    if (code == null || code !in 0..0x10FFFF) "" else buildString { appendCodePoint(code) }
  }
  text = text.replace("&amp;", "&")
  return text.lines()
    .map { line -> line.replace(Regex("[\\s\\u00A0\\u034F\\u200C\\u200B\\uFEFF]+"), " ").trim() }
    .filter { it.isNotEmpty() }
    .joinToString("\n")
}

private fun StringBuilder.appendCodePoint(code: Int) {
  if (code < 0x10000) {
    append(code.toChar())
  } else {
    val offset = code - 0x10000
    append((0xD800 + (offset shr 10)).toChar())
    append((0xDC00 + (offset and 0x3FF)).toChar())
  }
}

/** The email's HTML drawn read only: a web view with scripts off that goes nowhere, or its words on the desktop. */
@Composable
expect fun EmailPreviewFrame(html: String, modifier: Modifier = Modifier)

/** The template page's Preview section: last, as on the console's page. */
@Composable
fun EmailTemplatePreviewSection(context: NativePluginContext, hostId: String, screenId: String, versionId: String?) {
  var answer by remember(hostId, screenId) { mutableStateOf<EmailTemplatePreviewAnswer?>(null) }
  var failure by remember(hostId, screenId) { mutableStateOf<String?>(null) }
  LaunchedEffect(hostId, screenId, versionId) {
    try {
      answer = EmailTemplatePreviewAnswer.of(context.api.request(TEMPLATE_PREVIEW_ROUTE, query = mapOf("hostId" to hostId, "screenId" to screenId)))
      failure = null
    } catch (error: Exception) {
      if (error is CancellationException) throw error
      failure = error.message ?: error.toString()
    }
  }
  val secondary = MaterialTheme.colorScheme.onSurfaceVariant
  SectionCard("Preview", Modifier.fillMaxWidth().testTag("template-preview")) {
    val shown = answer
    when {
      failure != null -> Text(failure.orEmpty(), style = MaterialTheme.typography.bodyMedium, color = secondary)
      shown == null -> Text("Loading this email…", style = MaterialTheme.typography.bodyMedium, color = secondary)
      shown.html == null -> Text(TEMPLATE_PREVIEW_EMPTY_MESSAGE, style = MaterialTheme.typography.bodyMedium, color = secondary)
      else -> {
        Text(shown.subjectLine, style = MaterialTheme.typography.bodyMedium)
        EmailPreviewFrame(shown.html, Modifier.fillMaxWidth().height(640.dp))
        for (note in shown.notes) {
          if (note.warn) NoticeBanner(note.text, StatusTone.WARNING) else Text(note.text, style = MaterialTheme.typography.bodySmall, color = secondary)
        }
      }
    }
  }
}
