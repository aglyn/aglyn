// Copyright 2026 Aglyn LLC
// SPDX-License-Identifier: Apache-2.0

package com.aglyn.site

import com.aglyn.site.clientbuild.ChargeForWorkProject
import com.aglyn.site.clientbuild.ClientBuildBundleDomain
import com.aglyn.site.clientbuild.ClientBuildBundleDraft
import com.aglyn.site.clientbuild.ClientBuildIntent
import com.aglyn.site.clientbuild.ClientBuildIntentDomain
import com.aglyn.site.clientbuild.MintedBundleLink
import com.aglyn.site.clientbuild.bundleAddonNeeds
import com.aglyn.site.clientbuild.bundleAddonPriceLabel
import com.aglyn.site.clientbuild.bundleCountedLabel
import com.aglyn.site.clientbuild.bundleListedAddons
import com.aglyn.site.clientbuild.buildFeeCents
import com.aglyn.site.clientbuild.buildFeeProblem
import com.aglyn.site.clientbuild.chargeForWorkOverlapWarning
import com.aglyn.site.clientbuild.describeBuildFee
import com.aglyn.site.clientbuild.describeBundle
import com.aglyn.site.clientbuild.formatBuildFeeUsd
import com.aglyn.site.clientbuild.ClientBuildCapabilities
import com.aglyn.site.clientbuild.ClientBuildDomain
import com.aglyn.site.clientbuild.ClientBuildField
import com.aglyn.site.clientbuild.ClientBuildIntake
import com.aglyn.site.clientbuild.ClientBuildPreviewOutcome
import com.aglyn.site.clientbuild.ClientBuildRecord
import com.aglyn.site.clientbuild.ClientBuildStep
import com.aglyn.site.clientbuild.clientBuildChannels
import com.aglyn.site.clientbuild.clientBuildHandoffSummary
import com.aglyn.site.clientbuild.clientBuildIntakeErrors
import com.aglyn.site.clientbuild.clientBuildPhone
import com.aglyn.site.clientbuild.clientBuildPreviewOutcomeText
import com.aglyn.site.clientbuild.clientBuildResumeStep
import com.aglyn.site.clientbuild.clientBuildSendBlocked
import com.aglyn.site.clientbuild.clientBuildSendLabel
import com.aglyn.site.clientbuild.clientBuildSiteAddress
import com.aglyn.site.clientbuild.clientBuildSlugQuery
import com.aglyn.site.clientbuild.clientBuildStepSummary
import com.aglyn.site.clientbuild.domainPriceText
import com.aglyn.site.clientbuild.normalizeClientBuildDomainName
import kotlinx.serialization.json.Json
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** Build for a client's rules (AGL-3958), held to the console's own cases. The Apple kit's ClientBuildTests. */
class ClientBuildTest {
  private val intake = ClientBuildIntake.of(
    ClientBuildField.BUSINESS_NAME to "Harbor Plumbing",
    ClientBuildField.WHAT_THEY_DO to "a family plumbing business",
    ClientBuildField.TOWNS to "Austin and Round Rock",
    ClientBuildField.PHONE to "(512) 555-0123",
    ClientBuildField.EMAIL to "owner@example.com",
    ClientBuildField.HOURS to "Mon–Fri 8–5",
    ClientBuildField.OWNER_WORDS to "Three generations fixing pipes the right way.",
  )

  @Test fun needsTheNameAndWhatTheyDo() {
    val errors = clientBuildIntakeErrors(ClientBuildIntake.of(ClientBuildField.PHONE to "(512) 555-0123"))
    assertEquals("Name the business.", errors[ClientBuildField.BUSINESS_NAME])
    assertEquals("Say what the business does.", errors[ClientBuildField.WHAT_THEY_DO])
    assertTrue(clientBuildIntakeErrors(intake).isEmpty())
  }

  @Test fun needsAPhoneOrAnEmail() {
    val none = intake.with(ClientBuildField.PHONE, "").with(ClientBuildField.EMAIL, "")
    assertEquals("Add a phone or an email, so the owner gets the preview.", clientBuildIntakeErrors(none)[ClientBuildField.PHONE])
    assertTrue(clientBuildIntakeErrors(intake.with(ClientBuildField.EMAIL, "")).isEmpty())
    assertTrue(clientBuildIntakeErrors(intake.with(ClientBuildField.PHONE, "")).isEmpty())
  }

