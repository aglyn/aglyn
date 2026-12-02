// Copyright 2026 Aglyn LLC
// SPDX-License-Identifier: Apache-2.0

import AuthenticationServices
import SwiftUI

extension WebAuthenticationSession {
  /// Opens a page someone else hosts (Stripe Checkout, Stripe's Customer
  /// Portal) in the platform's secure in-app browser sheet, never a web view
  /// of ours, and returns once the person closes it or the page hands back
  /// to `aglyn://`. The console opens the same pages in a browser tab.
  ///
  /// Answers the `aglyn://` address the page handed back with (Stripe's
  /// onboarding says `done` or `refresh` there), or nil when the person
  /// closed the sheet.
  @MainActor @discardableResult
  public func openHostedPage(_ url: URL) async -> URL? {
    try? await authenticate(using: url, callbackURLScheme: "aglyn", preferredBrowserSession: .shared)
  }
}

/// A page that handed back to the app asked for a fresh link (`?connect=refresh`, AGL-4061): the one it was opened with had
/// expired or been used.
public func hostedPageAsksRefresh(_ url: URL?) -> Bool {
  guard let url, let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems else { return false }
  return items.contains { $0.value == "refresh" }
}
