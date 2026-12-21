// Copyright 2026 Aglyn LLC
// SPDX-License-Identifier: Apache-2.0

import AglynCore
import AglynHardware
import AglynUI
import Foundation
import Observation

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

struct CheckoutNotice: Equatable {
  let tone: AglynTone
  let message: String
  /// A refusal the cashier has to act on (the store cannot take the sale yet): it stays until it is dismissed, where
  /// a passing note goes by itself after a few seconds.
  var staysUntilDismissed = false

  init(tone: AglynTone, message: String, staysUntilDismissed: Bool = false) {
    self.tone = tone
    self.message = message
    self.staysUntilDismissed = staysUntilDismissed
  }
}

enum CheckoutStep: Equatable {
  case tender
  case cash
  case giftCard
  /// Store credit another plugin keeps (a rewards balance, a referral credit).
  case credit(providerID: String)
  /// Charged to a checked-in stay.
  case room
  /// The customer scans a QR code and pays on their phone.
  case qr(paymentID: String, url: String, amountCents: Int)
  /// The customer is at a card reader.
  case card(readerLabel: String, paymentID: String?)
  /// Paid: the receipt is next.
  case receipt(changeCents: Int)
}

func saleFromOpened(_ opened: PosOpenedSale) -> PosSale {
  PosSale(
    orderID: opened.orderID, status: "pending", totalCents: opened.totalCents, paidCents: 0, dueCents: opened.dueCents,
    tenderableCents: opened.dueCents, tipCents: 0, payments: [])
}

@MainActor
@Observable
final class Checkout {
  let opened: PosOpenedSale
  let settings: PosRegisterSettings
  private(set) var sale: PosSale
  private(set) var step = CheckoutStep.tender
  private(set) var tipID = "none"
  private(set) var tipCents = 0
  /// Part of the balance, for a split; nil pays it all.
  private(set) var partCents: Int?
  private(set) var busy = false
  private(set) var notice: CheckoutNotice?
  /// An answer was lost: no tender until the sale is read again.
  private(set) var lost = false
  private(set) var giftBalance: String?
  /// What a store-credit lookup found; nil before one is asked, empty when nothing matched.
  private(set) var creditAccounts: [PosCreditAccount]?
  /// The receipt went to the register's printer.
  private(set) var printed = false
  /// The last card that was not approved, for its receipt (Apple 5.10); cleared by the next tender.
  private(set) var declined: DeclinedCard?
  /// Tells the cashier about a card not approved while the app was not on screen (Apple 5.12).
  @ObservationIgnored var onCardNotApproved: ((_ amount: String) -> Void)?

  @ObservationIgnored private let api: PosSaleAPI
  @ObservationIgnored private var keys: AttemptKeys
  @ObservationIgnored private let sleep: @Sendable (Int) async -> Void
  @ObservationIgnored private let formatMoney: (Int) -> String

  init(
    api: PosSaleAPI, opened: PosOpenedSale, settings: PosRegisterSettings, keys: AttemptKeys = AttemptKeys(),
    sleep: @escaping @Sendable (Int) async -> Void = { ms in try? await Task.sleep(for: .milliseconds(ms)) },
    formatMoney: @escaping (Int) -> String = { posMoney($0, currency: "usd") }
  ) {
    self.api = api
    self.opened = opened
    self.settings = settings
    self.keys = keys
    self.sleep = sleep
    self.formatMoney = formatMoney
    sale = saleFromOpened(opened)
  }

  private var deps: TenderDeps { TenderDeps(api: api, orderID: opened.orderID, sleep: sleep) }

  /// What a tender may still take.
  var dueCents: Int { sale.tenderableCents }
  /// What the next tender pays: the part, when it is less than the balance, or the balance.
  var amountCents: Int { partCents.flatMap { (1..<max(1, dueCents)).contains($0) ? $0 : nil } ?? dueCents }
  var isSplit: Bool { amountCents < dueCents }
  /// What is left to pay, the chosen tip included. The tip rides beside the sale and is not on it until a payment
  /// carries it, so the balance alone reads short by it; this is what "To pay" shows, and it matches what the tender
  /// buttons take when nothing is split.
  var dueWithTipCents: Int { dueCents + tipCents }
  /// Card payments still at a reader (a sale reopened after a restart can hold one).
  var inFlight: [PosSalePayment] { sale.payments.filter { $0.status == "pending" } }
  /// Tenders are open: nothing in flight, nothing unknown, something to pay.
  var canTender: Bool {
    if case .receipt = step { return false }
    return !busy && !lost && dueCents > 0
  }

