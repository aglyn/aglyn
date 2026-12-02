// Copyright 2026 Aglyn LLC
// SPDX-License-Identifier: Apache-2.0

import AglynContracts
import AglynCore
import AglynHardware
import Foundation
import XCTest

@testable import AglynCommercePlugin

private func item(
  _ id: String = "p1", name: String = "Mug", variants: [PosVariant]? = nil, groups: [ProductModifierGroup] = []
) -> PosItem {
  let variants = variants ?? [PosVariant(id: "default", label: nil, unitCents: 2400, sku: nil, barcode: nil, inventory: 5)]
  return PosItem(
    id: id, name: name, imageURL: nil, variants: variants, categoryIDs: [], modifierGroups: groups, quickKey: false,
    fromCents: variants.compactMap(\.unitCents).min(), toCents: variants.compactMap(\.unitCents).max())
}

private let milk = ProductModifierGroup(
  id: "milk", max: 1, min: 1, name: "Milk",
  options: [
    ProductModifierOption(id: "oat", name: "Oat", priceCents: 75), ProductModifierOption(id: "whole", name: "Whole", priceCents: 0),
  ])

final class CartTests: XCTestCase {
  func testTheSameItemWithTheSameChoicesGrowsOneLine() {
    guard case .ok(let pick) = pick(item(), item().variants[0]) else { return XCTFail("no pick") }
    let cart = Cart.empty.adding(pick).adding(pick, quantity: 2)
    XCTAssertEqual(cart.lines.count, 1)
    XCTAssertEqual(cart.count, 3)
    XCTAssertEqual(cart.subtotalCents, 7200)
    XCTAssertNil(cart.lines[0].variantID, "the default variant is sent as no variant")
  }

  func testAQuantityIsClampedAndZeroRemovesTheLine() {
    guard case .ok(let pick) = pick(item(), item().variants[0]) else { return XCTFail("no pick") }
    var cart = Cart.empty.adding(pick, quantity: 500)
    XCTAssertEqual(cart.lines[0].quantity, posLineMaxQuantity)
    cart = cart.settingQuantity(cart.lines[0].key, 0)
    XCTAssertTrue(cart.isEmpty)
  }

  func testTheDiscountIsTakenOffEachLineAsTheServerDoes() {
    guard case .ok(let pick) = pick(item(), item().variants[0]) else { return XCTFail("no pick") }
    let cart = Cart.empty.adding(pick, quantity: 3).withDiscount(12.6)
    XCTAssertEqual(cart.discountPct, 13)
    XCTAssertEqual(cart.discountCents, jsRound(7200 * 13 / 100.0))
  }

  func testSaleLinesCarryPicksAndCountsNeverPrices() {
    let coffee = item("p2", name: "Latte", groups: [milk])
    guard case .ok(let pick) = pick(coffee, coffee.variants[0], modifiers: [ModifierSelection(groupId: "milk", optionId: "oat")])
    else { return XCTFail("no pick") }
    XCTAssertEqual(pick.unitCents, 2475)
    XCTAssertEqual(pick.variantLabel, "Oat")
    let line = Cart.empty.adding(pick).saleLines.arrayValue.first?.objectValue
    XCTAssertEqual(line?["productId"], .string("p2"))
    XCTAssertEqual(line?["quantity"], .number(1))
    XCTAssertNil(line?["unitCents"])
    XCTAssertEqual(line?["modifiers"]?.arrayValue.count, 1)
  }

  func testAKeptBasketRoundTripsAndIsRebuiltThroughAdd() {
    guard case .ok(let pick) = pick(item(), item().variants[0]) else { return XCTFail("no pick") }
    let cart = Cart.empty.adding(pick, quantity: 2).withDiscount(10).withCustomerEmail(" ada@example.test ")
    let read = Cart.read(cart.encoded())
    XCTAssertEqual(read, cart)
    XCTAssertEqual(Cart.read(Data("not json".utf8)), .empty)
  }
}

final class CatalogTests: XCTestCase {
  func testARequiredModifierMustBeChosen() {
    let coffee = item("p2", name: "Latte", groups: [milk])
    XCTAssertEqual(pick(coffee, coffee.variants[0]), .problem("Choose milk for Latte."))
    XCTAssertTrue(coffee.needsSheet)
  }