  @Test fun refusesAPhoneAndAnEmailItCannotUse() {
    val errors = clientBuildIntakeErrors(intake.with(ClientBuildField.PHONE, "555-0123").with(ClientBuildField.EMAIL, "owner@"))
    assertEquals("Type a phone number with its area code.", errors[ClientBuildField.PHONE])
    assertEquals("Type an email address like name@example.com.", errors[ClientBuildField.EMAIL])
  }

  @Test fun boundsEveryAnswer() {
    val errors = clientBuildIntakeErrors(intake.with(ClientBuildField.OWNER_WORDS, "x".repeat(1_501)))
    assertEquals("Keep this under 1,500 characters.", errors[ClientBuildField.OWNER_WORDS])
  }

  @Test fun textsThePhoneAsE164() {
    assertEquals("+15125550123", clientBuildPhone(intake.phone))
    assertEquals("+15125550123", clientBuildPhone("1 512 555 0123"))
    assertEquals("+442079460958", clientBuildPhone("+44 20 7946 0958"))
    assertNull(clientBuildPhone(""))
  }

  @Test fun readsADomainAsItIsTypedOnAPhone() {
    assertEquals("harborplumbing.com", normalizeClientBuildDomainName("https://www.HarborPlumbing.com/about"))
    assertEquals("harbor-plumbing.co.uk", normalizeClientBuildDomainName("harbor-plumbing.co.uk."))
    assertNull(normalizeClientBuildDomainName("harbor plumbing"))
    assertNull(normalizeClientBuildDomainName("localhost"))
    assertNull(normalizeClientBuildDomainName(null))
  }

  @Test fun saysBothPricesTogether() {
    assertEquals("$11.25 the first year, then $18.99 a year", domainPriceText(11.25, 18.99))
    assertEquals("$13.00 a year", domainPriceText(13.0, 13.0))
  }

  @Test fun startsTheSearchFromTheBusinessName() {
    assertEquals("harborplumbing", clientBuildSlugQuery("Harbor Plumbing LLC"))
    assertEquals("smith", clientBuildSlugQuery("Smith & Co."))
  }

  @Test fun resumesAtTheFirstUnfinishedStep() {
    assertEquals(ClientBuildStep.DETAILS, clientBuildResumeStep(null))
    assertEquals(ClientBuildStep.DOMAIN, clientBuildResumeStep(ClientBuildRecord()))
    assertEquals(ClientBuildStep.PHOTOS, clientBuildResumeStep(ClientBuildRecord(domain = ClientBuildDomain.Free)))
    assertEquals(ClientBuildStep.PHOTOS, clientBuildResumeStep(ClientBuildRecord(domain = ClientBuildDomain.Free, hostId = "h1")))
    assertEquals(ClientBuildStep.SEND, clientBuildResumeStep(ClientBuildRecord(domain = ClientBuildDomain.Free, hostId = "h1", jobId = "j1")))
    assertEquals(ClientBuildStep.SEND, clientBuildResumeStep(ClientBuildRecord(domain = ClientBuildDomain.Free, hostId = "h1", starter = true)))
    assertEquals(ClientBuildStep.PHOTOS, clientBuildResumeStep(ClientBuildRecord(domain = ClientBuildDomain.Free, starter = true)))
  }

  @Test fun tellsTheOwnerTheAddressItWillLiveAt() {
    val live = "https://harbor.example.app"
    assertEquals("harbor.example.app", clientBuildSiteAddress(ClientBuildDomain.Free, live))
    assertEquals("example.com", clientBuildSiteAddress(ClientBuildDomain.Own("example.com"), live))
    assertNull(clientBuildSiteAddress(null, null))
  }

  @Test fun saysWhatASendCameTo() {
    val phone = "(512) 555-0123"
    val email = "owner@example.com"
    assertEquals(
      "Emailed to owner@example.com. Texting is not set up here.",
      clientBuildPreviewOutcomeText(ClientBuildPreviewOutcome(true, "unavailable"), phone, email),
    )
    assertEquals(
      "Nothing was sent. The phone number could not be texted. The email could not be sent.",
      clientBuildPreviewOutcomeText(ClientBuildPreviewOutcome(false, "invalid-number"), phone, email),
    )
    assertEquals(
      "Texted to (512) 555-0123 and emailed to owner@example.com.",
      clientBuildPreviewOutcomeText(ClientBuildPreviewOutcome(true, "sent"), phone, email),
    )
  }

