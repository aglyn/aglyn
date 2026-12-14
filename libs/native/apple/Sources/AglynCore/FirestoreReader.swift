// Copyright 2026 Aglyn LLC
// SPDX-License-Identifier: Apache-2.0

import AglynContracts
import Foundation

/// One Firestore document as the app reads it: its id and its fields.
public struct FirestoreDocument: @unchecked Sendable {
  public let id: String
  /// Plain values: String, Bool, Int/Double (as NSNumber), Date, arrays and dictionaries.
  public let data: [String: Any]
  /// The snapshot came from the device's cache, not confirmed by the server
  /// (the web SDK's `metadata.fromCache`). An editor that writes a whole
  /// document back refuses to save over a row the server has not confirmed.
  public let fromCache: Bool

  public init(id: String, data: [String: Any], fromCache: Bool = false) {
    self.id = id
    self.data = data
    self.fromCache = fromCache
  }

  public func string(_ key: String) -> String? { data[key] as? String }
  public func bool(_ key: String) -> Bool? { data[key] as? Bool }
  public func int(_ key: String) -> Int? { (data[key] as? NSNumber)?.intValue }
  public func double(_ key: String) -> Double? { (data[key] as? NSNumber)?.doubleValue }
  public func date(_ key: String) -> Date? { data[key] as? Date }
}

/// A query the reader runs: a collection path, equality filters, an order and a window.
public struct FirestoreQuery: @unchecked Sendable {
  public struct Order: Sendable {
    public var field: String
    public var descending: Bool
    public init(_ field: String, descending: Bool = false) {
      self.field = field
      self.descending = descending
    }
  }

  public var collection: [String]
  public var equals: [(field: String, value: Any)]
  /// Filters beyond equality, as a list-query plan makes them.
  public var filters: [ListQueryConstraint]
  public var order: [Order]
  public var limit: Int?
  /// Also answer when only the snapshot's metadata changes — a cached
  /// answer the server then confirms — so `fromCache` turns false on screen.
  public var includeMetadataChanges: Bool
  /// Read every collection named `collection.last`, wherever it sits (the web SDK's `collectionGroup`): a workspace's
  /// rows across all its sites, which the rules admit under an `orgId` clause.
  public var collectionGroup: Bool

  public init(
    _ collection: [String], equals: [(field: String, value: Any)] = [], filters: [ListQueryConstraint] = [],
    order: [Order] = [], limit: Int? = nil, includeMetadataChanges: Bool = false, collectionGroup: Bool = false
  ) {
    self.collectionGroup = collectionGroup
    self.collection = collection
    self.equals = equals
    self.filters = filters
    self.order = order
    self.limit = limit
    self.includeMetadataChanges = includeMetadataChanges
  }

  /// Every filter, equality ones first.
  public var allFilters: [ListQueryConstraint] {
    equals.map { ListQueryConstraint(path: $0.field, op: .equal, value: $0.value) } + filters
  }

  public var path: String { collection.joined(separator: "/") }

  /// The query a server count or sum runs: every document it matches, its window dropped. The web SDK's
  /// `getCountFromServer` honors a `limit`, so a count over a one-row query answers at most 1 (AGL-4011: the iPhone's
  /// CRM at a glance read 1 contact where the console and Android read 13); every count and sum here asks for the
  /// whole match, as the Kotlin readers do.
  public var wholeMatch: FirestoreQuery {
    var whole = self
    whole.limit = nil
    return whole
  }
}

/// A value the server fills in on write.
public enum FirestoreSentinel: Sendable {
  case serverTimestamp
  /// Removes its field in a merge: the web SDK's `deleteField()`.
  case delete
}

/// An array field changed by its elements alone, without reading the list first: the web SDK's `arrayUnion` (adds each
/// element the array lacks) and `arrayRemove` (removes every equal element). Two devices changing different elements
/// never overwrite each other's list.
public struct FirestoreArrayChange: @unchecked Sendable {
  public enum Kind: Sendable { case union, remove }
  public let kind: Kind
  /// Plain values (String, NSNumber, maps of them).
  public let elements: [Any]