  func testAVariantWithoutAPriceIsRefused() {
    let free = item(variants: [PosVariant(id: "v1", label: "Large", unitCents: nil, sku: nil, barcode: nil, inventory: nil)])
    XCTAssertEqual(pick(free, free.variants[0]), .problem("Set a price for Mug before selling it."))
  }

  func testAProductDocumentReadsItsVariantsAndPrices() {
    let doc = FirestoreDocument(
      id: "p9",
      data: [
        "name": "Tote", "posQuickKey": true,
        "variants": [
          ["id": "v1", "priceUsd": 19.0, "options": ["color": "Blue"], "barcode": "0850098765432"],
          ["id": "v2", "priceUsd": 21.5, "options": ["color": "Red"], "sku": "TOTE-R"],
        ],
      ])
    let parsed = posItem(doc)
    XCTAssertEqual(parsed.variants.map(\.unitCents), [1900, 2150])
    XCTAssertEqual(parsed.variants[0].label, "Blue")
    XCTAssertEqual(parsed.fromCents, 1900)
    XCTAssertEqual(parsed.toCents, 2150)
    XCTAssertTrue(parsed.quickKey)
    XCTAssertEqual(variantForCode(parsed, "tote-r")?.id, "v2")
    XCTAssertEqual(variantForCode(parsed, "0850098765432")?.id, "v1")
  }

  func testAScannedCodeLosesSeparatorsAndCase() {
    XCTAssertEqual(scannedProductCode(" AB 12\u{1d}CD "), "ab12cd")
    XCTAssertNil(scannedProductCode("   "))
  }

  func testTopLevelCategoriesIncludeOrphansInTheMerchantsOrder() {
    let categories = [
      PosCategory(id: "b", name: "Beans", parentID: nil, order: 2),
      PosCategory(id: "a", name: "Apparel", parentID: nil, order: 1),
      PosCategory(id: "c", name: "Cups", parentID: "missing", order: 3),
      PosCategory(id: "d", name: "Decaf", parentID: "b", order: 1),
    ]
    XCTAssertEqual(categoryLevel(categories, parentID: nil).map(\.id), ["a", "b", "c"])
    XCTAssertEqual(categoryLevel(categories, parentID: "b").map(\.id), ["d"])
  }

  func testTheGridPlanNarrowsByCategoryOnlyWithoutASearch() {
    let byCategory = posGridPlan(PosGridArgs(categoryID: "c1"))
    XCTAssertTrue(byCategory.filters.contains { $0.path == "categoryIds" && $0.op == .arrayContains })
    let searched = posGridPlan(PosGridArgs(search: "mug", categoryID: "c1"))
    XCTAssertFalse(searched.filters.contains { $0.path == "categoryIds" })
    XCTAssertTrue(searched.filters.contains { $0.path == "status" && $0.value == .string("active") })
  }
}

final class MoneyTests: XCTestCase {
  func testAmountsReadAndPrintInWholeCents() {
    XCTAssertEqual(centsFromText("$12.5"), 1250)
    XCTAssertEqual(centsFromText("1,000"), 100_000)
    XCTAssertNil(centsFromText("12.345"))
    XCTAssertEqual(amountText(1205), "12.05")
    XCTAssertEqual(jsRound(-0.5), 0)
    XCTAssertEqual(jsRound(2.5), 3)
  }

  func testTipsAndCashQuickAmounts() {
    XCTAssertEqual(tipChoices(2000, [15, 20]).map(\.cents), [0, 300, 400])
    XCTAssertEqual(tipChoices(2000, [12.5]).last?.label, "12.5%")
    XCTAssertEqual(cashQuickAmounts(1234), [1234, 1500, 2000, 5000, 10000])
    XCTAssertEqual(cashQuickAmounts(0), [])
  }

  func testAnAttemptKeyIsKeptUntilItsAnswer() {
    var count = 0
    var keys = AttemptKeys { count += 1; return "k\(count)" }
    XCTAssertEqual(keys.key(for: "cash:100"), "k1")
    XCTAssertEqual(keys.key(for: "cash:100"), "k1")
    keys.answered()
    XCTAssertEqual(keys.key(for: "cash:100"), "k2")
  }
}

