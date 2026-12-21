package com.aglyn.plugins.outreach

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import com.aglyn.contracts.Contracts
import com.aglyn.core.FilterOp
import com.aglyn.core.FirestoreFilter
import com.aglyn.core.FirestoreQuery
import com.aglyn.core.Live
import com.aglyn.core.listquery.nameSearchToken
import com.aglyn.core.nowMillis
import com.aglyn.core.relativeTime
import com.aglyn.pluginhost.NativePluginContext
import com.aglyn.ui.ActionDialog
import com.aglyn.ui.AglynIcons
import com.aglyn.ui.AglynListDetail
import com.aglyn.ui.CloseWhenGone
import com.aglyn.ui.AglynListItem
import com.aglyn.ui.Busy
import com.aglyn.ui.ChipOption
import com.aglyn.ui.ChoiceChipRow
import com.aglyn.ui.EmptyState
import com.aglyn.ui.FieldEditor
import com.aglyn.ui.FieldKind
import com.aglyn.ui.FieldOption
import com.aglyn.ui.FieldSpec
import com.aglyn.ui.FormSheet
import com.aglyn.ui.LiveListPane
import com.aglyn.ui.LiveQueryList
import com.aglyn.ui.MenuAction
import com.aglyn.ui.MetricCard
import com.aglyn.ui.NoticeBanner
import com.aglyn.ui.OutlinedButton
import com.aglyn.ui.OverflowMenu
import com.aglyn.ui.PropertyRow
import com.aglyn.ui.SearchField
import com.aglyn.ui.SectionCard
import com.aglyn.ui.SelectionPlaceholder
import com.aglyn.ui.SkeletonList
import com.aglyn.ui.StatusChip
import com.aglyn.ui.StatusTone
import com.aglyn.ui.SwitchRow
import com.aglyn.ui.TextButton
import com.aglyn.ui.problemMessage
import com.aglyn.ui.space
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import com.aglyn.core.sendLinkReport
import com.aglyn.core.percent
import com.aglyn.core.SendRate
import com.aglyn.core.LinkReport
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import com.aglyn.core.grouped

/** Whether the console would show the Outreach tab to this member: null while it is still reading. */
@Composable
fun rememberOutreachOpen(context: NativePluginContext): Boolean? {
  val orgId = context.orgId ?: return false
  val org = remember(orgId) { context.firestore.observeDoc("orgs/$orgId") }.collectAsState(Live.Loading).value
  val member = remember(orgId) { context.firestore.observeDoc("orgs/$orgId/members/${context.uid}") }.collectAsState(Live.Loading).value
  val roleId = (member as? Live.Ready)?.value?.string("roleId")
  val role = remember(orgId, roleId) { context.firestore.observeDoc("orgs/$orgId/roles/${roleId ?: "-"}") }.collectAsState(Live.Loading).value
  val staff by produceState<Boolean?>(null, context) { value = (context.api.claims()["staff"] as? JsonPrimitive)?.booleanOrNull == true }
  if (org is Live.Loading || member is Live.Loading || staff == null) return null
  return outreachOpen((org as? Live.Ready)?.value?.data, orgId, (member as? Live.Ready)?.value?.data, if (roleId != null) (role as? Live.Ready)?.value?.data else null, staff == true)
}

/** The Outreach hub, behind the console's three gates; nothing of it shows where the console shows nothing. */
@Composable
fun OutreachHubScreen(context: NativePluginContext, initialSection: OutreachSection, initial: String?) {
  val orgId = context.orgId ?: return
  val open = rememberOutreachOpen(context)
  var section by rememberSaveable { mutableStateOf(initialSection) }
  val api = remember(orgId, context.api) { OutreachApi(context.api, orgId) }
  when (open) {
    null -> SkeletonList(rows = 6, modifier = Modifier.padding(space(2f)))
    false -> EmptyState("Not available", body = "This workspace does not have this area.", icon = AglynIcons.named("lock"))
    true -> Column(Modifier.fillMaxSize()) {
      ChoiceChipRow(OutreachSection.entries.map { ChipOption(it.name, it.label, it.icon) }, section.name, { section = OutreachSection.valueOf(it) }, Modifier.padding(horizontal = space(2f), vertical = space(1f)))
      when (section) {
        OutreachSection.SEQUENCES -> SequencesSection(context, api, initial)
        OutreachSection.MAILBOXES -> MailboxesSection(context, api)
        OutreachSection.COMPLIANCE -> ComplianceSection(context, api)
      }
    }
  }
}

/** Home's Sequences card, drawn only where the console shows the Outreach tab (nothing at all otherwise). */
@Composable
fun OutreachGlanceWidget(context: NativePluginContext) {
  val orgId = context.orgId ?: return
  if (rememberOutreachOpen(context) != true) return
  val active by remember(orgId) { context.firestore.observe(sequencesQuery(orgId, "active", "", 51)) }.collectAsState(Live.Loading)
  val rows = (active as? Live.Ready)?.value
  MetricCard("Sequences", rows?.let { if (it.size > 50) "50+" else it.size.toString() }, if (rows?.size == 1) "sequence sending" else "sequences sending", "timeline", "Open sequences", loading = rows == null) {
    context.navigate(OUTREACH_SEQUENCES_SCREEN)
  }
}

/*---------- sequences ----------*/

