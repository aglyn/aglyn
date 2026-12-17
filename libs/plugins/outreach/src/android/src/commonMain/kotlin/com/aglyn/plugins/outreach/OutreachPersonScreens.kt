package com.aglyn.plugins.outreach

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.material3.Button
import androidx.compose.material3.Checkbox
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import com.aglyn.core.FilterOp
import com.aglyn.core.FirestoreFilter
import com.aglyn.core.FirestoreOrder
import com.aglyn.core.FirestoreQuery
import com.aglyn.core.Live
import com.aglyn.pluginhost.LocalSlotProps
import com.aglyn.pluginhost.NativePluginContext
import com.aglyn.ui.Busy
import com.aglyn.ui.FormSheet
import com.aglyn.ui.NoticeBanner
import com.aglyn.ui.OutlinedButton
import com.aglyn.ui.PanelSheet
import com.aglyn.ui.PropertyRow
import com.aglyn.ui.SectionCard
import com.aglyn.ui.StatusChip
import com.aglyn.ui.StatusTone
import com.aglyn.ui.TextButton
import com.aglyn.ui.problemMessage
import com.aglyn.ui.space
import kotlinx.coroutines.CancellationException
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlin.uuid.ExperimentalUuidApi
import kotlin.uuid.Uuid

/*
 * The enrollment page's Activity card, Reply in thread and Curate next step, and the CRM record's "Reply in thread from
 * <mailbox>" (AGL-4305), as the console draws them; the Apple kit's OutreachPersonViews.swift.
 */

/** The CRM record header's zone before Send email (`CRM_RECORD_EMAIL_ACTIONS_ZONE`). */
const val CRM_RECORD_EMAIL_ACTIONS_ZONE = "crmRecordEmailActions"

/** The team's names by uid, for "By <member>" (`useOrgMemberNames`). */
@Composable
fun rememberMemberNames(context: NativePluginContext, orgId: String): Map<String, String> {
  val names by produceState(emptyMap<String, String>(), orgId) {
    value = try {
      val answer = context.api.request("/api/orgs/members", query = mapOf("orgId" to orgId)) as? JsonObject
      (answer?.get("members") as? JsonArray).orEmpty().mapNotNull { element ->
        val member = element as? JsonObject ?: return@mapNotNull null
        fun text(key: String) = (member[key] as? JsonPrimitive)?.contentOrNull?.takeIf { it.isNotEmpty() }
        val uid = text("\$id") ?: text("uid") ?: return@mapNotNull null
        uid to (text("displayName") ?: text("email") ?: uid)
      }.toMap()
    } catch (failure: Exception) {
      if (failure is CancellationException) throw failure
      emptyMap()
    }
  }
  return names
}

private fun JsonArray?.orEmpty() = this ?: JsonArray(emptyList())

