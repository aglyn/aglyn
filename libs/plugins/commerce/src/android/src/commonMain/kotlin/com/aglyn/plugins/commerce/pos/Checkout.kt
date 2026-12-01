package com.aglyn.plugins.commerce.pos

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.update

/*
 * CHECKOUT: the tender state machine.
 *
 * The server has priced the sale; this takes the money. A tip first when the
 * store asks for one, then a tender: a card reader, cash, a gift card, store
 * credit, a room charge or the QR payment page. A
 * tender may cover part of the balance (a split), and the sale stays open
 * until the balance is zero. Then the receipt.
 *
 * Every press goes through here, so the rules hold in one place: one tender
 * at a time, one attempt key per press until its answer arrives, and after a
 * lost answer no tender at all until the sale has been read again.
 */

enum class NoticeTone { ERROR, WARNING, SUCCESS, INFO }

/**
 * A note on the register. [staysUntilDismissed]: a refusal the cashier has to act on (the store cannot take the sale
 * yet, AGL-4061) stays until it is closed, where a passing note goes by itself after a few seconds.
 */
data class Notice(val tone: NoticeTone, val message: String, val staysUntilDismissed: Boolean = false)

sealed interface CheckoutStep {
  data object Tender : CheckoutStep
  data object Cash : CheckoutStep
  data object GiftCard : CheckoutStep

  /** Store credit another plugin keeps (a rewards balance, a referral credit). */
  data class Credit(val providerId: String) : CheckoutStep

  /** Charged to a checked-in stay. */
  data object Room : CheckoutStep

  /** The customer scans a QR code and pays on their phone. */
  data class Qr(val paymentId: String, val url: String, val amountCents: Long) : CheckoutStep

  /** The customer is at a card reader. */
  data class Card(val readerLabel: String, val paymentId: String?) : CheckoutStep

  /** Paid: the receipt is next. */
  data class Receipt(val changeCents: Long) : CheckoutStep
}

data class CheckoutState(
  val opened: PosOpenedSale,
  val sale: PosSale,
  val step: CheckoutStep = CheckoutStep.Tender,
  val tipId: String = "none",
  val tipCents: Long = 0,
  /** Part of the balance, for a split; null pays it all. */
  val partCents: Long? = null,
  val busy: Boolean = false,
  val notice: Notice? = null,
  /** An answer was lost: no tender until the sale is read again. */
  val lost: Boolean = false,
  val giftBalance: String? = null,
  /** What a store-credit lookup found; null before one is asked, empty when nothing matched. */
  val creditAccounts: List<PosCreditAccount>? = null,
  /** The receipt went to the register's printer. */
  val printed: Boolean = false,
  /** The last card that was not approved, for its receipt (Apple 5.10); cleared by the next tender. */
  val declined: DeclinedCard? = null,
) {
  /** What a tender may still take. */
  val dueCents: Long get() = sale.tenderableCents

  /** What the next tender pays: the part, when it is less than the balance, or the balance. */
  val amountCents: Long get() = partCents?.takeIf { it in 1 until dueCents } ?: dueCents

  val isSplit: Boolean get() = amountCents < dueCents

  /**
   * What is left to pay, the chosen tip included: the sale's balance plus the tip the next tender takes. The tip rides
   * beside the sale and is not on it until a payment carries it, so the sale's own due reads short by it; this is the
   * figure the summary's Due shows, and it matches what the tender buttons take when nothing is split.
   */
  val dueWithTipCents: Long get() = sale.dueCents + tipCents

  /** Card payments still at a reader (a sale reopened after a restart can hold one). */
  val inFlight: List<PosSalePayment> get() = sale.payments.filter { it.status == "pending" }

  /**
   * A card was just declined, or its payment timed out, and the cashier has not moved on: the checkout shows it as not
   * paid, with its receipt (Figma iPhone POS 177:5163, as on Apple).
   */
  val showsDeclined: Boolean get() = declined != null && step == CheckoutStep.Tender

  /** Tenders are open: nothing in flight, nothing unknown, something to pay. */
  val canTender: Boolean get() = !busy && !lost && dueCents > 0 && step !is CheckoutStep.Receipt
}

