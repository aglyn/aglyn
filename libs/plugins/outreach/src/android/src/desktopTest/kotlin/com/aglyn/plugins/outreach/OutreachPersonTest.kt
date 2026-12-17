package com.aglyn.plugins.outreach

import com.aglyn.core.FirestoreDoc
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.longOrNull
import java.io.File
import kotlin.math.roundToInt
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * The enrollment page's timeline, Reply in thread and Curate next step (AGL-4305), against the console's
 * `enrollment-timeline.spec.ts` fixture and its replayed answers; the Apple kit's OutreachPersonTests.swift.
 */
class OutreachPersonTest {
  private val functions = Json.parseToJsonElement(File("../../../../native/contracts/function-cases.generated.json").readText())
    .jsonObject.getValue("functions").jsonObject

  private fun plain(element: JsonElement?): Any? = when (element) {
    null, JsonNull -> null
    is JsonObject -> element.mapValues { plain(it.value) }
    is JsonArray -> element.map(::plain)
    is JsonPrimitive -> if (element.isString) element.content else element.booleanOrNull ?: element.longOrNull ?: element.doubleOrNull
  }

  private val steps = listOf(
    SequenceStep("a", "email", 0.0, subject = "Hi", replyInThread = false, body = "Hi"),
    SequenceStep("b", "task", 1.0, taskKind = "call", title = "Call them"),
    SequenceStep("c", "email", 3.0, subject = "", replyInThread = true, body = "Again"),
  )
  private val t = 1_790_263_800_000.0 // 2026-09-24T15:30:00Z
  private val min = 60_000.0

  private fun enrollment(vararg overrides: Pair<String, Any?>): Map<String, Any?> = mapOf(
    "target" to "contact", "contactId" to "c-1", "contactName" to "Keith Example", "email" to "keith@example.com", "mailboxId" to "mbx-1",
    "stepIndex" to 1, "nextDueAtMs" to t + 86_400_000, "status" to "active", "enrolledByUid" to "uid-zach", "gmailThreadId" to "thread-1",
    "gmailThreadIds" to listOf("thread-1"), "createdAtMs" to t - 60 * min, "updatedAtMs" to t,
    "stepRecords" to listOf(
      mapOf("stepIndex" to 0, "stepId" to "a", "kind" to "email", "atMs" to t, "subject" to "Hi Keith", "gmailThreadId" to "thread-1", "links" to listOf("https://calendar.example.com/book")),
    ),
  ) + overrides

  private fun build(data: Map<String, Any?> = enrollment(), history: List<OutreachHistoryRow> = emptyList(), gateway: String? = null) =
    outreachEnrollmentTimeline(
      data, steps, history, { if (it == "uid-zach") "Zach" else if (it == "uid-lynn") "Lynn" else "a member" },
      { "t+${((it - t) / min).roundToInt()}m" }, gateway,
    )

  private fun click(id: String, atMs: Double, vararg fields: Pair<String, Any?>) =
    outreachHistoryRow(id, mapOf("kind" to "click", "atMs" to atMs, "url" to "https://calendar.example.com/book", "stepIndex" to 0, "human" to true) + fields)!!

  private val inbound = mapOf(
    "id" to "in-1", "threadId" to "thread-1", "from" to "keith@example.com", "fromName" to "Keith Example", "subject" to "Re: Hi Keith",
    "atMs" to t + 40 * min, "kind" to "reply", "body" to "Sounds good — can you send pricing?",
  )

  @Test
  fun theTimelineListsTheEnrollmentAndEachSend() {
    val entries = build()
    assertEquals(listOf("sent", "enrolled"), entries.map { it.kind })
    assertEquals("Email 1 · step 1 sent", entries[0].title)
    assertEquals("Subject: Hi Keith", entries[0].detail)
    assertEquals(listOf("1 tracked link"), entries[0].facts)
    assertEquals("thread-1", entries[0].gmailThreadId)
    assertEquals(listOf("By Zach", "As a contact"), entries[1].facts)
  }

  @Test
  fun aCuratedSendAndATaskAndOnlyTheThreadStarterLinked() {
    val entries = build(
      enrollment(
        "stepRecords" to listOf(
          mapOf("stepIndex" to 0, "stepId" to "a", "kind" to "email", "atMs" to t, "gmailThreadId" to "thread-1"),
          mapOf("stepIndex" to 1, "stepId" to "b", "kind" to "task", "atMs" to t + min, "taskId" to "t-1"),
          mapOf("stepIndex" to 2, "stepId" to "c", "kind" to "email", "atMs" to t + 2 * min, "gmailThreadId" to "thread-1", "curated" to "ai"),
        ),
      ),
    )
    assertEquals("Email 2 · step 3 sent", entries[0].title)
    assertNull(entries[0].gmailThreadId)
    assertEquals(listOf("Curated copy — AI draft"), entries[0].facts)
    assertEquals("Call task filed", entries[1].title)
    assertEquals("Call them", entries[1].detail)
    assertEquals("thread-1", entries[2].gmailThreadId)
  }