@Composable
fun SequencesSection(context: NativePluginContext, api: OutreachApi, initial: String?) {
  val scope = rememberCoroutineScope()
  val list = remember { LiveQueryList(context.firestore, scope, 25, ::sequenceRowOf) }
  val mailboxes = (remember { context.firestore.observe(FirestoreQuery("orgs/${api.orgId}/outreachMailboxes", limit = 50)) }.collectAsState(Live.Loading).value as? Live.Ready)?.value.orEmpty().map(::mailboxRowOf)
  var status by rememberSaveable { mutableStateOf("") }
  var search by rememberSaveable { mutableStateOf("") }
  var asked by rememberSaveable { mutableStateOf("") }
  var creating by remember { mutableStateOf(false) }
  LaunchedEffect(list, status, asked) { list.show { sequencesQuery(api.orgId, status, asked, it) } }
  AglynListDetail(
    initialSelected = initial,
    list = { selected, onSelect ->
      Column(Modifier.fillMaxSize()) {
        Row(Modifier.padding(horizontal = space(2f)), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(space(1f))) {
          SearchField(search, { search = it; if (it.isBlank()) asked = "" }, placeholder = "Search sequences", modifier = Modifier.weight(1f), onSearch = { asked = search })
          Button(onClick = { creating = true }, modifier = Modifier.testTag("sequence-new")) { Text("New sequence") }
        }
        ChoiceChipRow(listOf(ChipOption("", "All")) + SEQUENCE_STATUS_LABELS.map { ChipOption(it.key, it.value) }, status, { status = it }, Modifier.padding(space(2f)))
        LiveListPane(
          list,
          key = { it.id },
          failed = "Could not load sequences",
          empty = { EmptyState("No sequences yet", body = "A sequence sends a few one-to-one emails and tasks, spaced out, until someone replies.", icon = AglynIcons.named("timeline")) },
        ) { row ->
          val mailbox = mailboxes.firstOrNull { it.id == row.mailboxId }
          AglynListItem(
            title = row.name,
            supporting = "${row.steps.size} steps · ${mailbox?.sendAs ?: mailbox?.email ?: "No mailbox"}",
            icon = AglynIcons.named("timeline"),
            selected = row.id == selected,
            onClick = { onSelect(row.id) },
            trailing = { StatusChip(SEQUENCE_STATUS_LABELS[row.status] ?: row.status, if (row.status == "active") StatusTone.SUCCESS else if (row.status == "paused") StatusTone.WARNING else StatusTone.NEUTRAL) },
            modifier = Modifier.testTag("sequence-${row.id}"),
          )
        }
      }
    },
    detail = { selected ->
      if (selected == null) SelectionPlaceholder("Pick a sequence", icon = AglynIcons.named("timeline")) else SequenceDetail(context, api, selected, mailboxes)
    },
  )
  if (creating) SequenceEditor(context, api, null, mailboxes) { creating = false }
}

@Composable
fun SequenceDetail(context: NativePluginContext, api: OutreachApi, sequenceId: String, mailboxes: List<MailboxRow>) {
  val scope = rememberCoroutineScope()
  val doc by remember(sequenceId) { context.firestore.observeDoc("orgs/${api.orgId}/outreachSequences/$sequenceId") }.collectAsState(Live.Loading)
  val enrollments = remember(sequenceId) { LiveQueryList(context.firestore, scope, 25, ::enrollmentRowOf) }
  // The sequence's link rollup (`reports/links`), one document whatever its size; absent until a click is counted.
  val links by remember(sequenceId) { context.firestore.observeDoc("orgs/${api.orgId}/outreachSequences/$sequenceId/reports/links") }.collectAsState(Live.Loading)
  var editing by remember { mutableStateOf(false) }
  var enrolling by remember { mutableStateOf(false) }
  var confirm by remember { mutableStateOf<Pair<String, String>?>(null) }
  var notice by remember { mutableStateOf<Pair<String, StatusTone>?>(null) }
  var gone by remember(sequenceId) { mutableStateOf(false) }
  val busy = remember { Busy() }
  LaunchedEffect(enrollments) { enrollments.show { enrollmentsQuery(api.orgId, sequenceId, it) } }
  val value = doc
  // A deleted one closes its detail.
  CloseWhenGone(if (gone) false else (value as? Live.Ready)?.let { it.value != null })
  if (gone || (value is Live.Ready && value.value == null)) {
    EmptyState("This sequence is gone", icon = AglynIcons.named("timeline"))
    return
  }
  val row = (value as? Live.Ready)?.value?.let(::sequenceRowOf) ?: return
  val now = remember { nowMillis() }
  Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(space(2f)), verticalArrangement = Arrangement.spacedBy(space(2f))) {
    Row(verticalAlignment = Alignment.CenterVertically) {
      Text(row.name, Modifier.weight(1f), style = MaterialTheme.typography.titleLarge)
      StatusChip(SEQUENCE_STATUS_LABELS[row.status] ?: row.status, if (row.status == "active") StatusTone.SUCCESS else StatusTone.NEUTRAL)
      OverflowMenu(listOf(MenuAction("edit", "Edit") { editing = true }) + if (row.status == "draft") listOf(MenuAction("delete", "Delete", destructive = true) { confirm = "Delete this sequence?" to "delete" }) else emptyList())
    }
    notice?.let { NoticeBanner(it.first, it.second) }
    SectionCard(null) {
      PropertyRow("Sends from", mailboxes.firstOrNull { it.id == row.mailboxId }?.let { it.sendAs ?: it.email })
      Row(horizontalArrangement = Arrangement.spacedBy(space(1f))) {
        if (row.status == "draft" || row.status == "paused") Button(onClick = { confirm = "Activate this sequence?" to "activate" }) { Text("Activate") }
        if (row.status == "active") OutlinedButton(onClick = { confirm = "Pause this sequence?" to "pause" }) { Text("Pause") }
        if (row.status != "archived") OutlinedButton(onClick = { confirm = "Archive this sequence?" to "archive" }) { Text("Archive") }
        if (row.status == "active") OutlinedButton(onClick = { enrolling = true }, modifier = Modifier.testTag("sequence-enroll")) { Text("Enroll people") }
      }
    }
    SectionCard("Steps") {
      row.steps.forEachIndexed { index, step ->
        AglynListItem(
          title = if (step.kind == "email") step.subject.ifEmpty { "Reply in thread" } else step.title,
          supporting = "Step ${index + 1} · ${if (step.kind == "email") "Email" else TASK_KIND_LABELS.firstOrNull { it.first == step.taskKind }?.second ?: "Task"} · wait ${step.delayBusinessDays.toInt()} business days",
          icon = AglynIcons.named(if (step.kind == "email") "mail" else "check_circle"),
        )
      }
    }
    @Suppress("UNCHECKED_CAST")
    val settings = row.data["settings"] as? Map<String, Any?>
    @Suppress("UNCHECKED_CAST")
    SequenceResults(
      report = outreachSequenceReport(row.data["stats"] as? Map<String, Any?>, settings?.get("trackClicks") == true, settings?.get("countOpens") == true),
      links = sendLinkReport((links as? Live.Ready)?.value?.data),
      linksFailed = links is Live.Failed,
      timeZone = mailboxes.firstOrNull { it.id == row.mailboxId }?.timeZone,
    )
    SectionCard("Enrollments") {
      val rows = (enrollments.rows as? Live.Ready)?.value.orEmpty()
      if (rows.isEmpty()) Text("Nobody is enrolled yet.", style = MaterialTheme.typography.bodyMedium)
      // Each person opens their own page (AGL-4305), where Pause, Resume, Stop and Mark do-not-contact are, the last two
      // asking first as the console does.
      for (enrollment in rows) {
        AglynListItem(
          title = enrollment.name,
          supporting = listOfNotNull(
            enrollment.email.ifEmpty { null }, "step ${enrollment.stepIndex + 1}", enrollment.nextDueAtMs?.let { "next ${relativeTime(it, now)}" },
            enrollment.stopReason?.let { ENROLLMENT_STOP_REASON_LABELS[it] ?: it },
          ).joinToString(" · "),
          icon = AglynIcons.named("person"),
          trailing = { StatusChip(ENROLLMENT_STATUS_LABELS[enrollment.status] ?: enrollment.status, StatusTone.NEUTRAL) },
          onClick = { context.navigate(OUTREACH_ENROLLMENT_SCREEN, mapOf("sequence" to sequenceId, "enrollment" to enrollment.id)) },
          modifier = Modifier.testTag("enrollment-${enrollment.id}"),
        )
      }
    }
  }
  if (editing) SequenceEditor(context, api, row, mailboxes) { editing = false }
  if (enrolling) EnrollSheet(context, api, sequenceId, { enrolling = false }) { notice = "Enrolled $it." to StatusTone.SUCCESS }
  confirm?.let { (title, action) ->
    ActionDialog(
      title = title,
      body = when (action) {
        "archive" -> "Everyone still enrolled is stopped. An archived sequence cannot be activated again."
        "pause" -> "Nobody is sent the next step until it is activated again."
        "delete" -> "It goes for good. Only a draft nobody was enrolled in can be deleted."
        else -> "Its steps start going out to the people enrolled."
      },
      confirmLabel = action.replaceFirstChar { it.uppercase() },
      destructive = action == "archive" || action == "delete",
      busy = busy.busy,
      error = busy.error,
      onDismiss = { confirm = null },
      onConfirm = {
        busy.run(scope, onDone = { confirm = null; if (action == "delete") gone = true }) {
          if (action == "delete") api.delete(sequenceId) else api.setStatus(sequenceId, action)
        }
      },
    )
  }
}

