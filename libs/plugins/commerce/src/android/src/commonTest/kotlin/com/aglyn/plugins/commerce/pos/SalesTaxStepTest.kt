package com.aglyn.plugins.commerce.pos

import com.aglyn.core.FirestoreDoc
import com.aglyn.core.FirestorePage
import com.aglyn.core.FirestoreQuery
import com.aglyn.core.FirestoreReader
import com.aglyn.core.InMemoryKeyValueStore
import com.aglyn.core.Live
import com.aglyn.hardware.CardReaderSessionSource
import com.aglyn.hardware.NoPeripherals
import com.aglyn.ui.StatusTone
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.emptyFlow
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

private object NoDocs : FirestoreReader {
  override suspend fun get(path: String): FirestoreDoc? = null
  override suspend fun page(query: FirestoreQuery) = FirestorePage(emptyList(), null)
  override fun observeDoc(path: String): Flow<Live<FirestoreDoc?>> = emptyFlow()
  override fun observe(query: FirestoreQuery): Flow<Live<List<FirestoreDoc>>> = emptyFlow()
}

/**
 * A store that has not decided sales tax says so before the first sale (AGL-4061): the Card readers screen's "Sales
 * tax" row and the notice above Charge, from the server's one answer. Twin of the Apple app's `SalesTaxStepTests`.
 */
class SalesTaxStepTest {
  @Test
  fun theReadersStatusCarriesTheTaxAnswerAndCardReadinessIgnoresIt() {
    val undecided = readTerminalReadiness(
      Json.parseToJsonElement(
        """{"available":true,"testMode":false,"merchantReady":true,"locationReady":true,"taxDecided":false,"canDecideTax":true}""",
      ),
    )
    assertEquals(SalesTaxStanding(decided = false, canDecide = true), undecided.tax)
    assertTrue(undecided.ready, "sales tax never changes card readiness")
    val older = readTerminalReadiness(Json.parseToJsonElement("""{"available":true,"merchantReady":true,"locationReady":true}"""))
    assertNull(older.tax.decided, "an older console says nothing, and nothing is drawn")
    assertNull(SalesTaxRow.of(older.tax))
  }

  @Test
  fun theSalesTaxRow() {
    val ready = assertNotNull(SalesTaxRow.of(SalesTaxStanding(decided = true, canDecide = false)))
    assertEquals("Ready", ready.chip)
    assertEquals(StatusTone.SUCCESS, ready.tone)
    assertNull(ready.detail)
    assertEquals(false, ready.decides)

    val owner = assertNotNull(SalesTaxRow.of(SalesTaxStanding(decided = false, canDecide = true)))
    assertEquals("Needed", owner.chip)
    assertEquals(StatusTone.WARNING, owner.tone)
    assertEquals(true, owner.decides)
    assertEquals("Decide how this store handles sales tax before its first sale.", owner.detail)

    val cashier = assertNotNull(SalesTaxRow.of(SalesTaxStanding(decided = false, canDecide = false)))
    assertEquals(false, cashier.decides)
    assertEquals("Ask the store owner to set up sales tax.", cashier.detail)
  }

  @Test
  fun theRegisterNotice() {
    assertNull(RegisterTaxNotice.of(SalesTaxStanding(decided = true, canDecide = true)))
    assertNull(RegisterTaxNotice.of(SalesTaxStanding(decided = null, canDecide = true)))
    assertEquals(
      RegisterTaxNotice(
        "This store has not set up sales tax yet, so the register can’t take a sale. Decide how it handles sales tax first.",
        decides = true,
      ),
      RegisterTaxNotice.of(SalesTaxStanding(decided = false, canDecide = true)),
    )
    assertEquals(
      RegisterTaxNotice(
        "This store has not set up sales tax yet, so the register can’t take a sale. Ask the store owner to set up sales tax.",
        decides = false,
      ),
      RegisterTaxNotice.of(SalesTaxStanding(decided = false, canDecide = false)),
    )
  }

  /**
   * Decided, but the register refuses it in person (AGL-2145): Needed, in the server's refusal words, with the action for
   * someone who may decide; Ready only when the register can sell.
   */
  @Test
  fun aDecisionTheRegisterRefusesIsNotReady() {
    val refusal = "This store uses automatic tax, which the register can’t calculate for an in-person sale."
    val readiness = readTerminalReadiness(
      Json.parseToJsonElement("""{"available":true,"taxDecided":true,"canDecideTax":true,"taxRefusal":"$refusal"}"""),
    )
    assertEquals(SalesTaxStanding(decided = true, canDecide = true, refusal = refusal), readiness.tax)
    assertTrue(readiness.tax.needsDeciding)
    assertEquals(SalesTaxRow(ready = false, detail = refusal, decides = true), SalesTaxRow.of(readiness.tax))
    assertEquals(RegisterTaxNotice(refusal, decides = true), RegisterTaxNotice.of(readiness.tax))
    val cashier = SalesTaxStanding(decided = true, canDecide = false, refusal = refusal)
    assertEquals(RegisterTaxNotice(refusal, decides = false), RegisterTaxNotice.of(cashier))
    assertEquals(false, SalesTaxRow.of(cashier)?.decides)
    // A null refusal is a register that can sell.
    val ready = readTerminalReadiness(Json.parseToJsonElement("""{"taxDecided":true,"taxRefusal":null}"""))
    assertEquals(false, ready.tax.needsDeciding)
    assertEquals("Ready", SalesTaxRow.of(ready.tax)?.chip)
    assertNull(RegisterTaxNotice.of(ready.tax))
  }

  @Test
  fun theRegisterContextCarriesTheTaxAnswer() {
    val context = readPosContext(
      Json.parseToJsonElement("""{"settings":{},"terminal":{"available":true},"taxDecided":false,"canDecideTax":false}"""),
    )
    assertEquals(SalesTaxStanding(decided = false, canDecide = false), context.tax)
    assertNull(readPosContext(Json.parseToJsonElement("""{"settings":{},"terminal":{}}""")).tax.decided)
  }

  @Test
  fun theNoticeStaysUntilTheStoreDecidesThenGoesByItself() = runTest {
    val api = ScriptedSaleApi()
    api.tax = SalesTaxStanding(decided = false, canDecide = true)
    val register = RegisterModel(
      hostId = "h1",
      firestore = NoDocs,
      api = api,
      terminal = CardReaderSessionSource { error("no card reader in this test") },
      deviceStore = InMemoryKeyValueStore(),
      peripherals = NoPeripherals,
      scope = backgroundScope,
    )
    register.loadContext()
    assertEquals(true, register.taxNotice?.decides)
    register.recheckTax()
    assertNotNull(register.taxNotice, "still undecided: the notice stays")
    api.tax = SalesTaxStanding(decided = true, canDecide = true)
    register.recheckTax()
    assertNull(register.taxNotice)
    val asked = api.contextCalls
    register.recheckTax()
    assertEquals(asked, api.contextCalls, "a decided store is not asked again")
  }
}