/// A sale API answering from a script.
final class ScriptedSaleAPI: PosSaleAPI, @unchecked Sendable {
  let hostID = "h1"
  var answers: [Result<PosPaymentAnswer, Error>] = []
  private(set) var steps: [(SaleStep, String?)] = []
  /// What a store-credit lookup finds, and the lookups asked.
  var creditAccounts: Result<[PosCreditAccount], Error> = .success([])
  private(set) var lookups: [String] = []

  /// The publishable key the context answers with.
  var contextKey = ""

  func context() async throws -> PosContext {
    var context = PosContext(settings: PosRegisterSettings(), terminalAvailable: true, testMode: true, readers: [], smsReceipts: false)
    context.publishableKey = contextKey
    return context
  }
  func openSale(registerID: String, locationID: String?, cart: Cart, attemptKey: String) async throws -> PosOpenedSale {
    PosOpenedSale(orderID: "o1", subtotalCents: 1000, discountCents: 0, taxCents: 80, totalCents: 1080, dueCents: 1080, stockWarnings: [])
  }
  func payment(orderID: String, step: SaleStep, attemptKey: String?) async throws -> PosPaymentAnswer {
    steps.append((step, attemptKey))
    return try answers.removeFirst().get()
  }
  func giftCardBalance(code: String) async throws -> GiftCardBalance {
    GiftCardBalance(availableCents: 500, frozen: false, voided: false, last4: "1234")
  }
  func creditLookup(providerID: String, query: String) async throws -> [PosCreditAccount] {
    lookups.append("\(providerID):\(query)")
    return try creditAccounts.get()
  }
}

private func answer(due: Int, payment: PosSalePayment?, completed: Bool = false, secret: String? = nil, intent: String? = nil)
  -> PosPaymentAnswer
{
  PosPaymentAnswer(
    sale: PosSale(
      orderID: "o1", status: due == 0 ? "paid" : "pending", totalCents: 1080, paidCents: 1080 - due, dueCents: due,
      tenderableCents: due, tipCents: 0, payments: payment.map { [$0] } ?? []),
    paymentID: payment?.id, completed: completed, clientSecret: secret, paymentIntentID: intent)
}

private func payment(_ id: String, _ status: String, amount: Int = 1080, change: Int = 0) -> PosSalePayment {
  PosSalePayment(
    id: id, method: "cash", amountCents: amount, tipCents: 0, status: status, cardBrand: nil, last4: nil,
    changeCents: change, readerID: nil, failureMessage: nil)
}

private let opened = PosOpenedSale(
  orderID: "o1", subtotalCents: 1000, discountCents: 0, taxCents: 80, totalCents: 1080, dueCents: 1080, stockWarnings: [])

@MainActor
final class CheckoutTests: XCTestCase {
  func testCashSettlesTheSaleAndShowsTheChange() async {
    let api = ScriptedSaleAPI()
    api.answers = [.success(answer(due: 0, payment: payment("pay1", "succeeded", change: 920), completed: true))]
    let checkout = Checkout(api: api, opened: opened, settings: PosRegisterSettings(), sleep: { _ in })
    await checkout.payCash(tenderedCents: 2000)
    XCTAssertEqual(checkout.step, .receipt(changeCents: 920))
    XCTAssertEqual(api.steps.first?.0, .cash(tenderedCents: 2000, tipCents: 0, amountCents: nil))
    XCTAssertNotNil(api.steps.first?.1, "a payment carries its attempt key")
  }

