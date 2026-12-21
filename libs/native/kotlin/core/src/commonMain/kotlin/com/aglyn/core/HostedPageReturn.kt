package com.aglyn.core

import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.selects.select
import kotlinx.coroutines.withTimeoutOrNull
import kotlin.time.Duration
import kotlin.time.Duration.Companion.milliseconds
import kotlin.time.Duration.Companion.seconds

/**
 * A page someone else hosts handing back to the app (AGL-4061): Stripe's payments set-up, opened in a Custom Tab, returns
 * through the console's `/api/commerce/connect-return`, which sends the tab on to `<app scheme>://payments/setup?connect=done`
 * (or `=refresh`, when the link had expired). A Custom Tab hands an address over only to an app that claims it, and both
 * apps may be on one device, so each asks the route for its own scheme ([returnTo]): `aglyn://` for Aglyn, `aglyn-pos://`
 * for Aglyn POS. The activity gives every link it is opened with to [deliver] first; whoever opened the page waits in
 * [await]. Twin of the Apple kit's `openHostedPage`, whose secure browser answers the return itself.
 */
object HostedPageReturn {
  /** Where the console's return route sends this app's secure browser. */
  fun address(app: AglynAppId): String = "${app.wire}://payments/setup"

  /** The connect route's `returnTo` that names this app's [address]: a closed list on the server. */
  fun returnTo(app: AglynAppId): String = if (app == AglynAppId.POS) "pos-app" else "app"

  /**
   * The app this process is, where it can be handed back to (Android, set as the shell starts); null where nothing claims
   * the return address (the desktop), whose pages then return to the console's own page, as on the web.
   */
  var app: AglynAppId? = null

  /** The `returnTo` this app sends, or null where it cannot be handed back to ([app]). */
  val returnToHere: String? get() = app?.let(::returnTo)

  /** Takes [link] when it is a return to the app this process is ([app]). */
  fun deliver(link: String?): Boolean = app?.let { deliver(link, it) } ?: false

  /** Whether [link] is a hosted page handing back to this app. */
  fun isReturn(link: String?, app: AglynAppId): Boolean = link?.substringBefore('#')?.substringBefore('?') == address(app)

  /** The page asked for a fresh link (`connect=refresh`): the one it was opened with had expired or been used. */
  fun asksRefresh(link: String?): Boolean =
    link?.substringBefore('#')?.substringAfter('?', "")?.split('&')?.any { it.substringAfter('=', "") == "refresh" } == true

  private val latest = MutableStateFlow<String?>(null)

  /** The last return delivered and not yet taken by [await]. */
  val returned: StateFlow<String?> = latest.asStateFlow()

  /** Takes [link] when it is a return to this app (true: there is nothing else to open for it). */
  fun deliver(link: String?, app: AglynAppId): Boolean {
    if (!isReturn(link, app)) return false
    latest.value = link
    return true
  }

  /** Forgets a return nobody waited for, before a page is opened. */
  fun expect() {
    latest.value = null
  }

  /**
   * Waits until the page hands back ([deliver]) or the person comes back without it: [focused] (the app window's focus)
   * goes, then comes back, and a return that rides in with it gets [settle] to land. A tab that never takes the focus
   * within [leaveWithin] did not open. Answers the return, or null.
   */
  suspend fun await(
    focused: Flow<Boolean>,
    settle: Duration = 500.milliseconds,
    leaveWithin: Duration = 5.seconds,
  ): String? = coroutineScope {
    val handedBack = async { latest.filterNotNull().first() }
    val cameBack = async {
      if (withTimeoutOrNull(leaveWithin) { focused.first { !it } } != null) {
        focused.first { it }
        delay(settle)
      }
    }
    val answer = select {
      handedBack.onAwait { it }
      cameBack.onAwait { latest.value }
    }
    handedBack.cancel()
    cameBack.cancel()
    latest.value = null
    answer
  }
}
