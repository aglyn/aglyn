// Copyright 2026 Aglyn LLC
// SPDX-License-Identifier: Apache-2.0

import AglynCore
import SwiftUI

/// What Create site hands the widgets in its `hostCreateQuestions` zone (the console's
/// `ConsoleHostCreateQuestionsZoneProps`, AGL-4061): one question a plugin asks before the site exists. The widget hands
/// its answer back under its own plugin id; Create site sends every answer with the create, and the plugin's own server
/// handler saves it once the site exists. Every question is optional and nothing is chosen for anyone. Create site never
/// names the plugins that fill it.
public struct CreateQuestionsZone {
  /// The zone's name, the console's.
  public static let slot = "hostCreateQuestions"

  public let orgID: String
  /// The create is under way: the question is held as it is.
  public let disabled: Bool
  /// This plugin's answer, or nil for none to send (unanswered, or not yet one that can be saved). The last call wins.
  public let answer: @MainActor (_ pluginID: String, _ value: JSONValue?) -> Void
  /// What is wrong with an answer the person gave and that cannot be saved as it stands (a rate still being typed), in
  /// the question's words, or nil. Create site refuses the create with it rather than make the site without the answer.
  public let problem: @MainActor (_ pluginID: String, _ problem: String?) -> Void

  public init(
    orgID: String, disabled: Bool, answer: @escaping @MainActor (_ pluginID: String, _ value: JSONValue?) -> Void,
    problem: @escaping @MainActor (_ pluginID: String, _ problem: String?) -> Void = { _, _ in }
  ) {
    self.orgID = orgID
    self.disabled = disabled
    self.answer = answer
    self.problem = problem
  }
}

extension EnvironmentValues {
  /// Create site's questions zone, while one of its widgets is drawn; nil anywhere else.
  @Entry public var createQuestionsZone: CreateQuestionsZone? = nil
}
