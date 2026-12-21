package com.aglyn.plugins.commerce.pos

import com.aglyn.core.FirestoreDoc
import com.aglyn.core.FirestorePage
import com.aglyn.core.FirestoreQuery
import com.aglyn.core.FirestoreReader
import com.aglyn.core.InMemoryKeyValueStore
import com.aglyn.core.Live
import com.aglyn.hardware.CardReaderSession
import com.aglyn.hardware.CardReaderSessionSource
import com.aglyn.hardware.NoPeripherals
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.emptyFlow
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

private object EmptyReader : FirestoreReader {
  override suspend fun get(path: String): FirestoreDoc? = null
  override suspend fun page(query: FirestoreQuery) = FirestorePage(emptyList(), null)
  override fun observeDoc(path: String): Flow<Live<FirestoreDoc?>> = emptyFlow()
  override fun observe(query: FirestoreQuery): Flow<Live<List<FirestoreDoc>>> = emptyFlow()
}

@OptIn(ExperimentalCoroutinesApi::class)
class RegisterModelTest {
  private fun model(api: ScriptedSaleApi, scope: CoroutineScope) = RegisterModel(
    hostId = "h1",
    firestore = EmptyReader,
    api = api,
    terminal = CardReaderSessionSource { error("no card reader in this test") },
    deviceStore = InMemoryKeyValueStore(),
    peripherals = NoPeripherals,
    scope = scope,
    reconnectMs = 1_000,
  )

  @Test
  fun aRegisterWhoseFirstReadWasLostAsksAgainAndComesBackOnline() = runTest {
    val api = ScriptedSaleApi()
    api.answer("context", lost())
    val register = model(api, backgroundScope)
    register.start()
    testScheduler.runCurrent()
    assertFalse(register.online, "the lost first read marks the register offline")
    assertEquals(1, api.contextCalls)

    testScheduler.advanceTimeBy(1_100)
    testScheduler.runCurrent()
    assertTrue(register.online, "the next beat reaches the console and the banner clears")
    assertEquals(2, api.contextCalls)
    assertTrue(register.context != null)

    // An online register does not keep asking.
    testScheduler.advanceTimeBy(5_000)
    testScheduler.runCurrent()
    assertEquals(2, api.contextCalls)
  }

  @Test
  fun retryAsksAtOnceWithoutWaitingForTheBeat() = runTest {
    val api = ScriptedSaleApi()
    api.answer("context", lost())
    val register = model(api, backgroundScope)
    register.start()
    testScheduler.runCurrent()
    assertFalse(register.online)

    register.reconnect()
    testScheduler.runCurrent()
    assertTrue(register.online)
    assertEquals(2, api.contextCalls)
  }

  @Test
  fun aRefusalIsNotAnOutage() = runTest {
    val api = ScriptedSaleApi()
    api.answer("context", refused("Forbidden", 403))
    val register = model(api, backgroundScope)
    register.start()
    testScheduler.runCurrent()
    assertTrue(register.online, "the console answered, so the register is not offline")
  }

  /** A sale the route refuses to open says why, in its own words, and stays until it is closed (AGL-4061). */
  @Test
  fun aRefusedSaleSaysTheRoutesWordsAndStaysUntilClosed() = runTest {
    val words = "This store has not set up sales tax yet, so we can’t take the order. The store owner can fix this in Products → Taxes."
    val api = ScriptedSaleApi().apply { openFailure = refused(words, 409) }
    val register = model(api, backgroundScope).also { it.selectRegister(PosRegister("r1", "Front", null)) }
    val item = PosItem("p1", "Trail pass", null, listOf(PosVariant("default", null, 500, null, null, 5)), emptyList(), emptyList(), false, 500, 500)
    assertTrue(register.add(item, item.variants.first()))
    register.charge()
    testScheduler.runCurrent()
    assertEquals(Notice(NoticeTone.ERROR, words, staysUntilDismissed = true), register.toast)
    assertEquals(null, register.checkout)
    assertFalse(Notice(NoticeTone.WARNING, "Low stock: Mug").staysUntilDismissed, "a passing note still goes by itself")
  }
}
