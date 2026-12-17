// Copyright 2026 Aglyn LLC
// SPDX-License-Identifier: Apache-2.0

import AglynContracts
import AglynCore
import AglynPluginHost
import AglynUI
import SwiftUI

/// The guided start (the console's `ai-site-start` widget, AiSiteStartCard), in the `hostFirstRun` zone a client build
/// draws (AGL-4305). Drawn closed, it only answers whether it may be offered, from the console shell's gates on it: the
/// workspace's `aiGenerative` plan feature and the reader's `ai.generate`. Drawn open, it asks the jobs route whether the
/// workspace is admitted, then opens on its review, filled in from the client's details; "Plan my site" starts the
/// `site` job and follows it.
struct AiSiteStartWidget: View {
  let context: NativePluginContext
  @Environment(\.hostFirstRunZone) private var zone

  var body: some View {
    if let zone {
      if zone.open {
        AiSiteStartView(context: context, zone: zone)
      } else {
        Color.clear.frame(height: 0)
          .task(id: zone.orgID) { await answerAvailable(zone) }
      }
    }
  }

  private func answerAvailable(_ zone: HostFirstRunZone) async {
    guard context.canInWorkspace("ai.generate") else {
      zone.available(false)
      return
    }
    var query: [(String, String?)] = [("orgId", zone.orgID)]
    query.append(("hostId", zone.hostID))
    // An unread plan is left to the jobs route's own verdict, which the opened start asks first.
    let entitled = (try? await context.api.request("/api/orgs/entitlements", query: query))?["features"]?["aiGenerative"]?.boolValue
    zone.available(entitled ?? true)
  }
}

/// The opened guided start: its verdict, its questions on the review, the job it starts and how to leave it.
struct AiSiteStartView: View {
  let context: NativePluginContext
  let zone: HostFirstRunZone

  private enum Verdict { case asking, ready, hidden }

  @State private var verdict = Verdict.asking
  @State private var freeTaste = false
  @State private var freeCredits: AiFreeCreditsLeft?
  @State private var answers = AiSiteStartAnswers()
  @State private var step = AiSiteStartStep.review
  @State private var returnTo: AiSiteStartStep?
  @State private var checked: Set<AiSiteStartStep> = []
  @State private var busy = false
  @State private var notice: String?
  @State private var startedJobID: String?
  @State private var followView: AiFollowView?
  @State private var followNotice: String?
  @State private var following: Task<Void, Never>?
  @State private var deciding = false
  @State private var confirmingLeave = false

  private var reviewing: Bool { step == .review && startedJobID == nil }
  private var asking: Bool { startedJobID == nil }
  private var noneLeft: Bool { freeTaste && (freeCredits.map { $0.left <= 0 } ?? false) }
  private var refusal: String? {
    aiSiteStartRefusal(answers, freeTaste: freeTaste)
      ?? (answers.style == nil ? ContractValues.shared.aiSiteStartStyleRequired : nil)
  }
  private var siteKind: String { aiSiteStartKind(answers).id }
  private var band: ClosedRange<Int> { aiSitePagesBand(freeTaste: freeTaste) }
  private var errors: [String: AiSiteStartProblem] {
    guard checked.contains(step) else { return [:] }
    return Dictionary(aiSiteStartStepErrors(step, answers, freeTaste: freeTaste).map { ($0.field, $0.problem) }) { first, _ in first }
  }