  func testToPayCarriesTheChosenTipSoItMatchesWhatTheTenderTakes() async {
    // A discounted, taxed sale: $22.90 less $3.44, plus $1.61 tax = $21.07; an 18% tip on it is $3.79.
    let discounted = PosOpenedSale(
      orderID: "o1", subtotalCents: 2290, discountCents: 344, taxCents: 161, totalCents: 2107, dueCents: 2107,
      stockWarnings: [])
    let api = ScriptedSaleAPI()
    let paid = PosSalePayment(
      id: "pay1", method: "cash", amountCents: 2107, tipCents: 379, status: "succeeded", cardBrand: nil, last4: nil,
      changeCents: 0, readerID: nil, failureMessage: nil)
    api.answers = [
      .success(
        PosPaymentAnswer(
          sale: PosSale(
            orderID: "o1", status: "paid", totalCents: 2107, paidCents: 2107, dueCents: 0, tenderableCents: 0,
            tipCents: 379, payments: [paid]),
          paymentID: "pay1", completed: true, clientSecret: nil, paymentIntentID: nil))
    ]
    let checkout = Checkout(
      api: api, opened: discounted, settings: PosRegisterSettings(tippingEnabled: true, tipPercentages: [18]),
      sleep: { _ in })
    XCTAssertEqual(checkout.dueWithTipCents, 2107)
    guard let tip = checkout.tips.first(where: { $0.id == "pct-18" }) else { return XCTFail("no 18% tip") }
    checkout.chooseTip(tip)
    XCTAssertEqual(checkout.tipCents, 379)
    XCTAssertEqual(checkout.dueCents, 2107, "the sale's balance leaves the tip beside it")
    XCTAssertEqual(checkout.dueWithTipCents, 2486)
    XCTAssertEqual(checkout.dueWithTipCents, checkout.amountCents + checkout.tipCents)
    XCTAssertEqual(cashQuickAmounts(checkout.amountCents + checkout.tipCents).first, 2486)
    await checkout.payCash(tenderedCents: 3000)
    XCTAssertEqual(api.steps.first?.0, .cash(tenderedCents: 3000, tipCents: 379, amountCents: nil))
    XCTAssertEqual(checkout.step, .receipt(changeCents: 514))
  }

  func testTooLittleCashIsRefusedBeforeAnyCall() async {
    let api = ScriptedSaleAPI()
    let checkout = Checkout(api: api, opened: opened, settings: PosRegisterSettings(), sleep: { _ in })
    await checkout.payCash(tenderedCents: 500)
    XCTAssertEqual(checkout.notice?.tone, .error)
    XCTAssertTrue(api.steps.isEmpty)
  }

  func testASplitLeavesTheBalanceOpen() async {
    let api = ScriptedSaleAPI()
    api.answers = [.success(answer(due: 580, payment: payment("pay1", "succeeded", amount: 500)))]
    let checkout = Checkout(api: api, opened: opened, settings: PosRegisterSettings(), sleep: { _ in })
    checkout.setPart(500)
    XCTAssertTrue(checkout.isSplit)
    await checkout.payCash(tenderedCents: 500)
    XCTAssertEqual(checkout.step, .tender)
    XCTAssertEqual(checkout.dueCents, 580)
    XCTAssertEqual(checkout.notice?.tone, .success)
    XCTAssertEqual(api.steps.first?.0, .cash(tenderedCents: 500, tipCents: 0, amountCents: 500))
  }

  func testALostAnswerBlocksTendersUntilTheSaleIsReadAgain() async {
    let api = ScriptedSaleAPI()
    api.answers = [
      .failure(ConsoleAPIError(status: 0, message: "offline")),
      .failure(ConsoleAPIError(status: 0, message: "offline")),
    ]
    let checkout = Checkout(api: api, opened: opened, settings: PosRegisterSettings(), sleep: { _ in })
    await checkout.payCash(tenderedCents: 2000)
    XCTAssertTrue(checkout.lost)
    XCTAssertFalse(checkout.canTender)
  }

  func testTheSimulatedDeviceReaderCollectsTheServersIntent() async {
    let api = ScriptedSaleAPI()
    let card = PosSalePayment(
      id: "pay1", method: "card-present-sdk", amountCents: 1080, tipCents: 0, status: "pending", cardBrand: nil,
      last4: nil, changeCents: 0, readerID: nil, failureMessage: nil)
    let settled = PosSalePayment(
      id: "pay1", method: "card-present-sdk", amountCents: 1080, tipCents: 0, status: "succeeded", cardBrand: "visa",
      last4: "4242", changeCents: 0, readerID: nil, failureMessage: nil)
    api.answers = [
      .success(answer(due: 1080, payment: card, secret: "pi_12345678abc_secret_abcdefgh", intent: "pi_12345678abc")),
      .success(answer(due: 0, payment: settled, completed: true)),
    ]
    let collector = SimulatedCardCollector(delay: .zero)
    _ = await collector.connect(hostID: "h1", kind: .simulated, sessions: NoSessions())
    let checkout = Checkout(api: api, opened: opened, settings: PosRegisterSettings(), sleep: { _ in })
    await checkout.payCard(DeviceReaderService(collector))
    XCTAssertEqual(checkout.step, .receipt(changeCents: 0))
    XCTAssertEqual(api.steps.map { $0.0.action }, ["card-present-sdk", "status"])
  }