fun saleFromOpened(opened: PosOpenedSale) = PosSale(
  orderId = opened.orderId,
  status = "pending",
  totalCents = opened.totalCents,
  paidCents = 0,
  dueCents = opened.dueCents,
  tenderableCents = opened.dueCents,
  tipCents = 0,
  payments = emptyList(),
)

class Checkout(
  private val api: PosSaleApi,
  opened: PosOpenedSale,
  val settings: PosRegisterSettings,
  private val keys: AttemptKeys = AttemptKeys(),
  private val sleep: suspend (Long) -> Unit = { delay(it) },
  /** A money string for the notices, in the store's currency. */
  private val formatMoney: (Long) -> String = { money(it, "usd") },
  /** When a card was declined, for its receipt. */
  private val now: () -> Long = { nowMs() },
) {
  private val mutable = MutableStateFlow(CheckoutState(opened, saleFromOpened(opened)))
  val state: StateFlow<CheckoutState> = mutable

  private val deps get() = TenderDeps(api, mutable.value.opened.orderId, sleep)

  /** Tells the cashier about a card not approved while the app was not on screen (Apple 5.12): the amount, as money. */
  var onCardNotApproved: ((amount: String) -> Unit)? = null

  /** The tip presets on what the next tender pays; none when the store does not ask. */
  fun tips(): List<TipChoice> =
    if (settings.tippingEnabled) tipChoices(mutable.value.amountCents, settings.tipPercentages) else emptyList()

  fun chooseTip(choice: TipChoice) = mutable.update { it.copy(tipId = choice.id, tipCents = choice.cents) }

  fun customTip(cents: Long?) = mutable.update { it.copy(tipId = "custom", tipCents = maxOf(0, cents ?: 0)) }

  fun setPart(cents: Long?) = mutable.update { state ->
    // A new amount re-prices the percent tips on it.
    val part = cents?.takeIf { it > 0 }
    val next = state.copy(partCents = part)
    val tip = tipChoices(next.amountCents, settings.tipPercentages).firstOrNull { it.id == state.tipId }
    if (tip != null) next.copy(tipCents = tip.cents) else next
  }

  fun goTo(step: CheckoutStep) = mutable.update { if (it.canTender || step == CheckoutStep.Tender) it.copy(step = step, notice = null) else it }

  fun dismissNotice() = mutable.update { it.copy(notice = null) }

  private inline fun startTender(block: (CheckoutState) -> Unit) {
    val state = mutable.value
    if (!state.canTender) return
    mutable.value = state.copy(busy = true, notice = null, declined = null)
    block(state)
  }

  /** A card on [reader]: the customer pays the amount plus the tip. */
  suspend fun payCard(reader: CardReaderService) {
    startTender { state ->
    mutable.update { it.copy(step = CheckoutStep.Card(reader.label, null)) }
    val key = keys.keyFor("card:${reader.id}:${state.amountCents}:${state.tipCents}")
    val outcome = try {
      reader.charge(deps, state.amountCents, state.tipCents, key) { paymentId ->
        mutable.update { it.copy(step = CheckoutStep.Card(reader.label, paymentId)) }
      }
    } catch (error: CancellationException) {
      mutable.update { it.copy(busy = false) }
      throw error
    }
    // Only a card the reader was waiting for can be declined, or time out. A refusal before that (no card entry key, an
    // amount that does not match the register) is not a declined card: it keeps its own notice. A typed card is told in
    // its own card form, and the Apple register's card fields never end on this step either.
    val waited = reader.kind != CardReaderKind.KEYED && (mutable.value.step as? CheckoutStep.Card)?.paymentId != null
    val charged = state.amountCents + state.tipCents
    val declined = if (!waited) null else when (outcome) {
      is TenderOutcome.Failed ->
        DeclinedCard(charged, reader.label, outcome.message, now(), declinedCardLabel(outcome.answer?.payment))
      // Told as a timeout, not a decline (Apple 5.9), on the same not-paid step.
      is TenderOutcome.TimedOut ->
        DeclinedCard(charged, reader.label, "The payment timed out.", now(), declinedCardLabel(outcome.answer?.payment), timedOut = true)
      else -> null
    }
    if (declined != null) onCardNotApproved?.invoke(formatMoney(charged))
    finish(outcome)
    // The declined card's own notice says what happened and what to do next; the processor's words stay on its receipt.
    if (declined != null) mutable.update { it.copy(declined = declined, notice = null) }
    }
  }

  /** Leaves the declined card's receipt for the tenders, to take the payment another way. */
  fun takePaymentAnotherWay() = mutable.update { it.copy(declined = null, notice = null) }

  /** Stops the card payment the customer is at; nobody is charged. */
  suspend fun cancelCard(reader: CardReaderService) {
    val step = mutable.value.step as? CheckoutStep.Card ?: return
    reader.cancel(deps, step.paymentId)
  }

  /** Cash: [tenderedCents] handed over; the server works out the change. */
  suspend fun payCash(tenderedCents: Long) {
    startTender { state ->
    if (tenderedCents < state.amountCents + state.tipCents) {
      mutable.update { it.copy(busy = false, notice = Notice(NoticeTone.ERROR, "The cash handed over is less than ${formatMoney(state.amountCents + state.tipCents)}.")) }
      return
    }
    val key = keys.keyFor("cash:$tenderedCents:${state.amountCents}:${state.tipCents}")
    val part = if (state.isSplit) state.amountCents else null
    finish(payCash(deps, tenderedCents, part, state.tipCents, key), maxOf(0, tenderedCents - state.amountCents - state.tipCents))
    }
  }

  /** A gift card by its code: it pays what it can, up to the amount. */
  suspend fun payGiftCard(code: String) {
    startTender { state ->
    val cleaned = code.trim().uppercase()
    if (cleaned.isEmpty()) {
      mutable.update { it.copy(busy = false, notice = Notice(NoticeTone.ERROR, "Enter the gift card code.")) }
      return
    }
    val key = keys.keyFor("gift:$cleaned:${state.amountCents}")
    finish(payGiftCard(deps, cleaned, if (state.isSplit) state.amountCents else null, key))
    }
  }

  /** Store credit by the code the customer reads out. */
  suspend fun payCredit(code: String) {
    startTender { state ->
      val cleaned = code.trim()
      if (cleaned.isEmpty()) {
        mutable.update { it.copy(busy = false, notice = Notice(NoticeTone.ERROR, "Enter the code.")) }
        return
      }
      val key = keys.keyFor("credit:code:$cleaned:${state.amountCents}")
      finish(payCredit(deps, cleaned, null, null, if (state.isSplit) state.amountCents else null, key))
    }
  }

  /** Store credit from the account a lookup found. */
  suspend fun payCredit(providerId: String, account: PosCreditAccount) {
    startTender { state ->
      val key = keys.keyFor("credit:$providerId:${account.reference}:${state.amountCents}")
      finish(payCredit(deps, null, providerId, account.reference, if (state.isSplit) state.amountCents else null, key))
    }
  }

  /** Finds the accounts a customer's email or code opens at one provider. */
  suspend fun lookUpCredit(providerId: String, query: String) {
    val text = query.trim()
    if (text.isEmpty() || mutable.value.busy) return
    mutable.update { it.copy(busy = true, notice = null, creditAccounts = null) }
    try {
      val found = api.creditLookup(providerId, text)
      mutable.update { it.copy(busy = false, creditAccounts = found) }
    } catch (error: Throwable) {
      if (error is CancellationException) throw error
      mutable.update { it.copy(busy = false, creditAccounts = null, notice = Notice(NoticeTone.WARNING, error.message ?: "That could not be looked up.")) }
    }
  }

  fun clearCreditLookup() = mutable.update { it.copy(creditAccounts = null) }

  /** Puts the amount on a checked-in stay's folio. */
  suspend fun payFolio(reservationId: String) {
    startTender { state ->
      val key = keys.keyFor("folio:$reservationId:${state.amountCents}")
      finish(payFolio(deps, reservationId, if (state.isSplit) state.amountCents else null, key))
    }
  }

  /** The QR payment page: the customer pays on their phone; the register shows the code until the payment settles. */
  suspend fun payLink() {
    startTender { state ->
      val key = keys.keyFor("link:${state.amountCents}:${state.tipCents}")
      val started = try {
        api.payment(state.opened.orderId, SaleStep.CardLink(state.amountCents, state.tipCents), key)
      } catch (error: Throwable) {
        finish(failedOrUnknown(error, "The QR payment page could not be made."))
        return
      }
      mutable.update { it.copy(sale = started.sale) }
      outcomeOfPayment(started)?.let { already ->
        if (already !is TenderOutcome.Canceled) {
          finish(already)
          return
        }
      }
      val payment = started.payment
      val url = payment?.checkoutUrl
      if (payment == null || url.isNullOrEmpty()) {
        finish(TenderOutcome.Failed(payment?.failureMessage ?: "The QR payment page could not be made.", started))
        return
      }
      keys.answered()
      mutable.update { it.copy(busy = false, step = CheckoutStep.Qr(payment.id, url, payment.amountCents + payment.tipCents)) }
    }
  }

  /** One look at the QR payment: it settles the sale, or fails, or is still waiting for the customer. */
  suspend fun pollLink() {
    val step = mutable.value.step as? CheckoutStep.Qr ?: return
    val answer = try {
      api.payment(mutable.value.opened.orderId, SaleStep.Status(step.paymentId))
    } catch (error: Throwable) {
      if (error is CancellationException) throw error
      return
    }
    if (mutable.value.step !is CheckoutStep.Qr) return
    mutable.update { it.copy(sale = answer.sale) }
    outcomeOfPayment(answer)?.let { apply(it) }
  }

  /** Closes the QR page without a payment: the amount is released for another tender. */
  suspend fun cancelLink() {
    val step = mutable.value.step as? CheckoutStep.Qr ?: return
    mutable.update { it.copy(busy = true) }
    val answer = cancelCardPayment(TenderDeps(api, mutable.value.opened.orderId, sleep), step.paymentId)
    mutable.update { it.copy(busy = false, sale = answer?.sale ?: it.sale, step = CheckoutStep.Tender, notice = null) }
  }

  /** Reopens the QR page of a payment still waiting for the customer. */
  fun showLink(payment: PosSalePayment) {
    val url = payment.checkoutUrl
    if (payment.method != "card_link" || payment.status != "pending" || url == null) return
    mutable.update { it.copy(step = CheckoutStep.Qr(payment.id, url, payment.amountCents + payment.tipCents)) }
  }

  /** Test mode: taps a test card on a smart reader's waiting payment. */
  suspend fun simulateTap(paymentId: String) {
    if (mutable.value.busy) return
    mutable.update { it.copy(busy = true) }
    try {
      val answer = api.payment(mutable.value.opened.orderId, SaleStep.Simulate(paymentId))
      mutable.update { it.copy(sale = answer.sale) }
    } catch (error: Throwable) {
      if (error is CancellationException) throw error
    }
    mutable.update { it.copy(busy = false) }
    recheck(quiet = true)
  }

  /**
   * TEST MODE: taps Stripe's simulated smart reader with a test card while the
   * customer step is open; the step's own poll then sees the payment settle.
   * The server refuses it on a live key.
   */
  suspend fun simulateTapOnReader(paymentId: String) {
    try {
      api.payment(mutable.value.opened.orderId, SaleStep.Simulate(paymentId))
    } catch (error: Throwable) {
      if (error is CancellationException) throw error
    }
  }

  /** Tries a declined reader payment again on the same reader. */
  suspend fun retryReaderPayment(paymentId: String) {
    if (!mutable.value.canTender) return
    mutable.update { it.copy(busy = true, notice = null) }
    try {
      val answer = api.payment(mutable.value.opened.orderId, SaleStep.Retry(paymentId))
      mutable.update { it.copy(busy = false, sale = answer.sale) }
      outcomeOfPayment(answer)?.let { apply(it) }
    } catch (error: Throwable) {
      if (error is CancellationException) throw error
      mutable.update { it.copy(busy = false, notice = Notice(NoticeTone.ERROR, error.message ?: "The payment could not be retried.")) }
    }
  }

  /** Reads a gift card's balance to the customer before it is applied. */
  suspend fun checkGiftCard(code: String) {
    if (code.isBlank() || mutable.value.busy) return
    mutable.update { it.copy(busy = true, notice = null, giftBalance = null) }
    val words = try {
      val balance = api.giftCardBalance(code)
      when {
        balance.voided -> "This card was voided."
        balance.frozen -> "This card is on hold."
        else -> "Available: ${formatMoney(balance.availableCents)}"
      }
    } catch (error: Throwable) {
      if (error is CancellationException) throw error
      error.message ?: "The balance could not be read."
    }
    mutable.update { it.copy(busy = false, giftBalance = words) }
  }

  private suspend fun finish(outcome: TenderOutcome, changeCents: Long = 0) {
    apply(outcome, changeCents)
    // A lost answer: read the sale again at once, rather than leave the
    // cashier guessing whether the money moved.
    if (outcome is TenderOutcome.Unknown) recheck(quiet = true)
  }

  /** Applies one tender's outcome to the sale and the screen. */
  fun apply(outcome: TenderOutcome, changeCents: Long = 0) {
    if (outcome is TenderOutcome.Unknown) {
      mutable.update { it.copy(busy = false, lost = true, step = CheckoutStep.Tender, notice = Notice(NoticeTone.WARNING, outcome.message)) }
      return
    }
    keys.answered()
    val answer = when (outcome) {
      is TenderOutcome.Settled -> outcome.answer
      is TenderOutcome.Canceled -> outcome.answer
      is TenderOutcome.Failed -> outcome.answer
      is TenderOutcome.TimedOut -> outcome.answer
      is TenderOutcome.Unknown -> null
    }
    mutable.update { state ->
      val base = state.copy(busy = false, lost = false, sale = answer?.sale ?: state.sale, giftBalance = null)
      when (outcome) {
        is TenderOutcome.Settled -> {
          val completed = outcome.answer.completed || outcome.answer.sale.dueCents <= 0
          val change = outcome.payment?.changeCents?.takeIf { it > 0 } ?: changeCents
          val reset = base.copy(tipId = "none", tipCents = 0, partCents = null)
          if (completed) {
            reset.copy(step = CheckoutStep.Receipt(change), notice = null)
          } else {
            reset.copy(
              step = CheckoutStep.Tender,
              notice = Notice(
                NoticeTone.SUCCESS,
                "Paid ${formatMoney(outcome.payment?.amountCents ?: 0)}. ${formatMoney(outcome.answer.sale.dueCents)} is left to pay.",
              ),
            )
          }
        }
        is TenderOutcome.Canceled -> base.copy(step = CheckoutStep.Tender, notice = Notice(NoticeTone.WARNING, "The payment was canceled. Nobody was charged."))
        is TenderOutcome.Failed -> base.copy(step = CheckoutStep.Tender, notice = Notice(NoticeTone.ERROR, outcome.message))
        // Told as a timeout, never as a decline (Apple 5.9).
        is TenderOutcome.TimedOut -> base.copy(step = CheckoutStep.Tender, notice = Notice(NoticeTone.ERROR, CARD_TIMED_OUT_NOTICE))
        is TenderOutcome.Unknown -> base
      }
    }
    if (outcome is TenderOutcome.Settled && (outcome.answer.completed || outcome.answer.sale.dueCents <= 0)) {
      // The tender only (AGL-4067): never an amount, an item or anything about the customer.
      com.aglyn.core.Telemetry.event(com.aglyn.core.TelemetryEvent.POS_SALE_COMPLETED, saleCompletedParameters(outcome.answer.sale, outcome.payment))
    }
  }

  /**
   * What `pos_sale_completed` carries: the tender that finished the sale (`card`, `cash`, `gift_card`…) and whether it was
   * split across tenders.
   */
  internal fun saleCompletedParameters(sale: PosSale, last: PosSalePayment?): Map<String, String> {
    val tender = last?.method ?: sale.payments.lastOrNull()?.method ?: "unknown"
    val split = sale.payments.count { it.status == "succeeded" } > 1
    return mapOf("tender" to tender, "split" to if (split) "yes" else "no")
  }

  /** Reads the sale again: after a lost answer, or when the app reopens on it. */
  suspend fun recheck(quiet: Boolean = false) {
    if (!quiet && mutable.value.busy) return
    mutable.update { it.copy(busy = true) }
    try {
      var answer = api.payment(mutable.value.opened.orderId, SaleStep.Sale)
      // A card payment still at a reader is read from the processor, not just the ledger.
      for (pending in answer.sale.payments.filter { it.status == "pending" }) {
        answer = api.payment(mutable.value.opened.orderId, SaleStep.Status(pending.id))
      }
      val paid = answer.completed || answer.sale.status == "paid"
      if (paid) keys.answered()
      mutable.update {
        it.copy(
          busy = false,
          lost = false,
          sale = answer.sale,
          notice = if (paid) null else Notice(NoticeTone.INFO, "The sale is up to date: ${formatMoney(answer.sale.dueCents)} is left to pay."),
          step = if (paid) CheckoutStep.Receipt(answer.sale.payments.sumOf { payment -> payment.changeCents }) else CheckoutStep.Tender,
        )
      }
    } catch (error: Throwable) {
      if (error is CancellationException) throw error
      mutable.update {
        it.copy(
          busy = false,
          lost = true,
          notice = Notice(NoticeTone.WARNING, "Still offline. The sale is safe; check it again when you reconnect."),
        )
      }
    }
  }

  /** Stops a card payment left at a reader, so its amount can be tendered again. */
  suspend fun cancelPending(paymentId: String) {
    if (mutable.value.busy) return
    mutable.update { it.copy(busy = true, notice = null) }
    val answer = cancelCardPayment(TenderDeps(api, mutable.value.opened.orderId, sleep), paymentId)
    mutable.update {
      it.copy(
        busy = false,
        sale = answer?.sale ?: it.sale,
        notice = if (answer == null) Notice(NoticeTone.ERROR, "The payment could not be stopped. Check the sale again.") else null,
      )
    }
  }

  /** Cancels the unpaid sale; the basket stays for another try. True when it was voided. */
  suspend fun void(): Boolean {
    if (mutable.value.busy) return false
    mutable.update { it.copy(busy = true, notice = null) }
    return try {
      api.payment(mutable.value.opened.orderId, SaleStep.Void)
      mutable.update { it.copy(busy = false) }
      true
    } catch (error: Throwable) {
      if (error is CancellationException) throw error
      mutable.update { it.copy(busy = false, notice = Notice(NoticeTone.ERROR, error.message ?: "The sale could not be canceled.")) }
      false
    }
  }

  /**
   * Sends the receipt to the register's cloud receipt printer: the server prints it under the sale's own key, so a
   * receipt that already printed is never printed twice. Null when it went; the words when it did not.
   */
  suspend fun printToCloud(): String? {
    if (mutable.value.busy) return "Wait a moment."
    mutable.update { it.copy(busy = true, notice = null) }
    return try {
      api.payment(mutable.value.opened.orderId, SaleStep.Receipt("print"))
      mutable.update { it.copy(busy = false, printed = true, notice = Notice(NoticeTone.SUCCESS, "Sent to the receipt printer.")) }
      null
    } catch (error: Throwable) {
      if (error is CancellationException) throw error
      val words = error.message ?: "The receipt did not print."
      mutable.update { it.copy(busy = false, notice = Notice(NoticeTone.ERROR, words)) }
      words
    }
  }

  /** The receipt was printed here (on a direct printer); the server only records the choice. */
  suspend fun markPrinted() {
    runCatching { api.payment(mutable.value.opened.orderId, SaleStep.Receipt("print")) }
      .exceptionOrNull()?.let { if (it is CancellationException) throw it }
    mutable.update { it.copy(printed = true) }
  }

  /**
   * Sends (or records) the receipt: `email` or `sms` to [to], `print` when it
   * printed here, `none` when the customer declined. "No receipt" never holds
   * the next customer, so its note is best-effort. True when the sale is done.
   */
  suspend fun sendReceipt(channel: String, to: String? = null, marketingOptIn: Boolean = false): Boolean {
    if (mutable.value.busy) return false
    if (channel == "none" || channel == "print") {
      runCatching { api.payment(mutable.value.opened.orderId, SaleStep.Receipt(channel)) }
        .exceptionOrNull()?.let { if (it is CancellationException) throw it }
      return true
    }
    mutable.update { it.copy(busy = true, notice = null) }
    return try {
      api.payment(mutable.value.opened.orderId, SaleStep.Receipt(channel, to?.trim(), marketingOptIn))
      mutable.update { it.copy(busy = false, notice = Notice(NoticeTone.SUCCESS, if (channel == "sms") "Receipt texted." else "Receipt emailed.")) }
      true
    } catch (error: Throwable) {
      if (error is CancellationException) throw error
      mutable.update { it.copy(busy = false, notice = Notice(NoticeTone.ERROR, error.message ?: "The receipt could not be sent.")) }
      false
    }
  }
}