  @Test fun wordsTheSendButtonByChannel() {
    assertEquals(listOf("text", "email"), clientBuildChannels(intake, ClientBuildCapabilities(text = true, email = true)))
    assertEquals("Text and email the preview", clientBuildSendLabel(false, false, listOf("text", "email")))
    assertEquals("Email the preview", clientBuildSendLabel(false, false, listOf("email")))
    assertEquals("Send the preview again", clientBuildSendLabel(false, true, listOf("email")))
    assertEquals("The site is still being built.", clientBuildSendBlocked(false, listOf("email")))
    assertEquals("Neither texting nor email is set up here for the details given.", clientBuildSendBlocked(true, emptyList()))
  }

  @Test fun readsTheStoredRecordAndSaysTheHandoff() {
    val json = Json.parseToJsonElement(
      """
      {"intake":{"businessName":"Harbor Plumbing","whatTheyDo":"plumbing","phone":"","email":"o@example.com"},
       "domain":{"choice":"register","name":"harborplumbing.com","firstYearUsd":11.25,"renewalUsd":18.99},
       "intent":{"plan":"pro","addons":["siteCare"],"interval":"month",
                 "domain":{"name":"harborplumbing.com","firstYearUsd":11.25,"renewalUsd":18.99}},
       "hostId":"h1","host":"harbor","jobId":null,"starter":true,"previewSentAt":null}
      """.trimIndent(),
    )
    val record = assertNotNull(ClientBuildRecord.from(json))
    assertEquals(ClientBuildDomain.Register("harborplumbing.com", 11.25, 18.99), record.domain)
    assertEquals("h1", record.hostId)
    assertEquals(ClientBuildStep.SEND, clientBuildResumeStep(record))
    assertEquals("Site harbor", clientBuildStepSummary(ClientBuildStep.PHOTOS, record))
    assertEquals("The starter site", clientBuildStepSummary(ClientBuildStep.BUILD, record))
    assertEquals(
      "Proposes Pro with Site Care, billed monthly, and harborplumbing.com ($11.25 the first year, then $18.99 a year), bought by the owner after they subscribe.",
      clientBuildHandoffSummary(record.intent),
    )
    val draft = ClientBuildBundleDraft.from(record.intent)
    assertEquals(mapOf("plan" to "pro", "interval" to "month", "addons" to mapOf("siteCare" to 1)), draft.proposal("  "))
  }

  // The hand-off's bundle, fee and link (`staff-bundle-fields`, `staff-build-fee-fields`, `staff-bundle-link`).

  @Test fun saysEachAddOnsPriceOnThePlanAndWhatAnUnsoldOneNeeds() {
    assertEquals("$49/mo", bundleAddonPriceLabel("siteCare", "starter"))
    assertEquals("$25/mo each", bundleAddonPriceLabel("hosts", "starter"))
    assertEquals("5,000 credits a block · $10/mo each", bundleAddonPriceLabel("aiAddon", "pro"))
    assertEquals("Needs Pro or higher", bundleAddonNeeds("posRegisters", "starter"))
    assertNull(bundleAddonNeeds("posRegisters", "pro"))
    assertEquals("$89/mo each", bundleAddonPriceLabel("posRegisters", "pro"))
    assertTrue("posRegisters" in bundleListedAddons("starter"))
    assertEquals("Aglyn AI credit blocks", bundleCountedLabel("aiAddon"))
  }

  @Test fun refitsTheAddOnsWhenThePlanChanges() {
    val draft = ClientBuildBundleDraft.from(ClientBuildIntent(plan = "pro")).withQuantity("posRegisters", 2).withQuantity("managers", 500)
    assertEquals(mapOf("siteCare" to 1, "posRegisters" to 2, "managers" to 100), draft.addons)
    assertEquals(mapOf("siteCare" to 1, "managers" to 3), draft.withPlan("starter").addons)
  }

  @Test fun describesTheBundleInOneLine() {
    assertEquals(
      "Starter with 2 × Extra site and Site Care, billed yearly, code BOOTH25",
      describeBundle("starter", mapOf("siteCare" to 1, "hosts" to 2), "year", "BOOTH25"),
    )
    assertEquals("Pro, billed monthly on a 12-month commitment", describeBundle("pro", emptyMap(), "yearMonthly", null))
  }

