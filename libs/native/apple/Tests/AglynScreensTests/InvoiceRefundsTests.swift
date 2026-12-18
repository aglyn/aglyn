// Copyright 2026 Aglyn LLC
// SPDX-License-Identifier: Apache-2.0

import XCTest

@testable import AglynCore
@testable import AglynScreens
import AglynUI

/// Refunds in billing history (AGL-4331): a refund outranks `paid` on the owner's and the staff Invoices lists, as the
/// console's `invoiceStatusChip` words it, and each refund is its own row with its receipt.
/// Kotlin replays the same (InvoiceRefundsTest).
@MainActor
final class InvoiceRefundsTests: XCTestCase {
  private func json(_ text: String) throws -> JSONValue { try XCTUnwrap(JSONValue.decode(Data(text.utf8))) }

  private func spec(_ id: String) throws -> ScreenSpec { try XCTUnwrap(CoreScreens.specs.first { $0.id == id }) }

  /// The badges a row shows, picked as `ListRow` picks them.
  private func badges(_ list: BlockSpec, _ scope: JSONValue) -> [String] {
    list["badges"].array.compactMap { badge in
      guard ScreenValues.condition(badge["when"]?.stringValue, in: scope) else { return nil }
      let text = ScreenValues.render(badge["text"]?.stringValue ?? "", in: scope)
      return text.isEmpty ? nil : "\(text)|\(toneFor(badge, value: text, in: scope))"
    }
  }

  private let paid = #"{"number":"A-1","status":"paid","currency":"usd","paidCents":1918,"refundedCents":0,"refunds":[]}"#
  private let whole = #"{"number":"A-2","status":"paid","currency":"usd","paidCents":1918,"refundedCents":1918,"receiptUrl":"https://pay.stripe.com/r/1","refunds":[{"id":"re_1","amountCents":1918,"currency":"usd","created":"2026-12-17T10:00:00Z","status":"succeeded","receiptUrl":"https://pay.stripe.com/r/1"}]}"#
  private let part = #"{"number":"A-3","status":"paid","currency":"usd","paidCents":4900,"refundedCents":500,"receiptUrl":"https://pay.stripe.com/r/2","refunds":[{"id":"re_2","amountCents":500,"currency":"usd","created":"2026-12-16T10:00:00Z","status":"pending","receiptUrl":"https://pay.stripe.com/r/2"}]}"#
  private let older = #"{"number":"A-4","status":"open","currency":"usd"}"#

  func testARefundOutranksPaidOnBothInvoiceLists() throws {
    for id in ["core.billing.invoices", "core.staff.org"] {
      let list = try XCTUnwrap(try spec(id).blocks.first {
        $0.type == "list" && ($0["title"]?.stringValue == "Invoices" || $0["load"]?.stringValue == "invoices")
      })
      func row(_ text: String) throws -> JSONValue { ScreenContext.with([:], item: try json(text)) }
      XCTAssertEqual(badges(list, try row(paid)), ["Paid|\(AglynTone.success)"], id)
      XCTAssertEqual(badges(list, try row(whole)), ["Refunded|\(AglynTone.error)"], id)
      let amount = ScreenValues.formatted(.number(500), as: "cents/item.currency", in: try row(part))
      XCTAssertEqual(badges(list, try row(part)), ["Partly refunded · \(amount)|\(AglynTone.warning)"], id)
      XCTAssertEqual(badges(list, try row(older)), ["Open|\(AglynTone.warning)"], id)
    }
  }

  func testTheRefundRowsListEachRefundUnderItsInvoice() throws {
    for (id, items) in [("core.billing.invoices", "data.invoices.invoices"), ("core.staff.org", "data.billing.invoices")] {
      let list = try XCTUnwrap(try spec(id).blocks.first { $0.type == "list" && $0["title"]?.stringValue == "Refunds" })
      XCTAssertEqual(list["items"]?.stringValue, items)
      let invoices = try json("[\(paid),\(whole),\(part)]")
      func nest(_ rows: JSONValue) -> JSONValue {
        items.split(separator: ".").reversed().reduce(rows) { inner, key in .object([String(key): inner]) }
      }
      XCTAssertTrue(ScreenValues.condition(list["when"]?.stringValue, in: nest(invoices)), id)
      XCTAssertFalse(ScreenValues.condition(list["when"]?.stringValue, in: nest(try json("[\(paid)]"))), id)
      let rows = ScreenValues.flatten(ScreenValues.rows(invoices), through: list["flatten"]?.stringValue ?? "")
      XCTAssertEqual(rows.count, 2)
      let first = ScreenContext.with(nest(invoices), item: rows[0])
      XCTAssertEqual(ScreenValues.render(list["primary"]?.stringValue ?? "", in: first), "Refund · A-2")
      XCTAssertTrue(ScreenValues.render(list["trailing"]?.stringValue ?? "", in: first).hasPrefix("−"))
      XCTAssertEqual(badges(list, first), ["Refund|\(AglynTone.info)"])
      XCTAssertEqual(badges(list, ScreenContext.with(nest(invoices), item: rows[1])), ["Refund pending|\(AglynTone.warning)"])
    }
  }
}