  /// The tip presets on what the next tender pays; none when the store does not ask.
  var tips: [TipChoice] { settings.tippingEnabled ? tipChoices(amountCents, settings.tipPercentages) : [] }

  func chooseTip(_ choice: TipChoice) {
    tipID = choice.id
    tipCents = choice.cents
  }

  func customTip(_ cents: Int?) {
    tipID = "custom"
    tipCents = max(0, cents ?? 0)
  }

  func setPart(_ cents: Int?) {
    partCents = cents.flatMap { $0 > 0 ? $0 : nil }
    // A new amount re-prices the percent tips on it.
    if let tip = tipChoices(amountCents, settings.tipPercentages).first(where: { $0.id == tipID }) { tipCents = tip.cents }
  }

  func go(to next: CheckoutStep) {
    guard canTender || next == .tender else { return }
    step = next
    notice = nil
  }

  func dismissNotice() { notice = nil }

  private func startTender() -> Bool {
    guard canTender else { return false }
    busy = true
    notice = nil
    declined = nil
    return true
  }

  /// A card on `reader`: the customer pays the amount plus the tip. The app keeps running from the tender's start until
  /// its outcome is handled, so a card not approved after the cashier left the app is still told (Apple 5.12).
  func payCard(_ reader: CardReaderService) async {
    await PosBackgroundHold.during("Card payment") { await takeCard(reader) }
  }

  private func takeCard(_ reader: CardReaderService) async {
    guard startTender() else { return }
    let (amount, tip) = (amountCents, tipCents)
    step = .card(readerLabel: reader.label, paymentID: nil)
    let key = keys.key(for: "card:\(reader.id):\(amount):\(tip)")
    let outcome = await reader.charge(deps, amountCents: amount, tipCents: tip, attemptKey: key) { [weak self] id in
      self?.step = .card(readerLabel: reader.label, paymentID: id)
    }
    // Only a card the reader was waiting for can be declined, or time out. A refusal before that (no card entry key, an
    // amount that does not match the register) is not a declined card: it keeps its own notice.
    if case .card(_, .some) = step {
      switch outcome {
      case .failed(let message, let answer):
        declined = DeclinedCard(
          amountCents: amount + tip, readerLabel: reader.label, message: message, at: Date(),
          cardLabel: declinedCardLabel(answer?.payment))
      case .timedOut(let answer):
        // Told as a timeout, not a decline (Apple 5.9), on the same not-paid step.
        declined = DeclinedCard(
          amountCents: amount + tip, readerLabel: reader.label, message: "The payment timed out.", at: Date(),
          cardLabel: declinedCardLabel(answer?.payment), timedOut: true)
      default: break
      }
      if declined != nil { onCardNotApproved?(formatMoney(amount + tip)) }
    }
    await finish(outcome)
    // The declined card's own notice says what happened and what to do next; the processor's words stay on its receipt.
    if declined != nil { notice = nil }
  }

  /// A card was just declined, or its payment timed out, and the cashier has not moved on: the checkout shows it as not
  /// paid, with its receipt (Figma iPhone POS 177:5163).
  var showsDeclined: Bool {
    guard declined != nil, case .tender = step else { return false }
    return true
  }

  /// Leaves the declined card's receipt for the tenders, to take the payment another way.
  func takePaymentAnotherWay() {
    declined = nil
    notice = nil
  }

  /// Stops the card payment the customer is at; nobody is charged.
  func cancelCard(_ reader: CardReaderService) async {
    guard case .card(_, let paymentID) = step else { return }
    await reader.cancel(deps, paymentID: paymentID)
  }