private val EMAIL = Regex("^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$")

fun isReceiptEmail(text: String) = EMAIL.matches(text.trim())

fun isReceiptPhone(text: String) = text.count { it.isDigit() } >= 7

/** A card that was not approved: what its receipt says (Apple 5.10: a receipt whether approved or declined), as on Apple. */
data class DeclinedCard(
  val amountCents: Long,
  val readerLabel: String,
  val message: String,
  val atMs: Long,
  /** The card as its receipt names it ("Visa •••• 4242"), when the processor said which card it was. */
  val cardLabel: String? = null,
  /** No answer came in time (the reader's or the network's), rather than a decline (Apple 5.9). */
  val timedOut: Boolean = false,
) {
  /** What the checkout says about it: the card, that nothing was charged, and what the cashier can do. */
  val notice: String
    get() = if (timedOut) {
      CARD_TIMED_OUT_NOTICE
    } else {
      "Card declined${cardLabel?.let { ": $it" } ?: ""}. Nothing was charged. Send the customer a receipt, or take the payment another way."
    }

  /** The receipt the customer can be sent through the share sheet: confidential, nothing charged. */
  fun receipt(store: String, money: (Long) -> String, timeZone: String? = null): String = listOfNotNull(
    store,
    com.aglyn.contracts.formatReceiptTime(atMs, timeZone),
    "",
    if (timedOut) "Card payment timed out" else "Card payment not approved",
    cardLabel?.let { "Card: $it" },
    "Amount: ${money(amountCents)}",
    "Taken on: $readerLabel",
    message,
    "",
    "Nothing was charged.",
  ).joinToString("\n")
}

/** A declined payment's card as the checkout names it: its brand and last four ("Visa •••• 4242"); null when the processor did not say. */
fun declinedCardLabel(payment: PosSalePayment?): String? {
  if (payment == null || (payment.cardBrand.isNullOrEmpty() && payment.last4.isNullOrEmpty())) return null
  return com.aglyn.hardware.offlineCardLabel(payment.cardBrand, payment.last4)
}
