package com.aglyn.plugins.commerce.pos

import com.aglyn.core.ApiMethod
import com.aglyn.core.ConsoleApiClient
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.put

/*
 * THE REGISTER'S ROUTES.
 *
 * The app sells through the SAME routes the console register sells through,
 * with the member's ID token, so every gate the console has (a site role
 * that may sell, `managePos`, the `pos` entitlement, the register's plan
 * seat, the discount ceiling) holds on the device unchanged:
 *
 * - `commerce/pos-order` with `payment: 'open'` prices the basket on the
 *   server and opens a PENDING sale with an empty tender ledger;
 * - `commerce/pos-payment` takes each tender against it (`card-present` for
 *   a smart reader, `card-present-sdk` for this device's reader, `cash`,
 *   `gift-card`, `credit` for store credit another plugin keeps, `folio` for
 *   a room charge, `card-link` for the QR payment page), re-reads a card
 *   payment (`status`), stops one (`cancel`), retries a declined reader
 *   payment (`retry`), taps a test card (`simulate`), voids an unpaid sale
 *   (`void`) and sends the receipt (`receipt`).
 *
 * Every money-moving call carries an Idempotency-Key the caller keeps for
 * that one press, so a retry after a lost answer finds the payment the first
 * press started instead of taking the money twice.
 */

const val POS_ORDER_ROUTE = "/api/commerce/pos-order"
const val POS_PAYMENT_ROUTE = "/api/commerce/pos-payment"

enum class ReceiptDefault { ASK, PRINT, NONE }

data class PosRegisterSettings(
  val tippingEnabled: Boolean = false,
  val tipPercentages: List<Double> = emptyList(),
  val receiptDefault: ReceiptDefault = ReceiptDefault.ASK,
  /** Offer the store's marketing opt-in under the email field a customer types on the display. */
  val displayMarketingOptIn: Boolean = true,
)

data class PosSmartReader(
  val id: String,
  val label: String,
  val registerId: String?,
  val status: String,
  val livemode: Boolean,
) {
  val online: Boolean get() = status == "online"
}

/** A kind of store credit another plugin keeps (a rewards balance, a referral credit) that this site takes at the register. */
data class PosCreditProvider(
  val providerId: String,
  val label: String,
  /** Staff can look an account up by the customer's email or code, not only apply a code. */
  val lookup: Boolean,
)

/** A store-credit account a staff lookup found. */
data class PosCreditAccount(val reference: String, val label: String, val last4: String, val availableCents: Long, val detail: String?)

data class PosContext(
  val settings: PosRegisterSettings,
  /** Card readers are offered on this deployment at all. */
  val terminalAvailable: Boolean,
  val testMode: Boolean,
  /** The site's smart (internet) readers, driven through the server. */
  val readers: List<PosSmartReader>,
  val smsReceipts: Boolean,
  /** The site's register rules: shifts, the idle lock, the refund limit. */
  val ops: PosOpsSettings = PosOpsSettings(),
  /** Store credit other plugins keep, taken as a tender. */
  val credits: List<PosCreditProvider> = emptyList(),
  /**
   * The site's Stripe publishable key, which the card form is loaded with. Empty when the deployment has none:
   * the console offers "Type card" only with one.
   */
  val publishableKey: String = "",
  /** Whether the store has decided sales tax, and whether this person may (AGL-4061): the notice above Charge. */
  val tax: SalesTaxStanding = SalesTaxStanding(),
)

data class PosSalePayment(
  val id: String,
  val method: String,
  val amountCents: Long,
  val tipCents: Long,
  val status: String,
  val cardBrand: String?,
  val last4: String?,
  val changeCents: Long,
  val readerId: String?,
  val failureMessage: String?,
  /** The QR payment page of a pending `card_link` payment. */
  val checkoutUrl: String? = null,
  /** What a store-credit payment's provider calls it. */
  val creditLabel: String? = null,
  /** False for a test-mode payment (a smart reader's simulated tap is offered only then). */
  val livemode: Boolean? = null,
)

data class PosSale(
  val orderId: String,
  val status: String,
  val totalCents: Long,
  val paidCents: Long,
  val dueCents: Long,
  /** What a tender may still take: the due amount less payments in flight. */
  val tenderableCents: Long,
  val tipCents: Long,
  val payments: List<PosSalePayment>,
)

data class PosOpenedSale(
  val orderId: String,
  val subtotalCents: Long?,
  val discountCents: Long?,
  val taxCents: Long?,
  val totalCents: Long,
  val dueCents: Long,
  val stockWarnings: List<String>,
)