  @Test
  fun eachClickAndAScannersWithWhy() {
    val entries = build(
      enrollment(
        "engagement" to mapOf(
          "clicks" to 1, "firstClickAtMs" to t + 5 * min, "lastClickAtMs" to t + 5 * min, "lastClickUrl" to "https://calendar.example.com/book",
          "machineClicks" to 1, "loggedClicks" to 1, "loggedMachineClicks" to 1,
        ),
      ),
      listOf(click("h2", t + 5 * min), click("h1", t + 10_000, "human" to false, "machineReason" to "too_soon")),
    )
    assertEquals(listOf("click", "scanner"), entries.take(2).map { it.kind })
    assertEquals(listOf("From Email 1 · step 1"), entries[0].facts)
    assertEquals("success", entries[0].tone)
    assertTrue(entries[1].facts[1].startsWith("Read as a scanner: it came within 30 seconds"))
    assertFalse(entries.any { it.kind == "earlier-clicks" })
  }

  @Test
  fun earlierClicksAreOneLine() {
    val earlier = build(
      enrollment("engagement" to mapOf("clicks" to 2, "firstClickAtMs" to t + min, "lastClickAtMs" to t + min, "lastClickUrl" to "https://calendar.example.com/book", "machineClicks" to 0)),
    ).filter { it.kind == "earlier-clicks" }
    assertEquals(1, earlier.size)
    assertEquals(t + min, earlier[0].atMs)
    assertEquals("2 earlier clicks, kept as a total", earlier[0].title)
    assertEquals("https://calendar.example.com/book", earlier[0].url)
    assertEquals("Last link", earlier[0].urlLabel)
    assertEquals(listOf("First and last at t+1m"), earlier[0].facts)
    val line = build(
      enrollment(
        "engagement" to mapOf(
          "clicks" to 3, "firstClickAtMs" to t + min, "lastClickAtMs" to t + 9 * min, "lastClickUrl" to "https://aglyn.com/pricing", "machineClicks" to 0,
          "loggedClicks" to 1, "loggedMachineClicks" to 0,
        ),
      ),
      listOf(click("h1", t + 9 * min, "url" to "https://aglyn.com/pricing")),
    ).first { it.kind == "earlier-clicks" }
    assertNull(line.url)
    assertEquals(listOf("First at t+1m"), line.facts)
  }

  @Test
  fun aBounceAndAMembersStop() {
    val detail = "The mail gateway at example.com blocked the email. The server said: 550 permanent failure"
    val bounced = build(enrollment("status" to "bounced", "stopReason" to "hard_bounce", "stopDetail" to detail, "stoppedAtMs" to t + 2 * min), gateway = "barracuda")
    assertEquals("bounced", bounced[0].kind)
    assertEquals(detail, bounced[0].detail)
    assertEquals(listOf("Their mail gateway: Barracuda", "The address is on the do-not-contact list"), bounced[0].facts)
    val history = listOf(
      outreachHistoryRow("a3", mapOf("kind" to "action", "atMs" to t + 30 * min, "action" to "stop", "byUid" to "uid-lynn", "detail" to "Not a fit"))!!,
      outreachHistoryRow("a2", mapOf("kind" to "action", "atMs" to t + 20 * min, "action" to "resume", "byUid" to "uid-zach"))!!,
      outreachHistoryRow("a1", mapOf("kind" to "action", "atMs" to t + 10 * min, "action" to "pause", "byUid" to "uid-zach", "detail" to "Out of office"))!!,
    )
    val stopped = build(
      enrollment("status" to "stopped", "stopReason" to "manual", "stopDetail" to "Not a fit", "stoppedAtMs" to t + 30 * min, "stoppedByUid" to "uid-lynn"),
      history,
    )
    assertEquals(listOf("Stopped by a member", "Resumed", "Paused"), stopped.take(3).map { it.title })
    assertEquals(listOf("Not a fit", null, "Out of office"), stopped.take(3).map { it.detail })
    assertEquals(listOf(listOf("By Lynn"), listOf("By Zach"), listOf("By Zach")), stopped.take(3).map { it.facts })
    assertEquals(1, stopped.count { it.kind == "stopped" })
  }

