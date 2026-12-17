// Copyright 2026 Aglyn LLC
// SPDX-License-Identifier: Apache-2.0

package com.aglyn.plugins.email

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp
import com.aglyn.contracts.orgPermissionLabel
import com.aglyn.contracts.permissionRefusalText
import com.aglyn.core.ApiMethod
import com.aglyn.core.ConsoleApiError
import com.aglyn.core.FilterOp
import com.aglyn.core.FirestoreDelete
import com.aglyn.core.FirestoreFilter
import com.aglyn.core.FirestoreOrder
import com.aglyn.core.FirestoreQuery
import com.aglyn.core.Live
import com.aglyn.core.firestoreJson
import com.aglyn.core.grouped
import com.aglyn.core.listquery.nameSearchFields
import com.aglyn.core.nowMillis
import com.aglyn.core.percent
import com.aglyn.core.relativeTime
import com.aglyn.pluginhost.NativePluginContext
import com.aglyn.pluginhost.WorkspaceSiteChoice
import com.aglyn.pluginhost.atSite
import com.aglyn.pluginhost.rememberMemberPermissions
import com.aglyn.pluginhost.rememberWorkspaceSites
import com.aglyn.ui.ActionDialog
import com.aglyn.ui.AglynIcons
import com.aglyn.ui.AglynListItem
import com.aglyn.ui.Busy
import com.aglyn.ui.EmptyState
import com.aglyn.ui.FieldEditor
import com.aglyn.ui.FieldKind
import com.aglyn.ui.FieldOption
import com.aglyn.ui.FieldSpec
import com.aglyn.ui.FormSheet
import com.aglyn.ui.LiveQueryList
import com.aglyn.ui.NoticeBanner
import com.aglyn.ui.MenuAction
import com.aglyn.ui.OverflowMenu
import com.aglyn.ui.OutlinedButton
import com.aglyn.ui.PropertyRow
import com.aglyn.ui.SectionCard
import com.aglyn.ui.SkeletonList
import com.aglyn.ui.StatusChip
import com.aglyn.ui.StatusTone
import com.aglyn.ui.SwitchRow
import com.aglyn.ui.TextButton
import com.aglyn.ui.space
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull

/*
 * THE EMAILS DETAIL PAGES (AGL-4305; the Swift plugin's `EmailDetails.swift`):
 * the console's own pages under the Emails sections, natively. One template
 * (`/emails/templates/{id}`), one topic (`/emails/topics/{id}`), one sending
 * domain (`/emails/sending/{domain}`), an audience's settings
 * (`/emails/audiences/{id}/edit`) and the Consent groups section. Each reads
 * and writes what its console page does, through the same routes or the same
 * Firestore writes under the same rules.
 */

/** The console's template rename: the name and the keys the design lists find it by. */
suspend fun EmailActions.renameDesign(id: String, name: String) =
  context.writer.merge("hosts/$hostId/screens/$id", nameSearchFields(name) + ("displayName" to name))

/**
 * The console's audience save (`ListEditCard`'s `updateDoc`): its name with the keys the lists table searches, its
 * membership, the rule whichever kind was chosen (replaced whole, so a filter taken out is gone), and the site its
 * filters read only when that changed.
 */
suspend fun EmailActions.editList(id: String, name: String, dynamic: Boolean, rule: AudienceRule, ruleHostId: String?) =
  context.writer.update(
    "orgs/$orgId/lists/$id",
    nameSearchFields(name) + ("kind" to if (dynamic) "dynamic" else "manual") + ("rule" to rule) +
      (ruleHostId?.let { mapOf("hostId" to it) } ?: emptyMap()),
  )

/** The console's `writeEmailTopic`: name, description, retired, and the confirmation (null = the site's setting). */
suspend fun EmailActions.saveTopic(id: String, name: String, description: String, archived: Boolean, doubleOptIn: Boolean?) =
  context.writer.merge(
    "orgs/$orgId/emailTopics/$id",
    mapOf("name" to name, "description" to description, "archived" to archived, "doubleOptIn" to (doubleOptIn ?: FirestoreDelete)),
  )

/** The workspace's sending domains (`GET /api/email/sending-domains`). */
suspend fun EmailActions.sendingDomains(): List<SendingDomainRecord> =
  ((context.api.request(SENDING_DOMAINS_ROUTE, query = mapOf("orgId" to orgId)) as? JsonObject)?.get("domains") as? JsonArray).orEmpty()
    .mapNotNull { SendingDomainRecord.of(it) }

/** Verify a domain's records, or ask for them again; the answer says whether it is verified now. */
suspend fun EmailActions.domainCheck(domain: String, action: String): JsonElement? =
  context.api.request(SENDING_DOMAINS_ROUTE, ApiMethod.POST, firestoreJson(mapOf("orgId" to orgId, "domain" to domain, "action" to action)))