data class PosPaymentAnswer(
  val sale: PosSale,
  val paymentId: String?,
  val completed: Boolean,
  val clientSecret: String?,
  val paymentIntentId: String?,
  /** The publishable key a typed card's form loads Stripe with (`card-keyed` answers carry it). */
  val publishableKey: String? = null,
) {
  /** The payment this answer started or re-read. */
  val payment: PosSalePayment? get() = sale.payments.firstOrNull { it.id == paymentId }
}

data class GiftCardBalance(val availableCents: Long, val frozen: Boolean, val voided: Boolean, val last4: String)

internal fun JsonElement?.obj(): JsonObject = this as? JsonObject ?: JsonObject(emptyMap())
internal fun JsonElement?.arr(): JsonArray = this as? JsonArray ?: JsonArray(emptyList())
internal fun JsonElement?.str(): String? = (this as? JsonPrimitive)?.takeIf { it.isString }?.contentOrNull
internal fun JsonElement?.num(): Double? = (this as? JsonPrimitive)?.let { if (it.isString) it.contentOrNull?.toDoubleOrNull() else it.doubleOrNull }
internal fun JsonElement?.bool(): Boolean = (this as? JsonPrimitive)?.let { !it.isString && it.contentOrNull == "true" } == true
internal fun JsonElement?.cents(): Long = num()?.takeIf { it.isFinite() }?.let(::jsRound) ?: 0

fun readPosContext(body: JsonElement?): PosContext {
  val record = body.obj()
  val settings = record["settings"].obj()
  val receipt = settings["receiptDefault"].str()
  val terminal = record["terminal"].obj()
  return PosContext(
    settings = PosRegisterSettings(
      tippingEnabled = settings["tippingEnabled"].bool(),
      tipPercentages = settings["tipPercentages"].arr().mapNotNull { it.num() }.filter { it.isFinite() && it > 0 }.take(4),
      receiptDefault = when (receipt) {
        "print" -> ReceiptDefault.PRINT
        "none" -> ReceiptDefault.NONE
        else -> ReceiptDefault.ASK
      },
      displayMarketingOptIn = (settings["displayMarketingOptIn"] as? kotlinx.serialization.json.JsonPrimitive)?.booleanOrNull != false,
    ),
    terminalAvailable = terminal["available"].bool(),
    testMode = terminal["testMode"].bool(),
    readers = record["readers"].arr().mapNotNull { entry ->
      val reader = entry.obj()
      val id = reader["id"].str() ?: return@mapNotNull null
      PosSmartReader(
        id = id,
        label = reader["label"].str() ?: "Card reader",
        registerId = reader["registerId"].str(),
        status = reader["status"].str() ?: "offline",
        livemode = reader["livemode"].bool(),
      )
    },
    smsReceipts = record["smsReceipts"].bool(),
    ops = readPosOpsSettings(record["ops"]),
    credits = record["credits"].arr().mapNotNull { entry ->
      val credit = entry.obj()
      val id = credit["providerId"].str() ?: return@mapNotNull null
      PosCreditProvider(id, credit["label"].str() ?: "Store credit", credit["lookup"].bool())
    },
    publishableKey = record["publishableKey"].str() ?: "",
    tax = readSalesTaxStanding(record),
  )
}

fun readSalePayment(element: JsonElement): PosSalePayment? {
  val payment = element.obj()
  val id = payment["id"].str() ?: return null
  return PosSalePayment(
    id = id,
    method = payment["method"].str() ?: "",
    amountCents = payment["amountCents"].cents(),
    tipCents = payment["tipCents"].cents(),
    status = payment["status"].str() ?: "",
    cardBrand = payment["cardBrand"].str(),
    last4 = payment["last4"].str(),
    changeCents = payment["changeCents"].cents(),
    readerId = payment["readerId"].str(),
    failureMessage = payment["failureMessage"].str(),
    checkoutUrl = payment["checkoutUrl"].str(),
    creditLabel = payment["creditLabel"].str(),
    livemode = if (payment["livemode"] == null) null else payment["livemode"].bool(),
  )
}

fun readPaymentAnswer(body: JsonElement?): PosPaymentAnswer {
  val record = body.obj()
  val sale = record["sale"].obj()
  return PosPaymentAnswer(
    sale = PosSale(
      orderId = sale["orderId"].str() ?: "",
      status = sale["status"].str() ?: "",
      totalCents = sale["totalCents"].cents(),
      paidCents = sale["paidCents"].cents(),
      dueCents = sale["dueCents"].cents(),
      tenderableCents = sale["tenderableCents"].cents(),
      tipCents = sale["tipCents"].cents(),
      payments = sale["payments"].arr().mapNotNull(::readSalePayment),
    ),
    paymentId = record["paymentId"].str(),
    completed = record["completed"].bool(),
    clientSecret = record["clientSecret"].str(),
    paymentIntentId = record["paymentIntentId"].str(),
    publishableKey = record["publishableKey"].str(),
  )
}