  @Test
  fun aGatewayHoldAndItsRelease() {
    val entries = build(
      enrollment("gatewayHold" to mapOf("gateway" to "barracuda", "heldAtMs" to t + 10 * min, "releasedByUid" to "uid-zach", "releasedAtMs" to t + 20 * min)),
      listOf(outreachHistoryRow("a1", mapOf("kind" to "action", "atMs" to t + 20 * min, "action" to "resume", "byUid" to "uid-zach"))!!),
    )
    assertEquals("Resumed past the Barracuda hold — sent anyway", entries[0].title)
    assertEquals("Held — Barracuda refused this sender", entries[1].title)
    assertFalse(entries.any { it.kind == "resumed" })
  }

  @Test
  fun aReplyCarriesTheStopAndAnAnswerIsItsOwnLine() {
    val second = inbound + mapOf("id" to "in-2", "atMs" to t + 90 * min, "body" to "Perfect, thank you.")
    val data = enrollment(
      "status" to "replied", "stopReason" to "reply", "stoppedAtMs" to t + 40 * min, "inboundMessages" to listOf(inbound, second),
      "stepRecords" to listOf(
        mapOf("stepIndex" to 0, "stepId" to "a", "kind" to "email", "atMs" to t, "subject" to "Hi Keith", "gmailThreadId" to "thread-1", "links" to listOf("https://calendar.example.com/book")),
        mapOf(
          "stepIndex" to 1, "stepId" to "", "kind" to "manual_reply", "atMs" to t + 60 * min, "byUid" to "uid-zach", "from" to "zach@rep.example.org",
          "body" to "Here it is: \$49 a month.", "subject" to "Re: Hi Keith", "gmailThreadId" to "thread-1",
        ),
      ),
    )
    val entries = build(data)
    assertEquals(listOf("replied", "answered", "replied", "sent", "enrolled"), entries.map { it.kind })
    assertEquals(listOf("By Zach", "From zach@rep.example.org", "Subject: Re: Hi Keith"), entries[1].facts)
    assertEquals(listOf("From keith@example.com", "Subject: Re: Hi Keith", "The sequence stopped for them"), entries[2].facts)
    val lines = outreachReplyThreadLines(data)
    assertEquals(
      listOf("Sequence email", "Keith Example <keith@example.com>", "You, from zach@rep.example.org", "Keith Example <keith@example.com>"),
      lines.map { it.who },
    )
  }

  @Test
  fun whatAMemberMayDoAndTheHeadersOneButton() {
    val replied = enrollment("status" to "replied", "stopReason" to "reply", "inboundMessages" to listOf(inbound))
    assertEquals(listOf("reply", "do_not_contact"), enrollmentActions(replied, steps))
    assertEquals("reply", enrollmentPrimaryAction(enrollmentActions(replied, steps)))
    assertEquals(listOf("curate", "pause", "stop", "do_not_contact"), enrollmentActions(enrollment(), steps))
    assertEquals("resume", enrollmentPrimaryAction(enrollmentActions(enrollment("status" to "paused"), steps)))
    assertEquals(2, outreachNextEmailStepIndex("active", 1, steps))
    assertEquals("Email 2 · step 3", outreachEmailStepLabel(steps, 2))
  }

  @Test
  fun theRecordAnswersTheEnrollmentThatHeardFromThemLast() {
    val late = inbound + ("atMs" to t + 500 * min)
    val docs = listOf(
      FirestoreDoc("e-quiet", "p", mapOf("status" to "active")),
      FirestoreDoc("e-early", "p", mapOf("status" to "replied", "inboundMessages" to listOf(inbound))),
      FirestoreDoc("e-late", "p", mapOf("status" to "replied", "inboundMessages" to listOf(late))),
      FirestoreDoc("e-out", "p", mapOf("status" to "opted_out", "inboundMessages" to listOf(late))),
    )
    assertEquals("e-late", outreachEnrollmentToAnswer(docs)?.id)
    assertNull(outreachEnrollmentToAnswer(listOf(docs[0], docs[3])))
  }