  var body: some View {
    NavigationStack {
      Group {
        switch verdict {
        case .asking: ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
        case .hidden: Color.clear
        case .ready: form
        }
      }
      .navigationTitle("Start your site")
      #if os(iOS)
        .navigationBarTitleDisplayMode(.inline)
      #endif
      .toolbar {
        if verdict == .ready {
          ToolbarItem(placement: .cancellationAction) {
            Button {
              closeStart()
            } label: {
              Image(systemName: "xmark")
            }
            .accessibilityLabel("Close the guided start")
            .accessibilityIdentifier("ai-site-start-close")
          }
          ToolbarItem(placement: .primaryAction) {
            Button(startedJobID != nil ? "Close" : "Skip") { takeExit() }
              .accessibilityLabel(startedJobID != nil ? "Close" : "Skip and start blank")
              .accessibilityIdentifier("ai-site-start-skip")
          }
        }
      }
      .safeAreaInset(edge: .bottom) {
        if verdict == .ready && asking { footer }
      }
    }
    .task { await askVerdict() }
    .onDisappear { following?.cancel() }
    .confirmationDialog("Leave without your answers?", isPresented: $confirmingLeave, titleVisibility: .visible) {
      Button("Leave and start blank", role: .destructive) { takeExit() }
      Button("Keep editing", role: .cancel) {}
    } message: {
      Text("What you typed is not saved. Leaving starts your site from the starter site instead.")
    }
  }

  // MARK: The page

  private var heading: (title: String, lede: String) {
    let brand = ContractValues.shared.platformBrandName
    switch step {
    case .kind:
      return ("What are you building?", "Say it in a few words, or pick the closest. \(brand) AI plans and writes your pages from it.")
    case .audience: return ("Who is it for?", "The pages and the contact form are written for them.")
    case .style:
      return (
        "Choose a style",
        "Each picture is an example home page in that style. Yours is written for your business, with its own colors and fonts within the style you pick."
      )
    case .details:
      return (
        "A few details",
        "How customers reach you, where messages go, how many pages, and what else to draft. All can be changed later."
      )
    case .review, .choose:
      return (
        "Review your site",
        startedJobID != nil
          ? "\(brand) AI is on it." : "\(brand) AI plans and writes your pages from these answers, then publishes your site."
      )
    }
  }

  private var form: some View {
    Form {
      Section {
        Text("Step \(step.index + 1) of \(AiSiteStartStep.allCases.count): \(step.label)")
          .font(AglynFont.caption).foregroundStyle(.secondary)
          .accessibilityIdentifier("ai-site-start-progress")
        VStack(alignment: .leading, spacing: AglynSpace.half) {
          Text(heading.title).font(AglynFont.title2).accessibilityAddTraits(.isHeader)
          Text(heading.lede).font(AglynFont.subheadline).foregroundStyle(.secondary)
        }
        if let notice { AglynNotice(notice, tone: .info) }
        if asking, noneLeft, let freeCredits { AglynNotice(aiFreeCreditsNoneLeftText(freeCredits.resetsOn), tone: .warning) }
      }
      if let startedJobID {
        followSections(startedJobID)
      } else {
        switch step {
        case .kind: kindStep
        case .audience: audienceStep
        case .style: styleStep
        case .details: detailsStep
        case .review, .choose: reviewStep
        }
        if step != .review && step != .choose { moreDetails }
      }
    }
    .formStyle(.aglynGrouped)
  }

  // MARK: The questions

  private func text(_ key: String) -> Binding<String> {
    Binding(get: { answers[extra: key] }, set: { answers[extra: key] = $0 })
  }

  @ViewBuilder
  private func field(
    _ label: String, _ binding: Binding<String>, placeholder: String, helper: String?, error: String?, multiline: Bool = false,
    keyboard: StartKeyboard = .text, id: String
  ) -> some View {
    VStack(alignment: .leading, spacing: AglynSpace.half) {
      Text(label).font(AglynFont.strongSubheadline)
      TextField(placeholder, text: binding, axis: multiline ? .vertical : .horizontal)
        .lineLimit(multiline ? 3...6 : 1...1)
        .startKeyboard(keyboard)
        .accessibilityIdentifier("ai-site-start-\(id)")
      if let line = error ?? helper {
        Text(line).font(AglynFont.caption).foregroundStyle(error != nil ? AnyShapeStyle(Color.red) : AnyShapeStyle(HierarchicalShapeStyle.secondary))
      }
    }
  }

