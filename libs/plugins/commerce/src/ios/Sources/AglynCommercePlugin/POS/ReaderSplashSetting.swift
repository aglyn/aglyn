// Copyright 2026 Aglyn LLC
// SPDX-License-Identifier: Apache-2.0

import AglynCore
import AglynPluginHost
import AglynSite
import AglynUI
import Foundation
import ImageIO
import SwiftUI

/*
 * "Reader start-up screen" on Card readers (AGL-4305), the console POS devices card's `PosReaderSplashSetting`
 * (AGL-4048): what the store's Stripe smart readers show while they wait for a payment. The platform's screen, the
 * workspace's logo on a white screen, or a full-screen portrait image from the media library; a white-label workspace is
 * never offered the platform's screen. The store route applies the choice; readers pick it up within about ten minutes.
 */

/// The store's route (`/api/commerce/pos-reader-splash`): `status` and `save`.
let readerSplashRoute = "/api/commerce/pos-reader-splash"

/// `POS_READER_SPLASH_LARGEST`: the S700 and S710 screen every picked image is checked against.
let readerSplashLargest = (width: 1080, height: 1920)

/// `POS_READER_SPLASH_SOURCE_TYPES` and `POS_READER_SPLASH_SOURCE_MAX_BYTES`.
let readerSplashSourceTypes = ["image/png", "image/jpeg", "image/webp"]
let readerSplashSourceMaxBytes = 15_000_000

/// Why a picked image cannot be a start-up screen, in the console's words (`posReaderSplashArtworkProblem`), or nil.
func readerSplashArtworkProblem(contentType: String?, bytes: Int? = nil, width: Int, height: Int) -> String? {
  let largest = readerSplashLargest
  if let contentType, !contentType.isEmpty, !readerSplashSourceTypes.contains(contentType) { return "Choose a PNG, JPEG or WebP image." }
  if let bytes, bytes > readerSplashSourceMaxBytes { return "Choose an image under 15 MB." }
  guard width > 0, height > 0 else { return "That image could not be read." }
  let ratio = Double(width) / Double(height)
  let wanted = Double(largest.width) / Double(largest.height)
  if abs(ratio - wanted) / wanted > 0.01 {
    return "Choose a portrait image shaped 9:16, such as \(largest.width) × \(largest.height) pixels."
  }
  if width < largest.width || height < largest.height { return "Choose an image at least \(largest.width) × \(largest.height) pixels." }
  return nil
}

/// What the store route answers (`PosReaderSplashStatus`).
struct ReaderSplashStatus: Equatable {
  struct Picked: Equatable {
    var mediaScope: String
    var mediaID: String
    var url: String?
  }

  var available: Bool
  var choice: String?
  var effectiveChoice: String
  var whiteLabel: Bool
  var productName: String
  var platformReady: Bool
  var logoURL: String?
  var image: Picked?
  var locationReady: Bool
  var appliedAtMs: Double?
  var problem: String?

  init(_ json: JSONValue) {
    func text(_ key: String) -> String? { json[key]?.stringValue.flatMap { $0.isEmpty ? nil : $0 } }
    available = json["available"]?.boolValue == true
    choice = text("choice")
    effectiveChoice = text("effectiveChoice") ?? "platform"
    whiteLabel = json["whiteLabel"]?.boolValue == true
    productName = text("productName") ?? AglynBrand.name
    platformReady = json["platformReady"]?.boolValue == true
    logoURL = text("logoUrl")
    let picked = json["image"]
    image = picked?["mediaId"]?.stringValue.map {
      Picked(mediaScope: picked?["mediaScope"]?.stringValue ?? "", mediaID: $0, url: picked?["url"]?.stringValue)
    }
    locationReady = json["locationReady"]?.boolValue == true
    appliedAtMs = json["appliedAtMs"]?.numberValue
    problem = text("problem")
  }