  @Test fun readsAndRefusesABuildFeeAsStaffTypeIt() {
    assertEquals(125_050.0, buildFeeCents("$1,250.50"))
    assertNull(buildFeeCents(" "))
    assertNull(buildFeeProblem("", ""))
    assertEquals("The build fee must be a whole number of cents", buildFeeProblem("12.345", ""))
    assertEquals("The build fee must be between $1 and $50,000", buildFeeProblem("0.50", ""))
    assertEquals("The build fee must be between $1 and $50,000", buildFeeProblem("50001", ""))
    assertEquals("The build fee’s label is at most 120 characters", buildFeeProblem("350", "x".repeat(121)))
    assertEquals("$350", formatBuildFeeUsd(35_000))
    assertEquals("$1,250.50", formatBuildFeeUsd(125_050))
    assertEquals("Website build, $350 one time", describeBuildFee(35_000, "Website build"))
  }

  @Test fun carriesTheFeeOnTheProposalAndSaysItInTheConfirmation() {
    val draft = ClientBuildBundleDraft.from(ClientBuildIntent()).copy(coupon = "BOOTH25", feeAmount = "350", feeLabel = " Website build ")
    assertEquals(
      mapOf(
        "plan" to "starter", "addons" to mapOf("siteCare" to 1), "interval" to "month", "coupon" to "BOOTH25",
        "buildFee" to mapOf("amountCents" to 35_000L, "label" to "Website build"), "note" to "Thanks",
      ),
      draft.proposal("Thanks"),
    )
    assertEquals("Handoff with Starter with Site Care, billed monthly, code BOOTH25, plus Website build, $350 one time", draft.handoffWhat)
    assertEquals("Handoff with Starter with Site Care, billed monthly, code BOOTH25", draft.copy(feeAmount = "").handoffWhat)
  }

  @Test fun warnsOfAnOpenChargeForWorkQuote() {
    assertNull(chargeForWorkOverlapWarning(listOf(ChargeForWorkProject("Site build", "invoiced", 900.0))))
    assertEquals(
      "This workspace has an open Charge for work quote, Site build $900 (quoted). If it is the same build, withdraw it so the client is not billed twice.",
      chargeForWorkOverlapWarning(listOf(ChargeForWorkProject("Site build", "quoted", 900.0))),
    )
  }

  @Test fun opensTheDomainLineOnTheBuildsPickAndChecksIt() {
    val intent = ClientBuildIntent(domain = ClientBuildIntentDomain("harborplumbing.com", 11.25, 18.99))
    val domain = ClientBuildBundleDomain.from(intent, "h1")
    assertEquals("11.25", domain.firstYear)
    assertNull(domain.problem)
    assertEquals(mapOf("name" to "harborplumbing.com", "firstYearCents" to 1125.0, "renewalCents" to 1899.0, "hostId" to "h1"), domain.body)
    assertEquals("Choose the site the domain is for", domain.copy(hostId = "").problem)
    assertEquals("Enter both prices from the domain search", domain.copy(renewal = "").problem)
    assertEquals("Enter a domain name, like example.com", domain.copy(name = "not a domain").problem)
    assertNull(ClientBuildBundleDomain().body)
  }

  @Test fun readsAMintedLinkAsTheQrSheetSaysIt() {
    val answer = Json.parseToJsonElement(
      """
      {"url":"https://app.example.com/b/abc","expiresAt":1800000000000,
       "intent":{"plan":"pro","addons":{"siteCare":1},"interval":"year"},
       "domain":{"name":"harborplumbing.com","firstYearCents":1125,"renewalCents":1899},
       "buildFee":{"amountCents":35000,"label":"Website build"},"droppedAddons":["posRegisters"]}
      """.trimIndent(),
    )
    val minted = assertNotNull(MintedBundleLink.from(answer, ClientBuildBundleDraft.from(ClientBuildIntent())))
    assertEquals("Pro with Site Care, billed yearly", minted.summary)
    assertEquals("harborplumbing.com — $11.25 first year, renews yearly at $18.99", minted.domainLine)
    assertEquals("Website build, $350 one time", minted.buildFeeLine)
    assertTrue(minted.droppedAddons)
  }
}
