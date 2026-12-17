package com.aglyn.plugins.email

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Button
import androidx.compose.material3.Checkbox
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import com.aglyn.core.ApiMethod
import com.aglyn.core.ConsoleApiError
import com.aglyn.core.Live
import com.aglyn.core.firestoreJson
import com.aglyn.core.nowMillis
import com.aglyn.pluginhost.NativePluginContext
import com.aglyn.pluginhost.WorkspaceSiteChoice
import com.aglyn.ui.ActionDialog
import com.aglyn.ui.FieldEditor
import com.aglyn.ui.FieldSpec
import com.aglyn.ui.FormSheet
import com.aglyn.ui.NoticeBanner
import com.aglyn.ui.SectionCard
import com.aglyn.ui.StatusChip
import com.aglyn.ui.StatusTone
import com.aglyn.ui.space
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.doubleOrNull

// The console's consent-group editor (`ConsentGroupDialog`, `ConsentGroupSitePicker`, `ConsentGroupChangeProgress`):
// a draft is reviewed against the route's own `preview` before it is applied, and a change that runs is driven with
// `continue` while somebody watches. Nothing here writes Firestore.

/** A JSON value as Firestore data reads, so the org's groups can be re-read from a route's answer. */
internal fun plainValue(json: JsonElement?): Any? = when (json) {
  null, JsonNull -> null
  is JsonObject -> json.mapValues { plainValue(it.value) }
  is JsonArray -> json.map(::plainValue)
  is JsonPrimitive -> if (json.isString) json.content else json.booleanOrNull ?: json.doubleOrNull
}

/** Posts one action to `/api/orgs/consent-groups` and sorts the answer; never throws, as the console's does not. */
suspend fun postConsentGroups(context: NativePluginContext, request: JsonObject): Result<JsonElement> {
  val action = request.at("action").text.orEmpty()
  return try {
    val answer = context.api.request(CONSENT_GROUPS_ROUTE, ApiMethod.POST, request)
    if (answer.at("ok").flag == true && answer != null) Result.success(answer)
    else Result.failure(ConsentGroupsFailureError(classifyConsentGroupsFailure(500, answer, action)))
  } catch (error: CancellationException) {
    throw error
  } catch (error: ConsoleApiError) {
    Result.failure(
      ConsentGroupsFailureError(
        if (error.status > 0) classifyConsentGroupsFailure(error.status, error.body, action)
        else ConsentGroupsFailure.Refused(0, "The server couldn’t be reached. Check your connection and try again."),
      ),
    )
  } catch (error: Exception) {
    Result.failure(ConsentGroupsFailureError(ConsentGroupsFailure.Refused(0, "The server couldn’t be reached. Check your connection and try again.")))
  }
}

class ConsentGroupsFailureError(val failure: ConsentGroupsFailure) : Exception(failure.message)

private fun Result<JsonElement>.failureOrNull(): ConsentGroupsFailure? = (exceptionOrNull() as? ConsentGroupsFailureError)?.failure

private val NAME_CODES = setOf("name-empty", "name-too-long", "name-duplicate")
private val SITE_CODES = setOf("too-few-sites", "too-many-sites", "group-replaced", "unknown-site", "site-in-two-groups")