/** Write or edit a sequence: its name, mailbox and steps, checked as the console checks before the route does. */
@Composable
fun SequenceEditor(context: NativePluginContext, api: OutreachApi, sequence: SequenceRow?, mailboxes: List<MailboxRow>, onDismiss: () -> Unit) {
  val scope = rememberCoroutineScope()
  val busy = remember { Busy() }
  var name by remember { mutableStateOf(sequence?.name.orEmpty()) }
  var mailboxId by remember { mutableStateOf(sequence?.mailboxId ?: mailboxes.firstOrNull { it.status == "connected" }?.id.orEmpty()) }
  var steps by remember { mutableStateOf(sequence?.steps ?: listOf(SequenceStep.new("email", emptyList()))) }
  val countries by produceState(Contracts.outreachDefaultAllowedCountries) {
    val raw = (runCatching { api.get("settings") }.getOrNull()?.get("settings") as? JsonObject)?.get("allowedCountries") as? JsonArray
    raw?.mapNotNull { (it as? JsonPrimitive)?.contentOrNull }?.takeIf { it.isNotEmpty() }?.let { value = it }
  }
  val issues = validateSequence(name, mailboxId, steps)
  fun update(index: Int, change: (SequenceStep) -> SequenceStep) { steps = steps.toMutableList().also { it[index] = change(it[index]) } }
  val firstEmail = steps.indexOfFirst { it.kind == "email" }
  FormSheet(
    if (sequence == null) "New sequence" else "Edit sequence", busy, onDismiss,
    confirmEnabled = issues.isEmpty(),
    modifier = Modifier.testTag("sequence-editor"),
    onConfirm = {
      val hostId = sequence?.hostId ?: context.hostId
      if (hostId == null) {
        busy.error = "Pick a site first: a sequence sends for one of the workspace's sites."
      } else {
        @Suppress("UNCHECKED_CAST")
        val settings = sequence?.data?.get("settings") as? Map<String, Any?> ?: mapOf(
          "window" to null, "allowedCountries" to countries, "allowCustomers" to false, "trackClicks" to false, "countOpens" to false, "listUnsubscribe" to false,
        )
        @Suppress("UNCHECKED_CAST")
        val campaigns = (sequence?.data?.get("campaignIds") as? List<String>).orEmpty()
        busy.run(scope, onDone = onDismiss) { api.save(sequence?.id, name.trim(), hostId, mailboxId, steps, settings, campaigns) }
      }
    },
  ) {
    FieldEditor(FieldSpec("name", "Name", required = true), name, { name = it })
    FieldEditor(
      FieldSpec("mailbox", "Sends from", FieldKind.SELECT, options = mailboxes.filter { it.status != "disconnected" }.map { FieldOption(it.id, it.sendAs ?: it.email) }, emptyLabel = "Choose a mailbox"),
      mailboxId, { mailboxId = it },
    )
    steps.forEachIndexed { index, step ->
      Text("Step ${index + 1} · ${if (step.kind == "email") "Email" else "Task"}", style = MaterialTheme.typography.titleSmall)
      if (step.kind == "email") {
        if (index > firstEmail) SwitchRow("Reply in the same thread", step.replyInThread, { on -> update(index) { it.copy(replyInThread = on) } })
        FieldEditor(FieldSpec("subject-$index", "Subject"), step.subject, { v -> update(index) { it.copy(subject = v) } })
        FieldEditor(FieldSpec("body-$index", "Email", FieldKind.MULTILINE), step.body, { v -> update(index) { it.copy(body = v) } })
      } else {
        FieldEditor(FieldSpec("task-$index", "Task", FieldKind.SELECT, options = TASK_KIND_LABELS.map { FieldOption(it.first, it.second) }, emptyLabel = null), step.taskKind, { v -> update(index) { it.copy(taskKind = v) } })
        FieldEditor(FieldSpec("title-$index", "Title"), step.title, { v -> update(index) { it.copy(title = v) } })
      }
      FieldEditor(FieldSpec("delay-$index", "Wait (business days)", FieldKind.NUMBER), step.delayBusinessDays.toInt().toString(), { v -> v.toDoubleOrNull()?.let { d -> update(index) { it.copy(delayBusinessDays = d) } } })
      for (issue in issues.filter { it.path.startsWith("steps.$index.") }) Text(issue.message, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall)
      TextButton(onClick = { steps = steps.filterIndexed { i, _ -> i != index } }) { Text("Remove this step") }
    }
    if (steps.size < Contracts.outreachMaxSteps) {
      Row(horizontalArrangement = Arrangement.spacedBy(space(1f))) {
        OutlinedButton(onClick = { steps = steps + SequenceStep.new("email", steps) }) { Text("Add an email") }
        for ((kind, label) in TASK_KIND_LABELS) TextButton(onClick = { steps = steps + SequenceStep.new("task", steps, kind) }) { Text(label) }
      }
    }
    Text(issues.firstOrNull { !it.path.startsWith("steps.") }?.message ?: "Use {{enrollment.personalLine}} in the first email for the line written for each person.", style = MaterialTheme.typography.bodySmall)
  }
}