  @Test
  fun theComposerReadsTheRoutesCannedAnswer() {
    val thread = OutreachReplyThread(
      Json.parseToJsonElement(
        """{"enrollment":{"status":"replied","inboundMessages":[{"id":"in-1","from":"keith@example.com","atMs":1,"body":"Hi"}]},
           "draft":{"answerId":"in-1","tracksLinks":true,"to":"keith@example.com","subject":"Re: Hi Keith",
                    "from":{"address":"rep@example.org","name":"Rep","provider":"google"}},"refusal":null}""",
      ).jsonObject,
    )
    assertEquals("in-1", thread.draft?.answerId)
    assertNull(thread.refusal)
    assertEquals(
      "Sent as plain text from rep@example.org, in the same thread, with their message quoted beneath. Links you write go out as tracked short links, as in the sequence’s emails. The sequence stays where it is.",
      thread.footnote,
    )
    assertEquals(1, outreachReplyThreadLines(thread.enrollment).size)
  }

  /** A canned AI draft only: no model is ever asked here. */
  @Test
  fun aCuratedDraftIsUsedOnlyConfirmedAndClean() {
    var draft = CuratedDraft.of(2, "ignored", "Hi {{contact.firstName}}, a short follow-up.", steps, "ai", "p", "m")
    assertFalse(draft.startsThread)
    assertEquals("", draft.subject)
    assertFalse(draft.usable)
    draft = draft.copy(confirmed = true)
    assertTrue(draft.usable)
    draft = draft.copy(decision = "use")
    assertEquals("ai", draft.override?.get("source"))
    assertNull(draft.override?.get("edited"))
    assertNull(draft.override?.get("subject"))
    draft = draft.copy(body = draft.body + " Two links https://a.example.com and https://b.example.com")
    assertFalse(draft.usable)
    assertEquals(true, draft.override?.get("edited"))
    assertNull(draft.copy(decision = "keep").override)
    val own = CuratedDraft.member(steps, 0)
    assertEquals(true, own?.startsThread)
    assertEquals("Hi", own?.subject)
    assertNull(CuratedDraft.member(steps, 1))
  }

  @Suppress("UNCHECKED_CAST")
  @Test
  fun curatedStepVerdictsAreTheConsoles() {
    for (case in functions.getValue("validateOutreachCuratedStep").jsonObject.getValue("cases").jsonArray) {
      val c = plain(case) as Map<String, Any?>
      val args = c["args"] as List<Any?>
      val input = args[0] as Map<String, Any?>
      val got = validateOutreachCuratedStep(
        input["subject"] as? String, input["body"] as? String ?: "", input["startsThread"] == true, args.getOrNull(1) as? String ?: "override",
      )
      val want = (c["result"] as List<Map<String, Any?>>).map { CuratedIssue(it["path"] as String, it["code"] as String, it["message"] as String, it["severity"] as String) }
      assertEquals(want, got, input.toString())
    }
  }

  @Suppress("UNCHECKED_CAST")
  @Test
  fun inThreadStepsAreTheConsoles() {
    for (case in functions.getValue("isInThreadEmailStep").jsonObject.getValue("cases").jsonArray) {
      val c = plain(case) as Map<String, Any?>
      val args = c["args"] as List<Any?>
      val list = (args[0] as? List<Map<String, Any?>>).orEmpty().map(SequenceStep::of)
      val got = isInThreadEmailStep(list, (args[1] as Number).toInt(), (args.getOrNull(2) as? Number)?.toInt() ?: 0)
      assertEquals(c["result"], got, args.drop(1).toString())
    }
  }

  @Test
  fun attestationsAndCampaignsReadAsTheConsolesFacts() {
    val data = mapOf(
      "attestations" to mapOf(
        "verified_deliverable" to mapOf("uid" to "uid-lynn", "atMs" to t),
        "us_business_address" to mapOf("uid" to "uid-zach", "atMs" to t + min),
      ),
      "campaignIds" to listOf("c1", "c2"),
    )
    val lines = outreachAttestationLines(
      data, { if (it == "uid-zach") "Zach" else if (it == "uid-lynn") "Lynn" else "a member" }, { "t+${(((it ?: t) - t) / min).roundToInt()}m" },
    )
    assertEquals(listOf("This is a US business address — Zach, t+1m", "This address was verified as deliverable — Lynn, t+0m"), lines)
    assertEquals(emptyList(), outreachAttestationLines(emptyMap(), { it }, { "" }))
    assertEquals("Spring launch, c2", outreachCampaignsFact(data, mapOf("c1" to "Spring launch")))
    assertEquals("—", outreachCampaignsFact(emptyMap(), emptyMap()))
    assertEquals("Spring launch", outreachCampaignName(FirestoreDoc("c1", "p", mapOf("name" to "Spring launch"))))
    assertEquals("c3", outreachCampaignName(FirestoreDoc("c3", "p", emptyMap())))
    assertNull(outreachCampaignName(FirestoreDoc("c2", "p", mapOf("name" to "Old", "deletedAt" to 1))))
  }
}