  /// The picture under the choices: the logo, or the image (the one just picked first), none for the platform's.
  func preview(picked: String?) -> String? {
    switch effectiveChoice {
    case "logo": return logoURL
    case "image": return picked ?? image?.url
    default: return nil
    }
  }

  /// The line under the setting when nothing went wrong (the console's caption).
  func footnote(formatTime: (Double) -> String) -> String {
    if !locationReady { return "Your readers show it once you add your first one." }
    if let appliedAtMs { return "Sent to your readers \(formatTime(appliedAtMs)). Readers update within about ten minutes." }
    return "Readers update within about ten minutes of a change."
  }

  /// The route's problem, shown unless it is only the missing logo the notice above already says.
  var shownProblem: String? { effectiveChoice == "logo" && logoURL == nil ? nil : problem }
}

/// The two calls the console's `pos-reader-splash-api` makes.
struct ReaderSplashAPI {
  let api: ConsoleAPIClient
  let hostID: String

  func status() async throws -> ReaderSplashStatus {
    ReaderSplashStatus(try await api.request(readerSplashRoute, method: .post, body: ["action": "status", "hostId": .string(hostID)]) ?? .object([:]))
  }

  func save(_ choice: String, image: (mediaScope: String, mediaID: String)? = nil) async throws -> ReaderSplashStatus {
    var body: [String: JSONValue] = ["action": "save", "hostId": .string(hostID), "choice": .string(choice)]
    if let image {
      body["mediaScope"] = .string(image.mediaScope)
      body["mediaId"] = .string(image.mediaID)
    }
    return ReaderSplashStatus(try await api.request(readerSplashRoute, method: .post, body: .object(body)) ?? .object([:]))
  }
}

/// The console's sentence for a person without the permissions it takes.
let readerSplashNotAllowed =
  "Changing the readers takes the \"Registers and devices\" permission, which site admins and editors hold by default."

/// What a save says once it went through.
func readerSplashSavedMessage(_ status: ReaderSplashStatus) -> String {
  status.locationReady ? "Saved. Your readers show it within about ten minutes." : "Saved. Your readers show it once you add one."
}

/// The store's answer, read by Card readers when it loads (a section that draws nothing cannot start its own read).
@MainActor @Observable
final class ReaderSplashState {
  var status: ReaderSplashStatus?

  func load(_ api: ConsoleAPIClient, hostID: String) async {
    guard !hostID.isEmpty else { return }
    if let answer = try? await ReaderSplashAPI(api: api, hostID: hostID).status() { status = answer }
  }
}

/// The setting itself, as a section of Card readers; nothing while the store's readers are not offered.
struct ReaderSplashSection: View {
  let context: NativePluginContext
  let hostID: String
  @Bindable var state: ReaderSplashState
  @State private var busy = false
  @State private var picked: String?
  @State private var choosing = false
  @State private var notice: (String, AglynTone)?

  private var splash: ReaderSplashAPI { ReaderSplashAPI(api: context.api, hostID: hostID) }
  /// `canManagePos && canSetUpDevices`, as the console's card passes it.
  private var mayChange: Bool { context.can("managePos") && context.can("posDevices") }
  private var blockedReason: String? { !mayChange ? readerSplashNotAllowed : busy ? "Saving…" : nil }

