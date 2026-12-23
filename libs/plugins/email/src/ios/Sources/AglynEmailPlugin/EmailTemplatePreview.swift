// Copyright 2026 Aglyn LLC
// SPDX-License-Identifier: Apache-2.0

import AglynCore
import AglynPluginHost
import AglynUI
import Foundation
import SwiftUI
import WebKit

/*
 * ONE TEMPLATE'S PREVIEW (AGL-4305; the Kotlin plugin's `EmailTemplatePreview.kt`): the console's template page draws
 * the email as an inbox receives it (`EmailDesignPreview`), by running the send path's own renderer. This app cannot
 * run that code, so `GET /api/email/template-preview` runs it on the server and this draws the HTML it answers, read
 * only. Not the Besigner.
 *
 * The HTML is written by the site's editors, or a marketplace publisher on an installed template, and may hold a
 * custom-HTML block, so it is drawn as the console's EMPTY-sandbox frame draws it: JavaScript off, a non-persistent
 * data store, no base URL, and no navigation beyond the one `loadHTMLString` makes — a tapped link goes nowhere.
 */

let templatePreviewRoute = "/api/email/template-preview"

/// What `GET /api/email/template-preview` answers for one template.
struct EmailTemplatePreviewAnswer: Equatable {
  /// The email as an inbox receives it, or nil when there is nothing to draw.
  let html: String?
  /// The template's own subject line; empty when each email supplies one.
  let subject: String
  /// Product blocks in the design, which a preview does not resolve.
  let productBlocks: Int
  /// A reusable block the design places could not be loaded, so it is not drawn.
  let componentsFailed: Bool

  init(_ value: JSONValue?) {
    let html = value?["html"]?.stringValue ?? ""
    self.html = html.isEmpty ? nil : html
    subject = value?["subject"]?.stringValue ?? ""
    productBlocks = max(0, Int(value?["productBlocks"]?.numberValue ?? 0))
    componentsFailed = value?["componentsFailed"]?.boolValue == true
  }

  /// The line above the frame, as the console's preview words it.
  var subjectLine: String {
    subject.isEmpty
      ? "This template carries no subject line of its own — each email supplies one."
      : "Subject: \(subject)"
  }

  /// The lines under the frame, in the console's order and words.
  var notes: [(text: String, warn: Bool)] {
    var lines: [(String, Bool)] = [
      ("Rendered by the same code that builds the mail. Merge tokens are left standing — a real send fills them from each recipient.", false)
    ]
    if productBlocks > 0 {
      lines.append((
        "\(productBlocks) product \(productBlocks == 1 ? "block is" : "blocks are") not drawn here — each resolves against the catalog when an email sends, so what it shows depends on the product at that moment.",
        false
      ))
    }
    if componentsFailed {
      lines.append(("A reusable block in this email could not be loaded, so it is not drawn here.", true))
    }
    return lines
  }
}

/// The console's template page's empty message.
let templatePreviewEmptyMessage = "This template has nothing in it yet. Open it in the besigner to build the email."

/// Whether the preview's web view may follow a navigation: only the one `loadHTMLString` makes with no base URL
/// (`about:blank`), and only before it has loaded. Links, redirects, refreshes and frames are all refused.
func emailPreviewAllowsNavigation(_ url: URL?, initialLoadStarted: Bool) -> Bool {
  guard !initialLoadStarted else { return false }
  guard let url else { return true }
  return url.absoluteString == "about:blank"
}

/// The template page's Preview section: last, as on the console's page.
struct EmailTemplatePreviewSection: View {
  let context: NativePluginContext
  let hostID: String
  let screenID: String
  /// The template's published version, so a new save draws again.
  let versionID: String?
  @State private var answer: EmailTemplatePreviewAnswer?
  @State private var failure: String?

  var body: some View {
    Section("Preview") {
      if let failure {
        Text(failure).foregroundStyle(.secondary)
      } else if let answer {
        if let html = answer.html {
          Text(answer.subjectLine)
          EmailPreviewWebView(html: html)
            .frame(height: 640)
            .accessibilityLabel("Email preview")
            .accessibilityIdentifier("template-preview")
          ForEach(Array(answer.notes.enumerated()), id: \.offset) { _, note in
            Text(note.text).font(.caption).foregroundStyle(note.warn ? Color.orange : Color.secondary)
          }
        } else {
          Text(templatePreviewEmptyMessage).foregroundStyle(.secondary)
        }
      } else {
        Text("Loading this email…").foregroundStyle(.secondary)
      }
    }
    .task(id: "\(hostID)/\(screenID)/\(versionID ?? "")") { await load() }
  }

  private func load() async {
    guard !hostID.isEmpty, !screenID.isEmpty else { return }
    do {
      let value = try await context.api.request(templatePreviewRoute, query: [("hostId", hostID), ("screenId", screenID)])
      answer = EmailTemplatePreviewAnswer(value)
      failure = nil
    } catch is CancellationError {
      return
    } catch {
      failure = error.localizedDescription
    }
  }
}

/// The email's HTML in a WKWebView that runs no script, keeps nothing, and goes nowhere.
struct EmailPreviewWebView {
  let html: String

  func makeCoordinator() -> Coordinator { Coordinator() }

  @MainActor
  func makeWebView(_ coordinator: Coordinator) -> WKWebView {
    let configuration = WKWebViewConfiguration()
    configuration.websiteDataStore = .nonPersistent()
    configuration.defaultWebpagePreferences.allowsContentJavaScript = false
    configuration.preferences.javaScriptCanOpenWindowsAutomatically = false
    let view = WKWebView(frame: .zero, configuration: configuration)
    view.navigationDelegate = coordinator
    view.allowsBackForwardNavigationGestures = false
    view.allowsLinkPreview = false
    coordinator.load(html, into: view)
    return view
  }

  @MainActor
  func update(_ view: WKWebView, _ coordinator: Coordinator) {
    guard coordinator.html != html else { return }
    coordinator.load(html, into: view)
  }

  final class Coordinator: NSObject, WKNavigationDelegate {
    private(set) var html: String?
    private var initialLoadStarted = false

    @MainActor
    func load(_ html: String, into view: WKWebView) {
      self.html = html
      initialLoadStarted = false
      view.loadHTMLString(html, baseURL: nil)
    }

    func webView(
      _ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
      decisionHandler: @escaping @MainActor (WKNavigationActionPolicy) -> Void
    ) {
      // Subframes too: a frame in the markup is a navigation this preview does not make.
      let allowed = emailPreviewAllowsNavigation(action.request.url, initialLoadStarted: initialLoadStarted)
      if allowed { initialLoadStarted = true }
      decisionHandler(allowed ? .allow : .cancel)
    }
  }
}

#if os(iOS)
  extension EmailPreviewWebView: UIViewRepresentable {
    func makeUIView(context: Context) -> WKWebView { makeWebView(context.coordinator) }
    func updateUIView(_ view: WKWebView, context: Context) { update(view, context.coordinator) }
  }
#elseif os(macOS)
  extension EmailPreviewWebView: NSViewRepresentable {
    func makeNSView(context: Context) -> WKWebView { makeWebView(context.coordinator) }
    func updateNSView(_ view: WKWebView, context: Context) { update(view, context.coordinator) }
  }
#endif
