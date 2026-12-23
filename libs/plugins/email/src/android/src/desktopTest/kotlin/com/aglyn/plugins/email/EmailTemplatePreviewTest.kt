// Copyright 2026 Aglyn LLC
// SPDX-License-Identifier: Apache-2.0

package com.aglyn.plugins.email

import kotlinx.serialization.json.Json
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** A template's preview (AGL-4305): the route's answer read as the console's preview reads it, and a frame that goes nowhere. */
class EmailTemplatePreviewTest {
  @Test
  fun readsADrawnTemplate() {
    val answer = EmailTemplatePreviewAnswer.of(
      Json.parseToJsonElement("""{"html":"<html>hi</html>","subject":"Spring sale","productBlocks":2,"componentsFailed":true}"""),
    )
    assertEquals("<html>hi</html>", answer.html)
    assertEquals("Subject: Spring sale", answer.subjectLine)
    assertEquals(3, answer.notes.size)
    assertTrue(answer.notes[1].text.startsWith("2 product blocks are not drawn here"))
    assertTrue(answer.notes[2].warn)
  }

  @Test
  fun nothingToDrawIsEmpty() {
    val answer = EmailTemplatePreviewAnswer.of(Json.parseToJsonElement("""{"html":null,"subject":""}"""))
    assertNull(answer.html)
    assertEquals("This template carries no subject line of its own — each email supplies one.", answer.subjectLine)
    assertEquals(1, answer.notes.size)
    assertNull(EmailTemplatePreviewAnswer.of(null).html)
  }

  @Test
  fun oneProductBlockIsSingular() {
    val answer = EmailTemplatePreviewAnswer.of(Json.parseToJsonElement("""{"html":"x","productBlocks":1}"""))
    assertTrue(answer.notes[1].text.startsWith("1 product block is not drawn here"))
  }

  @Test
  fun onlyTheInitialBlankLoadNavigates() {
    assertTrue(emailPreviewAllowsNavigation("about:blank", initialLoadStarted = false))
    assertTrue(emailPreviewAllowsNavigation(null, initialLoadStarted = false))
    assertFalse(emailPreviewAllowsNavigation("about:blank", initialLoadStarted = true))
    assertFalse(emailPreviewAllowsNavigation("https://example.com/", initialLoadStarted = false))
    assertFalse(emailPreviewAllowsNavigation("https://example.com/", initialLoadStarted = true))
  }

  @Test
  fun theDesktopShowsTheWordsAndRunsNothing() {
    val html = """
      <html><head><title>Spring</title><style>p { color: red }</style></head>
      <body><!-- hidden --><script>alert(1)</script><p>Hi {{contact.firstName}},&nbsp;the sale&#39;s on</p>
      <div>Tom &amp; Jerry &lt;3 &#x2764;</div></body></html>
    """.trimIndent()
    assertEquals("Hi {{contact.firstName}}, the sale's on\nTom & Jerry <3 ❤", emailPreviewText(html))
  }
}
