// Copyright 2026 Aglyn LLC
// SPDX-License-Identifier: Apache-2.0

import AglynCore
import XCTest

@testable import AglynSite

/// Build for a client's rules (AGL-3958), held to the console's own cases (`client-build.spec.ts` and the screen's spec).
/// The Kotlin kit's ClientBuildTest.
final class ClientBuildTests: XCTestCase {
  private let intake = ClientBuildIntake(
    businessName: "Harbor Plumbing", whatTheyDo: "a family plumbing business", towns: "Austin and Round Rock",
    phone: "(512) 555-0123", email: "owner@example.com", hours: "Mon–Fri 8–5",
    ownerWords: "Three generations fixing pipes the right way.")

  func testNeedsTheNameAndWhatTheyDo() {
    let errors = clientBuildIntakeErrors(ClientBuildIntake(phone: "(512) 555-0123"))
    XCTAssertEqual(errors[.businessName], "Name the business.")
    XCTAssertEqual(errors[.whatTheyDo], "Say what the business does.")
    XCTAssertTrue(clientBuildIntakeErrors(intake).isEmpty)
  }

  func testNeedsAPhoneOrAnEmail() {
    var none = intake
    none.phone = ""
    none.email = ""
    XCTAssertEqual(clientBuildIntakeErrors(none)[.phone], "Add a phone or an email, so the owner gets the preview.")
    var phoneOnly = intake
    phoneOnly.email = ""
    XCTAssertTrue(clientBuildIntakeErrors(phoneOnly).isEmpty)
    var emailOnly = intake
    emailOnly.phone = ""
    XCTAssertTrue(clientBuildIntakeErrors(emailOnly).isEmpty)
  }

  func testRefusesAPhoneAndAnEmailItCannotUse() {
    var bad = intake
    bad.phone = "555-0123"
    bad.email = "owner@"
    let errors = clientBuildIntakeErrors(bad)
    XCTAssertEqual(errors[.phone], "Type a phone number with its area code.")
    XCTAssertEqual(errors[.email], "Type an email address like name@example.com.")
  }

  func testBoundsEveryAnswer() {
    var long = intake
    long.ownerWords = String(repeating: "x", count: 1_501)
    XCTAssertEqual(clientBuildIntakeErrors(long)[.ownerWords], "Keep this under 1,500 characters.")
  }

  func testTextsThePhoneAsE164() {
    XCTAssertEqual(clientBuildPhone(intake.phone), "+15125550123")
    XCTAssertEqual(clientBuildPhone("1 512 555 0123"), "+15125550123")
    XCTAssertEqual(clientBuildPhone("+44 20 7946 0958"), "+442079460958")
    XCTAssertNil(clientBuildPhone(""))
  }

  func testReadsADomainAsItIsTypedOnAPhone() {
    XCTAssertEqual(normalizeClientBuildDomainName("https://www.HarborPlumbing.com/about"), "harborplumbing.com")
    XCTAssertEqual(normalizeClientBuildDomainName("harbor-plumbing.co.uk."), "harbor-plumbing.co.uk")
    XCTAssertNil(normalizeClientBuildDomainName("harbor plumbing"))
    XCTAssertNil(normalizeClientBuildDomainName("localhost"))
    XCTAssertNil(normalizeClientBuildDomainName(nil))
  }

  func testSaysBothPricesTogether() {
    XCTAssertEqual(domainPriceText(firstYearUsd: 11.25, renewalUsd: 18.99), "$11.25 the first year, then $18.99 a year")
    XCTAssertEqual(domainPriceText(firstYearUsd: 13, renewalUsd: 13), "$13.00 a year")
  }

  func testStartsTheSearchFromTheBusinessName() {
    XCTAssertEqual(clientBuildSlugQuery("Harbor Plumbing LLC"), "harborplumbing")
    XCTAssertEqual(clientBuildSlugQuery("Smith & Co."), "smith")
  }