suspend fun EmailActions.removeDomain(domain: String) {
  context.api.request(SENDING_DOMAINS_ROUTE, ApiMethod.DELETE, query = mapOf("orgId" to orgId, "domain" to domain))
}

/** Sends this site's email as [domain] (`platform` = the address the site is issued). */
suspend fun EmailActions.useDomain(domain: String): JsonElement? =
  context.api.request(SENDING_IDENTITY_ROUTE, ApiMethod.POST, firestoreJson(mapOf("hostId" to hostId, "domain" to domain)))

/** The workspace's one switch over confirmation across a consent group (`/api/orgs/settings`). */
suspend fun setConsentGroupConfirmation(context: NativePluginContext, orgId: String, on: Boolean) {
  context.api.request("/api/orgs/settings", ApiMethod.POST, firestoreJson(mapOf("orgId" to orgId, "action" to "set-consent-group-confirmation", "awaitConfirmation" to on)))
}

private fun JsonElement?.field(key: String): JsonPrimitive? = (this as? JsonObject)?.get(key) as? JsonPrimitive

private fun toneOf(tone: DomainTone) = when (tone) {
  DomainTone.NEUTRAL -> StatusTone.NEUTRAL
  DomainTone.INFO -> StatusTone.INFO
  DomainTone.SUCCESS -> StatusTone.SUCCESS
  DomainTone.WARNING -> StatusTone.WARNING
  DomainTone.ERROR -> StatusTone.ERROR
}

/** The page column every detail page here sits in. */
@Composable
private fun DetailColumn(tag: String, content: @Composable () -> Unit) {
  Box(Modifier.fillMaxSize(), contentAlignment = Alignment.TopCenter) {
    Column(
      Modifier.widthIn(max = 920.dp).fillMaxSize().verticalScroll(rememberScrollState()).padding(space(2f)).testTag(tag),
      verticalArrangement = Arrangement.spacedBy(space(2f)),
    ) { content() }
  }
}

/*---------- An audience's settings ----------*/

/**
 * An audience's settings, as the console's edit page has them: its name, whether membership keeps growing, whose people
 * its filters read, and the filters themselves ([AudienceFilterSections]), saved together as one write.
 */
@Composable
fun ListEditSheet(actions: EmailActions, listId: String, name: String, dynamic: Boolean, onDismiss: () -> Unit, onSaved: () -> Unit) {
  val context = actions.context
  val coroutines = rememberCoroutineScope()
  val busy = remember { Busy() }
  var draft by remember { mutableStateOf(name) }
  var live by remember { mutableStateOf(if (dynamic) "dynamic" else "manual") }
  var filters by remember { mutableStateOf(AudienceRuleDraft()) }
  var storedHostId by remember { mutableStateOf("") }
  var chosenHostId by remember { mutableStateOf("") }
  // null while the list is read; false when it could not be.
  var listRead by remember { mutableStateOf<Boolean?>(null) }
  LaunchedEffect(listId) {
    // Seeded once, from the rule as the sweep reads it back.
    val document = runCatching { context.firestore.get("orgs/${actions.orgId}/lists/$listId") }.getOrNull()
    if (document == null) {
      listRead = false
      return@LaunchedEffect
    }
    filters = audienceRuleToDraft(normalizeAudienceRule(document.data["rule"]))
    storedHostId = document.string("hostId").orEmpty()
    listRead = true
  }
  // The list's rules write an audience for an org-wide member holding "Manage data".
  val canSave = rememberMemberPermissions(context).workspace["data.manage"] == true
  val pageHostId = context.hostId
  val sites = (rememberWorkspaceSites(context) as? Live.Ready)?.value.orEmpty()
  // The stored site stands until somebody chooses another; on the workspace's page only while it is still listed.
  val storedIsOffered = if (pageHostId == null) sites.any { it.id == storedHostId } else storedHostId.isNotEmpty()
  val ruleHostId = chosenHostId.ifEmpty { if (storedIsOffered) storedHostId else pageHostId ?: sites.singleOrNull()?.id.orEmpty() }
  val drawsFromAnotherSite = pageHostId != null && storedHostId.isNotEmpty() && storedHostId != pageHostId
  FormSheet(
    "Edit audience", busy, onDismiss, confirmEnabled = canSave && listRead == true && draft.isNotBlank(), modifier = Modifier.testTag("list-edit"),
    onConfirm = {
      busy.run(coroutines, onDone = { onDismiss(); onSaved() }) {
        actions.editList(
          listId, draft.trim(), live == "dynamic", audienceDraftToRule(filters),
          ruleHostId.takeIf { it.isNotEmpty() && it != storedHostId },
        )
      }
    },
  ) {
    if (!canSave) NoticeBanner(permissionRefusalText("data.manage"))
    if (listRead == false) NoticeBanner("This list could not be loaded. It may have been deleted.", StatusTone.ERROR)
    FieldEditor(FieldSpec("name", "List name", required = true), draft, { draft = it })
    FieldEditor(
      FieldSpec(
        "kind", "Membership", FieldKind.SELECT,
        options = listOf(FieldOption("dynamic", "Live — keeps growing"), FieldOption("manual", "Fixed — does not change")), emptyLabel = null,
        help = if (live == "dynamic") {
          "Everyone matching these filters is enrolled automatically, about every fifteen minutes, and leaves when they stop matching. Anyone added by hand stays. Being matched is not consent to be emailed — a campaign still only reaches people whose consent is on record."
        } else {
          "Membership does not change on its own. Use the filters below to FIND people, then add them from the audience page — who you add is who stays on the list."
        },
      ),
      live, { live = it },
    )
    // Whose people, said before the filters that read them: a picker on the workspace's page; under a site, only when the
    // stored site is another one, with the one control that moves it here.
    if (pageHostId == null) {
      FieldEditor(
        FieldSpec(
          "site", "Site", FieldKind.SELECT, options = sites.map { FieldOption(it.id, it.name.ifEmpty { it.address ?: it.id }) },
          help = "The site whose leads, members and form submissions these filters read. A list draws from one site’s people.",
        ),
        ruleHostId.takeIf { id -> sites.any { it.id == id } }.orEmpty(), { chosenHostId = it },
      )
    } else if (drawsFromAnotherSite) {
      NoticeBanner(
        if (chosenHostId.isEmpty()) {
          "These filters read another site’s people — the site this list was set up on. Saving here keeps it that way."
        } else {
          "Saving moves these filters onto this site’s people. The next sweep re-draws the audience from them."
        },
        action = {
          TextButton({ chosenHostId = if (chosenHostId.isEmpty()) pageHostId else "" }) {
            Text(if (chosenHostId.isEmpty()) "Use this site" else "Keep the other site")
          }
        },
      )
    }
    if (listRead == true && ruleHostId.isNotEmpty()) {
      key(ruleHostId) {
        AudienceFilterSections(context, actions.orgId, ruleHostId, listId, filters, { filters = it })
      }
    } else if (listRead == true && pageHostId == null) {
      Text(
        "Choose the site whose people these filters read to edit them.",
        style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant,
      )
    }
    // A rule with no source matches nobody; on a live list the next sweep would empty it.
    if (live == "dynamic" && filters.sources.isEmpty()) {
      NoticeBanner(
        "These filters draw from no source, so they match nobody. The next sweep would empty the list of everyone the rule enrolled.",
        StatusTone.WARNING,
      )
    }
  }
}

