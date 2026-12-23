// Copyright 2026 Aglyn LLC
// SPDX-License-Identifier: Apache-2.0

import AglynCore
import AglynUI
import Foundation
import ImageIO
import SwiftUI

/// A picture a console route answers with, for an `image` block that says `"auth": "console"` (AGL-4305): the route is
/// not public (the staff Reader start-up screen's `?preview=`), so it is fetched as the signed-in person, as the console's
/// `authorizedFetch` does. The token only ever goes to the console: `src` must be a path on it under `/api/`, never an
/// address on another host, or nothing is fetched.
public enum ConsoleImageSource {
  /// The route and query an `auth: "console"` block's `src` asks for, or nil when it is not a console API path.
  public static func request(_ src: String) -> (path: String, query: [(String, String?)])? {
    let trimmed = src.trimmingCharacters(in: .whitespaces)
    guard trimmed.hasPrefix("/api/"), !trimmed.hasPrefix("//"), !trimmed.contains("\\"),
      let parts = URLComponents(string: trimmed), parts.scheme == nil, parts.host == nil
    else { return nil }
    let path = parts.path
    guard path.hasPrefix("/api/"), !path.split(separator: "/").contains(where: { $0 == ".." || $0 == "." }) else { return nil }
    return (path, (parts.queryItems ?? []).map { ($0.name, $0.value) })
  }

  /// The picture's bytes, fetched with the person's token; nil when `src` is not a console API path.
  public static func load(_ src: String, api: ConsoleAPIClient) async throws -> Data? {
    guard let request = request(src) else { return nil }
    return try await api.download(request.path, method: .get, query: request.query).data
  }
}

/// The picture at a console route (`ConsoleImageSource`), drawn to fit; the kit's placeholder while it loads or when the
/// route has none to give. Public for a plugin screen that shows a console-route picture, such as an order line's
/// design preview (`/api/plugin-storage/file`).
public struct ConsoleImage: View {
  let src: String
  let api: ConsoleAPIClient
  let label: String?
  @State private var image: CGImage?
  @State private var failed = false

  public init(src: String, api: ConsoleAPIClient, label: String?) {
    self.src = src
    self.api = api
    self.label = label
  }

  public var body: some View {
    Group {
      if let image {
        Image(image, scale: 1, label: Text(label ?? ""))
          .resizable()
          .aspectRatio(contentMode: .fit)
      } else {
        ZStack {
          AglynColor.primary.opacity(0.08)
          if failed {
            Image(systemName: "photo").font(.system(size: 28)).foregroundStyle(AglynColor.tint.opacity(0.7))
          } else {
            ProgressView()
          }
        }
        .accessibilityLabel(label ?? "")
      }
    }
    .task(id: src) {
      image = nil
      failed = false
      let data = try? await ConsoleImageSource.load(src, api: api)
      guard !Task.isCancelled else { return }
      if let data, let source = CGImageSourceCreateWithData(data as CFData, nil), let made = CGImageSourceCreateImageAtIndex(source, 0, nil) {
        image = made
      } else {
        failed = true
      }
    }
  }
}