/** Enroll CRM contacts or leads: search, pick, the route's preview of where each stands, then enroll. */
@Composable
fun EnrollSheet(context: NativePluginContext, api: OutreachApi, sequenceId: String, onDismiss: () -> Unit, onEnrolled: (Long) -> Unit) {
  val scope = rememberCoroutineScope()
  val busy = remember { Busy() }
  var kind by remember { mutableStateOf("contacts") }
  var search by remember { mutableStateOf("") }
  var asked by remember { mutableStateOf("") }
  var picked by remember { mutableStateOf(setOf<String>()) }
  var preview by remember { mutableStateOf<List<PreviewPerson>?>(null) }
  var lines by remember { mutableStateOf(mapOf<String, String>()) }
  var attested by remember { mutableStateOf(setOf<String>()) }
  val results by remember(kind, asked) {
    val token = nameSearchToken(asked)
    context.firestore.observe(FirestoreQuery("orgs/${api.orgId}/$kind", if (asked.isBlank()) emptyList() else listOf(FirestoreFilter("nameTokens", FilterOp.ARRAY_CONTAINS, token)), limit = 25))
  }.collectAsState(Live.Loading)
  val ready = preview.orEmpty().filter { p ->
    p.status != "blocked" && (!p.needsPersonalLine || !lines[p.personId].isNullOrBlank()) && (p.attestations.isEmpty() || p.personId in attested)
  }
  FormSheet(
    "Enroll people", busy, onDismiss,
    confirmLabel = if (preview == null) "Check" else "Enroll",
    confirmEnabled = if (preview == null) picked.isNotEmpty() && picked.size <= 50 else ready.isNotEmpty(),
    onConfirm = {
      if (preview == null) {
        busy.run(scope) { preview = api.preview(sequenceId, kind, picked.toList()) }
      } else {
        val people = ready.map { p ->
          buildMap<String, Any?> {
            p.contactId?.let { put("contactId", it) } ?: p.leadId?.let { put("leadId", it) }
            lines[p.personId]?.takeIf { it.isNotBlank() }?.let { put("personalLine", it) }
            if (p.attestations.isNotEmpty()) put("attestations", p.attestations)
          }
        }
        busy.run(scope, onDone = onDismiss) { onEnrolled(api.enroll(sequenceId, people)) }
      }
    },
  ) {
    val checked = preview
    if (checked == null) {
      ChoiceChipRow(listOf(ChipOption("contacts", "Contacts"), ChipOption("leads", "Leads")), kind, { kind = it; picked = emptySet() })
      SearchField(search, { search = it; if (it.isBlank()) asked = "" }, placeholder = "Search by name", onSearch = { asked = search })
      for (doc in (results as? Live.Ready)?.value.orEmpty()) {
        SwitchRow(doc.string("name") ?: doc.string("email") ?: doc.id, doc.id in picked, { on -> picked = if (on) picked + doc.id else picked - doc.id }, supporting = doc.string("email"))
      }
    } else {
      for (p in checked) {
        PropertyRow(p.name.ifEmpty { p.email }, p.status.replace('_', ' '))
        for (block in p.blocks) Text(block, style = MaterialTheme.typography.bodySmall)
        if (p.status != "blocked") {
          if (p.needsPersonalLine) FieldEditor(FieldSpec("line-${p.personId}", "A line written for them"), lines[p.personId].orEmpty(), { v -> lines = lines + (p.personId to v.take(300)) })
          if (p.attestations.isNotEmpty()) {
            SwitchRow("I confirm: ${p.attestations.joinToString(", ") { it.replace('_', ' ') }}", p.personId in attested, { on -> attested = if (on) attested + p.personId else attested - p.personId })
          }
        }
      }
    }
  }
}

/*---------- mailboxes ----------*/

