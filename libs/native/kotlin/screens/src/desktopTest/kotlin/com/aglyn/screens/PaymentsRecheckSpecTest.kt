package com.aglyn.screens

import com.aglyn.core.AglynAppId
import com.aglyn.core.ConsoleApiClient
import com.aglyn.core.FirestoreDoc
import com.aglyn.core.FirestorePage
import com.aglyn.core.FirestoreQuery
import com.aglyn.core.FirestoreReader
import com.aglyn.core.HostedPageReturn
import com.aglyn.core.Live
import io.ktor.client.HttpClient
import io.ktor.client.engine.mock.MockEngine
import io.ktor.client.engine.mock.respond
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpStatusCode
import io.ktor.http.headersOf
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.emptyFlow
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * The Payments screen back from Stripe's set-up (AGL-4061): the set-up asks for the app's return and waits for it, and the
 * screen's `recheck` asks Stripe (`sync`) before reading readiness again, says what Stripe said in the same words as Card
 * readers, and asks again while Stripe checks.
 */
class PaymentsRecheckSpecTest : SpecTestBase() {
  private object NoDocs : FirestoreReader {
    override suspend fun get(path: String): FirestoreDoc? = null
    override suspend fun page(query: FirestoreQuery) = FirestorePage(emptyList(), null)
    override fun observeDoc(path: String): Flow<Live<FirestoreDoc?>> = emptyFlow()
    override fun observe(query: FirestoreQuery): Flow<Live<List<FirestoreDoc>>> = emptyFlow()
  }

  /** The console as the screen reads it: the Nth sync answers [syncs][N], readiness follows what the last sync said. */
  private class Console(private val syncs: List<String>) {
    val calls = mutableListOf<String>()
    private var synced = 0
    private var ready = false
    val api = ConsoleApiClient(
      "http://localhost",
      HttpClient(
        MockEngine { request ->
          val body = (request.body as? io.ktor.http.content.TextContent)?.text.orEmpty()
          val path = request.url.encodedPath
          val answer = when {
            path.endsWith("/api/commerce/connect") && "\"sync\":true" in body -> {
              calls += "sync"
              syncs[minOf(synced++, syncs.lastIndex)].also { ready = "\"chargesEnabled\":true" in it }
            }
            path.endsWith("/api/commerce/quote") -> {
              calls += "readiness"
              """{"state":"${if (ready) "ready" else "charges-disabled"}"}"""
            }
            else -> "{}"
          }
          respond(answer, HttpStatusCode.OK, headersOf(HttpHeaders.ContentType, "application/json"))
        },
      ),
      { "t" },
    )
  }

  private fun model(console: Console, role: String = "owner"): ScreenModel {
    val session = ScreenSession(orgName = "Acme", orgRole = role, siteName = "Shop", origin = "https://console.test", orgPermissions = OWNER, sitePermissions = OWNER)
    return ScreenModel(spec("commerce", "commerce.payments"), session.context(Site(), emptyMap()), console.api, NoDocs)
  }

  private fun ScreenModel.chips(): List<String> =
    block("account").raw.jsonObject["rows"]!!.jsonArray.map { it.jsonObject }
      .filter { ScreenValues.condition((it["when"] as? JsonPrimitive)?.content, context) }
      .map { (it["value"] as JsonPrimitive).content }

  @Test
  fun theSetUpAsksForTheAppsReturnAndWaitsForIt() {
    val before = HostedPageReturn.app
    try {
      val console = Console(listOf("{}"))
      val model = model(console)
      runBlocking { model.load() }
      val setup = model.action("connect", "setup")
      assertTrue(setup.appReturn)
      assertEquals("url", setup.openUrl)
      HostedPageReturn.app = AglynAppId.POS
      assertEquals(json("""{"hostId":"h1","returnTo":"pos-app"}"""), ScreenValues.resolveBody(setup.body!!, model(console).context))
      HostedPageReturn.app = AglynAppId.AGLYN
      assertEquals(json("""{"hostId":"h1","returnTo":"app"}"""), ScreenValues.resolveBody(setup.body!!, model(console).context))
      // The desktop: nothing claims the return, so the body leaves it out and Stripe returns to the console page.
      HostedPageReturn.app = null
      assertEquals(json("""{"hostId":"h1"}"""), ScreenValues.resolveBody(setup.body!!, model(console).context))
    } finally {
      HostedPageReturn.app = before
    }
  }