/** The Activity card (`enrollment-detail.tsx`): the person's history, live, newest first. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun EnrollmentActivity(
  context: NativePluginContext,
  api: OutreachApi,
  enrollmentId: String,
  enrollment: Map<String, Any?>,
  steps: List<SequenceStep>,
  timeZone: String?,
  mailbox: Map<String, Any?>?,
  memberName: (String) -> String,
  gateway: String?,
) {
  val uri = LocalUriHandler.current
  val historyLive by remember(api.orgId, enrollmentId) {
    context.firestore.observe(
      FirestoreQuery(
        "orgs/${api.orgId}/outreachEnrollments/$enrollmentId/history",
        orderBy = listOf(FirestoreOrder("atMs", true)), limit = OUTREACH_ENROLLMENT_HISTORY_MAX,
      ),
    )
  }.collectAsState(Live.Loading)
  val rows = (historyLive as? Live.Ready)?.value?.mapNotNull { outreachHistoryRow(it.id, it.data) }
  val problem = (historyLive as? Live.Failed)?.let { failed ->
    // Only the one-by-one list is missing: the totals, the sends and every stop come from the enrollment.
    if (failed.error.toString().contains("permission", ignoreCase = true)) "Their clicks can’t be listed one by one here; the numbers above still count them."
    else "Their clicks couldn’t be listed one by one. Reload the page to try again."
  }
  val timeline = outreachEnrollmentTimeline(enrollment, steps, rows, memberName, { formatOutreachTime(it, timeZone) }, gateway)
  val opensInGmail = mailbox?.get("provider") != "microsoft"
  val mailboxEmail = mailbox?.get("email") as? String
  @Suppress("UNCHECKED_CAST")
  val thread = enrollment["gmailThreadId"] as? String ?: (enrollment["gmailThreadIds"] as? List<String>)?.lastOrNull()
  SectionCard("Activity", Modifier.testTag("enrollment-activity")) {
    Row(verticalAlignment = Alignment.CenterVertically) {
      Text("Newest first", Modifier.weight(1f), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
      if (opensInGmail && thread != null) TextButton(onClick = { uri.openUri(outreachGmailThreadUrl(thread, mailboxEmail)) }) { Text("Open thread in Gmail") }
    }
    if (historyLive is Live.Loading) {
      Row(horizontalArrangement = Arrangement.spacedBy(space(1f)), verticalAlignment = Alignment.CenterVertically) {
        CircularProgressIndicator(Modifier.width(16.dp), strokeWidth = 2.dp)
        Text("Loading their history…", color = MaterialTheme.colorScheme.onSurfaceVariant)
      }
    }
    problem?.let { NoticeBanner(it, StatusTone.WARNING) }
    for (entry in timeline) {
      Column(Modifier.fillMaxWidth().padding(vertical = space(0.5f)).testTag("timeline-${entry.kind}")) {
        FlowRow(horizontalArrangement = Arrangement.spacedBy(space(1f)), verticalArrangement = Arrangement.Center) {
          Text(entry.title, style = MaterialTheme.typography.bodyMedium)
          Text(formatOutreachTime(entry.atMs, timeZone), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        entry.url?.let { url ->
          TextButton(onClick = { uri.openUri(url) }) { Text(if (entry.urlLabel != null) "${entry.urlLabel}: $url" else url) }
        }
        entry.detail?.let { Text(it, style = MaterialTheme.typography.bodyMedium) }
        val gmail = if (opensInGmail) entry.gmailThreadId?.let { outreachGmailThreadUrl(it, mailboxEmail) } else null
        if (entry.facts.isNotEmpty() || gmail != null) {
          Row(verticalAlignment = Alignment.CenterVertically) {
            Text(entry.facts.joinToString(" · "), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            if (gmail != null) TextButton(onClick = { uri.openUri(gmail) }) { Text("Open thread in Gmail") }
          }
        }
      }
    }
  }
}

/** Reply in thread (`reply-dialog.tsx`): answer a person who wrote back, from the enrollment's own mailbox, in the same thread. */
@OptIn(ExperimentalUuidApi::class)
@Composable
fun OutreachReplySheet(api: OutreachApi, enrollmentId: String, name: String, timeZone: String?, onDismiss: () -> Unit, onSent: (String) -> Unit) {
  val scope = rememberCoroutineScope()
  val busy = remember { Busy() }
  var text by remember { mutableStateOf("") }
  // One key per opening: a resend after a lost answer is the same answer.
  val replyKey = remember(enrollmentId) { Uuid.random().toString() }
  var failure by remember { mutableStateOf<String?>(null) }
  val thread by produceState<OutreachReplyThread?>(null, enrollmentId) {
    value = try {
      api.enrollmentThread(enrollmentId)
    } catch (error: Exception) {
      if (error is CancellationException) throw error
      failure = problemMessage(error)
      null
    }
  }
  val draft = thread?.draft
  FormSheet(
    if (name.isEmpty()) "Reply in thread" else "Reply to $name", busy, onDismiss,
    confirmLabel = "Send answer", workingLabel = "Sending…",
    confirmEnabled = draft != null && thread?.refusal == null && text.isNotBlank(),
    onConfirm = {
      val d = draft ?: return@FormSheet
      busy.run(scope, onDone = onDismiss) {
        val (sentTo, already) = api.reply(enrollmentId, text, d.answerId, replyKey)
        onSent(if (already) "That answer had already gone to $sentTo." else "Answer sent to $sentTo.")
      }
    },
  ) {
    val current = thread
    if (current == null && failure == null) {
      Row(horizontalArrangement = Arrangement.spacedBy(space(1f)), verticalAlignment = Alignment.CenterVertically) {
        CircularProgressIndicator(Modifier.width(16.dp), strokeWidth = 2.dp)
        Text("Reading their reply…", color = MaterialTheme.colorScheme.onSurfaceVariant)
      }
    }
    failure?.let { NoticeBanner(it, StatusTone.WARNING) }
    if (current != null) {
      if (current.draft == null) {
        NoticeBanner(
          "Nothing they wrote could be read from the mailbox, so there is nothing to answer here yet. Their reply is in the mailbox that sent the sequence.",
          StatusTone.INFO,
        )
      }
      current.draft?.let { d ->
        PropertyRow("From", if (d.fromName.isEmpty()) d.fromAddress else "${d.fromName} <${d.fromAddress}>")
        PropertyRow("To", d.to)
        PropertyRow("Subject", d.subject)
      }
      for (line in outreachReplyThreadLines(current.enrollment)) {
        Column(Modifier.fillMaxWidth().padding(start = space(1f), top = space(0.5f), bottom = space(0.5f)).testTag(if (line.inbound) "reply-line-inbound" else "reply-line-ours")) {
          Text(line.who, style = MaterialTheme.typography.labelLarge, color = if (line.inbound) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurface)
          Text(formatOutreachTime(line.atMs, timeZone), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
          if (line.subject.isNotEmpty()) Text("Subject: ${line.subject}", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
          if (line.body.isNotEmpty()) Text(line.body, style = MaterialTheme.typography.bodyMedium)
        }
      }
      current.refusal?.let { NoticeBanner(it, StatusTone.WARNING) }
      if (current.draft != null && current.refusal == null) {
        OutlinedTextField(
          text, { text = it.take(OUTREACH_MANUAL_REPLY_BODY_MAX) }, label = { Text("Your answer") }, minLines = 6, enabled = !busy.busy,
          modifier = Modifier.fillMaxWidth().testTag("reply-answer"),
        )
        Text(current.footnote, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
      }
    }
  }
}

/**
 * "Reply in thread from <mailbox>" in a CRM record's header (`record-reply-button.tsx`, the `crmRecordEmailActions` zone):
 * offered once one of the person's enrollments heard from them, never for one who opted out or bounced.
 */
@Composable
fun OutreachRecordReplyWidget(context: NativePluginContext) {
  val props = LocalSlotProps.current
  val orgId = props["orgId"]?.ifEmpty { null } ?: context.orgId.orEmpty()
  val email = props["email"].orEmpty().trim().lowercase()
  if (orgId.isEmpty() || email.isEmpty()) return
  val enrollments by remember(orgId, email) {
    context.firestore.observe(FirestoreQuery("orgs/$orgId/outreachEnrollments", listOf(FirestoreFilter("email", FilterOp.EQ, email)), limit = 20))
  }.collectAsState(Live.Loading)
  // A reader the rules refuse simply has nothing to answer from here.
  val chosen = outreachEnrollmentToAnswer((enrollments as? Live.Ready)?.value.orEmpty()) ?: return
  val mailboxId = (chosen.data["mailboxId"] as? String)?.ifEmpty { null } ?: return
  val mailboxLive by remember(orgId, mailboxId) { context.firestore.observeDoc("orgs/$orgId/outreachMailboxes/$mailboxId") }.collectAsState(Live.Loading)
  val box = (mailboxLive as? Live.Ready)?.value ?: return
  val address = (box.data["sendAs"] as? String)?.ifEmpty { null } ?: box.data["email"] as? String ?: ""
  var open by remember { mutableStateOf(false) }
  var notice by remember { mutableStateOf<String?>(null) }
  Column(verticalArrangement = Arrangement.spacedBy(space(1f))) {
    OutlinedButton(onClick = { open = true }, modifier = Modifier.testTag("outreach-record-reply")) { Text("Reply in thread from $address") }
    notice?.let { NoticeBanner(it, StatusTone.SUCCESS) }
  }
  if (open) {
    OutreachReplySheet(
      OutreachApi(context.api, orgId), chosen.id, (chosen.data["contactName"] as? String)?.ifEmpty { null } ?: chosen.data["email"] as? String ?: "",
      box.data["timezone"] as? String, onDismiss = { open = false },
    ) { notice = it }
  }
}

/**
 * Curate next step (`curate-step-dialog.tsx`): the workspace's AI drafts the next email the moment this opens; the member
 * edits, confirms and uses it, or keeps the template. When the AI cannot draft, the member writes it from the step's words.
 */
@Composable
fun OutreachCurateSheet(
  api: OutreachApi,
  enrollmentId: String,
  name: String,
  steps: List<SequenceStep>,
  stepIndex: Int?,
  existing: CuratedOverride?,
  onDismiss: () -> Unit,
  onSaved: (String) -> Unit,
) {
  val scope = rememberCoroutineScope()
  val busy = remember { Busy() }
  var draft by remember { mutableStateOf<CuratedDraft?>(null) }
  var failure by remember { mutableStateOf<String?>(null) }
  LaunchedEffect(enrollmentId, stepIndex) {
    if (stepIndex == null) return@LaunchedEffect
    try {
      val answer = api.curateDraft(enrollmentId, stepIndex, steps)
      if (answer != null) draft = answer else failure = "No draft came back for this step. Try again."
    } catch (error: Exception) {
      if (error is CancellationException) throw error
      failure = problemMessage(error)
    }
  }
  fun decide(next: CuratedDraft) {
    if (stepIndex == null) return
    if (next.decision == "pending") {
      draft = next
      return
    }
    if (next.decision == "keep" && existing == null) {
      onDismiss()
      return
    }
    draft = next
    val override = next.override
    busy.run(scope) {
      try {
        api.saveCurated(enrollmentId, stepIndex, override)
        onSaved(if (override != null) "Curated step ${stepIndex + 1}. It goes out as written." else "Template kept.")
        onDismiss()
      } catch (error: Exception) {
        draft = next.copy(decision = "pending")
        throw error
      }
    }
  }
  PanelSheet("Curate the next email for $name", onDismiss) {
    Column(verticalArrangement = Arrangement.spacedBy(space(1.5f))) {
      if (stepIndex == null) {
        NoticeBanner("Every email in this sequence has gone out to this person.", StatusTone.INFO)
        return@Column
      }
      Text(
        "${outreachEmailStepLabel(steps, stepIndex)}, rewritten for this person from their record and your personal line. Nothing is sent until you confirm it.",
        color = MaterialTheme.colorScheme.onSurfaceVariant,
      )
      val current = draft
      if (current == null && failure == null) {
        Row(horizontalArrangement = Arrangement.spacedBy(space(1f)), verticalAlignment = Alignment.CenterVertically) {
          CircularProgressIndicator(Modifier.width(16.dp), strokeWidth = 2.dp)
          Text("Drafting the email…", color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
      }
      if (current == null && failure != null) {
        NoticeBanner(failure!!, StatusTone.WARNING)
        OutlinedButton(
          onClick = {
            // A copy the enrollment already carries is the better starting point.
            draft = CuratedDraft.member(steps, stepIndex)?.let { own ->
              if (existing == null) own else own.copy(subject = existing.subject ?: own.subject, body = existing.body ?: own.body)
            }
          },
          modifier = Modifier.testTag("curate-write"),
        ) { Text("Write it yourself") }
      }
      busy.error?.let { NoticeBanner(it, StatusTone.ERROR) }
      current?.let { CuratedStepEditor(it, outreachEmailStepLabel(steps, stepIndex), busy.busy, ::decide) }
    }
  }
}

/** One person's copy of one step, as the member reads and decides it (`OutreachCuratedStepEditor`). */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun CuratedStepEditor(draft: CuratedDraft, label: String, disabled: Boolean, onChange: (CuratedDraft) -> Unit) {
  val who = if (draft.source == "ai") "AI draft" else "Your words"
  if (draft.decision != "pending") {
    FlowRow(horizontalArrangement = Arrangement.spacedBy(space(1f)), verticalArrangement = Arrangement.Center) {
      Text(label, style = MaterialTheme.typography.titleSmall)
      StatusChip(if (draft.decision == "use") "Curated · $who" else "Template kept", if (draft.decision == "use") StatusTone.SUCCESS else StatusTone.NEUTRAL)
      TextButton(onClick = { onChange(draft.copy(decision = "pending")) }, enabled = !disabled) { Text("Change") }
    }
    return
  }
  val issues = draft.issues
  val errors = issues.filter { it.severity == "error" }
  val warnings = issues.filter { it.severity == "warning" }
  Column(verticalArrangement = Arrangement.spacedBy(space(1f))) {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(space(1f))) {
      Text(label, style = MaterialTheme.typography.titleSmall)
      StatusChip(who, StatusTone.NEUTRAL)
    }
    // A typed edit un-ticks the confirmation, as the console's does.
    if (draft.startsThread) {
      OutlinedTextField(
        draft.subject, { onChange(draft.copy(subject = it, confirmed = false)) }, label = { Text("Subject") }, singleLine = true, enabled = !disabled,
        modifier = Modifier.fillMaxWidth().testTag("curate-subject"),
      )
    } else {
      Text("Sent as a reply in the thread, under the thread’s subject.", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
    OutlinedTextField(
      draft.body, { onChange(draft.copy(body = it, confirmed = false)) }, label = { Text("Email") }, minLines = 6, enabled = !disabled,
      supportingText = { Text("Plain text. The footer is added when it’s sent.") },
      modifier = Modifier.fillMaxWidth().testTag("curate-body"),
    )
    if (errors.isNotEmpty()) NoticeBanner(errors.joinToString("\n") { "• ${it.message}" }, StatusTone.ERROR)
    if (warnings.isNotEmpty()) {
      Text(warnings.joinToString(" ") { it.message }, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
    Row(verticalAlignment = Alignment.CenterVertically) {
      Checkbox(
        draft.confirmed, { onChange(draft.copy(confirmed = it)) }, enabled = !disabled && errors.isEmpty(), modifier = Modifier.testTag("curate-confirm"),
      )
      Text(OUTREACH_CURATION_CONFIRMATION_LABEL, style = MaterialTheme.typography.bodyMedium)
    }
    Row(horizontalArrangement = Arrangement.spacedBy(space(1f))) {
      Button(onClick = { onChange(draft.copy(decision = "use")) }, enabled = !disabled && draft.usable, modifier = Modifier.testTag("curate-use")) { Text("Use this") }
      OutlinedButton(onClick = { onChange(draft.copy(decision = "keep")) }, enabled = !disabled, modifier = Modifier.testTag("curate-keep")) { Text("Keep the template") }
    }
  }
}
