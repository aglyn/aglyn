// Copyright 2026 Aglyn LLC
// SPDX-License-Identifier: Apache-2.0

import AglynCore
import AglynPluginHost
import AglynUI
import Foundation
import SwiftUI

// MARK: "Do you charge sales tax?" in Create site (AGL-4061)

/*
 * Commerce's question in Create site's `hostCreateQuestions` zone, as the console asks it
 * (`new-store-tax-question.component.tsx`, rules in `commerce-tax-step.ts`): three answers, the Taxes editor's three
 * modes, nothing chosen, and optional. The answer is sent with the create; the console's server saves it on the new store
 * as the Taxes editor would. Left unanswered, the store decides later, and the register and Card readers ask first.
 */

/// The three answers, by the value the console sends.
enum NewStoreTaxChoice: String, CaseIterable, Equatable {
  case none, manual, stripe
}

/// The console's `NEW_STORE_TAX_COPY`, word for word.
enum NewStoreTaxCopy {
  static let question = "Do you charge sales tax?"
  static let lede = "Your store can’t take a sale until this is decided. You can change it any time in Products → Taxes."
  static let none = "No"
  static let noneHelp = "This store adds no sales tax to any order."
  static let manual = "A fixed rate"
  static let manualHelp = "One rate, charged on sales in your country or state."
  static let stripe = "Stripe Tax"
  static let stripeHelp =
    "Stripe Tax works out the tax for each buyer’s location at checkout. The register can’t calculate it for an in-person sale."
  static let rate = "Rate %"
  static let country = "Country"
  static let state = "State"
  static let later = "Not sure yet? Leave it, and decide in Products → Taxes before your first sale."

  static func title(_ choice: NewStoreTaxChoice) -> String {
    switch choice {
    case .none: none
    case .manual: manual
    case .stripe: stripe
    }
  }

  static func help(_ choice: NewStoreTaxChoice) -> String {
    switch choice {
    case .none: noneHelp
    case .manual: manualHelp
    case .stripe: stripeHelp
    }
  }
}

/// What the question collected. Unanswered is "decide later": nothing is sent.
struct NewStoreTaxAnswer: Equatable {
  var choice: NewStoreTaxChoice
  var pct = ""
  var country = ""
  var state = ""

  private static func upper(_ text: String) -> String { text.trimmingCharacters(in: .whitespacesAndNewlines).uppercased() }

  /// What is wrong with it, in the words the form shows; nil when it can be saved. The console's `newStoreTaxProblem`.
  var problem: String? {
    guard choice == .manual else { return nil }
    let rate = Double(pct.trimmingCharacters(in: .whitespacesAndNewlines))
    guard let rate, rate.isFinite, rate > 0, rate <= 100 else { return "Enter a rate above 0 and up to 100, like 8.25." }
    let country = Self.upper(country)
    guard country.count == 2, country.allSatisfy({ $0.isASCII && $0.isLetter }) else {
      return "Enter the two-letter country code, like US."
    }
    let state = Self.upper(state)
    if !state.isEmpty, !(state.count <= 3 && state.allSatisfy { $0.isASCII && ($0.isLetter || $0.isNumber) }) {
      return "Enter the state code, like TX, or leave it blank."
    }
    return nil
  }

  /// What the create sends, as the console's widget hands it over; nil until it can be saved.
  var json: JSONValue? {
    guard problem == nil else { return nil }
    switch choice {
    case .none, .stripe: return ["choice": .string(choice.rawValue)]
    case .manual:
      return [
        "choice": "manual", "pct": .string(pct.trimmingCharacters(in: .whitespacesAndNewlines)),
        "country": .string(Self.upper(country)), "state": .string(Self.upper(state)),
      ]
    }
  }
}

/// The question, drawn in Create site's zone. It writes nothing; the create sends its answer.
struct NewStoreTaxQuestionWidget: View {
  @Environment(\.createQuestionsZone) private var zone
  @State private var choice: NewStoreTaxChoice?
  @State private var pct = ""
  @State private var country = ""
  @State private var state = ""
  @State private var touched = false

