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

/// How long to wait before each of the first re-checks while Stripe checks the owner's details: about a minute and a half
/// in all, which is usually enough.
let paymentsRecheckDelays: [Duration] = [.seconds(3), .seconds(6), .seconds(12), .seconds(24), .seconds(48)]
/// After those, how often to ask again while Stripe is still checking (it can take a few minutes more).
let paymentsRecheckEvery: Duration = .seconds(30)
/// How long one run of re-checks keeps asking in all; after it the row says Stripe is still checking and offers Check
/// again, rather than claiming to check.
let paymentsRecheckCeiling: Duration = .seconds(15 * 60)

/// Every wait of one run of re-checks: the fast start, then every `every`, while the waits stay within `ceiling`.
func paymentsRecheckWaits(
  fast: [Duration] = paymentsRecheckDelays, every: Duration = paymentsRecheckEvery, ceiling: Duration = paymentsRecheckCeiling
) -> [Duration] {
  var waits: [Duration] = []
  var total = Duration.zero
  for wait in fast {
    guard total + wait <= ceiling else { return waits }
    waits.append(wait)
    total += wait
  }
  guard every > .zero else { return waits }
  while total + every <= ceiling {
    waits.append(every)
    total += every
  }
  return waits
}

/// How a run of re-checks ended.
enum PaymentsRecheckEnd: Equatable {
  /// The store can take cards.
  case ready
  /// Stripe answered something other than "still checking" (it needs details, or there is nothing to check), or the
  /// person may not ask (only the owner may).
  case answered
  /// Stripe was still checking when the waits ran out: the row says so and offers Check again.
  case waitedOut
  /// The screen went away or the app left the foreground.
  case cancelled
}

/// Asks Stripe for the store's account now (so readiness never waits on Stripe's webhook), then reads readiness again.
/// While Stripe is still checking details already sent, asks again after each of `waits`. `sync` is the owner's check;
/// anyone else is refused, and readiness is still read. A check that does not get through keeps what Stripe said last,
/// so one dropped request never ends the wait. Twin of the Android app's `recheckPayments`.
@MainActor
func recheckPayments(
  sync: () async throws -> PaymentsSetupStatus,
  readiness: () async throws -> TerminalReadiness,
  onChecking: (Bool) -> Void,
  onStatus: (PaymentsSetupStatus) -> Void,
  onReadiness: (TerminalReadiness) -> Void,
  waits: [Duration] = paymentsRecheckWaits(),
  sleep: (Duration) async throws -> Void = { try await Task.sleep(for: $0) }
) async -> PaymentsRecheckEnd {
  var known: PaymentsSetupStatus?
  for wait in [Duration.zero] + waits {
    if wait > .zero {
      do { try await sleep(wait) } catch { return .cancelled }
    }
    if Task.isCancelled { return .cancelled }
    onChecking(true)
    if let status = try? await sync() {
      known = status
      onStatus(status)
    }
    let ready = try? await readiness()
    if let ready { onReadiness(ready) }
    onChecking(false)
    if Task.isCancelled { return .cancelled }
    if ready?.merchantReady == true { return .ready }
    guard known?.stripeChecking == true else { return .answered }
  }
  return .waitedOut
}

/// The "Payments set up" row's chip and sentence, and whether it offers Set up payments.
struct PaymentsSetupLine: Equatable {
  let chip: String
  let tone: AglynTone
  let detail: String?
  let offersSetUp: Bool
  /// Stripe was still checking when the re-checks ran out: Check again asks once more.
  let offersCheckAgain: Bool

  init(chip: String, tone: AglynTone, detail: String?, offersSetUp: Bool, offersCheckAgain: Bool = false) {
    self.chip = chip
    self.tone = tone
    self.detail = detail
    self.offersSetUp = offersSetUp
    self.offersCheckAgain = offersCheckAgain
  }

  /// From the store's readiness (the one source of truth: the readers route's `merchantReady`), what Stripe last
  /// said, whether it is being asked again right now, and whether the re-checks ran out while Stripe was still checking.
  init(merchantReady: Bool, status: PaymentsSetupStatus?, checking: Bool, waitedOut: Bool = false) {
    if merchantReady {
      self.init(chip: "Ready", tone: .success, detail: nil, offersSetUp: false)
    } else if status?.needsDetails == true {
      self.init(
        chip: "Needed", tone: .warning, detail: "Stripe needs a few more details. Continue with Set up payments.",
        offersSetUp: true)
    } else if status?.stripeChecking == true, waitedOut, !checking {
      self.init(
        chip: "Pending", tone: .info, detail: "Stripe is still checking your details. Check again in a few minutes.",
        offersSetUp: false, offersCheckAgain: true)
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