  private var kindStep: some View {
    Group {
      Section {
        field(
          "What kind of site are you creating?", $answers.siteType, placeholder: "a neighborhood dog groomer that takes bookings",
          helper: "A few words is enough, or pick one below.", error: errors["siteType"]?.message, id: "siteType")
      }
      Section("Or pick the closest") {
        AglynWrapRow {
          ForEach(ContractValues.shared.aiSiteStartTypes, id: \.self) { type in
            AglynChoiceChip(aiSiteStartTypeTitle(type), selected: answers.siteType == type) { answers.siteType = type }
          }
        }
      }
    }
  }

  private var audienceStep: some View {
    Section {
      field(
        "Who is it for?", $answers.audience, placeholder: "local dog owners who want a regular groom booked online",
        helper: "Optional. It narrows who the pages are written for.", error: errors["audience"]?.message, id: "audience")
    }
  }

  /// The console's style grid (`aiSiteStyleCards`): "Pick for me" first, then every style with its example home page.
  private var styleStep: some View {
    Section {
      let suggested = aiSiteKindFor(answers.siteType, audience: answers.audience)
      let auto = ContractValues.shared.siteStyleAuto
      AglynOptionCardGrid(
        label: "Style of site",
        options: [
          AglynOptionCardItem(
            id: auto, title: "Pick for me", description: "From your answer: \(suggested.label)", imageURL: nil, imageAlt: "")
        ]
          + ContractValues.shared.aiSiteKinds.map { kind in
            let style = SiteStyles.all.first { $0.id == kind.id }
            return AglynOptionCardItem(
              id: kind.id, title: kind.label, description: kind.blurb,
              imageURL: mediaPreviewURL(style?.preview, origin: context.api.origin, hostID: nil, width: 480),
              imageAlt: style?.alt ?? "An example home page in the \(kind.label) style")
          },
        selection: Binding(
          get: { answers.style },
          set: { id in
            guard let id else { return }
            let picked = aiSiteStartStyleAnswer(id)
            answers.style = picked.style
            answers.kind = picked.kind
          })
      )
      .accessibilityIdentifier("ai-site-start-style-cards")
      .listRowInsets(EdgeInsets())
      .listRowBackground(Color.clear)
    } header: {
      Text("Style of site")
    } footer: {
      if let error = errors["style"]?.message { Text(error).foregroundStyle(.red) }
    }
  }

  private var detailsStep: some View {
    Section {
      field(
        "Business phone", text("phone"), placeholder: "(512) 555-0142",
        helper: "Optional. Shown on your site so customers can call.", error: errors["phone"]?.message, keyboard: .phone, id: "phone")
      field(
        "Business email", text("email"), placeholder: "hello@yourbusiness.com",
        helper: "Optional. Shown on your site so customers can write.", error: errors["email"]?.message, keyboard: .email,
        id: "email")
      Picker("Where do form submissions go?", selection: $answers.submissions) {
        ForEach(ContractValues.shared.aiSiteSubmissionChoices, id: \.id.rawValue) { choice in
          Text("\(choice.label) — \(choice.blurb)").tag(choice.id.rawValue)
        }
      }
      .accessibilityIdentifier("ai-site-start-submissions")
      Picker("Pages", selection: $answers.pages) {
        ForEach(Array(band), id: \.self) { count in Text("\(count)").tag(count) }
      }
      .accessibilityIdentifier("ai-site-start-pages")
      if !freeTaste {
        Picker("Welcome email", selection: $answers.welcomeEmail) {
          Text("Draft one").tag(true)
          Text("No").tag(false)
        }
        .accessibilityIdentifier("ai-site-start-welcome-email")
      }
    } footer: {
      VStack(alignment: .leading) {
        Text(errors["submissions"]?.message ?? "You can change this on the form itself afterwards.")
        if let pages = errors["pages"]?.message ?? (freeTaste ? ContractValues.shared.aiSiteFreePagesNote : nil) { Text(pages) }
      }
    }
  }