  func testADeviceReadersDeclineIsRecordedAsDeclinedWithItsCardAndNotCanceled() async {
    let api = ScriptedSaleAPI()
    let card = PosSalePayment(
      id: "pay1", method: "card_present", amountCents: 1080, tipCents: 0, status: "pending", cardBrand: nil,
      last4: nil, changeCents: 0, readerID: nil, failureMessage: nil)
    let declined = PosSalePayment(
      id: "pay1", method: "card_present", amountCents: 1080, tipCents: 0, status: "failed", cardBrand: "visa",
      last4: "4242", changeCents: 0, readerID: nil, failureMessage: "Your card was declined.")
    api.answers = [
      .success(answer(due: 1080, payment: card, secret: "pi_12345678abc_secret_abcdefgh", intent: "pi_12345678abc")),
      .success(answer(due: 1080, payment: declined)),
    ]
    let collector = SimulatedCardCollector(delay: .zero) {
      .failed(paymentIntentID: $0.paymentIntentID, message: "Your card was declined.", code: "card_declined")
    }
    _ = await collector.connect(hostID: "h1", kind: .simulated, sessions: NoSessions())
    let checkout = Checkout(api: api, opened: opened, settings: PosRegisterSettings(), sleep: { _ in })
    await checkout.payCard(DeviceReaderService(collector))
    XCTAssertEqual(api.steps.map { $0.0.action }, ["card-present-sdk", "status"], "read, as the console does; never canceled")
    XCTAssertEqual(checkout.sale.payments.first?.status, "failed")
    XCTAssertEqual(paymentStatusLabel(checkout.sale.payments.first?.status ?? ""), "Declined")
    XCTAssertEqual(checkout.declined?.cardLabel, "Visa •••• 4242")
    XCTAssertEqual(checkout.dueCents, 1080)
  }

  func testADeclineStripeStillHoldsOpenIsReleased() async {
    let api = ScriptedSaleAPI()
    let card = PosSalePayment(
      id: "pay1", method: "card_present", amountCents: 1080, tipCents: 0, status: "pending", cardBrand: nil,
      last4: nil, changeCents: 0, readerID: nil, failureMessage: nil)
    let canceled = PosSalePayment(
      id: "pay1", method: "card_present", amountCents: 1080, tipCents: 0, status: "canceled", cardBrand: nil,
      last4: nil, changeCents: 0, readerID: nil, failureMessage: nil)
    api.answers = [
      .success(answer(due: 1080, payment: card, secret: "pi_12345678abc_secret_abcdefgh", intent: "pi_12345678abc")),
      .success(answer(due: 1080, payment: card)),
      .success(answer(due: 1080, payment: canceled)),
    ]
    let collector = SimulatedCardCollector(delay: .zero) {
      .failed(paymentIntentID: $0.paymentIntentID, message: "The card was removed too soon.", code: nil)
    }
    _ = await collector.connect(hostID: "h1", kind: .simulated, sessions: NoSessions())
    let checkout = Checkout(api: api, opened: opened, settings: PosRegisterSettings(), sleep: { _ in })
    await checkout.payCard(DeviceReaderService(collector))
    XCTAssertEqual(api.steps.map { $0.0.action }, ["card-present-sdk", "status", "cancel"])
    XCTAssertEqual(checkout.dueCents, 1080)
  }