  /// Cash: `tenderedCents` handed over; the server works out the change.
  func payCash(tenderedCents: Int) async {
    guard startTender() else { return }
    let (amount, tip) = (amountCents, tipCents)
    guard tenderedCents >= amount + tip else {
      busy = false
      notice = CheckoutNotice(tone: .error, message: "The cash handed over is less than \(formatMoney(amount + tip)).")
      return
    }
    let key = keys.key(for: "cash:\(tenderedCents):\(amount):\(tip)")
    let outcome = await AglynCommercePlugin.payCash(
      deps, tenderedCents: tenderedCents, amountCents: isSplit ? amount : nil, tipCents: tip, attemptKey: key)
    await finish(outcome, changeCents: max(0, tenderedCents - amount - tip))
  }

  /// A gift card by its code: it pays what it can, up to the amount.
  func payGiftCard(code: String) async {
    guard startTender() else { return }
    let cleaned = code.trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
    guard !cleaned.isEmpty else {
      busy = false
      notice = CheckoutNotice(tone: .error, message: "Enter the gift card code.")
      return
    }
    let key = keys.key(for: "gift:\(cleaned):\(amountCents)")
    await finish(
      await AglynCommercePlugin.payGiftCard(
        deps, code: cleaned, amountCents: isSplit ? amountCents : nil, attemptKey: key))
  }

  /// Store credit by the code the customer reads out.
  func payCredit(providerID: String, code: String) async {
    guard startTender() else { return }
    let cleaned = code.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !cleaned.isEmpty else {
      busy = false
      notice = CheckoutNotice(tone: .error, message: "Enter the code.")
      return
    }
    let key = keys.key(for: "credit:code:\(cleaned):\(amountCents)")
    await finish(
      await AglynCommercePlugin.payCredit(
        deps, code: cleaned, providerID: nil, reference: nil, amountCents: isSplit ? amountCents : nil, attemptKey: key))
  }

  /// Store credit from the account a lookup found.
  func payCredit(providerID: String, account: PosCreditAccount) async {
    guard startTender() else { return }
    let key = keys.key(for: "credit:\(providerID):\(account.reference):\(amountCents)")
    await finish(
      await AglynCommercePlugin.payCredit(
        deps, code: nil, providerID: providerID, reference: account.reference, amountCents: isSplit ? amountCents : nil,
        attemptKey: key))
  }

  /// Finds the accounts a customer's email or code opens at one provider.
  func lookUpCredit(providerID: String, query: String) async {
    let text = query.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !text.isEmpty, !busy else { return }
    busy = true
    notice = nil
    creditAccounts = nil
    do {
      creditAccounts = try await api.creditLookup(providerID: providerID, query: text)
    } catch {
      creditAccounts = nil
      notice = CheckoutNotice(
        tone: .warning, message: (error as? ConsoleAPIErrorMessage)?.message ?? "That could not be looked up.")
    }
    busy = false
  }

  /// Puts the amount on a checked-in stay's folio.
  func payFolio(reservationID: String) async {
    guard startTender() else { return }
    let key = keys.key(for: "folio:\(reservationID):\(amountCents)")
    await finish(
      await AglynCommercePlugin.payFolio(
        deps, reservationID: reservationID, amountCents: isSplit ? amountCents : nil, attemptKey: key))
  }

  /// The QR payment page: the customer pays on their phone; the register shows the code until the payment settles.
  func payLink() async {
    guard startTender() else { return }
    let (amount, tip) = (amountCents, tipCents)
    let key = keys.key(for: "link:\(amount):\(tip)")
    let started: PosPaymentAnswer
    do {
      started = try await api.payment(orderID: opened.orderID, step: .cardLink(amountCents: amount, tipCents: tip), attemptKey: key)
    } catch {
      await finish(failedOrUnknown(error, "The QR payment page could not be made."))
      return
    }
    sale = started.sale
    if let already = outcomeOfPayment(started) {
      if case .canceled = already {} else {
        await finish(already)
        return
      }
    }
    guard let payment = started.payment, let url = payment.checkoutURL, !url.isEmpty else {
      await finish(.failed(started.payment?.failureMessage ?? "The QR payment page could not be made.", started))
      return
    }
    keys.answered()
    busy = false
    step = .qr(paymentID: payment.id, url: url, amountCents: payment.amountCents + payment.tipCents)
  }