@Composable
fun MailboxesSection(context: NativePluginContext, api: OutreachApi) {
  val scope = rememberCoroutineScope()
  val list = remember { LiveQueryList(context.firestore, scope, 50, ::mailboxRowOf) }
  var notice by remember { mutableStateOf<Pair<String, StatusTone>?>(null) }
  var editing by remember { mutableStateOf<MailboxRow?>(null) }
  var disconnecting by remember { mutableStateOf<MailboxRow?>(null) }
  val busy = remember { Busy() }
  LaunchedEffect(list) { list.show { FirestoreQuery("orgs/${api.orgId}/outreachMailboxes", limit = it) } }
  fun run(done: String, block: suspend () -> String?) = Busy().run(scope) {
    try {
      notice = (block() ?: done) to StatusTone.SUCCESS
    } catch (failure: Exception) {
      if (failure is kotlinx.coroutines.CancellationException) throw failure
      notice = problemMessage(failure) to StatusTone.ERROR
    }
  }
  Column(Modifier.fillMaxSize()) {
    NoticeBanner("Connecting a new mailbox goes through Google's or Microsoft's own sign-in, which the Aglyn app on iPhone, iPad and Mac opens. Every connected mailbox is managed here.", StatusTone.INFO, Modifier.padding(horizontal = space(2f)))
    notice?.let { NoticeBanner(it.first, it.second, Modifier.padding(space(2f))) }
    LiveListPane(
      list,
      key = { it.id },
      failed = "Could not load mailboxes",
      empty = { EmptyState("No mailboxes yet", body = "A sequence sends from a connected Google or Microsoft mailbox.", icon = AglynIcons.named("inbox")) },
    ) { mailbox ->
      AglynListItem(
        title = mailbox.sendAs ?: mailbox.email,
        supporting = listOfNotNull(mailbox.displayName, mailbox.dailyCap?.let { "${mailbox.sentToday ?: 0} of $it today" }).joinToString(" · "),
        icon = AglynIcons.named("inbox"),
        trailing = {
          Row(verticalAlignment = Alignment.CenterVertically) {
            StatusChip(mailbox.status.replace('_', ' ').replaceFirstChar { it.uppercase() }, if (mailbox.status == "connected") StatusTone.SUCCESS else StatusTone.WARNING)
            OverflowMenu(buildList {
              if (mailbox.status == "connected") add(MenuAction("pause", "Pause") { run("Paused.") { api.mailboxStatus(mailbox.id, true); null } })
              if (mailbox.status == "paused") add(MenuAction("resume", "Resume") { run("Resumed.") { api.mailboxStatus(mailbox.id, false); null } })
              add(MenuAction("settings", "Settings") { editing = mailbox })
              add(MenuAction("send-a-test", "Send a test") { run("Sent.") { "A test went to ${api.mailboxTest(mailbox.id) ?: mailbox.email}." } })
              add(MenuAction("disconnect", "Disconnect", destructive = true) { disconnecting = mailbox })
            })
          }
        },
      )
    }
  }
  editing?.let { mailbox ->
    val sheetBusy = remember(mailbox) { Busy() }
    var displayName by remember(mailbox) { mutableStateOf(mailbox.displayName.orEmpty()) }
    var cap by remember(mailbox) { mutableStateOf((mailbox.dailyCap ?: 20L).toString()) }
    FormSheet("Mailbox settings", sheetBusy, { editing = null }, confirmEnabled = (cap.toLongOrNull() ?: 0) >= 1, onConfirm = {
      sheetBusy.run(scope, onDone = { editing = null }) { api.mailboxSettings(mailbox.id, mapOf("displayName" to displayName.trim(), "dailyCap" to (cap.toLongOrNull() ?: 20L))) }
    }) {
      FieldEditor(FieldSpec("displayName", "Display name"), displayName, { displayName = it })
      FieldEditor(FieldSpec("dailyCap", "Emails a day, at most", FieldKind.NUMBER), cap, { cap = it })
    }
  }
  disconnecting?.let { mailbox ->
    ActionDialog(
      title = "Disconnect this mailbox?",
      body = "Sequences sending from it stop sending until another mailbox is chosen.",
      confirmLabel = "Disconnect",
      destructive = true,
      busy = busy.busy,
      error = busy.error,
      onDismiss = { disconnecting = null },
      onConfirm = { busy.run(scope, onDone = { disconnecting = null }) { api.mailboxDisconnect(mailbox.id) } },
    )
  }
}

/*---------- compliance ----------*/

@Composable
fun ComplianceSection(context: NativePluginContext, api: OutreachApi) {
  val scope = rememberCoroutineScope()
  var legalName by remember { mutableStateOf("") }
  var brandName by remember { mutableStateOf("") }
  var postal by remember { mutableStateOf("") }
  var countries by remember { mutableStateOf("") }
  var loaded by remember { mutableStateOf(false) }
  var links by remember { mutableStateOf(listOf<Pair<String, String>>()) }
  var newDomain by remember { mutableStateOf("") }
  var newLink by remember { mutableStateOf("") }
  var notice by remember { mutableStateOf<Pair<String, StatusTone>?>(null) }
  val domains by remember { context.firestore.observe(doNotContactDomainsQuery(api.orgId, 50)) }.collectAsState(Live.Loading)
  suspend fun loadLinks() {
    links = ((api.get("link-domains")?.get("domains") as? JsonArray).orEmpty()).mapNotNull { element ->
      val o = element as? JsonObject ?: return@mapNotNull null
      val domain = (o["domain"] as? JsonPrimitive)?.contentOrNull ?: return@mapNotNull null
      domain to ((o["status"] as? JsonPrimitive)?.contentOrNull ?: "not-set-up")
    }
  }
  LaunchedEffect(Unit) {
    runCatching {
      val settings = api.get("settings")?.get("settings") as? JsonObject
      fun s(key: String) = (settings?.get(key) as? JsonPrimitive)?.contentOrNull.orEmpty()
      legalName = s("legalName"); brandName = s("brandName"); postal = s("postalAddress")
      countries = (settings?.get("allowedCountries") as? JsonArray).orEmpty().mapNotNull { (it as? JsonPrimitive)?.contentOrNull }.joinToString(", ")
    }
    loaded = true
    runCatching { loadLinks() }
  }
  fun run(done: String, block: suspend () -> Unit) = Busy().run(scope) {
    try {
      block()
      notice = done to StatusTone.SUCCESS
    } catch (failure: Exception) {
      if (failure is kotlinx.coroutines.CancellationException) throw failure
      notice = problemMessage(failure) to StatusTone.ERROR
    }
  }
  Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(space(2f)), verticalArrangement = Arrangement.spacedBy(space(2f))) {
    notice?.let { NoticeBanner(it.first, it.second) }
    SectionCard("Who the emails come from") {
      FieldEditor(FieldSpec("legalName", "Legal name"), legalName, { legalName = it })
      FieldEditor(FieldSpec("brandName", "Brand name"), brandName, { brandName = it })
      FieldEditor(FieldSpec("postal", "Postal address", FieldKind.MULTILINE), postal, { postal = it })
      FieldEditor(FieldSpec("countries", "Countries it may send to (US, CA…)"), countries, { countries = it })
      Button(onClick = {
        run("Saved.") {
          api.post("settings", mapOf("legalName" to legalName.trim(), "brandName" to brandName.trim(), "postalAddress" to postal.trim(), "allowedCountries" to countries.split(',').map { it.trim().uppercase() }.filter { it.isNotEmpty() }))
        }
      }, enabled = loaded) { Text("Save") }
    }
    SectionCard("Do not contact") {
      for (doc in (domains as? Live.Ready)?.value.orEmpty()) {
        val domain = doc.string("domain") ?: doc.id
        AglynListItem(title = domain, supporting = doc.string("reason"), icon = AglynIcons.named("block"), trailing = {
          TextButton(onClick = { run("Removed.") { api.doNotContactDomain("remove", domain) } }) { Text("Remove") }
        })
      }
      Row(verticalAlignment = Alignment.CenterVertically) {
        FieldEditor(FieldSpec("domain", "example.com"), newDomain, { newDomain = it }, Modifier.weight(1f))
        TextButton(onClick = { val d = newDomain.trim(); newDomain = ""; run("Nobody at $d is enrolled from now on.") { api.doNotContactDomain("add", d) } }, enabled = newDomain.isNotBlank()) { Text("Add") }
      }
    }
    SectionCard("Link domains") {
      for ((domain, status) in links) {
        AglynListItem(title = domain, supporting = status.replace('-', ' ').replaceFirstChar { it.uppercase() }, icon = AglynIcons.named("link"), trailing = {
          OverflowMenu(listOf(
            MenuAction("check", "Check") { run("Checked.") { api.linkDomain("check", domain); loadLinks() } },
            MenuAction("remove", "Remove", destructive = true) { run("Removed.") { api.linkDomain("remove", domain); loadLinks() } },
          ))
        })
      }
      Row(verticalAlignment = Alignment.CenterVertically) {
        FieldEditor(FieldSpec("link", "links.example.com"), newLink, { newLink = it }, Modifier.weight(1f))
        TextButton(onClick = { val d = newLink.trim(); newLink = ""; run("Set up. Add the records it lists at your DNS provider.") { api.linkDomain("set-up", d); loadLinks() } }, enabled = newLink.isNotBlank()) { Text("Set up") }
      }
    }
  }
}

