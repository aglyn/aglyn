package com.aglyn.plugins.commerce.pos

import com.aglyn.core.ConsoleApiClient
import com.aglyn.core.ConsoleApiError
import com.aglyn.ui.StatusTone
import io.ktor.client.HttpClient
import io.ktor.client.engine.mock.MockEngine
import io.ktor.client.engine.mock.respond
import io.ktor.client.engine.mock.toByteArray
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpStatusCode
import io.ktor.http.headersOf
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue
import kotlin.time.Duration
import kotlin.time.Duration.Companion.minutes
import kotlin.time.Duration.Companion.seconds

/** Coming back from Stripe's payments setup on Card readers (AGL-4061): the twin of the Apple app's PaymentsSetupStatusTests. */
class PaymentsSetupStatusTest {
  private val jsonHeaders = headersOf(HttpHeaders.ContentType, "application/json")

  private fun api(seen: MutableList<JsonObject>, status: HttpStatusCode, body: String): ConsoleApiClient {
    val engine = MockEngine { request ->
      seen += Json.parseToJsonElement(request.body.toByteArray().decodeToString()).jsonObject
      respond(body, status, jsonHeaders)
    }
    return ConsoleApiClient("https://console.test", HttpClient(engine), { "token" }, maxAttempts = 1)
  }

  @Test
  fun theAppAsksForStripesPageThatHandsBackToTheApp() = runTest {
    val seen = mutableListOf<JsonObject>()
    val page = PaymentsSetupApi(api(seen, HttpStatusCode.OK, """{"url":"https://connect.stripe.com/setup/e/abc"}"""), "h1").setupPage("pos-app")
    assertEquals("https://connect.stripe.com/setup/e/abc", page)
    assertEquals("h1", seen.single().getValue("hostId").jsonPrimitive.content)
    assertEquals("pos-app", seen.single().getValue("returnTo").jsonPrimitive.content)
    // Where nothing claims the return (the desktop), the body leaves it out and Stripe returns to the console page.
    val plain = mutableListOf<JsonObject>()
    PaymentsSetupApi(api(plain, HttpStatusCode.OK, """{"url":"https://connect.stripe.com/x"}"""), "h1").setupPage(null)
    assertFalse("returnTo" in plain.single())
  }

  @Test
  fun aStatusCheckAsksForSyncAndReadsWhatStripeSaid() = runTest {
    val seen = mutableListOf<JsonObject>()
    val status = PaymentsSetupApi(
      api(seen, HttpStatusCode.OK, """{"chargesEnabled":false,"detailsSubmitted":true,"verifying":true}"""),
      "h1",
    ).sync()
    assertEquals("true", seen.single().getValue("sync").jsonPrimitive.content)
    assertFalse("returnTo" in seen.single())
    assertEquals(PaymentsSetupStatus(detailsSubmitted = true, verifying = true), status)
    assertTrue(status.stripeChecking)
  }

  @Test
  fun onlyTheOwnersStatusCheckIsAnswered() = runTest {
    val refused = assertFailsWith<ConsoleApiError> {
      PaymentsSetupApi(api(mutableListOf(), HttpStatusCode.Forbidden, """{"error":"Only the organization owner can connect payments."}"""), "h1").sync()
    }
    assertEquals(403, refused.status)
  }

  @Test
  fun stillCheckingOnlyWhileStripeDecidesOnDetailsAlreadySent() {
    assertFalse(PaymentsSetupStatus().stripeChecking)
    assertTrue(PaymentsSetupStatus(detailsSubmitted = true).stripeChecking)
    assertFalse(PaymentsSetupStatus(needsDetails = true, detailsSubmitted = true, verifying = true).stripeChecking)
    assertFalse(PaymentsSetupStatus(chargesEnabled = true, detailsSubmitted = true).stripeChecking)
  }

  @Test
  fun theRechecksWaitLongerEachTimeForAboutAMinuteAndAHalf() {
    assertEquals(PAYMENTS_RECHECK_DELAYS.sorted(), PAYMENTS_RECHECK_DELAYS)
    val total = PAYMENTS_RECHECK_DELAYS.fold(Duration.ZERO) { sum, wait -> sum + wait }
    assertTrue(total in 60.seconds..120.seconds)
    assertEquals(2, PAYMENTS_SETUP_REFRESH_LIMIT)
  }