  /// One look at the QR payment: it settles the sale, or fails, or is still waiting for the customer.
  func pollLink() async {
    guard case .qr(let paymentID, _, _) = step else { return }
    guard let answer = try? await api.payment(orderID: opened.orderID, step: .status(paymentID: paymentID)) else { return }
    guard case .qr = step else { return }
    sale = answer.sale
    if let outcome = outcomeOfPayment(answer) { apply(outcome) }
  }

  /// Closes the QR page without a payment: the amount is released for another tender.
  func cancelLink() async {
    guard case .qr(let paymentID, _, _) = step else { return }
    busy = true
    let answer = await cancelCardPayment(deps, paymentID)
    busy = false
    if let answer { sale = answer.sale }
    step = .tender
    notice = nil
  }

  /// Reopens the QR page of a payment still waiting for the customer.
  func showLink(_ payment: PosSalePayment) {
    guard payment.method == "card_link", payment.status == "pending", let url = payment.checkoutURL else { return }
    step = .qr(paymentID: payment.id, url: url, amountCents: payment.amountCents + payment.tipCents)
  }

  /// Test mode: taps a test card on a smart reader's waiting payment.
  func simulateTap(_ paymentID: String) async {
    guard !busy else { return }
    busy = true
    if let answer = try? await api.payment(orderID: opened.orderID, step: .simulate(paymentID: paymentID)) { sale = answer.sale }
    busy = false
    await recheck(quiet: true)
  }

  /// TEST MODE: taps Stripe's simulated smart reader with a test card while the
  /// customer step is open, as the console's "Simulate tap" does; the step's own
  /// poll then sees the payment settle. The server refuses it on a live key.
  func simulateTapOnReader(_ paymentID: String) async {
    _ = try? await api.payment(orderID: opened.orderID, step: .simulate(paymentID: paymentID))
  }

  /// Tries a declined reader payment again on the same reader.
  func retryReaderPayment(_ paymentID: String) async {
    guard canTender else { return }
    busy = true
    notice = nil
    do {
      let answer = try await api.payment(orderID: opened.orderID, step: .retry(paymentID: paymentID))
      sale = answer.sale
      busy = false
      if let outcome = outcomeOfPayment(answer) { apply(outcome) }
    } catch {
      busy = false
      notice = CheckoutNotice(tone: .error, message: (error as? ConsoleAPIErrorMessage)?.message ?? "The payment could not be retried.")
    }
  }

  func clearCreditLookup() { creditAccounts = nil }

  /// Reads a gift card's balance to the customer before it is applied.
  func checkGiftCard(code: String) async {
    guard !code.trimmingCharacters(in: .whitespaces).isEmpty, !busy else { return }
    busy = true
    notice = nil
    giftBalance = nil
    let words: String
    do {
      let balance = try await api.giftCardBalance(code: code)
      words =
        balance.voided
        ? "This card was voided." : balance.frozen ? "This card is on hold." : "Available: \(formatMoney(balance.availableCents))"
    } catch {
      words = (error as? ConsoleAPIErrorMessage)?.message ?? "The balance could not be read."
    }
    busy = false
    giftBalance = words
  }

  private func finish(_ outcome: TenderOutcome, changeCents: Int = 0) async {
    apply(outcome, changeCents: changeCents)
    // A lost answer: read the sale again at once, rather than leave the
    // cashier guessing whether the money moved.
    if case .unknown = outcome { await recheck(quiet: true) }
  }