  public static func union(_ elements: [Any]) -> FirestoreArrayChange { .init(kind: .union, elements: elements) }
  public static func remove(_ elements: [Any]) -> FirestoreArrayChange { .init(kind: .remove, elements: elements) }
}

/// Writes the console makes straight to Firestore (no route), made the same
/// way under the same security rules, as the signed-in person (the Kotlin
/// kit's `FirestoreWriter`). `merge` is the web SDK's
/// `setDoc(ref, data, { merge: true })`: nested maps merge key by key, every
/// other value replaces its field, a missing document is created, a `Date`
/// writes a timestamp and `FirestoreSentinel.delete` removes its field.
public protocol FirestoreWriter: Sendable {
  func merge(_ path: [String], _ data: [String: Any]) async throws
  /// Deletes a document (the web SDK's `deleteDoc`); a writer that cannot, throws.
  func delete(_ path: [String]) async throws
  /// The web SDK's `updateDoc(ref, data)`: each top-level key replaces that
  /// field whole (a map value is not merged into the stored map), and the
  /// document must already exist.
  func update(_ path: [String], _ data: [String: Any]) async throws
}

extension FirestoreWriter {
  public func delete(_ path: [String]) async throws { throw FirestoreWriteUnavailable() }

  public func update(_ path: [String], _ data: [String: Any]) async throws {
    throw ConsoleAPIError(status: 0, message: "Saving is not available here.")
  }
}

struct FirestoreWriteUnavailable: LocalizedError {
  var errorDescription: String? { "Deleting is not available here." }
}

/// The writer over a reader's own merge write.
public struct ReaderMergeWriter: FirestoreWriter {
  let reader: FirestoreReader
  public init(_ reader: FirestoreReader) { self.reader = reader }
  public func merge(_ path: [String], _ data: [String: Any]) async throws {
    try await reader.setDocument(path, data, merge: true)
  }
  public func delete(_ path: [String]) async throws {
    try await reader.deleteDocument(path)
  }
  public func update(_ path: [String], _ data: [String: Any]) async throws {
    try await reader.updateDocument(path, data)
  }
}

/// A shell with nothing to write through; every write fails with words for the screen.
public struct NoFirestoreWrites: FirestoreWriter {
  public init() {}
  public func merge(_ path: [String], _ data: [String: Any]) async throws {
    throw ConsoleAPIError(status: 0, message: "Saving is not available here.")
  }
}

/// A live listener; `remove()` stops it.
public protocol FirestoreListening: AnyObject {
  func remove()
}

/// How the app reads Firestore: under the same security rules the console
/// runs under, as the signed-in member. An interface rather than the SDK, so
/// a platform without the SDK (or a test) can stand in its own reader.
///
/// Its writes are the ones the console makes straight to Firestore, under the
/// same rules (a plugin reaches them through `FirestoreWriter`); every other
/// write goes through the console API route the console calls.
public protocol FirestoreReader: AnyObject, Sendable {
  @MainActor
  func listen(
    _ query: FirestoreQuery,
    _ onChange: @escaping @MainActor (Result<[FirestoreDocument], Error>) -> Void
  ) -> FirestoreListening

  @MainActor
  func listenDocument(
    _ path: [String],
    _ onChange: @escaping @MainActor (Result<FirestoreDocument?, Error>) -> Void
  ) -> FirestoreListening

  /// `listen`, with whether the answer as a whole came from the device's cache (the web SDK's `metadata.fromCache`).
  /// An empty answer carries no document to say so, and an empty list the server has not confirmed is a guess, not
  /// "none" (AGL-4047). A reader that only reads the server keeps the default, which answers from the documents.
  @MainActor
  func listenAnswer(
    _ query: FirestoreQuery,
    _ onChange: @escaping @MainActor (Result<FirestoreAnswer<[FirestoreDocument]>, Error>) -> Void
  ) -> FirestoreListening

