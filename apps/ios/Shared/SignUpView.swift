// Copyright 2026 Aglyn LLC
// SPDX-License-Identifier: Apache-2.0

import AglynCore
import AglynUI
import AuthenticationServices
import SwiftUI

/// Creating an account, as the console's `/signup` does: name, workspace name, email and password; the Terms of
/// Service and Privacy Policy agreed to; the optional product-updates opt-in; and the provider doors below, which the
/// same agreement gates.
struct SignUpView: View {
  @Environment(AppModel.self) private var model
  @State private var firstName = ""
  @State private var lastName = ""
  @State private var organization = ""
  @State private var email = ""
  @State private var password = ""
  @State private var confirm = ""
  @State private var consented = false
  @State private var consentError = false
  @State private var marketing = false
  @State private var tried = false
  @State private var busy = false
  @State private var submitting = false
  @State private var error: String?
  @State private var paused: String?

  private var flow: AuthFlow { model.authFlow }

  private var problems: [String?] {
    [
      SignUpRules.firstName(firstName), SignUpRules.lastName(lastName), SignUpRules.organization(organization),
      SignUpRules.email(email), SignUpRules.password(password), SignUpRules.confirm(confirm, password: password),
    ]
  }

  var body: some View {
    AuthCard(
      "Sign up",
      subtitle: flow.plan?.signUpHeadline ?? "Create a new \(model.brandName) account"
    ) {
      if let paused {
        AglynAuthNotice(
          "New signups are temporarily paused — \(paused)", systemImage: "exclamationmark.triangle", tone: .warning
        )
        .accessibilityIdentifier("sign-up-paused")
      }
      if flow.consentBounceUID != nil {
        AglynAuthNotice(
          "Looks like you’re new here — please accept the Terms of Service and Privacy Policy, then continue with the same sign-in button to finish setting up your account.",
          systemImage: "info.circle", tone: .info)
      }
      // Someone who used Sign in with Apple (or Google) on the sign-in screen and turned out to be new is only asked to
      // accept the terms and press their provider again: the provider already gave the name and address, so the form is
      // not shown (App Review guideline 4, Sign in with Apple).
      if !bounced {
        HStack(alignment: .top, spacing: 12) {
          AuthField(
            label: "First name", text: $firstName, content: .name, message: tried ? problems[0] : nil,
            identifier: "sign-up-first-name")
          AuthField(
            label: "Last name", text: $lastName, content: .familyName, message: tried ? problems[1] : nil,
            identifier: "sign-up-last-name")
        }
        AuthField(
          label: "Organization name", text: $organization, content: .organization, message: tried ? problems[2] : nil,
          supporting: WorkspaceName.helper(workspaceDomain: model.config?.workspaceDomain ?? "aglyn.com"),
          identifier: "sign-up-organization")
        AuthField(
          label: "Email", text: $email, content: .email, placeholder: "you@example.com",
          message: tried ? problems[3] : nil, identifier: "sign-up-email")
        AuthField(
          label: "Password", text: $password, secure: true, content: .newPassword, message: tried ? problems[4] : nil,
          supporting: SignUpView.passwordHelp, identifier: "sign-up-password")
        AuthField(
          label: "Confirm password", text: $confirm, secure: true, content: .newPassword,
          message: tried ? problems[5] : nil, identifier: "sign-up-confirm")
      }

      AuthCheckRow(
        isOn: $consented, accessibilityLabel: "Agree to the Terms of Service and Privacy Policy",
        identifier: "sign-up-consent"
      ) {
        LegalLinks(lead: "I agree to \(model.brandName)’s").tint(AglynAuthTokens.Colors.textPrimary.color)
      }
      .onChange(of: consented) { if consented { consentError = false } }
      if consentError {
        AglynFieldMessage("Please accept the Terms of Service and Privacy Policy to continue.", isError: true)
          .accessibilityIdentifier("sign-up-consent-error")
      }
      // Below the required acceptance and never part of it: the terms gate the sign-up, this gates nothing.
      AuthCheckRow(isOn: $marketing, accessibilityLabel: "Send me product updates and marketing offers", identifier: "sign-up-marketing") {
        Text(MarketingConsent.text(brand: model.brandName))
      }

      if !bounced {
        AuthPrimaryButton(title: "Next", busy: submitting, enabled: paused == nil, action: submit)
          .accessibilityIdentifier("sign-up-submit")
      }
      if let error { AuthMessage(text: error) }
      ProviderSignInButtons(
        mode: .signUp, enabled: paused == nil, gate: gate, busy: $busy, error: $error, marketing: marketing,
        consented: consented && paused == nil)
    } footer: {
      AuthFooterLine(lead: "Already have an account?", link: "Sign in", identifier: "sign-up-to-sign-in") { flow.reset() }
    }
    .task { paused = await model.signUpService?.signupsPaused() }
  }

  /// Whether this sign-up is the provider bounce: a new account from the sign-in screen sent here only to accept the terms.
  private var bounced: Bool { flow.consentBounceUID != nil }

  /// The password rule (`SignUpRules.password`) as one line under the field.
  static let passwordHelp = "6–30 characters, with a lowercase and an uppercase letter, a number and a symbol."

  /// The agreement every door checks first; false (and said) without it.
  private func gate() -> Bool {
    guard paused == nil else { return false }
    guard consented else {
      consentError = true
      return false
    }
    return true
  }

  private func submit() {
    tried = true
    guard gate(), problems.allSatisfy({ $0 == nil }), !busy else { return }
    busy = true
    submitting = true
    error = nil
    Task {
      do {
        try await model.signUpWithPassword(
          firstName: firstName, lastName: lastName, organization: organization, email: email, password: password,
          marketing: marketing)
      } catch {
        self.error = error.localizedDescription
      }
      busy = false
      submitting = false
    }
  }
}