/*---------- One template ----------*/

/** One email template's page: its name, where it came from, Edit in the Besigner, and what the emails sent from it did. */
@Composable
fun EmailTemplateScreen(context: NativePluginContext, screenId: String) {
  val orgId = context.orgId ?: return
  val hostId = context.hostId ?: return
  val coroutines = rememberCoroutineScope()
  val live by remember(hostId, screenId, context.firestore) { context.firestore.observeDoc("hosts/$hostId/screens/$screenId") }.collectAsState(Live.Loading)
  val messages = remember(orgId, hostId, screenId) { LiveQueryList(context.firestore, coroutines, 101, ::templateMessageOf) }
  val canEdit = rememberMemberPermissions(context).can("site.edit")
  var nameDraft by remember(screenId) { mutableStateOf<String?>(null) }
  var notice by remember { mutableStateOf<Pair<String, StatusTone>?>(null) }
  LaunchedEffect(messages) {
    messages.show {
      FirestoreQuery(
        campaignSendsPath(orgId),
        filters = listOf(FirestoreFilter("hostId", FilterOp.EQ, hostId), FirestoreFilter("templateScreenId", FilterOp.EQ, screenId)),
        orderBy = listOf(FirestoreOrder("__name__")),
        limit = 101,
      )
    }
  }
  val doc = when (val value = live) {
    Live.Loading -> return SkeletonList(rows = 6, modifier = Modifier.padding(space(2f)))
    is Live.Failed -> return EmptyState("This template could not be loaded", body = "It may have been deleted.", icon = AglynIcons.named("drafts"))
    is Live.Ready -> value.value?.takeIf { it.data["deletedAt"] == null }
      ?: return EmptyState("This template could not be loaded", body = "It may have been deleted.", icon = AglynIcons.named("drafts"))
  }
  val row = templateRowOf(doc)
  val rows = (messages.rows as? Live.Ready)?.value
  val sends = rows.orEmpty().take(100)
  val report = templateReport(sends, truncated = rows.orEmpty().size > 100)
  val now = remember { nowMillis() }
  DetailColumn("email-template") {
    notice?.let { NoticeBanner(it.first, it.second) }
    templateProvenanceNote(doc.data)?.let { (note, warn) -> NoticeBanner(note, if (warn) StatusTone.WARNING else StatusTone.INFO) }
    SectionCard(row.name, Modifier.fillMaxWidth()) {
      FieldEditor(
        FieldSpec("name", "Design name", help = "What the campaign composer's design picker shows"),
        nameDraft ?: row.name, { nameDraft = it },
      )
      FlowRow(horizontalArrangement = Arrangement.spacedBy(space(1f))) {
        Button(enabled = row.versionId != null, onClick = {
          row.versionId?.let { context.openBesigner("/screens/$screenId/versions/$it/besigner") }
        }, modifier = Modifier.testTag("template-besigner")) { Text("Edit in Besigner") }
        if (canEdit) OutlinedButton(enabled = !nameDraft.isNullOrBlank(), onClick = {
          val next = nameDraft?.trim().orEmpty()
          coroutines.launch {
            try {
              EmailActions(context, orgId, hostId).renameDesign(screenId, next)
              nameDraft = null
              notice = "Design renamed" to StatusTone.SUCCESS
            } catch (error: Exception) {
              if (error is CancellationException) throw error
              notice = "The design could not be renamed" to StatusTone.ERROR
            }
          }
        }, modifier = Modifier.testTag("template-rename")) { Text("Rename") }
      }
    }
    SectionCard("Email", Modifier.fillMaxWidth()) {
      PropertyRow("Subject", doc.string("emailSubject")?.ifEmpty { null } ?: "Not set")
      PropertyRow("Preview text", doc.string("emailPreheader")?.ifEmpty { null } ?: "Not set")
    }
    if (rows == null) {
      SkeletonList(rows = 3)
      return@DetailColumn
    }
    for (caveat in report.caveats) NoticeBanner(caveat.message, StatusTone.INFO)
    SectionCard("Delivery", Modifier.fillMaxWidth()) {
      PropertyRow("Emails", "${grouped(report.sentEmails.toLong())} sent from this template")
      PropertyRow("Addressed", grouped(report.recipients))
      PropertyRow("Sent", grouped(report.sent))
      PropertyRow("Delivered", report.delivered?.let(::grouped) ?: "Not recorded")
      PropertyRow("Bounced", grouped(report.bounced))
      PropertyRow("Marked as spam", grouped(report.complained))
    }
    SectionCard("Engagement", Modifier.fillMaxWidth()) {
      PropertyRow("Opens", grouped(report.opens))
      PropertyRow("Readers who opened", report.uniqueOpens?.let(::grouped) ?: "—")
      PropertyRow("Clicks", grouped(report.clicks))
      PropertyRow("Readers who clicked", report.uniqueClicks?.let(::grouped) ?: "—")
      PropertyRow("Unsubscribed", grouped(report.unsubscribes))
    }
    SectionCard("Rates", Modifier.fillMaxWidth()) {
      PropertyRow("Delivery rate", percent(report.rates["delivery"]))
      PropertyRow("Open rate", percent(report.rates["open"]))
      PropertyRow("Click rate", percent(report.rates["click"]))
      PropertyRow("Click-to-open rate", percent(report.rates["clickToOpen"]))
      PropertyRow("Bounce rate", percent(report.rates["bounce"]))
      PropertyRow("Complaint rate", percent(report.rates["complaint"]))
      PropertyRow("Unsubscribe rate", percent(report.rates["unsubscribe"]))
    }
    SectionCard("Who this went to", Modifier.fillMaxWidth()) {
      if (report.audiences.isEmpty()) {
        Text("No email sent from this template has gone out yet.", style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
      } else {
        for (audience in report.audiences) PropertyRow(audience.label, "${grouped(audience.emails.toLong())} · ${grouped(audience.addressed)} addressed")
        Text(
          "Each list is named as it was when the email was sent, so renaming or deleting a list does not rewrite what a past send went to.",
          style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
      }
    }
    if (sends.isNotEmpty()) {
      SectionCard("Emails using this template", Modifier.fillMaxWidth()) {
        for (message in sends.sortedByDescending { it.sortAtMs ?: 0L }) {
          AglynListItem(
            title = message.subject,
            supporting = listOf(
              emailAudienceLabel(message.audience, message.listId, message.listName),
              message.sentAtMs?.let { relativeTime(it, now) } ?: message.status.replaceFirstChar { it.uppercase() },
            ).joinToString(" · "),
            icon = AglynIcons.named("mail"),
            onClick = { context.navigate(EmailSection.MESSAGES.screen, mapOf("message" to message.id, "hostId" to hostId)) },
            modifier = Modifier.testTag("template-email-${message.id}"),
          )
        }
      }
    }
    // Last, as on the console's page: the frame is the tallest thing here.
    EmailTemplatePreviewSection(context, hostId, screenId, row.versionId)
  }
}

/*---------- One topic ----------*/

/** One topic's page: its name, what it is about, whether new subscribers confirm by email, and retire or restore. */
@Composable
fun EmailTopicScreen(context: NativePluginContext, topicId: String) {
  val orgId = context.orgId ?: return EmptyState("This site has no organization, so it has no topic list.", icon = AglynIcons.named("tag"))
  val coroutines = rememberCoroutineScope()
  val live by remember(orgId, topicId, context.firestore) { context.firestore.observeDoc("orgs/$orgId/emailTopics/$topicId") }.collectAsState(Live.Loading)
  val doc = when (val value = live) {
    Live.Loading -> return SkeletonList(rows = 4, modifier = Modifier.padding(space(2f)))
    is Live.Failed -> return EmptyState("Could not load this topic", body = value.error.message, icon = AglynIcons.named("error"))
    is Live.Ready -> value.value
      ?: return EmptyState("That topic no longer exists", body = "Campaigns that named it fall back to the default topic.", icon = AglynIcons.named("tag"))
  }
  val storedName = doc.string("name") ?: topicId
  val storedConfirmation = when (doc.bool("doubleOptIn")) { true -> "on"; false -> "off"; null -> "" }
  val archived = doc.bool("archived") == true
  var name by remember(topicId) { mutableStateOf(storedName) }
  var detail by remember(topicId) { mutableStateOf(doc.string("description").orEmpty()) }
  var confirmation by remember(topicId) { mutableStateOf(storedConfirmation) }
  var confirmRetire by remember { mutableStateOf(false) }
  var notice by remember { mutableStateOf<Pair<String, StatusTone>?>(null) }
  val busy = remember { Busy() }
  val dirty = name != storedName || detail != doc.string("description").orEmpty() || confirmation != storedConfirmation

  fun save(nextArchived: Boolean, onDone: () -> Unit = {}) {
    if (name.isBlank()) {
      notice = "Give the topic a name" to StatusTone.WARNING
      return
    }
    busy.run(coroutines, onDone = { onDone(); notice = "Topic saved" to StatusTone.SUCCESS }) {
      EmailActions(context, orgId, context.hostId).saveTopic(
        topicId, name.trim(), detail.trim(), nextArchived, when (confirmation) { "on" -> true; "off" -> false; else -> null },
      )
    }
  }

  DetailColumn("email-topic") {
    notice?.let { NoticeBanner(it.first, it.second) }
    busy.error?.let { NoticeBanner(it, StatusTone.ERROR) }
    SectionCard(storedName, Modifier.fillMaxWidth(), action = { if (archived) StatusChip("Retired", StatusTone.WARNING) }) {
      FieldEditor(FieldSpec("name", "Name", required = true, help = "What recipients see on the preference page."), name, { name = it })
      FieldEditor(FieldSpec("description", "Description", FieldKind.MULTILINE, help = "One sentence telling them what this stream is."), detail, { detail = it })
      FieldEditor(
        FieldSpec(
          "confirmation", "Confirmation", FieldKind.SELECT,
          options = listOf(FieldOption("on", "Require a confirmation click"), FieldOption("off", "No confirmation for this stream")),
          emptyLabel = "Use the site setting",
          help = "Ask new subscribers to confirm by email before anything is sent to them. Until they do, nothing on this stream reaches them and they stay on your list.",
        ),
        confirmation, { confirmation = it },
      )
      FlowRow(horizontalArrangement = Arrangement.spacedBy(space(1f))) {
        Button(enabled = dirty && !busy.busy, onClick = { save(archived) }, modifier = Modifier.testTag("topic-save")) { Text("Save") }
        OutlinedButton(enabled = !busy.busy, onClick = { if (archived) save(false) else confirmRetire = true }, modifier = Modifier.testTag("topic-retire")) {
          Text(if (archived) "Restore" else "Retire")
        }
      }
    }
  }
  if (confirmRetire) ActionDialog(
    title = "Retire “$storedName”?",
    body = "It leaves the composer and the preference page, so nothing new can be sent under it and recipients stop seeing it as a choice. Campaigns already sent under it keep working — their unsubscribe links still name this topic. You can bring it back at any time.",
    confirmLabel = "Retire",
    destructive = true,
    busy = busy.busy,
    onDismiss = { confirmRetire = false },
    onConfirm = { save(true) { confirmRetire = false } },
  )
}

/*---------- One sending domain ----------*/

/** One sending domain's page: its state, the records to publish, Check DNS or Request records, using it, removing it. */
@Composable
fun SendingDomainScreen(context: NativePluginContext, domain: String) {
  val orgId = context.orgId ?: return
  val coroutines = rememberCoroutineScope()
  val actions = remember(orgId, context.hostId, context) { EmailActions(context, orgId, context.hostId) }
  val workspace = rememberMemberPermissions(context).workspace
  var identity by remember { mutableStateOf<JsonElement?>(null) }
  var record by remember { mutableStateOf<SendingDomainRecord?>(null) }
  var loaded by remember { mutableStateOf(false) }
  var reload by remember { mutableIntStateOf(0) }
  var unreachable by remember { mutableStateOf(false) }
  var confirmRemove by remember { mutableStateOf(false) }
  var notice by remember { mutableStateOf<Pair<String, StatusTone>?>(null) }
  val busy = remember { Busy() }
  LaunchedEffect(domain, reload) {
    try {
      context.hostId?.let { identity = context.api.request(SENDING_IDENTITY_ROUTE, query = mapOf("hostId" to it)) }
      record = actions.sendingDomains().firstOrNull { it.domain == domain }
    } catch (error: Exception) {
      if (error is CancellationException) throw error
      notice = problemText(error) to StatusTone.WARNING
    }
    loaded = true
  }
  val canManage = identity.field("canManage")?.booleanOrNull == true
  val canManageDomains = identity.field("canManageDomains")?.booleanOrNull == true || (context.hostId == null && workspace["org.settings"] == true)
  val selected = identity.field("selected")?.contentOrNull
  val onSite = context.hostId != null

  fun run(block: suspend () -> Unit) = busy.run(coroutines) {
    try {
      block()
    } catch (error: Exception) {
      if (error is CancellationException) throw error
      if (error is ConsoleApiError && error.status == 503) unreachable = true else notice = problemText(error) to StatusTone.WARNING
    }
  }

  DetailColumn("sending-domain") {
    notice?.let { NoticeBanner(it.first, it.second) }
    val current = record
    when {
      !loaded -> SkeletonList(rows = 5)
      current == null -> NoticeBanner("$domain is not claimed by this workspace. It may have been removed — go back and add it again if you still want it.", StatusTone.WARNING)
      else -> {
        val state = current.state
        SectionCard(domain, Modifier.fillMaxWidth(), action = { StatusChip(state.label, toneOf(state.tone)) }) {
          if (onSite && selected == domain) StatusChip("This site sends as this", StatusTone.INFO)
          Text(state.text, style = MaterialTheme.typography.bodyMedium)
        }
        if (unreachable) NoticeBanner(INCONCLUSIVE_CHECK_TEXT, StatusTone.INFO)
        current.dmarcConsequence?.let { NoticeBanner(it, if (current.dmarcPolicy == "reject" && current.status != "verified") StatusTone.ERROR else StatusTone.INFO) }
        val published = current.records.filter { it.value.isNotEmpty() } + listOfNotNull(current.dmarcSuggestion?.takeIf { current.dmarcPolicy == "absent" })
        if (published.isNotEmpty()) SectionCard("Publish these records", Modifier.fillMaxWidth()) {
          for (entry in published) {
            Column(Modifier.padding(vertical = space(0.5f)).testTag("domain-record-${entry.id}"), verticalArrangement = Arrangement.spacedBy(space(0.5f))) {
              FlowRow(horizontalArrangement = Arrangement.spacedBy(space(1f))) {
                StatusChip(entry.type)
                Text(entry.purposeLabel, style = MaterialTheme.typography.titleSmall)
                if (!entry.required) StatusChip("Optional")
                if (entry.id in current.missing) StatusChip("Not seen yet", StatusTone.WARNING)
              }
              Text(entry.line, style = MaterialTheme.typography.bodySmall.copy(fontFamily = FontFamily.Monospace))
              if (entry.note.isNotEmpty()) Text(entry.note, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
          }
        }
        FlowRow(horizontalArrangement = Arrangement.spacedBy(space(1f)), verticalArrangement = Arrangement.spacedBy(space(1f))) {
          if (current.status == "requested" && canManageDomains) Button(enabled = !busy.busy, onClick = {
            run { actions.domainCheck(domain, "request"); reload++ }
          }, modifier = Modifier.testTag("domain-request")) { Text("Request records") }
          if (current.status != "requested") Button(enabled = !busy.busy, onClick = {
            unreachable = false
            run {
              val verified = actions.domainCheck(domain, "verify").field("verified")?.booleanOrNull == true
              reload++
              notice = if (verified) "Verified — this domain can send" to StatusTone.SUCCESS else "Checked. Some records are still missing." to StatusTone.INFO
            }
          }, modifier = Modifier.testTag("domain-check")) { Text(if (busy.busy) "Checking…" else "Check DNS") }
          if (onSite && canManage && current.status == "verified" && selected != domain) OutlinedButton(enabled = !busy.busy, onClick = {
            run { actions.useDomain(domain); reload++; notice = "This site now sends as $domain" to StatusTone.SUCCESS }
          }) { Text("Send this site’s email as this domain") }
          if (onSite && canManage && selected == domain) OutlinedButton(enabled = !busy.busy, onClick = {
            run { actions.useDomain("platform"); reload++; notice = "This site’s sending address was changed" to StatusTone.SUCCESS }
          }) { Text("Stop sending this site’s email as this domain") }
          if (canManageDomains) OutlinedButton(enabled = !busy.busy, onClick = { confirmRemove = true }, modifier = Modifier.testTag("domain-remove")) { Text("Remove domain") }
        }
      }
    }
  }
  if (confirmRemove) ActionDialog(
    title = "Remove $domain?",
    body = sendingDomainRemovalText(domain, if (onSite) selected else null, identity.field("platformDomain")?.contentOrNull),
    confirmLabel = "Remove domain",
    destructive = true,
    busy = busy.busy,
    error = busy.error,
    onDismiss = { confirmRemove = false },
    onConfirm = { busy.run(coroutines, onDone = { confirmRemove = false; context.back() }) { actions.removeDomain(domain) } },
  )
}

/*---------- Consent groups ----------*/

/** A site's Consent groups section: which sender this site is. Declared for the workspace, so here it is said, never changed. */
@Composable
fun SiteConsentGroupSection(context: NativePluginContext) {
  val orgId = context.orgId ?: return
  val hostId = context.hostId.orEmpty()
  val live by remember(orgId, context.firestore) { context.firestore.observeDoc("orgs/$orgId") }.collectAsState(Live.Loading)
  val org = when (val value = live) {
    Live.Loading -> return SkeletonList(rows = 3, modifier = Modifier.padding(space(2f)))
    is Live.Failed -> return EmptyState("Could not load consent groups", body = value.error.message, icon = AglynIcons.named("error"))
    is Live.Ready -> value.value?.data
  }
  val group = consentGroups(org).firstOrNull { hostId in it.hostIds }
  val change = consentGroupChange(org)
  DetailColumn("site-consent-group") {
    if (change != null && hostId in change.hostIds) NoticeBanner(
      if (change.phase == "carry") "Your organization is changing its consent groups, and this site is part of the change. Nothing has changed yet: until it takes effect, this site sends as described below."
      else "Your organization changed its consent groups, and this site is part of the change. What is described below is already in effect; the CRM records it shares are still being combined.",
      StatusTone.INFO,
    )
    SectionCard("Consent group", Modifier.fillMaxWidth()) {
      Text(
        if (group != null) {
          val others = group.hostIds.size - 1
          "This site sends as part of ${group.name}, with $others other ${if (others == 1) "site" else "sites"}." +
            (consentGroupDisclosure(group.name, group.hostIds.size)?.let { " Signup forms here say: “$it”" } ?: "") +
            " Someone who unsubscribes from any of them stops getting marketing email from all of them."
        } else {
          "This site sends on its own: someone who signs up here hears only from this site, and an unsubscribe here applies to this site alone."
        },
        style = MaterialTheme.typography.bodyMedium,
      )
      Text("Change this on your organization’s Emails page.", style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
  }
}

/** The workspace's Consent groups section: the groups its sites send as, and the switch over waiting for confirmation. */
@Composable
fun OrgConsentGroupsSection(context: NativePluginContext) {
  val orgId = context.orgId ?: return
  val coroutines = rememberCoroutineScope()
  val live by remember(orgId, context.firestore) { context.firestore.observeDoc("orgs/$orgId") }.collectAsState(Live.Loading)
  val workspace = rememberMemberPermissions(context).workspace
  val sites = (rememberWorkspaceSites(context) as? Live.Ready)?.value.orEmpty()
  var pending by remember { mutableStateOf<Boolean?>(null) }
  var notice by remember { mutableStateOf<Pair<String, StatusTone>?>(null) }
  val busy = remember { Busy() }
  // The editor open (its mode and group), and a change this screen started before the org's marker for it arrives.
  var editing by remember { mutableStateOf<Pair<ConsentGroupEditMode, String?>?>(null) }
  var started by remember { mutableStateOf<String?>(null) }
  val org = when (val value = live) {
    Live.Loading -> return SkeletonList(rows = 4, modifier = Modifier.padding(space(2f)))
    is Live.Failed -> return EmptyState("Could not load consent groups", body = value.error.message, icon = AglynIcons.named("error"))
    is Live.Ready -> value.value?.data
  }
  val groups = consentGroups(org)
  val unusable = unusableConsentGroupCount(org)
  val change = consentGroupChange(org)
  val stored = org?.get("consentGroupsAwaitConfirmation") == true
  LaunchedEffect(stored) { pending = null }
  // The two keys the consent-group routes ask (`useConsentGroupAccess`); the first one missing, by its name.
  val missing = listOf("org.settings", "data.manage").firstOrNull { workspace[it] != true }?.let(::orgPermissionLabel)
  fun siteName(id: String) = sites.firstOrNull { it.id == id }?.name ?: id
  LaunchedEffect(change?.changeId) { if (started != null && change?.changeId == started) started = null }
  // The console's `blockedReason`: why no group can be created or changed right now.
  val blocked = when {
    missing != null -> "You need the $missing permission to change consent groups."
    change != null || started != null -> "Finishing the last change."
    sites.size < CONSENT_GROUP_MIN_SITES && sites.isNotEmpty() -> "A consent group needs at least two sites."
    else -> null
  }
  DetailColumn("org-consent-groups") {
    notice?.let { NoticeBanner(it.first, it.second) }
    Text(
      "Sites in a consent group send as one. Their signup forms name the group, someone who signs up on one of those forms can hear from every site in it, and an unsubscribe or opt-out on any of them stops marketing email from all of them. A site in no group sends on its own.",
      style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant,
    )
    blocked?.let { NoticeBanner(it, StatusTone.INFO) }
    Button(onClick = { editing = ConsentGroupEditMode.CREATE to null }, enabled = blocked == null, modifier = Modifier.testTag("consent-group-new")) {
      Text("New group")
    }
    val running = change ?: started?.let { ConsentGroupChange(it, "carry", emptyList()) }
    if (running != null) key(running.changeId) {
      ConsentGroupChangeProgress(context, orgId, running, canDrive = missing == null) { canceled ->
        if (!canceled) notice = "Consent groups updated" to StatusTone.SUCCESS
        started = null
      }
    }
    SectionCard("Consent groups", Modifier.fillMaxWidth()) {
      if (groups.isEmpty()) Text(
        "No consent groups yet. Every site is its own sender: someone who signs up on one site hears only from that site, and an unsubscribe applies to that site alone.",
        style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant,
      )
      for (group in groups) {
        Column(Modifier.padding(vertical = space(0.5f)).testTag("consent-group-${group.id}"), verticalArrangement = Arrangement.spacedBy(space(0.5f))) {
          FlowRow(horizontalArrangement = Arrangement.spacedBy(space(1f)), verticalArrangement = Arrangement.Center) {
            Text(group.name, style = MaterialTheme.typography.titleSmall)
            if (change != null && group.hostIds.any { it in change.hostIds }) StatusChip("Changing", StatusTone.INFO)
            OverflowMenu(
              listOf(
                MenuAction("edit", "Edit group", enabled = blocked == null, reason = blocked) { editing = ConsentGroupEditMode.EDIT to group.id },
                MenuAction("dissolve", "Dissolve group", destructive = true, enabled = blocked == null, reason = blocked) {
                  editing = ConsentGroupEditMode.DISSOLVE to group.id
                },
              ),
              Modifier.testTag("consent-group-actions-${group.id}"),
              contentDescription = group.name,
            )
          }
          Text(group.id, style = MaterialTheme.typography.bodySmall.copy(fontFamily = FontFamily.Monospace), color = MaterialTheme.colorScheme.onSurfaceVariant)
          Text(group.hostIds.joinToString(", ") { siteName(it) }, style = MaterialTheme.typography.bodyMedium)
          consentGroupDisclosure(group.name, group.hostIds.size)?.let {
            Text("Signup forms say: $it", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
          }
        }
      }
      if (unusable > 0) Text(
        "${if (unusable == 1) "One saved consent group" else "$unusable saved consent groups"} can’t be used — no name, too few or too many sites, or a site another group also claims — so nothing honors ${if (unusable == 1) "it" else "them"}. The next change you make removes ${if (unusable == 1) "it" else "them"}.",
        style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
      )
    }
    SectionCard("Confirmation across consent groups", Modifier.fillMaxWidth()) {
      SwitchRow(
        "Wait for confirmation across a consent group",
        pending ?: stored,
        { next ->
          if (missing != null || busy.busy) return@SwitchRow
          pending = next
          busy.run(coroutines) {
            try {
              setConsentGroupConfirmation(context, orgId, next)
              notice = (if (next) "The sites in a consent group now wait for the confirmation click" else "The sites in a consent group no longer wait for each other") to StatusTone.SUCCESS
            } catch (error: Exception) {
              if (error is CancellationException) throw error
              pending = stored
              notice = problemText(error) to StatusTone.ERROR
            }
          }
        },
        Modifier.testTag("consent-group-confirmation"),
        supporting = "When one site in a consent group asks someone to confirm by email, the group’s other sites wait for the click too, and send them nothing on that topic until they confirm. This applies only to sites your organization has declared one sender. It is off unless you turn it on." +
          (if (groups.isEmpty()) " Your organization has not declared a consent group, so this changes nothing until it does." else ""),
        enabled = missing == null && !busy.busy,
      )
    }
  }
  editing?.let { (mode, groupId) ->
    ConsentGroupEditorSheet(context, orgId, mode, groupId, org, sites, onDismiss = { editing = null }) { changeId, done ->
      if (done) notice = "Consent groups updated" to StatusTone.SUCCESS else started = changeId
    }
  }
}

/** A site a link names, as the context of the screen it opens (`hostId` on the workspace's page). */
fun NativePluginContext.onLinkedSite(hostId: String?): NativePluginContext =
  if (this.hostId == null && !hostId.isNullOrEmpty()) atSite(WorkspaceSiteChoice(hostId, hostId, null)) else this