  /// `listenDocument`, with whether the answer came from the cache: a missing document the server has not confirmed
  /// is not missing yet (AGL-4047).
  @MainActor
  func listenDocumentAnswer(
    _ path: [String],
    _ onChange: @escaping @MainActor (Result<FirestoreAnswer<FirestoreDocument?>, Error>) -> Void
  ) -> FirestoreListening

  /// Writes fields (a `FirestoreSentinel` value becomes its server value).
  func setDocument(_ path: [String], _ fields: [String: Any], merge: Bool) async throws
  func deleteDocument(_ path: [String]) async throws

  /// The web SDK's `updateDoc`: replaces each top-level field whole, on a document that exists.
  func updateDocument(_ path: [String], _ fields: [String: Any]) async throws

  /// The server's count of every document a query matches (the web SDK's
  /// `getCountFromServer`; the query's `limit` is ignored, see `wholeMatch`), or
  /// nil where the reader cannot ask for one; a caller then falls back to the
  /// rows it holds.
  func count(_ query: FirestoreQuery) async throws -> Int?

  /// The server's total of a numeric field over every document a query
  /// matches (the web SDK's `getAggregateFromServer` with `sum`): the figure a
  /// balance or a liability reads, never the total of a capped list. Nil where
  /// the reader cannot ask for one.
  func sum(_ query: FirestoreQuery, field: String) async throws -> Double?
}

extension FirestoreReader {
  public func count(_ query: FirestoreQuery) async throws -> Int? { nil }
  public func sum(_ query: FirestoreQuery, field: String) async throws -> Double? { nil }

  public func updateDocument(_ path: [String], _ fields: [String: Any]) async throws {
    throw ConsoleAPIError(status: 0, message: "Saving is not available here.")
  }
}

/// One answer of a listener and whether it came from the device's cache, the server not having confirmed it yet.
public struct FirestoreAnswer<Value> {
  public let value: Value
  public let fromCache: Bool

  public init(_ value: Value, fromCache: Bool) {
    self.value = value
    self.fromCache = fromCache
  }
}

extension FirestoreReader {
  @MainActor
  public func listenAnswer(
    _ query: FirestoreQuery,
    _ onChange: @escaping @MainActor (Result<FirestoreAnswer<[FirestoreDocument]>, Error>) -> Void
  ) -> FirestoreListening {
    listen(query) { result in onChange(result.map { FirestoreAnswer($0, fromCache: $0.contains(where: \.fromCache)) }) }
  }

  @MainActor
  public func listenDocumentAnswer(
    _ path: [String],
    _ onChange: @escaping @MainActor (Result<FirestoreAnswer<FirestoreDocument?>, Error>) -> Void
  ) -> FirestoreListening {
    listenDocument(path) { result in onChange(result.map { FirestoreAnswer($0, fromCache: $0?.fromCache == true) }) }
  }

  /// One read of a document the server has answered for: a missing document the cache reports first is waited past
  /// (AGL-4047). A document the cache holds is answered at once, as `readOnce` does.
  @MainActor
  public func readConfirmed(_ path: [String]) async throws -> FirestoreDocument? {
    try await withCheckedThrowingContinuation { continuation in
      var listener: FirestoreListening?
      var done = false
      listener = listenDocumentAnswer(path) { result in
        guard !done else { return }
        if case .success(let answer) = result, answer.value == nil, answer.fromCache { return }
        done = true
        listener?.remove()
        continuation.resume(with: result.map(\.value))
      }
      if done { listener?.remove() }
    }
  }

  /// One read of a query the server has answered for: an empty list the cache reports first is waited past (AGL-4047).
  @MainActor
  public func readConfirmed(_ query: FirestoreQuery) async throws -> [FirestoreDocument] {
    var query = query
    query.includeMetadataChanges = true
    return try await withCheckedThrowingContinuation { continuation in
      var listener: FirestoreListening?
      var done = false
      listener = listenAnswer(query) { result in
        guard !done else { return }
        if case .success(let answer) = result, answer.value.isEmpty, answer.fromCache { return }
        done = true
        listener?.remove()
        continuation.resume(with: result.map(\.value))
      }
      if done { listener?.remove() }
    }
  }
}