  func testResumesAtTheFirstUnfinishedStep() {
    XCTAssertEqual(clientBuildResumeStep(nil), .details)
    XCTAssertEqual(clientBuildResumeStep(ClientBuildRecord()), .domain)
    XCTAssertEqual(clientBuildResumeStep(ClientBuildRecord(domain: .free)), .photos)
    XCTAssertEqual(clientBuildResumeStep(ClientBuildRecord(domain: .free, hostID: "h1")), .photos)
    XCTAssertEqual(clientBuildResumeStep(ClientBuildRecord(domain: .free, hostID: "h1", jobID: "j1")), .send)
    XCTAssertEqual(clientBuildResumeStep(ClientBuildRecord(domain: .free, hostID: "h1", starter: true)), .send)
    XCTAssertEqual(clientBuildResumeStep(ClientBuildRecord(domain: .free, starter: true)), .photos)
  }

  func testTellsTheOwnerTheAddressItWillLiveAt() {
    let live = "https://harbor.example.app"
    XCTAssertEqual(clientBuildSiteAddress(.free, liveURL: live), "harbor.example.app")
    XCTAssertEqual(clientBuildSiteAddress(.own(name: "example.com"), liveURL: live), "example.com")
    XCTAssertNil(clientBuildSiteAddress(nil, liveURL: nil))
  }

  func testSaysWhatASendCameTo() {
    let (phone, email) = ("(512) 555-0123", "owner@example.com")
    XCTAssertEqual(
      clientBuildPreviewOutcomeText(.init(emailed: true, text: "unavailable"), phone: phone, email: email),
      "Emailed to owner@example.com. Texting is not set up here.")
    XCTAssertEqual(
      clientBuildPreviewOutcomeText(.init(emailed: false, text: "invalid-number"), phone: phone, email: email),
      "Nothing was sent. The phone number could not be texted. The email could not be sent.")
    XCTAssertEqual(
      clientBuildPreviewOutcomeText(.init(emailed: true, text: "sent"), phone: phone, email: email),
      "Texted to (512) 555-0123 and emailed to owner@example.com.")
  }

  func testWordsTheSendButtonByChannel() {
    let all = ClientBuildCapabilities(domainSearch: false, text: true, email: true)
    XCTAssertEqual(clientBuildChannels(intake, all), ["text", "email"])
    XCTAssertEqual(clientBuildSendLabel(sending: false, sentBefore: false, channels: ["text", "email"]), "Text and email the preview")
    XCTAssertEqual(clientBuildSendLabel(sending: false, sentBefore: false, channels: ["email"]), "Email the preview")
    XCTAssertEqual(clientBuildSendLabel(sending: false, sentBefore: true, channels: ["email"]), "Send the preview again")
    XCTAssertEqual(clientBuildSendBlocked(published: false, channels: ["email"]), "The site is still being built.")
    XCTAssertEqual(
      clientBuildSendBlocked(published: true, channels: []), "Neither texting nor email is set up here for the details given.")
  }