  private static let moreSummary: [AiSiteStartStep: String] = [
    .kind: "Optional: a tagline and the year you started",
    .audience: "Optional: areas you serve, price range and languages",
    .style: "Optional: your brand color",
    .details: "Optional: address, opening hours and social profiles",
  ]

  private var moreDetails: some View {
    Section {
      DisclosureGroup {
        ForEach(step.moreFields, id: \.self) { key in extraField(key) }
      } label: {
        VStack(alignment: .leading, spacing: 2) {
          Text("More details").font(AglynFont.strongSubheadline)
          Text(Self.moreSummary[step] ?? "").font(AglynFont.caption).foregroundStyle(.secondary)
        }
      }
      .accessibilityIdentifier("ai-site-start-more-details")
    }
  }

  @ViewBuilder
  private func extraField(_ key: String) -> some View {
    let error = errors[key]?.message
    switch key {
    case "tagline":
      field(
        "Tagline", text(key), placeholder: "Calm, gentle grooming your dog will love",
        helper: "A short line about the business, in your words.", error: error, id: key)
    case "founded": field("Year founded", text(key), placeholder: "2015", helper: nil, error: error, keyboard: .number, id: key)
    case "serviceArea":
      field(
        "Areas you serve", text(key), placeholder: "Austin\nRound Rock", helper: "Cities, towns or neighborhoods, one a line.",
        error: error, multiline: true, id: key)
    case "priceRange":
      let own = answers[extra: key]
      Picker("Price range", selection: text(key)) {
        Text("Not said").tag("")
        ForEach(Array(aiSiteStartPriceRanges.enumerated()), id: \.offset) { _, option in Text(option.label).tag(option.value) }
        if !own.isEmpty && !aiSiteStartPriceRanges.contains(where: { $0.value == own }) { Text(own).tag(own) }
      }
      .accessibilityIdentifier("ai-site-start-priceRange")
      Text(error ?? "How your prices compare, as search results show it.").font(AglynFont.caption).foregroundStyle(.secondary)
    case "languages":
      field("Languages you serve customers in", text(key), placeholder: "English, Spanish", helper: nil, error: error, id: key)
    case "brand": brandField
    case "street": field("Street address", text(key), placeholder: "214 Main Street", helper: nil, error: error, id: key)
    case "city": field("City or town", text(key), placeholder: "Austin", helper: nil, error: error, id: key)
    case "region": field("State or region", text(key), placeholder: "TX", helper: nil, error: error, id: key)
    case "postalCode": field("ZIP or postal code", text(key), placeholder: "78701", helper: nil, error: error, id: key)
    case "country": field("Country", text(key), placeholder: "United States", helper: nil, error: error, id: key)
    case "hours":
      WeeklyHoursPicker(
        hours: Binding(
          get: { weeklyHoursFromText(answers[extra: "hours"]).hours },
          set: { answers[extra: "hours"] = weeklyHoursToText($0) }),
        label: "Opening hours", footer: error ?? "Leave every day closed if you work by appointment.")
    case "social":
      field(
        "Social profiles", text(key), placeholder: "instagram.com/yourbusiness",
        helper: "One link a line. Your site links them, and its search listing names them as yours.", error: error, multiline: true,
        keyboard: .url, id: key)
    default: EmptyView()
    }
  }

  private var brandField: some View {
    VStack(alignment: .leading, spacing: AglynSpace.one) {
      Text("Brand color").font(AglynFont.strongSubheadline)
      AglynWrapRow {
        ForEach(Array(([(label: "Let the style choose", hex: "")] + aiSiteStartBrandColors).enumerated()), id: \.offset) { _, color in
          let picked = answers[extra: "brand"] == color.hex
          Button {
            answers[extra: "brand"] = color.hex
          } label: {
            Circle()
              .fill(color.hex.isEmpty ? AnyShapeStyle(.background) : AnyShapeStyle(Color(hex: color.hex)))
              .frame(width: 36, height: 36)
              .overlay(Circle().strokeBorder(picked ? Color.primary : Color.secondary.opacity(0.4), lineWidth: 2))
              .overlay {
                if picked { Image(systemName: "checkmark").foregroundStyle(color.hex.isEmpty ? Color.secondary : Color.white) }
              }
          }
          .buttonStyle(.plain)
          .accessibilityLabel(color.label)
        }
      }
      Text("Picked, it is your site’s main color, kept readable everywhere it is used.")
        .font(AglynFont.caption).foregroundStyle(.secondary)
    }
  }

