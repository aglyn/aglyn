package com.aglyn.screens

import com.aglyn.core.ConsoleApiClient
import io.ktor.client.HttpClient
import io.ktor.client.engine.mock.MockEngine
import io.ktor.client.engine.mock.respond
import io.ktor.client.request.HttpRequestData
import io.ktor.http.HttpStatusCode
import io.ktor.http.headersOf
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import java.io.File
import kotlin.test.Test
import kotlin.test.assertContentEquals
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * An `image` block with `"auth": "console"` (AGL-4305): its `src` is fetched from the console with the person's token,
 * and only a console path under `/api/` ever is; the staff Reader start-up screen shows each uploaded screen that way.
 */
class ConsoleImageTest {
  private val root: File = generateSequence(File("").absoluteFile) { it.parentFile }.first { File(it, "libs/native/screens").isDirectory }

  @Test
  fun onlyAConsoleApiPathIsFetched() {
    assertEquals(
      "/api/commerce/admin/reader-splash" to mapOf("preview" to "portrait-large", "v" to "ab 12"),
      ConsoleImageSource.request("/api/commerce/admin/reader-splash?preview=portrait-large&v=ab%2012"),
    )
    assertEquals("/api/x" to emptyMap(), ConsoleImageSource.request(" /api/x "))
    for (refused in listOf("https://evil.example/api/x", "//evil.example/api/x", "/x/api/y", "/api/../secret", "/api/x\\y", "api/x", "", "/api/x#y")) {
      assertNull(ConsoleImageSource.request(refused), refused)
    }
  }

  @Test
  fun thePictureIsFetchedWithTheBearer() = runTest {
    val sent = mutableListOf<HttpRequestData>()
    val png = byteArrayOf(0x89.toByte(), 0x50, 0x4e, 0x47)
    val api = ConsoleApiClient(
      "http://localhost",
      HttpClient(MockEngine { request -> sent += request; respond(png, HttpStatusCode.OK, headersOf("Content-Type", "image/png")) }) { expectSuccess = false },
      { "t" },
      sleep = {},
    )
    assertContentEquals(png, ConsoleImageSource.load("/api/commerce/admin/reader-splash?preview=portrait-small", api))
    assertEquals("GET", sent.single().method.value)
    assertEquals("Bearer t", sent.single().headers["Authorization"])
    assertEquals("http://localhost/api/commerce/admin/reader-splash?preview=portrait-small", sent.single().url.toString())
    assertNull(ConsoleImageSource.load("https://cdn.example/x.png", api))
    assertEquals(1, sent.size)
  }

  @Test
  fun theStaffReaderStartUpScreenShowsEachUploadedScreen() {
    val spec = ScreenSpec.parseFile(File(root, "libs/plugins/commerce/src/android/screens/commerce-staff.screens.json").readText())
      .first { it.id == "commerce.staffReaderSplash" }
    val images = spec.blocks.filter { it.type == "image" }
    assertEquals(2, images.size)
    assertTrue(images.all { it.string("auth") == "console" })
    val data = Json.parseToJsonElement(
      """{"data":{"splash":{"families":[
           {"id":"portrait-large","label":"Touchscreen readers (S700 and S710)","image":{"sha256":"abc"}},
           {"id":"portrait-small","label":"Countertop reader (WisePOS E)","image":null}]}}}""",
    )
    assertTrue(ScreenValues.condition(images[0].whenCondition, data))
    assertEquals(false, ScreenValues.condition(images[1].whenCondition, data))
    assertEquals(
      "/api/commerce/admin/reader-splash" to mapOf("preview" to "portrait-large", "v" to "abc"),
      ConsoleImageSource.request(ScreenValues.render(images[0].string("src")!!, data)),
    )
    assertEquals("Touchscreen readers (S700 and S710)", ScreenValues.render(images[0].title!!, data))
  }
}