  @Test
  fun thePaymentsRowSaysWhatIsTrue() {
    val ready = PaymentsSetupLine.of(merchantReady = true, status = null, checking = true)
    assertEquals("Ready", ready.chip)
    assertEquals(StatusTone.SUCCESS, ready.tone)
    assertFalse(ready.offersSetUp)

    val asking = PaymentsSetupLine.of(merchantReady = false, status = null, checking = true)
    assertEquals("Checking…", asking.chip)
    assertNull(asking.detail)
    assertFalse(asking.offersSetUp)

    val stripeChecking = PaymentsSetupLine.of(false, PaymentsSetupStatus(detailsSubmitted = true, verifying = true), checking = false)
    assertEquals("Checking…", stripeChecking.chip)
    assertEquals("Stripe is checking your details. This usually takes a minute.", stripeChecking.detail)
    assertFalse(stripeChecking.offersSetUp)

    val due = PaymentsSetupLine.of(false, PaymentsSetupStatus(needsDetails = true, detailsSubmitted = true), checking = true)
    assertEquals("Needed", due.chip)
    assertEquals("Stripe needs a few more details. Continue with Set up payments.", due.detail)
    assertTrue(due.offersSetUp)

    val notStarted = PaymentsSetupLine.of(false, PaymentsSetupStatus(), checking = false)
    assertEquals("Needed", notStarted.chip)
    assertEquals("Finish payments setup to take cards.", notStarted.detail)
    assertTrue(notStarted.offersSetUp)
  }

  private fun readiness(merchantReady: Boolean) = TerminalReadiness(available = true, testMode = true, merchantReady = merchantReady, locationReady = true)

  @Test
  fun asksAgainWhileStripeChecksAndStopsOnceReady() = runTest {
    val waits = mutableListOf<Duration>()
    val checking = mutableListOf<Boolean>()
    var syncs = 0
    var shown: TerminalReadiness? = null
    recheckPayments(
      sync = { syncs++; if (syncs < 3) PaymentsSetupStatus(detailsSubmitted = true, verifying = true) else PaymentsSetupStatus(chargesEnabled = true) },
      readiness = { readiness(merchantReady = syncs >= 3) },
      onChecking = { checking += it },
      onStatus = {},
      onReadiness = { shown = it },
      sleep = { waits += it },
    )
    assertEquals(3, syncs)
    assertEquals(listOf(3.seconds, 6.seconds), waits)
    assertEquals(listOf(true, false, true, false, true, false), checking)
    assertEquals(true, shown?.merchantReady)
  }

  @Test
  fun asksOnceWhenStripeIsNotChecking() = runTest {
    var syncs = 0
    recheckPayments(
      sync = { syncs++; PaymentsSetupStatus(needsDetails = true) },
      readiness = { readiness(merchantReady = false) },
      onChecking = {}, onStatus = {}, onReadiness = {},
      sleep = { error("no wait") },
    )
    assertEquals(1, syncs)
  }

  @Test
  fun aRefusedCheckStillReadsReadinessAndStopsWhenTheWaitsRunOut() = runTest {
    var reads = 0
    recheckPayments(
      sync = { throw ConsoleApiError("Only the organization owner can connect payments.", 403, null) },
      readiness = { reads++; readiness(merchantReady = false) },
      onChecking = {}, onStatus = {}, onReadiness = {},
      sleep = {},
    )
    assertEquals(1, reads)
    var rounds = 0
    val end = recheckPayments(
      sync = { rounds++; PaymentsSetupStatus(detailsSubmitted = true) },
      readiness = { readiness(merchantReady = false) },
      onChecking = {}, onStatus = {}, onReadiness = {},
      sleep = {},
    )
    assertEquals(1 + paymentsRecheckWaits().size, rounds)
    assertEquals(PaymentsRecheckEnd.WAITED_OUT, end)
  }

  @Test
  fun afterTheFastStartTheRechecksKeepAskingEveryThirtySecondsForUpToFifteenMinutes() {
    val waits = paymentsRecheckWaits()
    assertEquals(PAYMENTS_RECHECK_DELAYS, waits.take(PAYMENTS_RECHECK_DELAYS.size))
    assertTrue(waits.size > PAYMENTS_RECHECK_DELAYS.size)
    assertTrue(waits.drop(PAYMENTS_RECHECK_DELAYS.size).all { it == 30.seconds })
    val total = waits.fold(Duration.ZERO) { sum, wait -> sum + wait }
    assertTrue(total <= 15.minutes && total + 30.seconds > 15.minutes)
    assertEquals(listOf(3.seconds, 5.seconds, 5.seconds), paymentsRecheckWaits(listOf(3.seconds), 5.seconds, 14.seconds))
  }