/// A listener that does nothing, for a query that cannot run yet.
public final class NoListener: FirestoreListening {
  public init() {}
  public func remove() {}
}

extension FirestoreReader {
  /// One read of a query: the first answer its listener gives, then the listener stops.
  @MainActor
  public func readOnce(_ query: FirestoreQuery) async throws -> [FirestoreDocument] {
    try await withCheckedThrowingContinuation { continuation in
      var listener: FirestoreListening?
      var done = false
      listener = listen(query) { result in
        guard !done else { return }
        done = true
        listener?.remove()
        continuation.resume(with: result)
      }
      if done { listener?.remove() }
    }
  }

  /// One read of a document as the server has it: the listener's answers are taken until one is not the device cache's
  /// copy (a route just changed the document, and the cache still holds the old one), or `wait` passes and the last
  /// answer stands.
  @MainActor
  public func readFromServer(_ path: [String], wait: TimeInterval = 4) async throws -> FirestoreDocument? {
    let read = ServerRead()
    return try await withCheckedThrowingContinuation { continuation in
      read.continuation = continuation
      read.listener = listenDocument(path) { result in
        read.last = result
        if case .success(let doc) = result, doc?.fromCache == true, !read.waited { return }
        read.finish(result)
      }
      if read.done { read.listener?.remove() }
      Task { @MainActor in
        try? await Task.sleep(nanoseconds: UInt64(wait * 1_000_000_000))
        // Only a copy already in hand stands; with none yet, the next answer settles it, cached or not.
        read.waited = true
        if let last = read.last { read.finish(last) }
      }
    }
  }

  /// One read of a query as the server has it: the listener's answers are taken until one is not the device cache's,
  /// or `wait` passes and the last answer stands (offline). A window that pages through a collection needs this: the
  /// cache can hold a few of its documents, and a short first answer reads as the collection's end.
  @MainActor
  public func readFromServer(_ query: FirestoreQuery, wait: TimeInterval = 4) async throws -> [FirestoreDocument] {
    var query = query
    query.includeMetadataChanges = true
    let read = ServerQueryRead()
    return try await withCheckedThrowingContinuation { continuation in
      read.continuation = continuation
      read.listener = listenAnswer(query) { result in
        read.last = result.map(\.value)
        if case .success(let answer) = result, answer.fromCache, !read.waited { return }
        read.finish(result.map(\.value))
      }
      if read.done { read.listener?.remove() }
      Task { @MainActor in
        try? await Task.sleep(nanoseconds: UInt64(wait * 1_000_000_000))
        read.waited = true
        if let last = read.last { read.finish(last) }
      }
    }
  }

  /// One read of a document.
  @MainActor
  public func readOnce(_ path: [String]) async throws -> FirestoreDocument? {
    try await withCheckedThrowingContinuation { continuation in
      var listener: FirestoreListening?
      var done = false
      listener = listenDocument(path) { result in
        guard !done else { return }
        done = true
        listener?.remove()
        continuation.resume(with: result)
      }
      if done { listener?.remove() }
    }
  }
}

/// One `readFromServer`'s state, on the main actor with the listener that feeds it.
@MainActor
private final class ServerQueryRead {
  var continuation: CheckedContinuation<[FirestoreDocument], Error>?
  var listener: FirestoreListening?
  var last: Result<[FirestoreDocument], Error>?
  var waited = false
  var done = false

  func finish(_ result: Result<[FirestoreDocument], Error>) {
    guard !done else { return }
    done = true
    listener?.remove()
    continuation?.resume(with: result)
    continuation = nil
  }
}

private final class ServerRead {
  var continuation: CheckedContinuation<FirestoreDocument?, Error>?
  var listener: FirestoreListening?
  var last: Result<FirestoreDocument?, Error>?
  var waited = false
  var done = false

  func finish(_ result: Result<FirestoreDocument?, Error>) {
    guard !done else { return }
    done = true
    listener?.remove()
    continuation?.resume(with: result)
    continuation = nil
  }
}