  // MARK: The review

  private var reviewStep: some View {
    Section {
      ForEach(Array(aiSiteStartReviewRows(answers, freeTaste: freeTaste).enumerated()), id: \.offset) { _, row in
        HStack(alignment: .firstTextBaseline) {
          VStack(alignment: .leading, spacing: 2) {
            Text(row.label).font(AglynFont.caption).foregroundStyle(.secondary)
            Text(row.value).font(AglynFont.subheadline)
          }
          Spacer()
          Button("Edit") { edit(row.step) }
            .accessibilityLabel("Edit \(row.label.lowercased())")
        }
      }
      if let intake = zone.clientBuild?.intake { AglynNotice(aiSiteStartClientNote(intake), tone: .info) }
    }
    .accessibilityIdentifier("ai-site-start-review")
  }

  // MARK: The footer

  private var estimateText: String {
    if freeTaste {
      let range = aiFreeSiteCreditRange(answers.pages, siteKind: siteKind)
      if let freeCredits {
        return "\(aiCreditRangeText(range)). You have \(enUS(Int(freeCredits.left))) of your \(enUS(Int(freeCredits.total))) free AI credits left this month, until \(aiFreeCreditsResetLabel(freeCredits.resetsOn))"
      }
      return "\(aiCreditRangeText(range)), of the \(ContractValues.shared.freeAiTasteCreditsPerMonth) AI credits you get free each month"
    }
    return "\(aiCreditRangeText(aiSiteCreditRange(answers.pages, welcomeEmail: answers.welcomeEmail, siteKind: siteKind))), estimated"
  }

  private var footer: some View {
    VStack(alignment: .leading, spacing: AglynSpace.one) {
      if reviewing {
        Text("\(estimateText).").font(AglynFont.caption).foregroundStyle(.secondary)
        if let refusal { Text(refusal).font(AglynFont.caption).foregroundStyle(.secondary) }
      }
      HStack {
        // The questions open on the review; the starter-or-AI choice before them is the build step's own.
        if step != .kind {
          Button("Back") { back() }.accessibilityIdentifier("ai-site-start-back")
        }
        Spacer()
        if reviewing {
          Button(busy ? "Starting…" : "Plan my site") { plan() }
            .buttonStyle(.aglynProminent)
            .disabled(busy || refusal != nil || noneLeft)
            .accessibilityIdentifier("ai-site-start-plan")
        } else {
          Button(returnTo == .review ? "Back to review" : "Next") { next() }
            .buttonStyle(.aglynProminent)
            .accessibilityIdentifier("ai-site-start-next")
        }
      }
    }
    .padding()
    .background(.bar)
  }

  // MARK: The job

