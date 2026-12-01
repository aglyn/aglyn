package com.aglyn.core

import kotlinx.coroutines.async
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** Stripe's set-up handing back to the app that opened it (AGL-4061), on Android. */
class HostedPageReturnTest {
  @Test
  fun eachAppHasItsOwnAddressAndAsksForIt() {
    assertEquals("aglyn://payments/setup", HostedPageReturn.address(AglynAppId.AGLYN))
    assertEquals("aglyn-pos://payments/setup", HostedPageReturn.address(AglynAppId.POS))
    assertEquals("app", HostedPageReturn.returnTo(AglynAppId.AGLYN))
    assertEquals("pos-app", HostedPageReturn.returnTo(AglynAppId.POS))
  }

  @Test
  fun onlyAnAppThatCanBeHandedBackAsksForIt() {
    val before = HostedPageReturn.app
    try {
      HostedPageReturn.app = null
      assertNull(HostedPageReturn.returnToHere)
      assertFalse(HostedPageReturn.deliver("aglyn://payments/setup?connect=done"))
      HostedPageReturn.app = AglynAppId.POS
      assertEquals("pos-app", HostedPageReturn.returnToHere)
      assertTrue(HostedPageReturn.deliver("aglyn-pos://payments/setup?connect=done"))
      HostedPageReturn.expect()
    } finally {
      HostedPageReturn.app = before
    }
  }

  @Test
  fun takesOnlyItsOwnReturn() {
    assertTrue(HostedPageReturn.isReturn("aglyn-pos://payments/setup?connect=done", AglynAppId.POS))
    assertTrue(HostedPageReturn.isReturn("aglyn://payments/setup?connect=refresh", AglynAppId.AGLYN))
    assertFalse(HostedPageReturn.isReturn("aglyn://payments/setup?connect=done", AglynAppId.POS))
    assertFalse(HostedPageReturn.isReturn("aglyn-pos://auth/handoff?code=x", AglynAppId.POS))
    assertFalse(HostedPageReturn.isReturn("aglyn://payments/setupx", AglynAppId.AGLYN))
    assertFalse(HostedPageReturn.isReturn("https://console.aglyn.com/payments/setup", AglynAppId.AGLYN))
    assertFalse(HostedPageReturn.isReturn(null, AglynAppId.AGLYN))
    // The sign-in hand-off is not taken: its own handler still sees it.
    assertFalse(HostedPageReturn.deliver("aglyn-pos://auth/handoff?code=x&state=y", AglynAppId.POS))
    assertNull(HostedPageReturn.returned.value)
  }

  @Test
  fun readsRefresh() {
    assertTrue(HostedPageReturn.asksRefresh("aglyn://payments/setup?connect=refresh"))
    assertFalse(HostedPageReturn.asksRefresh("aglyn://payments/setup?connect=done"))
    assertFalse(HostedPageReturn.asksRefresh("aglyn://payments/setup"))
    assertFalse(HostedPageReturn.asksRefresh(null))
  }

  @Test
  fun answersTheReturnThatArrives() = runTest {
    HostedPageReturn.expect()
    val focused = MutableStateFlow(true)
    val waiting = async { HostedPageReturn.await(focused) }
    runCurrent()
    focused.value = false
    runCurrent()
    assertTrue(HostedPageReturn.deliver("aglyn-pos://payments/setup?connect=done", AglynAppId.POS))
    focused.value = true
    assertEquals("aglyn-pos://payments/setup?connect=done", waiting.await())
    assertNull(HostedPageReturn.returned.value)
  }

  @Test
  fun answersNullWhenThePersonClosesTheTab() = runTest {
    HostedPageReturn.expect()
    val focused = MutableStateFlow(true)
    val waiting = async { HostedPageReturn.await(focused) }
    runCurrent()
    focused.value = false
    runCurrent()
    focused.value = true
    advanceTimeBy(600)
    assertNull(waiting.await())
  }

  @Test
  fun aTabThatNeverOpensEndsTheWait() = runTest {
    HostedPageReturn.expect()
    val waiting = async { HostedPageReturn.await(MutableStateFlow(true)) }
    advanceTimeBy(5_100)
    assertNull(waiting.await())
  }

  @Test
  fun anOldReturnIsForgottenBeforeTheNextPage() {
    HostedPageReturn.deliver("aglyn://payments/setup?connect=done", AglynAppId.AGLYN)
    HostedPageReturn.expect()
    assertNull(HostedPageReturn.returned.value)
  }
}