  /// Applies one tender's outcome to the sale and the screen.
  func apply(_ outcome: TenderOutcome, changeCents: Int = 0) {
    busy = false
    if case .unknown(let message) = outcome {
      lost = true
      step = .tender
      notice = CheckoutNotice(tone: .warning, message: message)
      return
    }
    keys.answered()
    lost = false
    giftBalance = nil
    switch outcome {
    case .settled(let answer, let payment):
      sale = answer.sale
      tipID = "none"
      tipCents = 0
      partCents = nil
      if answer.completed || answer.sale.dueCents <= 0 {
        let change = payment.map(\.changeCents).flatMap { $0 > 0 ? $0 : nil } ?? changeCents
        step = .receipt(changeCents: change)
        notice = nil
        // The tender only (AGL-4067): never an amount, an item or anything about the customer.
        Telemetry.event(.posSaleCompleted, saleCompletedParameters(answer.sale, last: payment))
      } else {
        step = .tender
        notice = CheckoutNotice(
          tone: .success,
          message: "Paid \(formatMoney(payment?.amountCents ?? 0)). \(formatMoney(answer.sale.dueCents)) is left to pay.")
      }
    case .canceled(let answer):
      if let answer { sale = answer.sale }
      step = .tender
      notice = CheckoutNotice(tone: .warning, message: "The payment was canceled. Nobody was charged.")
    case .failed(let message, let answer):
      if let answer { sale = answer.sale }
      step = .tender
      notice = CheckoutNotice(tone: .error, message: message)
    case .timedOut(let answer):
      if let answer { sale = answer.sale }
      step = .tender
      notice = CheckoutNotice(tone: .error, message: cardTimedOutNotice)
    case .unknown: break
    }
  }

  /// What `pos_sale_completed` carries: the tender that finished the sale (`card`, `cash`, `gift_card`…) and whether it
  /// was split across tenders.
  func saleCompletedParameters(_ sale: PosSale, last payment: PosSalePayment?) -> [String: String] {
    let tender = payment?.method ?? sale.payments.last?.method ?? "unknown"
    let split = sale.payments.filter { $0.status == "succeeded" }.count > 1
    return ["tender": tender, "split": split ? "yes" : "no"]
  }

  /// Reads the sale again: after a lost answer, or when the app reopens on it.
  func recheck(quiet: Bool = false) async {
    if !quiet && busy { return }
    busy = true
    do {
      var answer = try await api.payment(orderID: opened.orderID, step: .sale)
      // A card payment still at a reader is read from the processor, not just the ledger.
      for pending in answer.sale.payments where pending.status == "pending" {
        answer = try await api.payment(orderID: opened.orderID, step: .status(paymentID: pending.id))
      }
      let paid = answer.completed || answer.sale.status == "paid"
      if paid { keys.answered() }
      busy = false
      lost = false
      sale = answer.sale
      notice =
        paid ? nil : CheckoutNotice(tone: .info, message: "The sale is up to date: \(formatMoney(answer.sale.dueCents)) is left to pay.")
      step = paid ? .receipt(changeCents: answer.sale.payments.reduce(0) { $0 + $1.changeCents }) : .tender
    } catch {
      busy = false
      lost = true
      notice = CheckoutNotice(tone: .warning, message: "Still offline. The sale is safe; check it again when you reconnect.")
    }
  }

  /// Stops a card payment left at a reader, so its amount can be tendered again.
  func cancelPending(_ paymentID: String) async {
    guard !busy else { return }
    busy = true
    notice = nil
    let answer = await cancelCardPayment(deps, paymentID)
    busy = false
    if let answer { sale = answer.sale } else {
      notice = CheckoutNotice(tone: .error, message: "The payment could not be stopped. Check the sale again.")
    }
  }

  /// Cancels the unpaid sale; the basket stays for another try. True when it was voided.
  func void() async -> Bool {
    guard !busy else { return false }
    busy = true
    notice = nil
    do {
      _ = try await api.payment(orderID: opened.orderID, step: .void)
      busy = false
      return true
    } catch {
      busy = false
      notice = CheckoutNotice(tone: .error, message: (error as? ConsoleAPIErrorMessage)?.message ?? "The sale could not be canceled.")
      return false
    }
  }