fun readOpenedSale(body: JsonElement?): PosOpenedSale {
  val record = body.obj()
  val totals = record["totals"].obj()
  val total = totals["totalCents"].cents()
  return PosOpenedSale(
    orderId = record["orderId"].str() ?: "",
    subtotalCents = totals["subtotalCents"].num()?.let(::jsRound) ?: totals["itemsCents"].num()?.let(::jsRound),
    discountCents = totals["discountCents"].num()?.let(::jsRound),
    taxCents = totals["taxCents"].num()?.let(::jsRound),
    totalCents = total,
    dueCents = record["dueCents"].num()?.let(::jsRound) ?: total,
    stockWarnings = record["stockWarnings"].arr().mapNotNull { entry ->
      val warning = entry.obj()
      val name = warning["name"].str() ?: return@mapNotNull null
      val available = warning["available"].num()?.toLong()
      if (available != null) "$name: $available left" else name
    },
  )
}

/** A sale step: what `pos-payment` is asked to do. A payment-starting step needs its attempt key. */
sealed class SaleStep(val action: String, val startsPayment: Boolean) {
  data class CardPresentSdk(val amountCents: Long, val tipCents: Long) : SaleStep("card-present-sdk", true)
  data class CardPresent(val readerId: String, val amountCents: Long, val tipCents: Long) : SaleStep("card-present", true)
  data class Cash(val tenderedCents: Long, val tipCents: Long, val amountCents: Long?) : SaleStep("cash", true)
  data class GiftCard(val code: String, val amountCents: Long?) : SaleStep("gift-card", true)

  /** Store credit by the customer's code, or by the account a lookup found (provider and reference). */
  data class Credit(val code: String?, val providerId: String?, val reference: String?, val amountCents: Long?) : SaleStep("credit", true)

  /** Charged to a checked-in stay's folio. */
  data class Folio(val reservationId: String, val amountCents: Long?) : SaleStep("folio", true)

  /** The QR payment page: the customer pays on their phone. */
  data class CardLink(val amountCents: Long, val tipCents: Long) : SaleStep("card-link", true)

  /** A card typed into Stripe's own card form (card not present); the server makes the intent and hands back its secret. */
  data class CardKeyed(val amountCents: Long, val tipCents: Long) : SaleStep("card-keyed", true)
  data class Status(val paymentId: String) : SaleStep("status", false)
  data class Cancel(val paymentId: String) : SaleStep("cancel", false)

  /** Tries a declined reader payment again on the same reader. */
  data class Retry(val paymentId: String) : SaleStep("retry", false)

  /** Test mode: taps a test card on the smart reader. */
  data class Simulate(val paymentId: String) : SaleStep("simulate", false)
  data object Sale : SaleStep("sale", false)
  data object Void : SaleStep("void", false)
  data class Receipt(val channel: String, val to: String? = null, val marketingOptIn: Boolean = false) : SaleStep("receipt", false)

  fun body(hostId: String, orderId: String): JsonObject = buildJsonObject {
    put("hostId", hostId)
    put("orderId", orderId)
    put("action", action)
    when (val step = this@SaleStep) {
      is CardPresentSdk -> {
        put("amountCents", step.amountCents)
        put("tipCents", step.tipCents)
      }
      is CardPresent -> {
        put("readerId", step.readerId)
        put("amountCents", step.amountCents)
        put("tipCents", step.tipCents)
      }
      is Cash -> {
        put("tenderedCents", step.tenderedCents)
        put("tipCents", step.tipCents)
        step.amountCents?.takeIf { it > 0 }?.let { put("amountCents", it) }
      }
      is GiftCard -> {
        put("code", step.code)
        step.amountCents?.takeIf { it > 0 }?.let { put("amountCents", it) }
      }
      is Credit -> {
        step.code?.let { put("code", it) }
        step.providerId?.let { put("providerId", it) }
        step.reference?.let { put("reference", it) }
        step.amountCents?.takeIf { it > 0 }?.let { put("amountCents", it) }
      }
      is Folio -> {
        put("reservationId", step.reservationId)
        step.amountCents?.takeIf { it > 0 }?.let { put("amountCents", it) }
      }
      is CardLink -> {
        put("amountCents", step.amountCents)
        put("tipCents", step.tipCents)
      }
      is CardKeyed -> {
        put("amountCents", step.amountCents)
        put("tipCents", step.tipCents)
      }
      is Status -> put("paymentId", step.paymentId)
      is Cancel -> put("paymentId", step.paymentId)
      is Retry -> put("paymentId", step.paymentId)
      is Simulate -> put("paymentId", step.paymentId)
      is Receipt -> {
        put("channel", step.channel)
        step.to?.let { put("to", it) }
        if (step.marketingOptIn) put("marketingOptIn", true)
      }
      Sale, Void -> Unit
    }
  }
}