  func testReadsTheStoredRecordAndSaysTheHandoff() throws {
    let json = try XCTUnwrap(
      JSONValue.decode(
        Data(
          #"""
          {"intake":{"businessName":"Harbor Plumbing","whatTheyDo":"plumbing","phone":"","email":"o@example.com"},
           "domain":{"choice":"register","name":"harborplumbing.com","firstYearUsd":11.25,"renewalUsd":18.99},
           "intent":{"plan":"pro","addons":["siteCare"],"interval":"month",
                     "domain":{"name":"harborplumbing.com","firstYearUsd":11.25,"renewalUsd":18.99}},
           "hostId":"h1","host":"harbor","jobId":null,"starter":true,"previewSentAt":null}
          """#.utf8)))
    let record = try XCTUnwrap(ClientBuildRecord(json: json))
    XCTAssertEqual(record.domain, .register(name: "harborplumbing.com", firstYearUsd: 11.25, renewalUsd: 18.99))
    XCTAssertEqual(record.hostID, "h1")
    XCTAssertEqual(clientBuildResumeStep(record), .send)
    XCTAssertEqual(clientBuildStepSummary(.photos, record: record), "Site harbor")
    XCTAssertEqual(clientBuildStepSummary(.build, record: record), "The starter site")
    XCTAssertEqual(
      clientBuildHandoffSummary(record.intent),
      "Proposes Pro with Site Care, billed monthly, and harborplumbing.com ($11.25 the first year, then $18.99 a year), bought by the owner after they subscribe."
    )
    let draft = ClientBuildBundleDraft(intent: record.intent)
    XCTAssertEqual(draft.plan, "pro")
    XCTAssertEqual(draft.addons, ["siteCare": 1])
    XCTAssertEqual(
      draft.proposal(note: "  "), ["plan": "pro", "interval": "month", "addons": ["siteCare": 1]])
  }

  // The hand-off's bundle, fee and link (`staff-bundle-fields`, `staff-build-fee-fields`, `staff-bundle-link`).

  func testSaysEachAddOnsPriceOnThePlanAndWhatAnUnsoldOneNeeds() {
    XCTAssertEqual(bundleAddonPriceLabel("siteCare", plan: "starter"), "$49/mo")
    XCTAssertEqual(bundleAddonPriceLabel("hosts", plan: "starter"), "$25/mo each")
    XCTAssertEqual(bundleAddonPriceLabel("aiAddon", plan: "pro"), "5,000 credits a block · $10/mo each")
    XCTAssertEqual(bundleAddonNeeds("posRegisters", plan: "starter"), "Needs Pro or higher")
    XCTAssertNil(bundleAddonNeeds("posRegisters", plan: "pro"))
    XCTAssertEqual(bundleAddonPriceLabel("posRegisters", plan: "pro"), "$89/mo each")
    XCTAssertTrue(bundleListedAddons(plan: "starter").contains("posRegisters"))
    XCTAssertEqual(bundleCountedLabel("aiAddon"), "Aglyn AI credit blocks")
  }

  func testRefitsTheAddOnsWhenThePlanChanges() {
    var intent = ClientBuildIntent()
    intent.plan = "pro"
    var draft = ClientBuildBundleDraft(intent: intent)
    draft.setQuantity("posRegisters", 2)
    draft.setQuantity("managers", 500)
    XCTAssertEqual(draft.addons, ["siteCare": 1, "posRegisters": 2, "managers": 100])
    draft.setPlan("starter")
    XCTAssertEqual(draft.addons, ["siteCare": 1, "managers": 3])
  }

  func testDescribesTheBundleInOneLine() {
    XCTAssertEqual(
      describeBundle(plan: "starter", addons: ["siteCare": 1, "hosts": 2], interval: "year", coupon: "BOOTH25"),
      "Starter with 2 × Extra site and Site Care, billed yearly, code BOOTH25")
    XCTAssertEqual(
      describeBundle(plan: "pro", addons: [:], interval: "yearMonthly", coupon: nil), "Pro, billed monthly on a 12-month commitment")
  }

  func testReadsAndRefusesABuildFeeAsStaffTypeIt() {
    XCTAssertEqual(buildFeeCents(fromDollars: "$1,250.50"), 125_050)
    XCTAssertNil(buildFeeCents(fromDollars: " "))
    XCTAssertNil(buildFeeProblem(amount: "", label: ""))
    XCTAssertEqual(buildFeeProblem(amount: "12.345", label: ""), "The build fee must be a whole number of cents")
    XCTAssertEqual(buildFeeProblem(amount: "0.50", label: ""), "The build fee must be between $1 and $50,000")
    XCTAssertEqual(buildFeeProblem(amount: "50001", label: ""), "The build fee must be between $1 and $50,000")
    XCTAssertEqual(buildFeeProblem(amount: "350", label: String(repeating: "x", count: 121)), "The build fee’s label is at most 120 characters")
    XCTAssertEqual(formatBuildFeeUsd(35_000), "$350")
    XCTAssertEqual(formatBuildFeeUsd(125_050), "$1,250.50")
    XCTAssertEqual(describeBuildFee(cents: 35_000, label: "Website build"), "Website build, $350 one time")
  }

  func testCarriesTheFeeOnTheProposalAndSaysItInTheConfirmation() {
    var draft = ClientBuildBundleDraft(intent: ClientBuildIntent())
    draft.coupon = "BOOTH25"
    draft.feeAmount = "350"
    draft.feeLabel = " Website build "
    XCTAssertEqual(
      draft.proposal(note: "Thanks"),
      [
        "plan": "starter", "interval": "month", "addons": ["siteCare": 1], "coupon": "BOOTH25",
        "buildFee": ["amountCents": 35_000, "label": "Website build"], "note": "Thanks",
      ])
    XCTAssertEqual(
      draft.handoffWhat, "Handoff with Starter with Site Care, billed monthly, code BOOTH25, plus Website build, $350 one time")
    draft.feeAmount = ""
    XCTAssertEqual(draft.handoffWhat, "Handoff with Starter with Site Care, billed monthly, code BOOTH25")
  }

  func testWarnsOfAnOpenChargeForWorkQuote() {
    XCTAssertNil(chargeForWorkOverlapWarning([.init(title: "Site build", status: "invoiced", priceUsd: 900)]))
    XCTAssertEqual(
      chargeForWorkOverlapWarning([.init(title: "Site build", status: "quoted", priceUsd: 900)]),
      "This workspace has an open Charge for work quote, Site build $900 (quoted). If it is the same build, withdraw it so the client is not billed twice."
    )
  }

  func testOpensTheDomainLineOnTheBuildsPickAndChecksIt() {
    var intent = ClientBuildIntent()
    intent.domain = ("harborplumbing.com", 11.25, 18.99)
    var domain = ClientBuildBundleDomain(intent: intent, hostID: "h1")
    XCTAssertEqual(domain.firstYear, "11.25")
    XCTAssertNil(domain.problem)
    XCTAssertEqual(
      domain.body, ["name": "harborplumbing.com", "firstYearCents": 1125, "renewalCents": 1899, "hostId": "h1"])
    domain.hostID = ""
    XCTAssertEqual(domain.problem, "Choose the site the domain is for")
    domain.renewal = ""
    XCTAssertEqual(domain.problem, "Enter both prices from the domain search")
    domain.name = "not a domain"
    XCTAssertEqual(domain.problem, "Enter a domain name, like example.com")
    XCTAssertNil(ClientBuildBundleDomain().body)
  }

  func testReadsAMintedLinkAsTheQRSheetSaysIt() throws {
    let answer = try XCTUnwrap(
      JSONValue.decode(
        Data(
          #"""
          {"url":"https://app.example.com/b/abc","expiresAt":1800000000000,
           "intent":{"plan":"pro","addons":{"siteCare":1},"interval":"year"},
           "domain":{"name":"harborplumbing.com","firstYearCents":1125,"renewalCents":1899},
           "buildFee":{"amountCents":35000,"label":"Website build"},"droppedAddons":["posRegisters"]}
          """#.utf8)))
    let minted = try XCTUnwrap(MintedBundleLink(answer: answer, draft: ClientBuildBundleDraft(intent: ClientBuildIntent())))
    XCTAssertEqual(minted.summary, "Pro with Site Care, billed yearly")
    XCTAssertEqual(minted.domainLine, "harborplumbing.com — $11.25 first year, renews yearly at $18.99")
    XCTAssertEqual(minted.buildFeeLine, "Website build, $350 one time")
    XCTAssertTrue(minted.droppedAddons)
  }
}