  /// Sends the receipt to the register's cloud receipt printer: the server prints it under the sale's own key, so a receipt
  /// that already printed is never printed twice. True when it went; the words are the notice when it did not.
  func printToCloud() async -> Bool {
    guard !busy else { return false }
    busy = true
    notice = nil
    do {
      _ = try await api.payment(orderID: opened.orderID, step: .receipt(channel: "print", to: nil))
      busy = false
      printed = true
      notice = CheckoutNotice(tone: .success, message: "Sent to the receipt printer.")
      return true
    } catch {
      busy = false
      notice = CheckoutNotice(tone: .error, message: (error as? ConsoleAPIErrorMessage)?.message ?? "The receipt did not print.")
      return false
    }
  }

  /// The receipt was printed on this device (its print sheet); the server only records the choice.
  func markPrinted() async {
    _ = try? await api.payment(orderID: opened.orderID, step: .receipt(channel: "print", to: nil))
    printed = true
  }

  /// Sends (or records) the receipt: `email` or `sms` to `to`, `print` when
  /// it printed here, `none` when the customer declined. "No receipt" never
  /// holds the next customer, so its note is best-effort. True when the sale is done.
  func sendReceipt(channel: String, to: String? = nil, marketingOptIn: Bool = false) async -> Bool {
    guard !busy else { return false }
    if channel == "none" || channel == "print" {
      _ = try? await api.payment(orderID: opened.orderID, step: .receipt(channel: channel, to: nil))
      return true
    }
    busy = true
    notice = nil
    do {
      _ = try await api.payment(
        orderID: opened.orderID,
        step: .receipt(
          channel: channel, to: to?.trimmingCharacters(in: .whitespacesAndNewlines), marketingOptIn: marketingOptIn))
      busy = false
      notice = CheckoutNotice(tone: .success, message: channel == "sms" ? "Receipt texted." : "Receipt emailed.")
      return true
    } catch {
      busy = false
      notice = CheckoutNotice(tone: .error, message: (error as? ConsoleAPIErrorMessage)?.message ?? "The receipt could not be sent.")
      return false
    }
  }
}

/// An error with words for the cashier (the console API's refusals).
protocol ConsoleAPIErrorMessage { var message: String { get } }

func isReceiptEmail(_ text: String) -> Bool {
  text.trimmingCharacters(in: .whitespaces).range(of: "^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$", options: .regularExpression) != nil
}

func isReceiptPhone(_ text: String) -> Bool { text.filter(\.isNumber).count >= 7 }

/// A card that was not approved: what its receipt says (Apple 5.10: a receipt whether approved or declined).
struct DeclinedCard: Equatable {
  let amountCents: Int
  let readerLabel: String
  let message: String
  let at: Date
  /// The card as its receipt names it ("Visa •••• 4242"), when the processor said which card it was.
  var cardLabel: String? = nil
  /// No answer came in time (the reader's or the network's), rather than a decline (Apple 5.9).
  var timedOut = false

  /// What the checkout says about it: the card, that nothing was charged, and what the cashier can do.
  var notice: String {
    if timedOut { return cardTimedOutNotice }
    return "Card declined\(cardLabel.map { ": \($0)" } ?? ""). Nothing was charged. Send the customer a receipt, or take the payment another way."
  }

  /// The receipt the customer can be sent through the share sheet: confidential, nothing charged.
  func receipt(store: String, money: (Int) -> String) -> String {
    [
      store,
      at.formatted(date: .abbreviated, time: .shortened),
      "",
      timedOut ? "Card payment timed out" : "Card payment not approved",
      cardLabel.map { "Card: \($0)" },
      "Amount: \(money(amountCents))",
      "Taken on: \(readerLabel)",
      message,
      "",
      "Nothing was charged.",
    ].compactMap { $0 }.joined(separator: "\n")
  }
}

/// A declined payment's card as the checkout names it: its brand and last four ("Visa •••• 4242"); nil when the
/// processor did not say.
func declinedCardLabel(_ payment: PosSalePayment?) -> String? {
  guard let payment, !(payment.cardBrand ?? "").isEmpty || !(payment.last4 ?? "").isEmpty else { return nil }
  return offlineCardLabel(brand: payment.cardBrand, last4: payment.last4)
}
