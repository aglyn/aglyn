// Copyright 2026 Aglyn LLC
// SPDX-License-Identifier: Apache-2.0

import AglynContracts
import Foundation
import XCTest

@testable import AglynCommercePlugin

/// A group offered only with a choice in an earlier group, held to the same cases as
/// `product-builder-steps.spec.tsx` ("only show when"): hidden until its choice is picked, not asked while hidden, a
/// pick in it refused, and its picks dropped when the choice is taken back.
final class OnlyWhenAddOnsTests: XCTestCase {
  private var walls: ProductModifierGroup {
    ProductModifierGroup(
      id: "walls", max: 1, min: 0, name: "Walls", online: true,
      options: [
        ProductModifierOption(id: "none", name: "No wall", priceCents: 0),
        ProductModifierOption(id: "back", name: "Back wall", priceCents: 9000),
      ])
  }
  private var print: ProductModifierGroup {
    ProductModifierGroup(
      id: "print", max: 1, min: 1, name: "Wall print", online: true,
      options: [ProductModifierOption(id: "one", name: "One side", priceCents: 5000)],
      showWhen: ProductModifierGroupCondition(groupId: "walls", optionIds: ["back"]))
  }
  private func pick(_ group: String, _ option: String) -> ModifierSelection { ModifierSelection(groupId: group, optionId: option) }

  func testWaitsForItsChoice() {
    XCTAssertEqual(shownModifierGroups([walls, print], []).map(\.id), ["walls"])
    XCTAssertEqual(shownModifierGroups([walls, print], [pick("walls", "none")]).map(\.id), ["walls"])
    XCTAssertEqual(shownModifierGroups([walls, print], [pick("walls", "back")]).map(\.id), ["walls", "print"])
    XCTAssertEqual(withoutHiddenPicks([walls, print], [pick("walls", "none"), pick("print", "one")]), [pick("walls", "none")])
  }

  func testSavesOnlyOnAnEarlierGroupOfItsChoices() {
    XCTAssertNil(modifierGroupsProblem([walls, print]))
    XCTAssertEqual(modifierGroupsProblem([print, walls]), "“Wall print” can only depend on a group of choices above it")
    var stale = print
    stale.showWhen = ProductModifierGroupCondition(groupId: "walls", optionIds: ["gone"])
    XCTAssertEqual(modifierGroupsProblem([walls, stale]), "Choose which “Walls” choices show “Wall print”")
  }

  func testIsAskedOnlyWhenShownAndRefusedWhenNot() {
    XCTAssertEqual(resolveLineModifiers("Tent", [walls, print], []), .ok([], extraCents: 0))
    XCTAssertEqual(resolveLineModifiers("Tent", [walls, print], [pick("walls", "back")]), .refused("Choose wall print for Tent."))
    XCTAssertEqual(
      resolveLineModifiers("Tent", [walls, print], [pick("print", "one")]), .refused("Wall print on Tent goes with Back wall."))
    if case .ok(_, let extra) = resolveLineModifiers("Tent", [walls, print], [pick("walls", "back"), pick("print", "one")]) {
      XCTAssertEqual(extra, 14000)
    } else {
      XCTFail("a wall and its print ring up")
    }
  }

  func testReadsTheConditionFromTheProduct() {
    let groups = modifierGroups([
      ["id": "walls", "name": "Walls", "min": 0, "max": 1, "options": [["id": "back", "name": "Back wall", "priceCents": 9000]]],
      [
        "id": "print", "name": "Wall print", "min": 1, "max": 1,
        "showWhen": ["groupId": "walls", "optionIds": ["back"]],
        "options": [["id": "one", "name": "One side", "priceCents": 5000]],
      ],
    ])
    XCTAssertEqual(groups.last?.showWhen, ProductModifierGroupCondition(groupId: "walls", optionIds: ["back"]))
  }
}
