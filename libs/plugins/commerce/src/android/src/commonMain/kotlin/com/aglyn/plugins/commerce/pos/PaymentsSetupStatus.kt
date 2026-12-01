package com.aglyn.plugins.commerce.pos

import com.aglyn.core.ApiMethod
import com.aglyn.core.ConsoleApiClient
import com.aglyn.ui.StatusTone
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlin.time.Duration
import kotlin.time.Duration.Companion.minutes
import kotlin.time.Duration.Companion.seconds

// Coming back from Stripe's payments setup (AGL-4061). Twin of the Apple app's POS/PaymentsSetupStatus.swift: the same
// states, sentences and waits.

/**
 * What Stripe says about the store's account now, from the connect route's status check (`sync`): it re-reads the account
 * from Stripe and records it, so readiness never waits on Stripe's webhook. Creates nothing, mints no link.
 */
data class PaymentsSetupStatus(
  val chargesEnabled: Boolean = false,
  /** Stripe needs more from the owner (`currently_due` or `past_due`), which only its own form can take. */
  val needsDetails: Boolean = false,
  /** The owner has been through Stripe's form at least once. */
  val detailsSubmitted: Boolean = false,
  /** Stripe is still checking what the owner sent (`pending_verification`). */
  val verifying: Boolean = false,
) {
  /** Stripe is still deciding on details already sent: worth asking again in a moment. */
  val stripeChecking: Boolean get() = !chargesEnabled && !needsDetails && (verifying || detailsSubmitted)

  companion object {
    fun of(body: JsonElement?): PaymentsSetupStatus {
      val record = body.obj()
      return PaymentsSetupStatus(
        chargesEnabled = record["chargesEnabled"].bool(),
        needsDetails = record["needsDetails"].bool(),
        detailsSubmitted = record["detailsSubmitted"].bool(),
        verifying = record["verifying"].bool(),
      )
    }
  }
}

/** How many fresh links one press follows after `refresh`, so a link that keeps failing never loops. */
const val PAYMENTS_SETUP_REFRESH_LIMIT = 2

/**
 * How long to wait before each of the first re-checks while Stripe checks the owner's details: about a minute and a half
 * in all, which is usually enough.
 */
val PAYMENTS_RECHECK_DELAYS: List<Duration> = listOf(3.seconds, 6.seconds, 12.seconds, 24.seconds, 48.seconds)

/** After those, how often to ask again while Stripe is still checking (it can take a few minutes more). */
val PAYMENTS_RECHECK_EVERY: Duration = 30.seconds

/**
 * How long one run of re-checks keeps asking in all; after it the row says Stripe is still checking and offers Check
 * again, rather than claiming to check.
 */
val PAYMENTS_RECHECK_CEILING: Duration = 15.minutes

/** Every wait of one run of re-checks: the fast start, then every [every], while the waits stay within [ceiling]. */
fun paymentsRecheckWaits(
  fast: List<Duration> = PAYMENTS_RECHECK_DELAYS,
  every: Duration = PAYMENTS_RECHECK_EVERY,
  ceiling: Duration = PAYMENTS_RECHECK_CEILING,
): List<Duration> = buildList {
  var total = Duration.ZERO
  for (wait in fast) {
    if (total + wait > ceiling) return@buildList
    add(wait)
    total += wait
  }
  if (every <= Duration.ZERO) return@buildList
  while (total + every <= ceiling) {
    add(every)
    total += every
  }
}

/** How a run of re-checks ended (leaving the screen or the app cancels it instead). */
enum class PaymentsRecheckEnd {
  /** The store can take cards. */
  READY,

  /**
   * Stripe answered something other than "still checking" (it needs details, or there is nothing to check), or the person
   * may not ask (only the owner may).
   */
  ANSWERED,

  /** Stripe was still checking when the waits ran out: the row says so and offers Check again. */
  WAITED_OUT,
}

/** Payments setup for one site: the Stripe page that finishes it, and Stripe's answer now. Only the store's owner may; the route says so to anyone else. */
class PaymentsSetupApi(private val api: ConsoleApiClient, private val hostId: String) {
  /**
   * The Stripe page that finishes payments setup, or null when payments are already set up. [returnTo] (the connect
   * route's `returnTo`, [com.aglyn.core.HostedPageReturn.returnToHere]) has Stripe hand back to this app, which closes the
   * secure browser tab; without it Stripe returns to the console's Payments page.
   */
  suspend fun setupPage(returnTo: String? = null): String? {
    val body = buildJsonObject {
      put("hostId", hostId)
      if (returnTo != null) put("returnTo", returnTo)
    }
    val url = api.request(COMMERCE_CONNECT_ROUTE, ApiMethod.POST, body).obj()["url"].str()
    return url?.takeIf { it.startsWith("https://") }
  }