  @Test
  fun openingTheScreenAsksStripeNothing() {
    val console = Console(listOf("{}"))
    val model = model(console)
    runBlocking { model.load() }
    assertEquals(listOf("readiness"), console.calls)
    assertEquals(listOf("Not set up"), model.chips())
    assertFalse(model.rechecking)
  }

  @Test
  fun aRecheckAsksStripeFirstThenReadsReadinessAndAsksAgainWhileStripeChecks() {
    val console = Console(
      listOf(
        """{"chargesEnabled":false,"detailsSubmitted":true,"verifying":true,"needsDetails":false}""",
        """{"chargesEnabled":false,"detailsSubmitted":true,"verifying":true,"needsDetails":false}""",
        """{"chargesEnabled":true,"detailsSubmitted":true,"verifying":false,"needsDetails":false}""",
      ),
    )
    val model = model(console)
    runBlocking { model.load() }
    console.calls.clear()
    val waits = mutableListOf<Double>()
    val seen = mutableListOf<List<String>>()
    runBlocking {
      model.recheck { wait ->
        waits += wait
        seen += model.chips() + model.shown().filter { it == "stripeChecking" || it == "stripeNeedsDetails" }
      }
    }
    assertEquals(listOf("sync", "readiness", "sync", "readiness", "sync", "readiness"), console.calls)
    assertEquals(listOf(3.0, 6.0), waits)
    // While Stripe checks: the chip and the sentence Card readers shows, and no Set up payments.
    assertEquals(listOf("Checking…", "stripeChecking"), seen.first())
    assertEquals(listOf("Charges enabled"), model.chips())
    assertFalse(model.rechecking)
  }

  @Test
  fun stripeAskingForMoreSaysSoAndOffersTheSetUpAgain() {
    val console = Console(listOf("""{"chargesEnabled":false,"detailsSubmitted":true,"verifying":false,"needsDetails":true}"""))
    val model = model(console)
    runBlocking { model.load() }
    runBlocking { model.recheck { error("no second ask while Stripe waits on the owner") } }
    assertEquals(listOf("Not set up"), model.chips())
    assertTrue("stripeNeedsDetails" in model.shown())
    assertEquals("Stripe needs a few more details. Continue with Set up payments.", (model.block("stripeNeedsDetails").raw.jsonObject["text"] as JsonPrimitive).content)
    assertEquals("Stripe is checking your details. This usually takes a minute.", (model.block("stripeChecking").raw.jsonObject["text"] as JsonPrimitive).content)
    assertEquals(listOf("setup"), model.actionsShown("connect"))
  }

  @Test
  fun whileARecheckRunsTheRowSaysChecking() {
    val model = screen(spec("commerce", "commerce.payments"), emptyMap(), """{"readiness":{"state":"charges-disabled"}}""")
    assertEquals(listOf("Not set up"), model.chips())
    val running = ScreenContext.with(model.context, "recheck", JsonObject(mapOf("running" to JsonPrimitive(true))))
    val rows = model.block("account").raw.jsonObject["rows"]!!.jsonArray.map { it.jsonObject }
      .filter { ScreenValues.condition((it["when"] as? JsonPrimitive)?.content, running) }.map { (it["value"] as JsonPrimitive).content }
    assertEquals(listOf("Checking…"), rows)
  }

  @Test
  fun onlyTheOwnerOfAStoreNotReadyIsRechecked() {
    val console = Console(listOf("{}"))
    val viewer = model(console, role = "admin")
    runBlocking { viewer.load() }
    console.calls.clear()
    runBlocking { viewer.recheck { } }
    assertEquals(emptyList(), console.calls)
    val ready = screen(spec("commerce", "commerce.payments"), emptyMap(), """{"readiness":{"state":"ready"}}""")
    assertFalse(ScreenValues.condition(ready.spec.recheck!!.whenCondition, ready.context))
    assertEquals(listOf(3.0, 6.0, 12.0, 24.0, 48.0), ready.spec.recheck!!.delaysSeconds)
    assertNull(spec("commerce", "commerce.paymentMethods").recheck)
  }
}
