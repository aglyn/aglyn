// Copyright 2026 Aglyn LLC
// SPDX-License-Identifier: Apache-2.0

import AglynUI
import Foundation

// MARK: Deciding sales tax before the first sale (AGL-4061)

/*
 * A store that never chose how it handles sales tax has every sale refused by
 * the server. The refusal stays; these say so before any tap: the Card readers
 * screen's "Sales tax" row and the notice above Charge. The answer is the
 * server's (`taxDecided` and `canDecideTax` on the readers status and the
 * register context), the same one every sale is refused on. Twin of the
 * Android app's `SalesTaxStep.kt` and the console's `commerce-tax-step.ts`.
 */

/// The Aglyn app's Taxes screen (`commerce.tax`, Resources/commerce-store.screens.json), which this app reaches too.
let commerceTaxScreen = "commerce.tax"

let decideSalesTaxLabel = "Decide sales tax"
let askOwnerSalesTaxText = "Ask the store owner to set up sales tax."
let registerTaxUndecidedText = "This store has not set up sales tax yet, so the register can’t take a sale."

/// What the server says about the store's sales tax, as the register and Card readers read it.
struct SalesTaxStanding: Equatable {
  /// The store has decided; nil when the server does not say (an older console), which draws nothing.
  var decided: Bool?
  /// This person may decide it ("Edit the site", the permission that writes the store's tax settings).
  var canDecide: Bool
  /// Decided, but the register refuses every sale anyway (AGL-2145: Stripe Tax, or Manual with no store address), in
  /// the server's refusal words; nil when the register can take a sale.
  var refusal: String?

  init(decided: Bool? = nil, canDecide: Bool = false, refusal: String? = nil) {
    self.decided = decided
    self.canDecide = canDecide
    self.refusal = refusal?.isEmpty == true ? nil : refusal
  }

  /// Not yet one the register can sell under: undecided, or decided on something it refuses. Worth asking again.
  var needsDeciding: Bool { decided == false || (decided == true && refusal != nil) }
}

/// The Card readers screen's "Sales tax" row. Information only: card readiness and Tap to Pay never read it.
struct SalesTaxRow: Equatable {
  let ready: Bool
  let detail: String?
  /// Offers "Decide sales tax".
  let decides: Bool

  var chip: String { ready ? "Ready" : "Needed" }
  var tone: AglynTone { ready ? .success : .warning }

  /// Nil while the server does not say.
  init?(_ standing: SalesTaxStanding) {
    guard let decided = standing.decided else { return nil }
    if decided, let refusal = standing.refusal {
      ready = false
      detail = refusal
      decides = standing.canDecide
    } else if decided {
      ready = true
      detail = nil
      decides = false
    } else if standing.canDecide {
      ready = false
      detail = "Decide how this store handles sales tax before its first sale."
      decides = true
    } else {
      ready = false
      detail = askOwnerSalesTaxText
      decides = false
    }
  }
}

/// The register's notice above Charge while the store has not decided; nil once it has, or while the server does not say.
struct RegisterTaxNotice: Equatable {
  let text: String
  /// Carries "Decide sales tax".
  let decides: Bool

  init?(_ standing: SalesTaxStanding) {
    if standing.decided == true, let refusal = standing.refusal {
      text = refusal
      decides = standing.canDecide
      return
    }
    guard standing.decided == false else { return nil }
    decides = standing.canDecide
    text =
      standing.canDecide
      ? "\(registerTaxUndecidedText) Decide how it handles sales tax first."
      : "\(registerTaxUndecidedText) \(askOwnerSalesTaxText)"
  }
}
