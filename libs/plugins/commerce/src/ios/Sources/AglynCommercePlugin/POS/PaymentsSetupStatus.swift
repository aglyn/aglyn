// Copyright 2026 Aglyn LLC
// SPDX-License-Identifier: Apache-2.0

import AglynCore
import AglynUI
import Foundation

// MARK: Coming back from Stripe's payments setup (AGL-4061)

/// What Stripe says about the store's account now, from the connect route's status check (`sync`): it re-reads the
/// account from Stripe and records it, so readiness never waits on Stripe's webhook. Creates nothing, mints no link.
struct PaymentsSetupStatus: Equatable {
  var chargesEnabled = false
  /// Stripe needs more from the owner (`currently_due` or `past_due`), which only its own form can take.
  var needsDetails = false
  /// The owner has been through Stripe's form at least once.
  var detailsSubmitted = false
  /// Stripe is still checking what the owner sent (`pending_verification`).
  var verifying = false

  init(chargesEnabled: Bool = false, needsDetails: Bool = false, detailsSubmitted: Bool = false, verifying: Bool = false) {
    self.chargesEnabled = chargesEnabled
    self.needsDetails = needsDetails
    self.detailsSubmitted = detailsSubmitted
    self.verifying = verifying
  }

  init(_ body: JSONValue?) {
    func flag(_ key: String) -> Bool { body?[key] == .bool(true) }
    self.init(
      chargesEnabled: flag("chargesEnabled"), needsDetails: flag("needsDetails"), detailsSubmitted: flag("detailsSubmitted"),
      verifying: flag("verifying"))
  }

  /// Stripe is still deciding on details already sent: worth asking again in a moment.
  var stripeChecking: Bool { !chargesEnabled && !needsDetails && (verifying || detailsSubmitted) }
}

extension PaymentsSetupAPI {
  /// Stripe's onboarding page for the app: it hands back to `aglyn://`, which closes the secure browser by itself.
  func appSetupPage() async throws -> URL? {
    let answer = try await api.request(
      commerceConnectRoute, method: .post, body: ["hostId": .string(hostID), "returnTo": "app"])
    guard let text = answer?["url"]?.stringValue, let url = URL(string: text), url.scheme == "https" else { return nil }
    return url
  }

  /// Asks Stripe for the account now and records it (the route's `sync`). Only the owner may; anyone else is refused.
  func sync() async throws -> PaymentsSetupStatus {
    PaymentsSetupStatus(
      try await api.request(commerceConnectRoute, method: .post, body: ["hostId": .string(hostID), "sync": .bool(true)]))
  }
}

/// How Stripe's onboarding came back to the app.
enum PaymentsSetupReturn: Equatable {
  /// The owner finished or left Stripe's form.
  case done
  /// The link had expired or was already used: a fresh one continues.
  case refresh
}

/// The return the console's route handed the secure browser (`aglyn://payments/setup?connect=…`); nil when the person
/// closed the browser themselves, or for any other address.
func paymentsSetupReturn(_ url: URL?) -> PaymentsSetupReturn? {
  guard let url, url.scheme == "aglyn", url.host() == "payments", url.path() == "/setup",
    let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems
  else { return nil }
  return items.first { $0.name == "connect" }?.value == "refresh" ? .refresh : .done
}

/// How many fresh links one press follows after `refresh`, so a link that keeps failing never loops.
let paymentsSetupRefreshLimit = 2

/// How long to wait before each re-check while Stripe checks the owner's details: about a minute and a half in all.
let paymentsRecheckDelays: [Duration] = [.seconds(3), .seconds(6), .seconds(12), .seconds(24), .seconds(48)]

/// The "Payments set up" row's chip and sentence, and whether it offers Set up payments.
struct PaymentsSetupLine: Equatable {
  let chip: String
  let tone: AglynTone
  let detail: String?
  let offersSetUp: Bool

  init(chip: String, tone: AglynTone, detail: String?, offersSetUp: Bool) {
    self.chip = chip
    self.tone = tone
    self.detail = detail
    self.offersSetUp = offersSetUp
  }

  /// From the store's readiness (the one source of truth: the readers route's `merchantReady`), what Stripe last
  /// said, and whether it is being asked again right now.
  init(merchantReady: Bool, status: PaymentsSetupStatus?, checking: Bool) {
    if merchantReady {
      self.init(chip: "Ready", tone: .success, detail: nil, offersSetUp: false)
    } else if status?.needsDetails == true {
      self.init(
        chip: "Needed", tone: .warning, detail: "Stripe needs a few more details. Continue with Set up payments.",
        offersSetUp: true)
    } else if status?.stripeChecking == true {
      self.init(
        chip: "Checking…", tone: .info, detail: "Stripe is checking your details. This usually takes a minute.",
        offersSetUp: false)
    } else if checking {
      self.init(chip: "Checking…", tone: .info, detail: nil, offersSetUp: false)
    } else {
      self.init(chip: "Needed", tone: .warning, detail: "Finish payments setup to take cards.", offersSetUp: true)
    }
  }
}