/**
 * What a sequence measured (`OutreachSequenceReportCard`): its figures, each rate with the people it was taken over, the
 * sentences saying what each figure is not, and the links followed.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun SequenceResults(report: OutreachSequenceReport, links: LinkReport, linksFailed: Boolean, timeZone: String?) {
  fun count(value: Double) = grouped(value.toLong())
  fun rateValue(rate: SendRate?) = percent(rate)
  fun rateHint(rate: SendRate?) = rate?.let { "${count(it.numerator)} of ${count(it.denominator)} ${it.denominatorLabel}" }
  SectionCard("Results", Modifier.testTag("sequence-results")) {
    FlowRow(horizontalArrangement = Arrangement.spacedBy(space(3f)), verticalArrangement = Arrangement.spacedBy(space(2f))) {
      ResultFigure("Emails sent", count(report.sent))
      ResultFigure("People emailed", report.people?.let(::count) ?: "—", if (report.people == null) "Not counted for this sequence" else null)
      // Opens, only for a sequence whose emails have carried the tracking image (AGL-3395).
      if (report.openTracked) {
        ResultFigure("Opened", count(report.uniqueOpens), if (report.opens == report.uniqueOpens) null else "${count(report.opens)} opens in all")
        if (report.opensUnmeasured) {
          ResultFigure("Open rate", "Unmeasured", "Only machines fetched the image")
        } else {
          ResultFigure("Open rate", rateValue(report.openRate), rateHint(report.openRate))
        }
        if (report.machineOpens > 0) {
          ResultFigure(
            "Machine opens",
            count(report.machineOpens),
            if (report.proxyOpens > 0) "Not in the rate · ${count(report.proxyOpens)} by mail proxies" else "Not in the rate",
          )
        }
      }
      ResultFigure("Clicked", count(report.uniqueClicks), if (report.clicks == report.uniqueClicks) null else "${count(report.clicks)} clicks in all")
      ResultFigure("Click rate", rateValue(report.clickRate), rateHint(report.clickRate))
      if (report.machineClicks > 0) ResultFigure("Scanner clicks", count(report.machineClicks), "Not in the rate")
    }
    report.lastOpenAtMs?.let {
      Text("Last open ${formatOutreachTime(it, timeZone)}", style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
    report.lastClickAtMs?.let {
      Text("Last click ${formatOutreachTime(it, timeZone)}", style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
    for (caveat in report.caveats) NoticeBanner(caveat.message, StatusTone.INFO)
    if (linksFailed) {
      NoticeBanner("The link report could not be loaded.", StatusTone.WARNING)
    } else if (links.rows.isNotEmpty()) {
      Text("Links followed", style = MaterialTheme.typography.titleSmall)
      for (link in links.rows) PropertyRow(link.url, grouped(link.clicks))
      Text(
        "Two links to the same page are counted as one destination, whatever tracking parameters follow the address." +
          if (links.truncated) " ${grouped(links.overflowClicks)} more clicks went to destinations past the ones listed." else "",
        style = MaterialTheme.typography.bodySmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
      )
    }
  }
}

/** One figure, with what it counts under it (`OutreachFigure`). */
@Composable
private fun ResultFigure(label: String, value: String, hint: String? = null) {
  Column {
    Text(value, style = MaterialTheme.typography.headlineSmall)
    Text(label, style = MaterialTheme.typography.bodyMedium)
    if (hint != null) Text(hint, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
  }
}

/*---------- one person in a sequence (`enrollment-detail.tsx`, AGL-4305) ----------*/

/** `/outreach/sequences/{id}/enrollments/{eid}` on its own, behind the same three gates as the hub. */
@Composable
fun OutreachEnrollmentScreen(context: NativePluginContext, sequenceId: String, enrollmentId: String) {
  val orgId = context.orgId ?: return
  val api = remember(orgId, context.api) { OutreachApi(context.api, orgId) }
  when (rememberOutreachOpen(context)) {
    null -> SkeletonList(rows = 6, modifier = Modifier.padding(space(2f)))
    false -> EmptyState("Not available", body = "This workspace does not have this area.", icon = AglynIcons.named("lock"))
    true -> EnrollmentDetail(context, api, sequenceId, enrollmentId)
  }
}

/**
 * One person in a sequence: where they are, what they did (the Activity timeline), and Reply in thread, Curate next step,
 * Pause, Resume, Stop or Mark do-not-contact (the last two asking first, with a Why), as the console's enrollment page.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun EnrollmentDetail(context: NativePluginContext, api: OutreachApi, sequenceId: String, enrollmentId: String) {
  val scope = rememberCoroutineScope()
  val enrollmentDoc by remember(enrollmentId) { context.firestore.observeDoc("orgs/${api.orgId}/outreachEnrollments/$enrollmentId") }.collectAsState(Live.Loading)
  val sequenceDoc by remember(sequenceId) { context.firestore.observeDoc("orgs/${api.orgId}/outreachSequences/$sequenceId") }.collectAsState(Live.Loading)
  var confirming by remember { mutableStateOf<String?>(null) }
  var why by remember { mutableStateOf("") }
  var notice by remember { mutableStateOf<Pair<String, StatusTone>?>(null) }
  var detailsOpen by remember { mutableStateOf(false) }
  var replying by remember { mutableStateOf(false) }
  var curating by remember { mutableStateOf(false) }
  val busy = remember { Busy() }
  val members = rememberMemberNames(context, api.orgId)
  fun memberName(uid: String) = members[uid] ?: "a member"
  // The mail gateway in front of their domain: the timeline's bounce line and the Mail gateway detail.
  var gatewayUnread by remember(enrollmentId) { mutableStateOf("Looking it up…") }
  val gateway by produceState<JsonObject?>(null, enrollmentId) {
    value = try {
      api.enrollmentGateway(enrollmentId)
    } catch (failure: Exception) {
      if (failure is kotlinx.coroutines.CancellationException) throw failure
      gatewayUnread = if (problemMessage(failure).contains("permission", ignoreCase = true)) "Your role cannot look it up" else "Could not be looked up"
      null
    }
  }
  if (enrollmentDoc is Live.Loading || sequenceDoc is Live.Loading) {
    SkeletonList(rows = 6, modifier = Modifier.padding(space(2f)))
    return
  }
  val doc = (enrollmentDoc as? Live.Ready)?.value
  val seqDoc = (sequenceDoc as? Live.Ready)?.value
  if (doc == null || seqDoc == null || doc.data["sequenceId"] != sequenceId) {
    EmptyState(
      "This person isn’t in this sequence", body = "They may have been removed from the workspace, or the link names a different sequence.",
      icon = AglynIcons.named("person_off"),
    )
    return
  }
  val person = EnrollmentDetailModel(doc.id, doc.data)
  val seq = sequenceRowOf(seqDoc)
  val mailboxId = person.mailboxId ?: seq.mailboxId
  val mailboxLive by remember(mailboxId) {
    if (mailboxId.isNullOrEmpty()) kotlinx.coroutines.flow.flowOf(Live.Ready(null)) else context.firestore.observeDoc("orgs/${api.orgId}/outreachMailboxes/$mailboxId")
  }.collectAsState(Live.Loading)
  val mailbox = (mailboxLive as? Live.Ready)?.value
  val timeZone = mailbox?.data?.get("timezone") as? String
  fun time(ms: Double?) = formatOutreachTime(ms, timeZone)
  val figures = person.figures
  @Suppress("UNCHECKED_CAST") val settings = seq.data["settings"] as? Map<String, Any?>
  @Suppress("UNCHECKED_CAST") val stats = seq.data["stats"] as? Map<String, Any?>
  val trackClicks = settings?.get("trackClicks") == true || stats?.get("clickTracked") == true
  val countOpens = settings?.get("countOpens") == true || stats?.get("openTracked") == true || figures.opens > 0 || figures.machineOpens > 0
  val notTracked = if (!trackClicks && figures.clicks == 0 && figures.scannerClicks == 0) "Not tracked" else null
  fun dash(value: Int) = if (value > 0) grouped(value.toLong()) else "—"
  fun act(action: String, detail: String?) = busy.run(scope) {
    try {
      val (changed, others) = api.enrollmentAction(enrollmentId, action, detail)
      notice = enrollmentActionDone(action, changed, others) to StatusTone.SUCCESS
    } catch (failure: Exception) {
      if (failure is kotlinx.coroutines.CancellationException) throw failure
      notice = problemMessage(failure) to StatusTone.ERROR
    }
  }
  Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(space(2f)), verticalArrangement = Arrangement.spacedBy(space(2f))) {
    Column {
      Text(person.name, style = MaterialTheme.typography.titleLarge)
      Text("${if (person.contactName != null) "${person.email} · " else ""}In ${seq.name}", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
    notice?.let { NoticeBanner(it.first, it.second) }
    SectionCard("Enrollment") {
      FlowRow(Modifier.testTag("enrollment-chips"), horizontalArrangement = Arrangement.spacedBy(space(1f)), verticalArrangement = Arrangement.spacedBy(space(1f))) {
        StatusChip(if (person.target == "lead") "Lead" else "Contact", StatusTone.NEUTRAL)
        StatusChip(
          ENROLLMENT_STATUS_LABELS[person.status] ?: person.status,
          when (person.status) { "active" -> StatusTone.SUCCESS; "paused" -> StatusTone.WARNING; else -> StatusTone.NEUTRAL },
        )
        StatusChip(person.currentStepLabel(seq.steps), StatusTone.NEUTRAL)
        if (person.curated) StatusChip("Curated", StatusTone.SUCCESS)
        if (person.open && person.nextDueAtMs != null) StatusChip("Next send ${time(person.nextDueAtMs)}", StatusTone.NEUTRAL)
      }
      if (person.held) {
        NoticeBanner(person.stopDetail ?: "Their mail gateway refused this sender, so the next email is held. Resume to send it anyway.", StatusTone.WARNING)
      }
      if (figures.anything) {
        FlowRow(Modifier.testTag("enrollment-figures"), horizontalArrangement = Arrangement.spacedBy(space(1f)), verticalArrangement = Arrangement.spacedBy(space(1f))) {
          val tile = Modifier
          com.aglyn.ui.StatTile("Emails sent", dash(figures.emailsSent), tile)
          if (countOpens) com.aglyn.ui.StatTile("Opens", dash(figures.opens), tile, if (figures.machineOpens > 0) "${grouped(figures.machineOpens.toLong())} by machines, not counted" else null)
          com.aglyn.ui.StatTile("Clicks", dash(figures.clicks), tile, notTracked)
          com.aglyn.ui.StatTile(
            "Links followed", if (figures.linksFollowed > 0) "${figures.linksFollowed}${if (figures.linksAtLeast) "+" else ""}" else "—", tile,
            notTracked ?: if (figures.linksAtLeast && figures.linksFollowed > 0) "Earlier clicks kept the last link only" else null,
          )
          com.aglyn.ui.StatTile("Scanner clicks", dash(figures.scannerClicks), tile, notTracked ?: "Not counted")
          com.aglyn.ui.StatTile("Replies", dash(figures.replies), tile)
          if (figures.answers > 0) com.aglyn.ui.StatTile("Answers sent", dash(figures.answers), tile)
        }
      } else {
        Text(
          if (person.status == "active" && person.nextDueAtMs != null) "Nothing yet — step ${person.stepIndex + 1} sends ${time(person.nextDueAtMs)}." else "Nothing yet.",
          style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
      }
      val actions = enrollmentActions(doc.data, seq.steps)
      val primary = enrollmentPrimaryAction(actions)
      fun choose(action: String) {
        when {
          action == "reply" -> replying = true
          action == "curate" -> curating = true
          ENROLLMENT_ACTION_CONFIRMS[action] != null -> {
            why = ""
            confirming = action
          }
          else -> act(action, null)
        }
      }
      if (actions.isNotEmpty()) {
        Row(horizontalArrangement = Arrangement.spacedBy(space(1f)), verticalAlignment = Alignment.CenterVertically) {
          primary?.let { action ->
            val label = if (person.held && action == "resume") "Resume and send" else ENROLLMENT_ACTION_LABELS[action] ?: action
            Button(onClick = { choose(action) }, enabled = !busy.busy, modifier = Modifier.testTag("enrollment-$action")) { Text(label) }
          }
          OverflowMenu(
            actions.filter { it != primary }.map { action ->
              MenuAction(action, ENROLLMENT_ACTION_LABELS[action] ?: action, destructive = action == "stop" || action == "do_not_contact", enabled = !busy.busy) { choose(action) }
            },
            boxed = true, boxSize = 36.dp,
          )
        }
      }
    }
    EnrollmentActivity(
      context, api, enrollmentId, doc.data, seq.steps, timeZone, mailbox?.data, ::memberName,
      (gateway?.get("intel") as? JsonObject)?.get("gateway")?.let { (it as? JsonPrimitive)?.contentOrNull },
    )
    SectionCard("Details") {
      TextButton(onClick = { detailsOpen = !detailsOpen }, modifier = Modifier.testTag("enrollment-details")) { Text(if (detailsOpen) "Hide" else "Show") }
      if (detailsOpen) {
        PropertyRow("Personal line", person.personalLine ?: "—")
        PropertyRow("Enrolled as", if (person.target == "lead") "Lead" else if (person.data["leadId"] is String) "Contact, converted from a lead" else "Contact")
        PropertyRow("Enrolled", time(person.createdAtMs) + ((person.data["enrolledByUid"] as? String)?.ifEmpty { null }?.let { " by ${memberName(it)}" } ?: ""))
        PropertyRow("Cold contact", if (person.cold) "Yes — no inbound capture behind them, so the member confirmed the address before enrolling" else "No")
        val attested = outreachAttestationLines(person.data, ::memberName, ::time)
        PropertyRow("Attestations", if (attested.isEmpty()) "—" else attested.joinToString("\n") { "• $it" })
        PropertyRow(
          "Mailbox",
          mailbox?.let { box ->
            val email = (box.data["email"] as? String) ?: box.id
            val sendAs = (box.data["sendAs"] as? String)?.ifEmpty { null }
            sendAs?.let { if (it != email) "$it ($email)" else it } ?: email
          } ?: if (person.mailboxId != null) "No longer connected" else "—",
        )
        val campaignIds = (person.data["campaignIds"] as? List<*>).orEmpty().filterIsInstance<String>().filter { it.isNotEmpty() }
        // Read once the Details open, as the console reads them; one retired or refused stays its id.
        val campaignNames by produceState(emptyMap<String, String>(), campaignIds) {
          value = campaignIds.mapNotNull { id ->
            try {
              outreachCampaignName(context.firestore.get("orgs/${api.orgId}/emailCampaigns/$id"))?.let { id to it }
            } catch (failure: Exception) {
              if (failure is kotlinx.coroutines.CancellationException) throw failure
              null
            }
          }.toMap()
        }
        PropertyRow("Campaigns", outreachCampaignsFact(person.data, campaignNames))
        PropertyRow("Mail gateway", gateway?.let { outreachGatewaySentence(it, timeZone) } ?: gatewayUnread)
        PropertyRow(
          "Stop",
          if (person.stopReason != null) {
            "${person.stopLabel} · ${time(person.stoppedAtMs)}" + ((person.data["stoppedByUid"] as? String)?.ifEmpty { null }?.let { " · by ${memberName(it)}" } ?: "")
          } else "—",
        )
        PropertyRow("Created · updated", "${time(person.createdAtMs)} · ${time(person.updatedAtMs)}")
        PropertyRow("Enrollment id", person.id)
      }
    }
  }
  confirming?.let { action ->
    val words = ENROLLMENT_ACTION_CONFIRMS.getValue(action)
    ActionDialog(
      title = words.title,
      body = words.body,
      confirmLabel = words.label,
      destructive = true,
      busy = busy.busy,
      onConfirm = {
        confirming = null
        act(action, why.trim().ifEmpty { null })
      },
      onDismiss = { confirming = null },
    ) {
      androidx.compose.material3.OutlinedTextField(
        why, { why = it.take(200) }, label = { Text("Why (optional)") }, singleLine = true,
        modifier = Modifier.testTag("enrollment-why"),
      )
    }
  }
  if (replying) {
    OutreachReplySheet(api, enrollmentId, person.name, timeZone, onDismiss = { replying = false }) { notice = it to StatusTone.SUCCESS }
  }
  if (curating) {
    val stepIndex = outreachNextEmailStepIndex(person.status, person.stepIndex, seq.steps)
    OutreachCurateSheet(
      api, enrollmentId, person.name, seq.steps, stepIndex, stepIndex?.let { index -> curatedOverrides(doc.data).firstOrNull { it.first == index }?.second },
      onDismiss = { curating = false },
    ) { notice = it to StatusTone.SUCCESS }
  }
}