  private var answer: NewStoreTaxAnswer? {
    choice.map { NewStoreTaxAnswer(choice: $0, pct: pct, country: country, state: state) }
  }

  var body: some View {
    if let zone {
      VStack(alignment: .leading, spacing: AglynSpace.one) {
        Text(NewStoreTaxCopy.question).font(AglynFont.headline).accessibilityAddTraits(.isHeader)
        Text(NewStoreTaxCopy.lede).font(AglynFont.subheadline).foregroundStyle(AglynColor.secondaryText)
        ForEach(NewStoreTaxChoice.allCases, id: \.self) { option in
          Button {
            choice = option
          } label: {
            HStack(alignment: .top, spacing: AglynSpace.one) {
              Image(systemName: choice == option ? "largecircle.fill.circle" : "circle")
                .foregroundStyle(choice == option ? AglynColor.tint : AglynColor.secondaryText)
              VStack(alignment: .leading, spacing: 2) {
                Text(NewStoreTaxCopy.title(option)).font(AglynFont.body)
                Text(NewStoreTaxCopy.help(option)).font(AglynFont.caption).foregroundStyle(AglynColor.secondaryText)
              }
              Spacer(minLength: 0)
            }
            .contentShape(Rectangle())
          }
          .buttonStyle(.plain)
          .disabled(zone.disabled)
          .accessibilityAddTraits(choice == option ? .isSelected : [])
          .accessibilityIdentifier("new-store-tax-\(option.rawValue)")
          if option == .manual, choice == .manual { rateFields(zone) }
        }
        if touched, let problem = answer?.problem {
          Text(problem).font(AglynFont.caption).foregroundStyle(AglynColor.error)
            .accessibilityIdentifier("new-store-tax-problem")
        } else if choice == nil {
          Text(NewStoreTaxCopy.later).font(AglynFont.caption).foregroundStyle(AglynColor.secondaryText)
        }
      }
      .accessibilityIdentifier("new-store-tax-question")
      .onChange(of: answer, initial: true) { _, next in
        zone.answer(commercePluginID, next?.json)
        zone.problem(commercePluginID, next?.problem)
      }
      .onDisappear {
        zone.answer(commercePluginID, nil)
        zone.problem(commercePluginID, nil)
      }
    }
  }

  private func rateFields(_ zone: CreateQuestionsZone) -> some View {
    HStack(spacing: AglynSpace.one) {
      TextField(NewStoreTaxCopy.rate, text: $pct, prompt: Text("8.25"))
        #if os(iOS)
          .keyboardType(.decimalPad)
        #endif
        .accessibilityIdentifier("new-store-tax-rate")
        .aglynFieldLabel(NewStoreTaxCopy.rate, value: pct, prompt: "8.25")
      TextField(NewStoreTaxCopy.country, text: Binding(get: { country }, set: { country = String($0.uppercased().prefix(2)) }), prompt: Text("US"))
        .autocorrectionDisabled()
        .accessibilityIdentifier("new-store-tax-country")
        .aglynFieldLabel(NewStoreTaxCopy.country, value: country, prompt: "US")
      TextField(NewStoreTaxCopy.state, text: Binding(get: { state }, set: { state = String($0.uppercased().prefix(3)) }), prompt: Text("TX"))
        .autocorrectionDisabled()
        .accessibilityIdentifier("new-store-tax-state")
        .aglynFieldLabel(NewStoreTaxCopy.state, value: state, prompt: "TX")
    }
    .textFieldStyle(.roundedBorder)
    .disabled(zone.disabled)
    .padding(.leading, AglynSpace.three)
    .onSubmit { touched = true }
    .onChange(of: country) { _, _ in if !pct.isEmpty { touched = true } }
  }
}

/// The plugin id the console's server hands this answer to (`BUNDLE_ID`).
let commercePluginID = "commerce"
