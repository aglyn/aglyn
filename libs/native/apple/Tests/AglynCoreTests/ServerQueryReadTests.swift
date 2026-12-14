// Copyright 2026 Aglyn LLC
// SPDX-License-Identifier: Apache-2.0

import XCTest

@testable import AglynCore

/// A reader whose query listener answers from the cache with one document, then from the server with three.
private final class CacheThenServerReader: FirestoreReader, @unchecked Sendable {
  var serverAnswers = true

  @MainActor
  func listen(_ query: FirestoreQuery, _ onChange: @escaping @MainActor (Result<[FirestoreDocument], Error>) -> Void)
    -> FirestoreListening
  { NoListener() }

  @MainActor
  func listenAnswer(
    _ query: FirestoreQuery,
    _ onChange: @escaping @MainActor (Result<FirestoreAnswer<[FirestoreDocument]>, Error>) -> Void
  ) -> FirestoreListening {
    let cached = [FirestoreDocument(id: "home", data: [:], fromCache: true)]
    onChange(.success(FirestoreAnswer(cached, fromCache: true)))
    if serverAnswers {
      let server = ["home", "about", "news"].map { FirestoreDocument(id: $0, data: [:]) }
      Task { @MainActor in onChange(.success(FirestoreAnswer(server, fromCache: false))) }
    }
    return NoListener()
  }

  @MainActor
  func listenDocument(_ path: [String], _ onChange: @escaping @MainActor (Result<FirestoreDocument?, Error>) -> Void)
    -> FirestoreListening
  { NoListener() }

  func setDocument(_ path: [String], _ fields: [String: Any], merge: Bool) async throws {}
  func deleteDocument(_ path: [String]) async throws {}
}

/// The iPhone's Pages list stopped at Home: the cache's one-page answer to its first window read as the site's end.
final class ServerQueryReadTests: XCTestCase {
  @MainActor
  func testWaitsPastTheCachesShortAnswer() async throws {
    let docs = try await CacheThenServerReader().readFromServer(FirestoreQuery(["hosts", "h", "screens"]))
    XCTAssertEqual(docs.map(\.id), ["home", "about", "news"])
  }

  @MainActor
  func testOfflineTheCachesAnswerStandsAfterTheWait() async throws {
    let reader = CacheThenServerReader()
    reader.serverAnswers = false
    let docs = try await reader.readFromServer(FirestoreQuery(["hosts", "h", "screens"]), wait: 0.05)
    XCTAssertEqual(docs.map(\.id), ["home"])
  }
}