@Composable
fun ConsentGroupEditorSheet(
  context: NativePluginContext,
  orgId: String,
  mode: ConsentGroupEditMode,
  groupId: String?,
  org: Map<String, Any?>?,
  sites: List<WorkspaceSiteChoice>,
  onDismiss: () -> Unit,
  onApplied: (changeId: String, done: Boolean) -> Unit,
) {
  val coroutines = rememberCoroutineScope()
  val stored = remember(org) { (org?.get("consentGroups") as? Map<*, *>)?.let { firestoreJson(it) } ?: JsonNull }
  var expected by remember { mutableStateOf<JsonElement>(stored) }
  var groups by remember { mutableStateOf(consentGroups(org)) }
  val initial = groups.firstOrNull { it.id == groupId }
  var name by remember { mutableStateOf(if (mode == ConsentGroupEditMode.CREATE) "" else initial?.name.orEmpty()) }
  var hostIds by remember { mutableStateOf(if (mode == ConsentGroupEditMode.CREATE) emptyList() else initial?.hostIds.orEmpty()) }
  var reviewing by remember { mutableStateOf(mode == ConsentGroupEditMode.DISSOLVE) }
  var preview by remember { mutableStateOf<JsonElement?>(null) }
  var busy by remember { mutableStateOf<String?>(null) }
  var alert by remember { mutableStateOf<Pair<String, StatusTone>?>(null) }
  var nameIssue by remember { mutableStateOf<String?>(null) }
  var sitesIssue by remember { mutableStateOf<String?>(null) }
  var refused by remember { mutableStateOf(emptySet<String>()) }
  var general by remember { mutableStateOf(emptyList<String>()) }
  var touched by remember { mutableStateOf(false) }
  var session by remember { mutableIntStateOf(0) }
  var filter by remember { mutableStateOf("") }

  val draft = ConsentGroupDraft(mode, if (mode == ConsentGroupEditMode.CREATE) null else groupId, name, hostIds)
  val change = describeConsentGroupDraft(groups, draft)
  val localErrors = validateConsentGroupDraft(groups, draft)
  val groupExists = mode == ConsentGroupEditMode.CREATE || groups.any { it.id == groupId }
  val dissolving = change.kind == "dissolve"
  val canReview = busy == null && groupExists && !change.empty && (dissolving || (localErrors.name == null && localErrors.sites == null))
  fun siteName(id: String) = sites.firstOrNull { it.id == id }?.name?.ifEmpty { null } ?: id

  fun load(raw: JsonElement, keepDraft: Boolean): List<ConsentGroupRow> {
    val read = consentGroups(org.orEmpty() + ("consentGroups" to plainValue(raw)))
    expected = raw
    groups = read
    preview = null
    nameIssue = null; sitesIssue = null; refused = emptySet(); general = emptyList()
    if (!keepDraft) {
      val group = read.firstOrNull { it.id == groupId }
      name = if (mode == ConsentGroupEditMode.CREATE) "" else group?.name.orEmpty()
      hostIds = if (mode == ConsentGroupEditMode.CREATE) emptyList() else group?.hostIds.orEmpty()
      touched = false
    }
    return read
  }

  fun requestBody(action: String): Pair<JsonObject, Int?> {
    val (posted, edited) = buildConsentGroupDeclaration(groups, draft)
    return JsonObject(
      mapOf("orgId" to JsonPrimitive(orgId), "action" to JsonPrimitive(action), "expected" to expected, "groups" to JsonArray(posted.map { it.json })),
    ) to edited
  }

  fun place(errors: List<ConsentGroupIssue>, editedIndex: Int?) {
    val posted = buildConsentGroupDeclaration(groups, draft).first
    var placedName: String? = null
    var placedSites: String? = null
    val hosts = mutableSetOf<String>()
    val others = mutableListOf<String>()
    for (issue in errors) {
      val message = consentGroupIssueMessage(issue, ::siteName)
      val ours = editedIndex != null && (issue.groupIndex == null || issue.groupIndex == editedIndex)
      issue.hostId?.let { hosts += it }
      when {
        ours && issue.code in NAME_CODES -> placedName = placedName ?: message
        ours && issue.code in SITE_CODES -> placedSites = placedSites ?: message
        else -> others += (issue.groupIndex?.let { posted.getOrNull(it)?.name }?.let { "$it: $message" } ?: message)
      }
    }
    nameIssue = placedName; sitesIssue = placedSites; refused = hosts; general = others
  }

  lateinit var requestPreview: () -> Unit
  fun handle(failure: ConsentGroupsFailure, editedIndex: Int?) {
    when (failure) {
      is ConsentGroupsFailure.Invalid -> {
        place(failure.errors, editedIndex)
        alert = if (failure.errors.isEmpty()) failure.message to StatusTone.ERROR else null
        if (mode != ConsentGroupEditMode.DISSOLVE) reviewing = false
      }
      is ConsentGroupsFailure.Stale -> {
        val read = load(failure.current ?: stored, keepDraft = mode == ConsentGroupEditMode.CREATE)
        val stillThere = mode == ConsentGroupEditMode.CREATE || read.any { it.id == groupId }
        alert = (if (stillThere) "${failure.message} This shows what they saved; check your change and review it again."
        else "${failure.message} This consent group no longer exists.") to StatusTone.WARNING
        reviewing = mode == ConsentGroupEditMode.DISSOLVE
        if (mode == ConsentGroupEditMode.DISSOLVE && stillThere) requestPreview()
      }
      is ConsentGroupsFailure.InFlight -> alert = failure.message to StatusTone.INFO
      else -> alert = failure.message to StatusTone.ERROR
    }
  }

  requestPreview = {
    val ticket = session
    val (body, edited) = requestBody("preview")
    busy = "preview"; alert = null; nameIssue = null; sitesIssue = null; refused = emptySet(); general = emptyList()
    preview = null; reviewing = true
    coroutines.launch {
      val result = postConsentGroups(context, body)
      if (ticket != session) return@launch
      busy = null
      result.failureOrNull()?.let { handle(it, edited) } ?: run { preview = result.getOrNull().at("preview") }
    }
  }

  fun apply() {
    if (preview == null) return
    val ticket = session
    val (body, edited) = requestBody("apply")
    busy = "apply"; alert = null
    coroutines.launch {
      val result = postConsentGroups(context, body)
      if (ticket != session) return@launch
      busy = null
      val failure = result.failureOrNull()
      if (failure != null) return@launch handle(failure, edited)
      val answer = result.getOrNull()
      onApplied(answer.at("changeId").text.orEmpty(), answer.at("done").flag == true)
      onDismiss()
    }
  }

  LaunchedEffect(Unit) { if (mode == ConsentGroupEditMode.DISSOLVE) requestPreview() }

  val review = if (reviewing) describeConsentGroupReview(change, preview, ::siteName, org?.get("consentGroupsAwaitConfirmation") == true) else null
  val title = when {
    reviewing && review != null -> review.title
    mode == ConsentGroupEditMode.CREATE -> "New consent group"
    else -> "Edit “${groups.firstOrNull { it.id == groupId }?.name ?: name}”"
  }
  FormSheet(
    title, busy != null, null,
    onDismiss = { if (busy != "apply") { session += 1; onDismiss() } },
    onConfirm = { if (reviewing) apply() else { touched = true; if (canReview) requestPreview() } },
    modifier = Modifier.testTag("consent-group-editor"),
    confirmLabel = if (reviewing) review?.confirmLabel ?: "Apply" else if (dissolving) "Review dissolving" else "Review",
    confirmEnabled = if (reviewing) preview != null && busy == null && groupExists else canReview,
    destructive = reviewing && dissolving,
    workingLabel = if (busy == "apply") "Applying…" else "Counting…",
    secondary = if (reviewing && mode != ConsentGroupEditMode.DISSOLVE) {
      { TextButton(onClick = { reviewing = false; alert = null }, enabled = busy == null) { Text("Back") } }
    } else null,
  ) {
    alert?.let { NoticeBanner(it.first, it.second) }
    general.forEach { NoticeBanner(it, StatusTone.ERROR) }
    if (!reviewing) {
      val nameError = nameIssue ?: if (touched) localErrors.name else null
      val sitesError = sitesIssue ?: if (touched && !dissolving) localErrors.sites else null
      FieldEditor(
        FieldSpec("consent-group-name", "Name", required = true, help = "Signup forms on these sites show it, so use the name people know you by."),
        name, { name = it; nameIssue = null }, error = nameError,
      )
      Column(verticalArrangement = Arrangement.spacedBy(space(0.5f))) {
        Text("What signup forms will say", style = MaterialTheme.typography.titleSmall)
        val disclosure = draftDisclosure(name, hostIds)
        Text(
          disclosure ?: "Choose a name and at least two sites to see it.",
          Modifier.testTag("consent-group-disclosure"),
          style = MaterialTheme.typography.bodyMedium,
          color = if (disclosure == null) MaterialTheme.colorScheme.onSurfaceVariant else MaterialTheme.colorScheme.onSurface,
        )
      }
      ConsentGroupSitePicker(sites, groups, if (mode == ConsentGroupEditMode.CREATE) null else groupId, hostIds, filter, { filter = it }, sitesError, refused) {
        hostIds = it; touched = true; sitesIssue = null; refused = emptySet()
      }
      if (dissolving && change.tooFewSites) {
        NoticeBanner(
          "A consent group needs at least two sites. " +
            (if (change.unselected.isEmpty()) "This dissolves ${change.name}." else "Removing ${joinNames(change.unselected.map(::siteName))} dissolves ${change.name}.") +
            " Review it to see what that changes.",
          StatusTone.WARNING,
        )
      }
    } else {
      if (busy == "preview") {
        Row(horizontalArrangement = Arrangement.spacedBy(space(1f)), verticalAlignment = Alignment.CenterVertically) {
          CircularProgressIndicator(Modifier.padding(2.dp), strokeWidth = 2.dp)
          Text("Counting what this changes — nothing is written yet…", color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
      }
      if (review != null && preview != null) {
        for (section in review.sections) {
          Column(Modifier.testTag("consent-group-review-${section.id}"), verticalArrangement = Arrangement.spacedBy(space(0.75f))) {
            section.heading?.let { Text(it, style = MaterialTheme.typography.titleSmall) }
            for (item in section.items) {
              if (item.warning) NoticeBanner(item.text, StatusTone.WARNING) else Text(item.text, style = MaterialTheme.typography.bodyMedium)
            }
          }
        }
      }
    }
  }
}

/** The console's `ConsentGroupSitePicker`. */
@Composable
private fun ConsentGroupSitePicker(
  sites: List<WorkspaceSiteChoice>,
  groups: List<ConsentGroupRow>,
  groupId: String?,
  selected: List<String>,
  filter: String,
  onFilter: (String) -> Unit,
  error: String?,
  refused: Set<String>,
  onChange: (List<String>) -> Unit,
) {
  val memberOf = buildMap { for (group in groups) if (group.id != groupId) group.hostIds.forEach { put(it, group) } }
  val known = sites.map { it.id }.toSet()
  val own = groups.firstOrNull { it.id == groupId }?.hostIds.orEmpty()
  val rows = (sites.map { Triple(it.id, it.name.ifEmpty { it.id }, false) } + own.filter { it !in known }.map { Triple(it, it, true) })
    .sortedBy { it.second.lowercase() }
  val chosen = selected.toSet()
  val full = chosen.size >= CONSENT_GROUP_MAX_SITES
  val needle = filter.trim().lowercase()
  val visible = if (needle.isEmpty()) rows else rows.filter { it.first in chosen || it.second.lowercase().contains(needle) }
  SectionCard("Sites", Modifier.fillMaxWidth()) {
    Text(
      "Choose at least two sites and at most $CONSENT_GROUP_MAX_SITES. A site can be in only one consent group.",
      style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
    )
    if (rows.size > 10) FieldEditor(FieldSpec("consent-group-site-filter", "Find a site"), filter, onFilter)
    for ((id, label, missing) in visible) {
      val checked = id in chosen
      Row(Modifier.fillMaxWidth().testTag("consent-group-site-$id"), verticalAlignment = Alignment.CenterVertically) {
        Checkbox(checked, { on -> onChange((if (on) chosen + id else chosen - id).sorted()) }, enabled = checked || !full)
        Column(verticalArrangement = Arrangement.spacedBy(space(0.25f))) {
          Text(label, style = MaterialTheme.typography.bodyMedium)
          FlowRow(horizontalArrangement = Arrangement.spacedBy(space(0.5f))) {
            memberOf[id]?.let { StatusChip(if (checked) "Moves from ${it.name}" else "In ${it.name}", if (checked) StatusTone.WARNING else StatusTone.NEUTRAL) }
            if (missing) StatusChip("Not in your organization", StatusTone.WARNING)
            if (id in refused) StatusChip("Can’t be added", StatusTone.ERROR)
          }
        }
      }
    }
    if (visible.isEmpty()) {
      Text(if (rows.isEmpty()) "Your organization has no sites yet." else "No site matches.", color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
    Text(
      error ?: if (full) "That’s the most one group can include ($CONSENT_GROUP_MAX_SITES)." else "${chosen.size} selected",
      style = MaterialTheme.typography.bodySmall,
      color = if (error != null) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant,
    )
  }
}

/** The console's `ConsentGroupChangeProgress`: a running change, driven with `continue` while it is on screen. */
@Composable
fun ConsentGroupChangeProgress(
  context: NativePluginContext,
  orgId: String,
  change: ConsentGroupChange,
  canDrive: Boolean,
  onFinished: (canceled: Boolean) -> Unit,
) {
  val coroutines = rememberCoroutineScope()
  val jobLive by remember(orgId, change.changeId, canDrive) {
    if (canDrive) context.firestore.observeDoc("orgs/$orgId/consentGroupChanges/${change.changeId}") else kotlinx.coroutines.flow.flowOf(Live.Ready(null))
  }.collectAsState(Live.Loading)
  val job = ConsentGroupJobView.of((jobLive as? Live.Ready)?.value?.data)
  var answerPhase by remember { mutableStateOf<String?>(null) }
  var answerStalled by remember { mutableStateOf(false) }
  var answerError by remember { mutableStateOf<String?>(null) }
  var busy by remember { mutableStateOf(false) }
  var stopping by remember { mutableStateOf(false) }
  var halted by remember { mutableStateOf<String?>(null) }
  var lastCallMs by remember { mutableLongStateOf(0L) }
  var finished by remember { mutableStateOf(false) }
  var confirmStop by remember { mutableStateOf(false) }
  var stopNotice by remember { mutableStateOf<Pair<String, StatusTone>?>(null) }
  var tick by remember { mutableIntStateOf(0) }
  val phases = setOf("carry", "rehome", "sweep")
  val phase = change.phase.takeIf { it in phases } ?: answerPhase?.takeIf { it in phases } ?: job.phase?.takeIf { it in phases } ?: "carry"
  val stalled = job.stalled || answerStalled

  fun finish(canceled: Boolean) {
    if (finished) return
    finished = true
    onFinished(canceled)
  }

  suspend fun drive() {
    if (finished) return
    lastCallMs = nowMillis()
    busy = true
    val result = postConsentGroups(
      context, JsonObject(mapOf("orgId" to JsonPrimitive(orgId), "action" to JsonPrimitive("continue"), "changeId" to JsonPrimitive(change.changeId))),
    )
    busy = false
    val failure = result.failureOrNull()
    if (failure != null) {
      halted = failure.message
      return
    }
    val answer = result.getOrNull()
    answerPhase = answer.at("phase").text
    answerStalled = answer.at("progress").at("stalled").flag == true
    answerError = answer.at("progress").at("lastError").text
    if (answer.at("done").flag == true) return finish(canceled = false)
    tick += 1
  }

  LaunchedEffect(job.finished) { if (job.finished) finish(canceled = job.phase == "canceled") }
  LaunchedEffect(canDrive, busy, stopping, stalled, halted, jobLive is Live.Loading, job.leaseUntilMs, phase, tick) {
    if (!canDrive || finished || busy || stopping || stalled || halted != null || jobLive is Live.Loading) return@LaunchedEffect
    val now = nowMillis()
    val at = nextConsentGroupContinue(now, lastCallMs, job.leaseUntilMs, phase, change.declaredAtMs)
    delay(maxOf(0L, at - now))
    // Its own job: `drive` changes the keys this effect restarts on, which must not cancel the call in flight.
    coroutines.launch { drive() }
  }

  val (title, body) = CONSENT_GROUP_PHASE_TEXT[phase] ?: CONSENT_GROUP_PHASE_TEXT.getValue("carry")
  val lastError = job.lastError ?: answerError
  SectionCard(title, Modifier.fillMaxWidth().testTag("consent-group-change-progress")) {
    stopNotice?.let { NoticeBanner(it.first, it.second) }
    Text(body, style = MaterialTheme.typography.bodyMedium)
    if (stalled) {
      Text(
        "This change stopped after repeated errors${lastError?.let { ": $it" } ?: "."} It keeps trying on its own every 15 minutes, or you can retry now.",
        style = MaterialTheme.typography.bodyMedium,
      )
    }
    halted?.let { Text(it, style = MaterialTheme.typography.bodyMedium) }
    if (!canDrive) {
      Text(
        "It finishes on its own. Only members who can change consent groups can stop it.",
        style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant,
      )
    }
    if (!stalled && halted == null) LinearProgressIndicator(Modifier.fillMaxWidth())
    if (canDrive && (stalled || halted != null || phase == "carry")) {
      FlowRow(horizontalArrangement = Arrangement.spacedBy(space(1f))) {
        if (stalled || halted != null) {
          Button(onClick = { halted = null; lastCallMs = 0; coroutines.launch { drive() } }, enabled = !busy) { Text("Retry now") }
        }
        if (phase == "carry") {
          TextButton(onClick = { confirmStop = true }, enabled = !stopping, modifier = Modifier.testTag("consent-group-stop")) { Text("Stop before it takes effect") }
        }
      }
    }
  }
  if (confirmStop) {
    ActionDialog(
      "Stop this change?", "Stop the change",
      onConfirm = {
        confirmStop = false
        stopping = true
        coroutines.launch {
          val result = postConsentGroups(
            context, JsonObject(mapOf("orgId" to JsonPrimitive(orgId), "action" to JsonPrimitive("cancel"), "changeId" to JsonPrimitive(change.changeId))),
          )
          stopping = false
          val failure = result.failureOrNull()
          if (failure == null) {
            stopNotice = "Stopped. Your consent groups are unchanged." to StatusTone.SUCCESS
            finish(canceled = true)
          } else {
            stopNotice = failure.message to (if (failure is ConsentGroupsFailure.TookEffect) StatusTone.INFO else StatusTone.ERROR)
          }
        }
      },
      onDismiss = { confirmStop = false },
      body = "Nothing has taken effect yet, so your consent groups stay exactly as they are. Opt-outs already copied stay in place — a copied opt-out never lets anyone be emailed who couldn’t be before.",
      destructive = true,
      dismissLabel = "Keep going",
    )
  }
}