  @ViewBuilder
  private func followSections(_ jobID: String) -> some View {
    Section {
      Text(
        "Your site is being planned. It is then built and published for you, with nothing to approve. You can edit or unpublish it afterwards."
      )
      .font(AglynFont.subheadline).foregroundStyle(.secondary)
    }
    if let view = followView {
      Section {
        HStack(spacing: AglynSpace.one) {
          if view.moving { ProgressView().controlSize(.small) }
          StatusChip(view.phaseLabel, tone: view.tone)
          if let steps = view.steps { Text(steps).font(AglynFont.caption).foregroundStyle(.secondary) }
        }
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("ai-site-start-phase")
        AglynNotice(view.problem ?? view.line.text, tone: view.tone)
        if let spent = view.spent { Text(spent).font(AglynFont.caption).foregroundStyle(.secondary) }
        if let open = view.open {
          Button {
            zone.leave()
            _ = context.openLink(open.detail)
          } label: {
            Text(open.label).frame(maxWidth: .infinity)
          }
          .buttonStyle(.aglynProminent)
        }
      }
      if let plan = view.plan {
        Section(plan.heading) {
          ForEach(Array(plan.lines.enumerated()), id: \.offset) { _, line in Text(line).font(AglynFont.subheadline) }
          if let estimate = view.estimate { Text(estimate).font(AglynFont.caption).foregroundStyle(.secondary) }
        }
      }
      if view.confirm != nil || !view.settled {
        Section {
          if let building = view.building { AglynNotice(building, tone: .info) }
          if let confirm = view.confirm {
            Button(confirm.label) { decide(jobID, cancel: false) }
              .buttonStyle(.aglynProminent)
              .disabled(deciding || !confirm.enabled)
          }
          if !view.settled {
            Button("Cancel job") { decide(jobID, cancel: true) }.disabled(deciding)
          }
        }
      }
    } else if followNotice == nil {
      Section { ProgressView().frame(maxWidth: .infinity) }
    }
    if let followNotice { Section { AglynNotice(followNotice, tone: .warning) } }
    Section {
      Button("Open AI jobs") {
        zone.leave()
        context.navigate("ai.job", ["jobId": jobID])
      }
      .accessibilityIdentifier("ai-site-start-jobs")
    }
  }

  // MARK: Moving through it

  private func next() {
    guard step != .choose && step != .review else { return }
    if !aiSiteStartStepErrors(step, answers, freeTaste: freeTaste).isEmpty {
      checked.insert(step)
      return
    }
    let target = returnTo ?? step.next
    returnTo = nil
    // A review reached with an answer that cannot go forward opens on that answer instead.
    if target == .review, let invalid = aiSiteStartFirstInvalidStep(answers, freeTaste: freeTaste), invalid != .review {
      checked.insert(invalid)
      step = invalid
      return
    }
    if let target { step = target }
  }

  private func back() {
    guard let target = step.previous, target != .choose else { return }
    returnTo = nil
    step = target
  }

  private func edit(_ target: AiSiteStartStep) {
    returnTo = .review
    step = target
  }

  /// The style a way out gives the starter: the one the questions took, if any.
  private var exitStyle: String? { answers.style != nil ? aiSiteStartKind(answers).id : nil }

  /// Skip: before a job is started it is the starter; after, it only closes, because the job builds the site.
  private func takeExit() {
    if startedJobID != nil {
      zone.leave()
    } else {
      zone.startBlank(exitStyle)
    }
  }

  /// The close control: a dismissal, which asks first when something typed or picked would be lost.
  private func closeStart() {
    let drafted =
      startedJobID == nil
      && (!jsTrim(answers.siteType).isEmpty || !jsTrim(answers.audience).isEmpty || answers.style != nil
        || !aiSiteStartExtrasGiven(answers).isEmpty)
    if drafted { confirmingLeave = true } else { takeExit() }
  }

  // MARK: Requests

  /// Whether the jobs route admits the workspace (the console's verdict), with its Free taste and what is left of it.
  private func askVerdict() async {
    if let intake = zone.clientBuild?.intake { answers = aiSiteStartAnswersFromClientBuild(intake) }
    var payload: JSONValue?
    var shown = true
    do {
      payload = try await context.api.request(
        "/api/ai/jobs", query: [("orgId", zone.orgID), ("limit", "1"), ("siteImport", "1")])
    } catch is CancellationError {
      return
    } catch let error as ConsoleAPIError {
      shown = error.status != 404 && error.status != 403
    } catch {
      shown = false
    }
    if payload?["freeTaste"]?.boolValue == true {
      freeTaste = true
      if let credits = payload?["freeCredits"], let left = credits["left"]?.numberValue, left.isFinite {
        freeCredits = AiFreeCreditsLeft(
          left: left, total: credits["total"]?.numberValue ?? 0, resetsOn: credits["resetsOn"]?.stringValue ?? "")
      }
      // A client build's start counts as reopened: it keeps the pages it asked for, within the band.
      answers.pages = min(answers.pages, aiSitePagesBand(freeTaste: true).upperBound)
      answers.welcomeEmail = false
    }
    verdict = shown ? .ready : .hidden
    zone.clientBuild?.ready(shown)
  }

