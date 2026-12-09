// Copyright 2026 Aglyn LLC
// SPDX-License-Identifier: Apache-2.0

import AglynContracts
import Foundation
import XCTest

@testable import AglynCommercePlugin

/// A choice priced in your quote, held to the same cases as `product-modifiers.spec.ts`
/// ("a choice priced in your quote"): no price of its own, never rung up at $0.
final class QuotedAddOnsTests: XCTestCase {
  private let back = ProductModifierOption(id: "back", name: "Full back wall", priceCents: 0, quoted: true)
  private let side = ProductModifierOption(id: "side", name: "Side wall", priceCents: 7500)
  private var walls: ProductModifierGroup {
    ProductModifierGroup(id: "walls", max: 2, min: 0, name: "Walls", online: true, options: [back, side])
  }

  func testSavesWithNoPriceAndIsRefusedWithAny() {
    XCTAssertNil(modifierGroupsProblem([walls]))
    var priced = back
    priced.priceCents = 15000
    let refusal =
      "“Full back wall” is priced in your quote, so it takes no price: set it to $0 or turn off Priced in your quote"
    XCTAssertEqual(
      modifierGroupsProblem([ProductModifierGroup(id: "walls", max: 1, min: 0, name: "Walls", options: [priced])]), refusal)
    var byVariant = back
    byVariant.priceCentsByVariant = ["large": 9000]
    XCTAssertEqual(
      modifierGroupsProblem([ProductModifierGroup(id: "walls", max: 1, min: 0, name: "Walls", options: [byVariant])]), refusal)
  }

  func testIsRefusedAtTheRegisterAndAddsNothing() {
    XCTAssertEqual(modifierOptionPriceCents(back, variantID: "large"), 0)
    let picks = [ModifierSelection(groupId: "walls", optionId: "back"), ModifierSelection(groupId: "walls", optionId: "side")]
    XCTAssertEqual(
      resolveLineModifiers("Canopy", [walls], picks), .refused("Full back wall is priced in a quote: make a quote for it instead."))
    XCTAssertEqual(
      resolveLineModifiers("Canopy", [walls], [picks[1]]),
      .ok([LineModifier(groupID: "walls", optionID: "side", group: "Walls", name: "Side wall", priceCents: 7500)], extraCents: 7500))
  }

  func testRidesAStaffQuoteAtNoPrice() {
    let chosen = resolveLineModifiers(
      "Canopy", [walls], [ModifierSelection(groupId: "walls", optionId: "back")], allowQuoted: true)
    XCTAssertEqual(
      chosen,
      .ok([LineModifier(groupID: "walls", optionID: "back", group: "Walls", name: "Full back wall", priceCents: 0)], extraCents: 0))
    XCTAssertEqual(quoteModifierOptionLabel(back, variantID: nil), "Full back wall (priced in your quote)")
  }
}