  /// Apple's payment sheet closed (its X, after its own "Reader Timeout" and Try Again: the SDK's `CANCELED_BY_READER`,
  /// AGL-4061): back to the tenders, the payment released, no "Not paid" step, no declined receipt, nobody told.
  func testClosingTheTapToPaySheetGoesBackToTheTendersNotADecline() async {
    let api = ScriptedSaleAPI()
    let card = PosSalePayment(
      id: "pay1", method: "card_present", amountCents: 1080, tipCents: 0, status: "pending", cardBrand: nil,
      last4: nil, changeCents: 0, readerID: nil, failureMessage: nil)
    let canceled = PosSalePayment(
      id: "pay1", method: "card_present", amountCents: 1080, tipCents: 0, status: "canceled", cardBrand: nil,
      last4: nil, changeCents: 0, readerID: nil, failureMessage: nil)
    api.answers = [
      .success(answer(due: 1080, payment: card, secret: "pi_12345678abc_secret_abcdefgh", intent: "pi_12345678abc")),
      .success(answer(due: 1080, payment: canceled)),
    ]
    // What the SDK path makes of the closed sheet, then handed to the register as that reader's answer.
    let closed = await collectCardPayment(
      CanceledByReaderPort(),
      CardCollectRequest(paymentIntentID: "pi_12345678abc", clientSecret: "pi_12345678abc_secret_abcdefgh", amountCents: 1080),
      readerDeviceType: "TAP_TO_PAY_DEVICE")
    XCTAssertEqual(closed, .canceled(paymentIntentID: "pi_12345678abc"))
    let collector = SimulatedCardCollector(delay: .zero) { _ in closed }
    _ = await collector.connect(hostID: "h1", kind: .simulated, sessions: NoSessions())
    let checkout = Checkout(api: api, opened: opened, settings: PosRegisterSettings(), sleep: { _ in })
    var told: [String] = []
    checkout.onCardNotApproved = { told.append($0) }
    await checkout.payCard(DeviceReaderService(collector))
    XCTAssertEqual(api.steps.map { $0.0.action }, ["card-present-sdk", "cancel"])
    XCTAssertFalse(checkout.showsDeclined)
    XCTAssertNil(checkout.declined)
    XCTAssertEqual(checkout.notice?.message, "The payment was canceled. Nobody was charged.")
    XCTAssertTrue(checkout.canTender)
    XCTAssertEqual(told, [])
    XCTAssertEqual(checkout.dueCents, 1080)
  }

  /// Apple 5.9: a reader that timed out is its own outcome on the not-paid step, worded as a timeout; nothing was charged
  /// (the payment Stripe still held open is released).
  func testADeviceReaderTimeoutIsToldAsATimeoutAndNothingIsCharged() async {
    let api = ScriptedSaleAPI()
    let card = PosSalePayment(
      id: "pay1", method: "card_present", amountCents: 1080, tipCents: 0, status: "pending", cardBrand: nil,
      last4: nil, changeCents: 0, readerID: nil, failureMessage: nil)
    let canceled = PosSalePayment(
      id: "pay1", method: "card_present", amountCents: 1080, tipCents: 0, status: "canceled", cardBrand: nil,
      last4: nil, changeCents: 0, readerID: nil, failureMessage: nil)
    api.answers = [
      .success(answer(due: 1080, payment: card, secret: "pi_12345678abc_secret_abcdefgh", intent: "pi_12345678abc")),
      .success(answer(due: 1080, payment: card)),
      .success(answer(due: 1080, payment: canceled)),
    ]
    let collector = SimulatedCardCollector(delay: .zero) {
      .failed(paymentIntentID: $0.paymentIntentID, message: "The payment timed out.", code: "CARD_READ_TIMED_OUT")
    }
    _ = await collector.connect(hostID: "h1", kind: .simulated, sessions: NoSessions())
    let checkout = Checkout(api: api, opened: opened, settings: PosRegisterSettings(), sleep: { _ in })
    var told: [String] = []
    checkout.onCardNotApproved = { told.append($0) }
    await checkout.payCard(DeviceReaderService(collector))
    XCTAssertEqual(api.steps.map { $0.0.action }, ["card-present-sdk", "status", "cancel"])
    XCTAssertTrue(checkout.showsDeclined)
    XCTAssertEqual(checkout.declined?.timedOut, true)
    XCTAssertEqual(
      checkout.declined?.notice, "The payment timed out. Nothing was charged. Try again, or take the payment another way.")
    XCTAssertTrue(
      checkout.declined?.receipt(store: "S", money: { posMoney($0, currency: "usd") }).contains("Card payment timed out")
        == true)
    XCTAssertEqual(told, ["$10.80"], "told when away, as a decline is")
    XCTAssertEqual(checkout.dueCents, 1080)
    checkout.takePaymentAnotherWay()
    XCTAssertTrue(checkout.canTender, "try again, or another tender")
  }