  var body: some View {
    Group {
      if let status = state.status, status.available {
        Section {
          Text("What your card readers show while they wait for a payment.").foregroundStyle(.secondary)
          Picker("Reader start-up screen", selection: Binding(get: { status.effectiveChoice }, set: { choose($0, status) })) {
            if !status.whiteLabel {
              VStack(alignment: .leading) {
                Text("The \(status.productName) start-up screen")
                if !status.platformReady {
                  Text("Until it is ready, your readers show their standard screen.").font(AglynFont.caption).foregroundStyle(.secondary)
                }
              }
              .tag("platform")
            }
            VStack(alignment: .leading) {
              Text("Your logo")
              Text("Your organization profile’s logo, centered on a white screen.").font(AglynFont.caption).foregroundStyle(.secondary)
            }
            .tag("logo")
            VStack(alignment: .leading) {
              Text("Your own image")
              Text(
                "A full-screen portrait image from your media library, at least \(readerSplashLargest.width) × \(readerSplashLargest.height) pixels."
              )
              .font(AglynFont.caption).foregroundStyle(.secondary)
            }
            .tag("image")
          }
          .pickerStyle(.inline)
          .labelsHidden()
          .disabled(blockedReason != nil)
          .accessibilityIdentifier("reader-splash-choice")
          if status.logoURL == nil {
            AglynNotice(
              "Add a logo to your organization profile to show it on your card readers.",
              tone: status.effectiveChoice == "logo" ? .warning : .info)
            if let slug = context.orgSlug {
              Button("Organization profile") { context.openLink("/\(slug)/settings/profile") }
            }
          }
          if status.effectiveChoice == "image" {
            Button(status.image != nil ? "Choose another image" : "Choose image") { choosing = true }
              .disabled(blockedReason != nil)
              .accessibilityIdentifier("reader-splash-choose")
          }
          if let preview = status.preview(picked: picked) {
            AglynRemoteImage(URL(string: preview), contentMode: .fit)
              .frame(maxWidth: 128, maxHeight: 128, alignment: .leading)
              .accessibilityIdentifier("reader-splash-preview")
          }
          if let notice { AglynNotice(notice.0, tone: notice.1) { self.notice = nil } }
          if let problem = status.shownProblem {
            AglynNotice(problem, tone: .warning)
          } else {
            Text(status.footnote { Date(timeIntervalSince1970: $0 / 1000).formatted(date: .abbreviated, time: .shortened) }).font(AglynFont.caption).foregroundStyle(.secondary)
          }
          if !mayChange { Text(readerSplashNotAllowed).font(AglynFont.caption).foregroundStyle(.secondary) }
        } header: {
          Text("Reader start-up screen")
        }
        .sheet(isPresented: $choosing) {
          MediaChooserSheet(context: context, kind: "image") { chosen in
            choosing = false
            Task { await pick(chosen) }
          }
        }
      }
    }
  }

  private func choose(_ choice: String, _ current: ReaderSplashStatus) {
    guard blockedReason == nil, choice != current.effectiveChoice else { return }
    if choice == "image" {
      if let image = current.image {
        Task { await save("image", image: (image.mediaScope, image.mediaID)) }
      } else {
        choosing = true
      }
      return
    }
    if choice == "logo", current.logoURL == nil { return }
    Task { await save(choice) }
  }

  private func pick(_ chosen: ChosenMedia) async {
    // The console measures the image before anything is saved; the library's stored size, else the file itself.
    var width = chosen.item.width ?? 0
    var height = chosen.item.height ?? 0
    if width == 0 || height == 0, let url = chosen.item.url.flatMap(URL.init(string:)),
      let (data, _) = try? await URLSession.shared.data(from: url),
      let source = CGImageSourceCreateWithData(data as CFData, nil),
      let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any]
    {
      width = properties[kCGImagePropertyPixelWidth] as? Int ?? 0
      height = properties[kCGImagePropertyPixelHeight] as? Int ?? 0
    }
    if let problem = readerSplashArtworkProblem(contentType: chosen.item.contentType, width: width, height: height) {
      notice = (problem, .warning)
      return
    }
    picked = chosen.item.url
    await save("image", image: (chosen.scope.cdnScope, chosen.item.id))
  }

  private func save(_ choice: String, image: (mediaScope: String, mediaID: String)? = nil) async {
    busy = true
    defer { busy = false }
    do {
      let answer = try await splash.save(choice, image: image)
      state.status = answer
      if answer.problem == nil { notice = (readerSplashSavedMessage(answer), .success) }
    } catch {
      notice = ((error as? ConsoleAPIError).flatMap { $0.status == 0 ? nil : $0.message } ?? "The start-up screen could not be saved", .warning)
    }
  }
}