  /** Asks Stripe for the account now and records it (the route's `sync`). Only the owner may; anyone else is refused. */
  suspend fun sync(): PaymentsSetupStatus =
    PaymentsSetupStatus.of(api.request(COMMERCE_CONNECT_ROUTE, ApiMethod.POST, buildJsonObject { put("hostId", hostId); put("sync", true) }))
}

/**
 * The "Payments set up" row's chip and sentence, whether it offers Set up payments, and whether it offers Check again
 * (Stripe was still checking when the re-checks ran out).
 */
data class PaymentsSetupLine(
  val chip: String,
  val tone: StatusTone,
  val detail: String?,
  val offersSetUp: Boolean,
  val offersCheckAgain: Boolean = false,
) {
  companion object {
    /**
     * From the store's readiness (the one source of truth: the readers route's `merchantReady`), what Stripe last said,
     * whether it is being asked again right now, and whether the re-checks ran out while Stripe was still checking.
     */
    fun of(merchantReady: Boolean, status: PaymentsSetupStatus?, checking: Boolean, waitedOut: Boolean = false): PaymentsSetupLine = when {
      merchantReady -> PaymentsSetupLine("Ready", StatusTone.SUCCESS, null, offersSetUp = false)
      status?.needsDetails == true ->
        PaymentsSetupLine("Needed", StatusTone.WARNING, "Stripe needs a few more details. Continue with Set up payments.", offersSetUp = true)
      status?.stripeChecking == true && waitedOut && !checking ->
        PaymentsSetupLine(
          "Pending",
          StatusTone.INFO,
          "Stripe is still checking your details. Check again in a few minutes.",
          offersSetUp = false,
          offersCheckAgain = true,
        )
      status?.stripeChecking == true ->
        PaymentsSetupLine("Checking…", StatusTone.INFO, "Stripe is checking your details. This usually takes a minute.", offersSetUp = false)
      checking -> PaymentsSetupLine("Checking…", StatusTone.INFO, null, offersSetUp = false)
      else -> PaymentsSetupLine("Needed", StatusTone.WARNING, "Finish payments setup to take cards.", offersSetUp = true)
    }
  }
}

/**
 * Asks Stripe for the store's account now (so readiness never waits on Stripe's webhook), then reads readiness again.
 * While Stripe is still checking details already sent, asks again after each of [waits]. [sync] is the owner's check;
 * anyone else is refused, and readiness is still read. A check that does not get through keeps what Stripe said last,
 * so one dropped request never ends the wait. Stops once the store is ready; cancelling the caller (the screen or the
 * app going away) ends it too. Twin of the Apple app's `recheckPayments`.
 */
suspend fun recheckPayments(
  sync: suspend () -> PaymentsSetupStatus,
  readiness: suspend () -> TerminalReadiness,
  onChecking: (Boolean) -> Unit,
  onStatus: (PaymentsSetupStatus) -> Unit,
  onReadiness: (TerminalReadiness) -> Unit,
  waits: List<Duration> = paymentsRecheckWaits(),
  sleep: suspend (Duration) -> Unit = { delay(it) },
): PaymentsRecheckEnd {
  var known: PaymentsSetupStatus? = null
  for (wait in listOf(Duration.ZERO) + waits) {
    if (wait > Duration.ZERO) sleep(wait)
    onChecking(true)
    var ready: TerminalReadiness? = null
    try {
      quietly { sync() }?.let { status ->
        known = status
        onStatus(status)
      }
      ready = quietly { readiness() }?.also(onReadiness)
    } finally {
      onChecking(false)
    }
    if (ready?.merchantReady == true) return PaymentsRecheckEnd.READY
    if (known?.stripeChecking != true) return PaymentsRecheckEnd.ANSWERED
  }
  return PaymentsRecheckEnd.WAITED_OUT
}

private suspend fun <T> quietly(block: suspend () -> T): T? = try {
  block()
} catch (error: CancellationException) {
  throw error
} catch (_: Throwable) {
  null
}