/** The register's calls for one site; specs answer them from a script. */
interface PosSaleApi {
  val hostId: String

  suspend fun context(): PosContext

  /** Opens the sale: the server prices the basket and holds it pending. */
  suspend fun openSale(registerId: String, locationId: String?, cart: Cart, attemptKey: String): PosOpenedSale

  /** One call to the payment route; a payment-starting step needs its attempt key. */
  suspend fun payment(orderId: String, step: SaleStep, attemptKey: String? = null): PosPaymentAnswer

  /** A gift card's spendable balance, to read to the customer. */
  suspend fun giftCardBalance(code: String): GiftCardBalance

  /** The store-credit accounts one provider finds for a customer's email or code. */
  suspend fun creditLookup(providerId: String, query: String): List<PosCreditAccount>
}

/** The register's calls over the console API, as the signed-in member. */
class ConsolePosSaleApi(
  private val api: ConsoleApiClient,
  override val hostId: String,
  /** The cashier a PIN switched in, if any; the sale and each payment it starts name them. */
  private val cashierAssertion: () -> String? = { null },
) : PosSaleApi {
  override suspend fun context(): PosContext =
    readPosContext(api.request(POS_PAYMENT_ROUTE, ApiMethod.GET, query = mapOf("hostId" to hostId, "action" to "context")))

  override suspend fun openSale(registerId: String, locationId: String?, cart: Cart, attemptKey: String): PosOpenedSale {
    val body = buildJsonObject {
      put("hostId", hostId)
      put("registerId", registerId)
      locationId?.let { put("locationId", it) }
      put("payment", "open")
      put("lines", cart.saleLines())
      if (cart.discountPct > 0) put("discountPct", cart.discountPct)
      if (cart.customerEmail.isNotEmpty()) put("customerEmail", cart.customerEmail)
      cart.customer?.let { put("customer", it.toJson()) }
      cashierAssertion()?.let { put("cashierAssertion", it) }
    }
    return readOpenedSale(api.request(POS_ORDER_ROUTE, ApiMethod.POST, body, idempotencyKey = attemptKey))
  }

  override suspend fun payment(orderId: String, step: SaleStep, attemptKey: String?): PosPaymentAnswer {
    require(!step.startsPayment || !attemptKey.isNullOrEmpty()) { "A payment needs its attempt key." }
    val body = step.body(hostId, orderId)
    val named = if (step.startsPayment) cashierAssertion()?.let { JsonObject(body + ("cashierAssertion" to JsonPrimitive(it))) } ?: body else body
    return readPaymentAnswer(api.request(POS_PAYMENT_ROUTE, ApiMethod.POST, named, idempotencyKey = attemptKey))
  }

  override suspend fun giftCardBalance(code: String): GiftCardBalance {
    val body = api.request(
      POS_PAYMENT_ROUTE,
      ApiMethod.POST,
      buildJsonObject {
        put("hostId", hostId)
        put("action", "gift-card-balance")
        put("code", code.trim().uppercase())
      },
    ).obj()
    return GiftCardBalance(
      availableCents = body["availableCents"].cents(),
      frozen = body["frozen"].bool(),
      voided = body["voided"].bool(),
      last4 = body["last4"].str() ?: "",
    )
  }

  override suspend fun creditLookup(providerId: String, query: String): List<PosCreditAccount> {
    val body = api.request(
      POS_PAYMENT_ROUTE,
      ApiMethod.POST,
      buildJsonObject {
        put("hostId", hostId)
        put("action", "credit-lookup")
        put("providerId", providerId)
        put("query", query)
      },
    ).obj()
    return body["accounts"].arr().mapNotNull { entry ->
      val account = entry.obj()
      val reference = account["reference"].str() ?: return@mapNotNull null
      PosCreditAccount(reference, account["label"].str() ?: "Store credit", account["last4"].str() ?: "", account["availableCents"].cents(), account["detail"].str())
    }
  }
}
