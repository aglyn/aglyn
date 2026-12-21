// Copyright 2026 Aglyn LLC
// SPDX-License-Identifier: Apache-2.0

import AglynCore
import AglynHardware
import Foundation

/*
 * THE CARD READER'S SERVER SIDE.
 *
 * A device reader (the Stripe Terminal SDK) asks for a connection token
 * whenever it needs one. `commerce/pos-terminal-connection-token` mints it
 * for ONE site, scoped to the site's Terminal Location, after the same gate
 * as a sale. Card-present payments settle on the platform account, so there
 * is no merchant to connect on behalf of: the reader never sets
 * `onBehalfOf`, and the server's intent route alone chooses the account.
 */

let terminalTokenRoute = "/api/commerce/pos-terminal-connection-token"

/// What the readers screen draws: may this site take cards on a device reader yet.
struct TerminalReadiness: Equatable {
  let available: Bool
  let testMode: Bool
  let merchantReady: Bool
  let locationReady: Bool
  /// The store has a Stripe account, ready or not (AGL-4061): one not ready yet is worth asking Stripe about.
  let merchantAccount: Bool
  /// Whether the store has decided sales tax, and whether this person may (AGL-4061): the "Sales tax" row only.
  let tax: SalesTaxStanding
  /// Card readiness: sales tax is never part of it.
  var ready: Bool { available && merchantReady && locationReady }

  init(
    available: Bool, testMode: Bool, merchantReady: Bool, locationReady: Bool, merchantAccount: Bool = false,
    tax: SalesTaxStanding = SalesTaxStanding()
  ) {
    self.available = available
    self.testMode = testMode
    self.merchantReady = merchantReady
    self.locationReady = locationReady
    self.merchantAccount = merchantAccount
    self.tax = tax
  }

  /// Opening Card readers on a store that is not ready but has a Stripe account asks Stripe once (AGL-4061): the
  /// stored answer may be older than Stripe's.
  var asksStripeOnOpen: Bool { !merchantReady && merchantAccount }
}

/// The route's 409 as a setup error the screen can act on, no answer at all
/// as `unreachable` (the reader may then start offline, AGL-4039); anything
/// else unchanged.
func asSetupError(_ error: Error) -> Error {
  if let api = error as? ConsoleAPIError, api.status == 0 {
    return CardReaderSetupError(code: .unreachable, message: api.message)
  }
  guard let api = error as? ConsoleAPIError, api.status == 409, case .object(let body)? = api.body,
    case .string(let raw)? = body["code"], let code = CardReaderSetupCode(rawValue: raw)
  else { return error }
  return CardReaderSetupError(code: code, message: api.message)
}

func readReaderSession(_ body: JSONValue?) throws -> CardReaderSession {
  guard case .object(let record)? = body else { throw TerminalSessionError.notSetUp }
  let secret = record["secret"]?.stringValue ?? ""
  let location = record["locationId"]?.stringValue ?? ""
  guard secret.hasPrefix("pst_"), location.hasPrefix("tml_") else { throw TerminalSessionError.notSetUp }
  let name = String((record["merchantDisplayName"]?.stringValue ?? "").prefix(100))
  return CardReaderSession(
    secret: secret, locationID: location, merchantDisplayName: name.isEmpty ? "Store" : name,
    testMode: record["testMode"] == .bool(true))
}

enum TerminalSessionError: Error, LocalizedError {
  case notSetUp
  var errorDescription: String? { "Card readers are not set up for this store yet." }
}

/// Commerce's connection tokens, readiness and Terminal Location for one site.
struct CommerceTerminalConnection: CardReaderSessionSource {
  let api: ConsoleAPIClient

  func session(hostID: String) async throws -> CardReaderSession {
    do {
      return try readReaderSession(
        try await api.request(
          terminalTokenRoute, method: .post, body: ["hostId": .string(hostID), "action": "token"]))
    } catch {
      throw asSetupError(error)
    }
  }

  /// Gives the site its Terminal Location from `address` (the route's `location` action), so Tap to Pay and Bluetooth
  /// readers can connect. Answers the Location's id; a refusal throws the route's own words (`ConsoleAPIError`).
  func registerLocation(hostID: String, address: ReaderAddress) async throws -> String {
    let body = try await api.request(
      terminalTokenRoute, method: .post,
      body: ["hostId": .string(hostID), "action": "location", "address": address.json])
    return body?["locationId"]?.stringValue ?? ""
  }

  func readiness(hostID: String) async throws -> TerminalReadiness {
    let body = try await api.request(
      terminalTokenRoute, method: .post, body: ["hostId": .string(hostID), "action": "status"])
    return readTerminalReadiness(body)
  }
}

/// The readers route's `status` answer. `taxDecided` absent (an older console) reads as not saying.
func readTerminalReadiness(_ body: JSONValue?) -> TerminalReadiness {
  func flag(_ key: String) -> Bool { body?[key] == .bool(true) }
  return TerminalReadiness(
    available: flag("available"), testMode: flag("testMode"), merchantReady: flag("merchantReady"),
    locationReady: flag("locationReady"), merchantAccount: flag("merchantAccount"),
    tax: SalesTaxStanding(
      decided: body?["taxDecided"]?.boolValue, canDecide: flag("canDecideTax"), refusal: body?["taxRefusal"]?.stringValue))
}