  /// A confirm whose answer timed out may still have gone through: the server's read of Stripe settles it as paid.
  func testATimeoutTheServerReadsAsPaidIsPaid() async {
    let api = ScriptedSaleAPI()
    let card = PosSalePayment(
      id: "pay1", method: "card_present", amountCents: 1080, tipCents: 0, status: "pending", cardBrand: nil,
      last4: nil, changeCents: 0, readerID: nil, failureMessage: nil)
    let settled = PosSalePayment(
      id: "pay1", method: "card_present", amountCents: 1080, tipCents: 0, status: "succeeded", cardBrand: "visa",
      last4: "4242", changeCents: 0, readerID: nil, failureMessage: nil)
    api.answers = [
      .success(answer(due: 1080, payment: card, secret: "pi_12345678abc_secret_abcdefgh", intent: "pi_12345678abc")),
      .success(answer(due: 0, payment: settled, completed: true)),
    ]
    let collector = SimulatedCardCollector(delay: .zero) {
      .failed(paymentIntentID: $0.paymentIntentID, message: "The payment timed out.", code: "REQUEST_TIMED_OUT")
    }
    _ = await collector.connect(hostID: "h1", kind: .simulated, sessions: NoSessions())
    let checkout = Checkout(api: api, opened: opened, settings: PosRegisterSettings(), sleep: { _ in })
    await checkout.payCard(DeviceReaderService(collector))
    XCTAssertEqual(checkout.step, .receipt(changeCents: 0))
    XCTAssertNil(checkout.declined)
  }

  /// Apple 5.8: the card step reads the device reader's processing, from the read until the outcome.
  func testTheCardStepSeesTheReaderProcessingAfterTheRead() async {
    let collector = SimulatedCardCollector(delay: .zero, processingDelay: .milliseconds(200))
    _ = await collector.connect(hostID: "h1", kind: .simulated, sessions: NoSessions())
    let service = DeviceReaderService(collector)
    XCTAssertFalse(service.processing)
    let request = CardCollectRequest(
      paymentIntentID: "pi_12345678abc", clientSecret: "pi_12345678abc_secret_abcdefgh", amountCents: 1080)
    let collecting = Task { await collector.collect(request) }
    var seen = false
    for _ in 0..<100 where !seen {
      try? await Task.sleep(for: .milliseconds(5))
      seen = service.processing
    }
    _ = await collecting.value
    XCTAssertTrue(seen)
    XCTAssertFalse(service.processing)
  }

  func testAnIntentForAnotherAmountIsNeverCollected() async {
    let api = ScriptedSaleAPI()
    let card = PosSalePayment(
      id: "pay1", method: "card-present-sdk", amountCents: 9999, tipCents: 0, status: "pending", cardBrand: nil,
      last4: nil, changeCents: 0, readerID: nil, failureMessage: nil)
    api.answers = [
      .success(answer(due: 1080, payment: card, secret: "pi_12345678abc_secret_abcdefgh", intent: "pi_12345678abc")),
      .success(answer(due: 1080, payment: nil)),
    ]
    let collector = SimulatedCardCollector(delay: .zero)
    _ = await collector.connect(hostID: "h1", kind: .simulated, sessions: NoSessions())
    let checkout = Checkout(api: api, opened: opened, settings: PosRegisterSettings(), sleep: { _ in })
    await checkout.payCard(DeviceReaderService(collector))
    XCTAssertEqual(checkout.notice?.message, "The amount to charge does not match the register. Start the payment again.")
    XCTAssertEqual(api.steps.map { $0.0.action }, ["card-present-sdk", "cancel"])
  }
}

private struct NoSessions: CardReaderSessionSource {
  func session(hostID: String) async throws -> CardReaderSession {
    CardReaderSession(secret: "pst_test", locationID: "tml_test", merchantDisplayName: "Store", testMode: true)
  }
}

/// The SDK as Tap to Pay on iPhone answers when its sheet is closed: the intent loads, the collection is canceled on
/// the reader (`SCPErrorCanceledByReader`, 2021, named by `terminalCancelAndTimeoutErrorNames`).
@MainActor
private final class CanceledByReaderPort: TerminalPaymentPort {
  func retrieve(clientSecret: String) async -> Result<TerminalIntent, TerminalError> {
    .success(TerminalIntent(id: "pi_12345678abc", status: "requires_payment_method", amountCents: 1080))
  }
  func collect(intentID: String, skipTipping: Bool) async -> Result<TerminalIntent, TerminalError> {
    .failure(TerminalError(code: terminalCancelAndTimeoutErrorNames[2021] ?? ""))
  }
  func confirm(intentID: String) async -> Result<TerminalIntent, TerminalError> {
    .failure(TerminalError(code: "UNEXPECTED"))
  }
}