  /// "Plan my site": the `site` job, confirmed by the start itself, with the client's details riding along.
  private func plan() {
    guard !busy, refusal == nil, !noneLeft else { return }
    busy = true
    notice = nil
    let body = aiSiteStartJobBody(orgID: zone.orgID, hostID: zone.hostID, answers: answers, intake: zone.clientBuild?.intake)
    Task {
      defer { busy = false }
      do {
        let answer = try await context.api.request("/api/ai/jobs", method: .post, body: body)
        guard let id = answer?["job"]?["id"]?.stringValue else {
          notice = "The site could not be started. Try again."
          return
        }
        zone.clientBuild?.onStarted(id)
        startedJobID = id
        follow(id)
      } catch is CancellationError {
      } catch let error as ConsoleAPIError {
        notice = error.body?["error"]?.stringValue ?? "The site could not be started. Try again."
      } catch {
        notice = "The site could not be started. Try again."
      }
    }
  }

  /// Reads the job now, then again on a short beat while it moves.
  private func follow(_ id: String) {
    following?.cancel()
    following = Task {
      while !Task.isCancelled {
        do {
          let answer = try await context.api.request(
            AiFollowAnswer.self, "/api/ai/create/\(id)", query: [("orgId", zone.orgID)])
          followView = answer.view
          if !answer.view.moving { return }
        } catch is CancellationError {
          return
        } catch {
          if followView == nil { followNotice = (error as? ConsoleAPIError)?.message ?? "The job could not be read. Try again." }
        }
        try? await Task.sleep(nanoseconds: aiCreatePollNanoseconds)
      }
    }
  }

  /// Confirm the plan, or cancel: the same requests the console's follow card sends.
  private func decide(_ id: String, cancel: Bool) {
    deciding = true
    followNotice = nil
    Task {
      defer { deciding = false }
      do {
        var body: [String: JSONValue] = ["orgId": .string(zone.orgID)]
        if !cancel { body["hostId"] = .string(followView?.hostId ?? zone.hostID) }
        try await context.api.request("/api/ai/jobs/\(id)/\(cancel ? "cancel" : "resume")", method: .post, body: .object(body))
      } catch is CancellationError {
        return
      } catch {
        followNotice =
          (error as? ConsoleAPIError)?.message
          ?? (cancel ? "The job could not be canceled — try again." : "The job could not be resumed — try again.")
      }
      follow(id)
    }
  }
}

/// The keyboard a question's field opens with, on a phone.
enum StartKeyboard { case text, phone, email, number, url }

extension View {
  @ViewBuilder
  fileprivate func startKeyboard(_ keyboard: StartKeyboard) -> some View {
    #if os(iOS)
      switch keyboard {
      case .text: self.keyboardType(.default).textInputAutocapitalization(.sentences)
      case .phone: self.keyboardType(.phonePad).textInputAutocapitalization(.never)
      case .email: self.keyboardType(.emailAddress).textInputAutocapitalization(.never)
      case .number: self.keyboardType(.numberPad).textInputAutocapitalization(.never)
      case .url: self.keyboardType(.URL).textInputAutocapitalization(.never)
      }
    #else
      self
    #endif
  }
}

extension Color {
  /// A `#rrggbb` color.
  fileprivate init(hex: String) {
    let value = UInt64(hex.dropFirst(), radix: 16) ?? 0
    self.init(
      red: Double((value >> 16) & 0xff) / 255, green: Double((value >> 8) & 0xff) / 255, blue: Double(value & 0xff) / 255)
  }
}