  private val stillChecking = PaymentsSetupStatus(detailsSubmitted = true, verifying = true)

  @Test
  fun aLongWaitKeepsAskingPastTheFastStartUntilStripeSaysReady() = runTest {
    val waits = mutableListOf<Duration>()
    var syncs = 0
    val end = recheckPayments(
      sync = { syncs++; if (syncs <= 8) stillChecking else PaymentsSetupStatus(chargesEnabled = true, detailsSubmitted = true) },
      readiness = { readiness(merchantReady = syncs > 8) },
      onChecking = {}, onStatus = {}, onReadiness = {},
      sleep = { waits += it },
    )
    assertEquals(PaymentsRecheckEnd.READY, end)
    assertEquals(9, syncs)
    assertEquals(PAYMENTS_RECHECK_DELAYS + listOf(30.seconds, 30.seconds, 30.seconds), waits)
  }

  @Test
  fun atTheCeilingTheRunStopsAndTheRowSaysStripeIsStillCheckingWithCheckAgain() = runTest {
    val waits = mutableListOf<Duration>()
    var last: PaymentsSetupStatus? = null
    val end = recheckPayments(
      sync = { stillChecking },
      readiness = { readiness(merchantReady = false) },
      onChecking = {}, onStatus = { last = it }, onReadiness = {},
      sleep = { waits += it },
    )
    assertEquals(PaymentsRecheckEnd.WAITED_OUT, end)
    assertEquals(paymentsRecheckWaits(), waits)

    val row = PaymentsSetupLine.of(false, last, checking = false, waitedOut = true)
    assertEquals("Pending", row.chip)
    assertEquals(StatusTone.INFO, row.tone)
    assertEquals("Stripe is still checking your details. Check again in a few minutes.", row.detail)
    assertTrue(row.offersCheckAgain)
    assertFalse(row.offersSetUp)
    // Check again asks at once, and says so.
    val asking = PaymentsSetupLine.of(false, last, checking = true, waitedOut = true)
    assertEquals("Checking…", asking.chip)
    assertFalse(asking.offersCheckAgain)
  }

  @Test
  fun leavingTheScreenEndsTheRun() = runTest {
    var syncs = 0
    val checking = mutableListOf<Boolean>()
    var waited = 0
    assertFailsWith<kotlinx.coroutines.CancellationException> {
      recheckPayments(
        sync = { syncs++; stillChecking },
        readiness = { readiness(merchantReady = false) },
        onChecking = { checking += it }, onStatus = {}, onReadiness = {},
        sleep = { if (++waited > 6) throw kotlinx.coroutines.CancellationException("the screen closed") },
      )
    }
    assertEquals(7, syncs)
    assertEquals(false, checking.last())
  }

  @Test
  fun aDroppedCheckKeepsWaitingOnWhatStripeSaidLast() = runTest {
    var syncs = 0
    val end = recheckPayments(
      sync = {
        syncs++
        when (syncs) {
          1 -> stillChecking
          2 -> throw ConsoleApiError("offline", 0, null)
          else -> PaymentsSetupStatus(chargesEnabled = true)
        }
      },
      readiness = { readiness(merchantReady = syncs >= 3) },
      onChecking = {}, onStatus = {}, onReadiness = {},
      sleep = {},
    )
    assertEquals(PaymentsRecheckEnd.READY, end)
    assertEquals(3, syncs)
  }

  @Test
  fun openingCardReadersAsksStripeOnlyForAStoreNotReadyThatHasAnAccount() = runTest {
    val seen = mutableListOf<JsonObject>()
    val read = CommerceTerminalConnection(
      api(seen, HttpStatusCode.OK, """{"available":true,"testMode":true,"merchantReady":false,"merchantAccount":true,"locationReady":true}"""),
    ).readiness("h1")
    assertTrue(read.merchantAccount)
    assertTrue(read.asksStripeOnOpen)
    assertFalse(TerminalReadiness(true, true, merchantReady = true, locationReady = true, merchantAccount = true).asksStripeOnOpen)
    assertFalse(TerminalReadiness(true, true, merchantReady = false, locationReady = true, merchantAccount = false).asksStripeOnOpen)
  }
}
