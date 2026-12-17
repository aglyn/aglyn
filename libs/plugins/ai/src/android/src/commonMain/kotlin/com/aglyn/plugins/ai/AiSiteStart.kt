package com.aglyn.plugins.ai

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import com.aglyn.contracts.Contracts
import com.aglyn.contracts.weeklyHoursFromText
import com.aglyn.contracts.weeklyHoursToText
import com.aglyn.core.ApiMethod
import com.aglyn.core.ConsoleApiError
import com.aglyn.core.SiteStyles
import com.aglyn.core.mediaPreviewUrl
import com.aglyn.pluginhost.HostFirstRunZone
import com.aglyn.pluginhost.LocalHostFirstRunZone
import com.aglyn.pluginhost.NativePluginContext
import com.aglyn.pluginhost.rememberMemberPermissions
import com.aglyn.ui.AglynIcons
import com.aglyn.ui.NoticeBanner
import com.aglyn.ui.OptionCardGrid
import com.aglyn.ui.OptionCardItem
import com.aglyn.ui.OutlinedButton
import com.aglyn.ui.SectionCard
import com.aglyn.ui.SelectField
import com.aglyn.ui.SelectOption
import com.aglyn.ui.StatusChip
import com.aglyn.ui.StatusTone
import com.aglyn.ui.TextButton
import com.aglyn.ui.WeeklyHoursPicker
import com.aglyn.ui.space
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.put

private fun JsonElement?.obj(): JsonObject? = this as? JsonObject
private fun JsonElement?.str(): String? = (this as? JsonPrimitive)?.takeIf { it.isString }?.contentOrNull

/**
 * The guided start (the console's `ai-site-start` widget, AiSiteStartCard), in the `hostFirstRun` zone a client build
 * draws (AGL-4305). Drawn closed, it only answers whether it may be offered, from the console shell's gates on it: the
 * workspace's `aiGenerative` plan feature and the reader's `ai.generate`. Drawn open, it asks the jobs route whether the
 * workspace is admitted, then opens on its review, filled in from the client's details; "Plan my site" starts the
 * `site` job and follows it.
 */
@Composable
fun AiSiteStartWidget(context: NativePluginContext) {
  val zone = LocalHostFirstRunZone.current ?: return
  if (zone.open) {
    AiSiteStartContent(context, zone)
    return
  }
  val permitted = rememberMemberPermissions(context).workspace["ai.generate"] == true
  LaunchedEffect(zone.orgId, permitted) {
    if (!permitted) {
      zone.available(false)
      return@LaunchedEffect
    }
    // An unread plan is left to the jobs route's own verdict, which the opened start asks first.
    val entitled = try {
      val body = context.api.request("/api/orgs/entitlements", query = mapOf("orgId" to zone.orgId, "hostId" to zone.hostId)).obj()
      (body?.get("features").obj()?.get("aiGenerative") as? JsonPrimitive)?.booleanOrNull
    } catch (error: CancellationException) {
      throw error
    } catch (_: Exception) {
      null
    }
    zone.available(entitled ?: true)
  }
}

private enum class StartVerdict { ASKING, READY, HIDDEN }

private val moreSummary = mapOf(
  AiSiteStartStep.KIND to "Optional: a tagline and the year you started",
  AiSiteStartStep.AUDIENCE to "Optional: areas you serve, price range and languages",
  AiSiteStartStep.STYLE to "Optional: your brand color",
  AiSiteStartStep.DETAILS to "Optional: address, opening hours and social profiles",
)

/** The opened guided start: its verdict, its questions on the review, the job it starts and how to leave it. */
@Composable
private fun AiSiteStartContent(context: NativePluginContext, zone: HostFirstRunZone) {
  val scope = rememberCoroutineScope()
  val intake = zone.clientBuild?.intake
  var verdict by remember { mutableStateOf(StartVerdict.ASKING) }
  var freeTaste by remember { mutableStateOf(false) }
  var freeCredits by remember { mutableStateOf<AiFreeCreditsLeft?>(null) }
  var answers by remember { mutableStateOf(intake?.let(::aiSiteStartAnswersFromClientBuild) ?: AiSiteStartAnswers()) }
  var step by remember { mutableStateOf(AiSiteStartStep.REVIEW) }
  var returnTo by remember { mutableStateOf<AiSiteStartStep?>(null) }
  var checked by remember { mutableStateOf(setOf<AiSiteStartStep>()) }
  var busy by remember { mutableStateOf(false) }
  var notice by remember { mutableStateOf<String?>(null) }
  var startedJobId by remember { mutableStateOf<String?>(null) }
  var followView by remember { mutableStateOf<AiFollowView?>(null) }
  var followNotice by remember { mutableStateOf<String?>(null) }
  var following by remember { mutableStateOf<Job?>(null) }
  var deciding by remember { mutableStateOf(false) }
  var confirmingLeave by remember { mutableStateOf(false) }

  DisposableEffect(Unit) { onDispose { following?.cancel() } }

  // Whether the jobs route admits the workspace (the console's verdict), with its Free taste and what is left of it.
  LaunchedEffect(zone.orgId) {
    var payload: JsonObject? = null
    val shown = try {
      payload = context.api.request("/api/ai/jobs", query = mapOf("orgId" to zone.orgId, "limit" to "1", "siteImport" to "1")).obj()
      true
    } catch (error: CancellationException) {
      throw error
    } catch (error: ConsoleApiError) {
      error.status != 404 && error.status != 403
    } catch (_: Exception) {
      false
    }
    if ((payload?.get("freeTaste") as? JsonPrimitive)?.booleanOrNull == true) {
      freeTaste = true
      val credits = payload?.get("freeCredits").obj()
      val left = (credits?.get("left") as? JsonPrimitive)?.doubleOrNull
      if (left != null && left.isFinite()) {
        freeCredits = AiFreeCreditsLeft(left, (credits["total"] as? JsonPrimitive)?.doubleOrNull ?: 0.0, credits["resetsOn"].str().orEmpty())
      }
      // A client build's start counts as reopened: it keeps the pages it asked for, within the band.
      answers = answers.copy(pages = minOf(answers.pages, aiSitePagesBand(true).last), welcomeEmail = false)
    }
    verdict = if (shown) StartVerdict.READY else StartVerdict.HIDDEN
    zone.clientBuild?.ready?.invoke(shown)
  }

  when (verdict) {
    StartVerdict.ASKING -> {
      Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) { CircularProgressIndicator() }
      return
    }
    StartVerdict.HIDDEN -> return
    StartVerdict.READY -> Unit
  }

  val started = startedJobId != null
  val reviewing = step == AiSiteStartStep.REVIEW && !started
  val noneLeft = freeTaste && (freeCredits?.let { it.left <= 0 } ?: false)
  val refusal = aiSiteStartRefusal(answers, freeTaste) ?: if (answers.style == null) Contracts.aiSiteStartStyleRequired else null
  val siteKind = aiSiteStartKind(answers).id
  val band = aiSitePagesBand(freeTaste)
  val errors: Map<String, AiSiteStartProblem> =
    if (step in checked) aiSiteStartStepErrors(step, answers, freeTaste).toMap() else emptyMap()
  val brand = Contracts.platformBrandName

  fun exitStyle(): String? = if (answers.style != null) aiSiteStartKind(answers).id else null

  // Skip: before a job is started it is the starter; after, it only closes, because the job builds the site.
  fun exit() {
    if (started) zone.leave() else zone.startBlank(exitStyle())
  }

  // The close control: a dismissal, which asks first when something typed or picked would be lost.
  fun dismiss() {
    val drafted = !started && (jsTrim(answers.siteType).isNotEmpty() || jsTrim(answers.audience).isNotEmpty() ||
      answers.style != null || aiSiteStartExtrasGiven(answers).isNotEmpty())
    if (drafted) confirmingLeave = true else exit()
  }

  fun next() {
    if (step == AiSiteStartStep.CHOOSE || step == AiSiteStartStep.REVIEW) return
    if (aiSiteStartStepErrors(step, answers, freeTaste).isNotEmpty()) {
      checked = checked + step
      return
    }
    val target = returnTo ?: step.next
    returnTo = null
    // A review reached with an answer that cannot go forward opens on that answer instead.
    if (target == AiSiteStartStep.REVIEW) {
      val invalid = aiSiteStartFirstInvalidStep(answers, freeTaste)
      if (invalid != null && invalid != AiSiteStartStep.REVIEW) {
        checked = checked + invalid
        step = invalid
        return
      }
    }
    if (target != null) step = target
  }

  fun back() {
    val target = step.previous ?: return
    if (target == AiSiteStartStep.CHOOSE) return
    returnTo = null
    step = target
  }

  fun edit(target: AiSiteStartStep) {
    returnTo = AiSiteStartStep.REVIEW
    step = target
  }

  // Reads the job now, then again on a short beat while it moves.
  fun follow(id: String) {
    following?.cancel()
    following = scope.launch {
      while (true) {
        val next = try {
          aiFollowViewOf(context.api.request("/api/ai/create/$id", ApiMethod.GET, query = mapOf("orgId" to zone.orgId)))
        } catch (error: CancellationException) {
          throw error
        } catch (error: Exception) {
          if (followView == null) followNotice = (error as? ConsoleApiError)?.message ?: "The job could not be read. Try again."
          null
        }
        if (next != null) {
          followView = next
          if (!next.moving) break
        }
        delay(AI_CREATE_POLL_MILLIS)
      }
    }
  }

  // "Plan my site": the `site` job, confirmed by the start itself, with the client's details riding along.
  fun plan() {
    if (busy || refusal != null || noneLeft) return
    busy = true
    notice = null
    val body = aiSiteStartJobBody(zone.orgId, zone.hostId, answers, intake)
    scope.launch {
      try {
        val id = context.api.request("/api/ai/jobs", ApiMethod.POST, body).obj()?.get("job").obj()?.get("id").str()
        if (id == null) {
          notice = "The site could not be started. Try again."
        } else {
          zone.clientBuild?.onStarted?.invoke(id)
          startedJobId = id
          follow(id)
        }
      } catch (error: CancellationException) {
        throw error
      } catch (error: ConsoleApiError) {
        notice = error.body.obj()?.get("error").str() ?: "The site could not be started. Try again."
      } catch (_: Exception) {
        notice = "The site could not be started. Try again."
      } finally {
        busy = false
      }
    }
  }

  // Confirm the plan, or cancel: the same requests the console's follow card sends.
  fun decide(id: String, cancel: Boolean) {
    deciding = true
    followNotice = null
    scope.launch {
      try {
        val body = buildJsonObject {
          put("orgId", zone.orgId)
          if (!cancel) put("hostId", followView?.hostId ?: zone.hostId)
        }
        context.api.request("/api/ai/jobs/$id/${if (cancel) "cancel" else "resume"}", ApiMethod.POST, body)
      } catch (error: CancellationException) {
        throw error
      } catch (error: Exception) {
        followNotice = (error as? ConsoleApiError)?.message
          ?: if (cancel) "The job could not be canceled — try again." else "The job could not be resumed — try again."
      } finally {
        deciding = false
      }
      follow(id)
    }
  }

  val heading: Pair<String, String> = when (step) {
    AiSiteStartStep.KIND -> "What are you building?" to "Say it in a few words, or pick the closest. $brand AI plans and writes your pages from it."
    AiSiteStartStep.AUDIENCE -> "Who is it for?" to "The pages and the contact form are written for them."
    AiSiteStartStep.STYLE -> "Choose a style" to
      "Each picture is an example home page in that style. Yours is written for your business, with its own colors and fonts within the style you pick."
    AiSiteStartStep.DETAILS -> "A few details" to
      "How customers reach you, where messages go, how many pages, and what else to draft. All can be changed later."
    else -> "Review your site" to
      if (started) "$brand AI is on it." else "$brand AI plans and writes your pages from these answers, then publishes your site."
  }

  fun setExtra(key: String, value: String) {
    answers = answers.withExtra(key, value)
  }

  @Composable
  fun Field(
    label: String, value: String, onChange: (String) -> Unit, placeholder: String, helper: String?, error: String?, id: String,
    multiline: Boolean = false, keyboard: KeyboardType = KeyboardType.Text,
  ) {
    OutlinedTextField(
      value = value,
      onValueChange = onChange,
      label = { Text(label) },
      placeholder = { Text(placeholder) },
      isError = error != null,
      supportingText = (error ?: helper)?.let { { Text(it) } },
      singleLine = !multiline,
      minLines = if (multiline) 3 else 1,
      keyboardOptions = KeyboardOptions(keyboardType = keyboard),
      modifier = Modifier.fillMaxWidth().testTag("ai-site-start-$id"),
    )
  }

  @Composable
  fun ExtraField(key: String) {
    val error = errors[key]?.message
    val value = answers.extra(key)
    when (key) {
      "tagline" -> Field("Tagline", value, { setExtra(key, it) }, "Calm, gentle grooming your dog will love", "A short line about the business, in your words.", error, key)
      "founded" -> Field("Year founded", value, { setExtra(key, it) }, "2015", null, error, key, keyboard = KeyboardType.Number)
      "serviceArea" -> Field("Areas you serve", value, { setExtra(key, it) }, "Austin\nRound Rock", "Cities, towns or neighborhoods, one a line.", error, key, multiline = true)
      "priceRange" -> {
        val own = value.isNotEmpty() && aiSiteStartPriceRanges.none { it.first == value }
        SelectField(
          label = "Price range",
          options = aiSiteStartPriceRanges.map { SelectOption(it.first, it.second) } + if (own) listOf(SelectOption(value, value)) else emptyList(),
          selected = value.ifEmpty { null },
          onSelect = { setExtra(key, it.orEmpty()) },
          noneLabel = "Not said",
          supporting = error ?: "How your prices compare, as search results show it.",
          modifier = Modifier.fillMaxWidth().testTag("ai-site-start-priceRange"),
        )
      }
      "languages" -> Field("Languages you serve customers in", value, { setExtra(key, it) }, "English, Spanish", null, error, key)
      "brand" -> Column(verticalArrangement = Arrangement.spacedBy(space(1f))) {
        Text("Brand color", style = MaterialTheme.typography.titleSmall)
        FlowRow(horizontalArrangement = Arrangement.spacedBy(space(1f)), verticalArrangement = Arrangement.spacedBy(space(1f))) {
          (listOf("Let the style choose" to "") + aiSiteStartBrandColors).forEach { (label, hex) ->
            val picked = value == hex
            Box(
              Modifier.size(36.dp)
                .background(if (hex.isEmpty()) MaterialTheme.colorScheme.surface else hexColor(hex), CircleShape)
                .border(BorderStroke(2.dp, if (picked) MaterialTheme.colorScheme.onSurface else MaterialTheme.colorScheme.outlineVariant), CircleShape)
                .clickable { setExtra(key, hex) }
                .semantics { contentDescription = label },
              contentAlignment = Alignment.Center,
            ) {
              if (picked) Icon(AglynIcons.named("check"), null, tint = if (hex.isEmpty()) MaterialTheme.colorScheme.onSurfaceVariant else Color.White)
            }
          }
        }
        Text(
          "Picked, it is your site’s main color, kept readable everywhere it is used.",
          style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
      }
      "street" -> Field("Street address", value, { setExtra(key, it) }, "214 Main Street", null, error, key)
      "city" -> Field("City or town", value, { setExtra(key, it) }, "Austin", null, error, key)
      "region" -> Field("State or region", value, { setExtra(key, it) }, "TX", null, error, key)
      "postalCode" -> Field("ZIP or postal code", value, { setExtra(key, it) }, "78701", null, error, key)
      "country" -> Field("Country", value, { setExtra(key, it) }, "United States", null, error, key)
      "hours" -> WeeklyHoursPicker(
        value = weeklyHoursFromText(value).hours,
        onChange = { setExtra(key, weeklyHoursToText(it)) },
        label = "Opening hours",
        supporting = error ?: "Leave every day closed if you work by appointment.",
      )
      "social" -> Field(
        "Social profiles", value, { setExtra(key, it) }, "instagram.com/yourbusiness",
        "One link a line. Your site links them, and its search listing names them as yours.", error, key, multiline = true, keyboard = KeyboardType.Uri,
      )
    }
  }

  Column(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.surface)) {
    // The header: close, the title, and Skip (Close once the job is started).
    Row(Modifier.fillMaxWidth().padding(horizontal = space(1f)), verticalAlignment = Alignment.CenterVertically) {
      IconButton(onClick = { dismiss() }, modifier = Modifier.testTag("ai-site-start-close")) {
        Icon(AglynIcons.named("close"), contentDescription = "Close the guided start")
      }
      Text("Start your site", style = MaterialTheme.typography.titleMedium, modifier = Modifier.weight(1f))
      TextButton(onClick = { exit() }, modifier = Modifier.testTag("ai-site-start-skip").semantics {
        contentDescription = if (started) "Close" else "Skip and start blank"
      }) { Text(if (started) "Close" else "Skip") }
    }
    HorizontalDivider()
    Column(
      Modifier.weight(1f).fillMaxWidth().verticalScroll(rememberScrollState()).padding(space(2f)),
      verticalArrangement = Arrangement.spacedBy(space(2f)),
    ) {
      Text(
        "Step ${step.ordinal + 1} of ${AiSiteStartStep.entries.size}: ${step.label}",
        style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
        modifier = Modifier.testTag("ai-site-start-progress"),
      )
      Text(heading.first, style = MaterialTheme.typography.headlineSmall)
      Text(heading.second, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
      notice?.let { NoticeBanner(it, StatusTone.INFO) }
      if (!started && noneLeft) freeCredits?.let { NoticeBanner(aiFreeCreditsNoneLeftText(it.resetsOn), StatusTone.WARNING) }

      val jobId = startedJobId
      if (jobId != null) {
        Text(
          "Your site is being planned. It is then built and published for you, with nothing to approve. You can edit or unpublish it afterwards.",
          style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        val view = followView
        if (view != null) {
          SectionCard(null, Modifier.fillMaxWidth().testTag("ai-site-start-phase")) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(space(1f))) {
              if (view.moving) CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp)
              StatusChip(view.phaseLabel, view.tone)
              view.steps?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant) }
            }
            NoticeBanner(view.problem ?: view.line, view.tone)
            view.spent?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant) }
            view.open?.let { open ->
              Button(onClick = { zone.leave(); context.openLink(open.detail) }, modifier = Modifier.fillMaxWidth()) { Text(open.label) }
            }
          }
          view.planHeading?.let { planHeading ->
            SectionCard(planHeading, Modifier.fillMaxWidth()) {
              view.planLines.forEach { Text(it, style = MaterialTheme.typography.bodyMedium) }
              view.estimate?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant) }
            }
          }
          view.building?.let { NoticeBanner(it, StatusTone.INFO) }
          view.confirmLabel?.let { label ->
            Button(onClick = { decide(jobId, false) }, enabled = !deciding && view.confirmEnabled, modifier = Modifier.fillMaxWidth()) { Text(label) }
          }
          if (!view.settled) {
            TextButton(onClick = { decide(jobId, true) }, enabled = !deciding) { Text("Cancel job", color = MaterialTheme.colorScheme.error) }
          }
        } else if (followNotice == null) {
          CircularProgressIndicator(Modifier.size(24.dp))
        }
        followNotice?.let { NoticeBanner(it, StatusTone.WARNING) }
        OutlinedButton(
          onClick = { zone.leave(); context.navigate("ai.job", mapOf("jobId" to jobId)) },
          modifier = Modifier.testTag("ai-site-start-jobs"),
        ) { Text("Open AI jobs") }
      } else {
        when (step) {
          AiSiteStartStep.KIND -> {
            Field(
              "What kind of site are you creating?", answers.siteType, { answers = answers.copy(siteType = it) },
              "a neighborhood dog groomer that takes bookings", "A few words is enough, or pick one below.", errors["siteType"]?.message, "siteType",
            )
            Text("Or pick the closest", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
            FlowRow(horizontalArrangement = Arrangement.spacedBy(space(1f))) {
              Contracts.aiSiteStartTypes.forEach { type ->
                FilterChip(selected = answers.siteType == type, onClick = { answers = answers.copy(siteType = type) }, label = { Text(aiSiteStartTypeTitle(type)) })
              }
            }
          }
          AiSiteStartStep.AUDIENCE -> Field(
            "Who is it for?", answers.audience, { answers = answers.copy(audience = it) },
            "local dog owners who want a regular groom booked online", "Optional. It narrows who the pages are written for.", errors["audience"]?.message, "audience",
          )
          AiSiteStartStep.STYLE -> {
            Text("Style of site", style = MaterialTheme.typography.titleSmall)
            val suggested = aiSiteKindFor(answers.siteType, answers.audience)
            // The console's style grid (`aiSiteStyleCards`): "Pick for me" first, then every style with its example home page.
            val origin = context.api.origin
            val cards = remember(suggested.label, origin) {
              listOf(OptionCardItem(Contracts.siteStyleAuto, "Pick for me", "From your answer: ${suggested.label}", null)) +
                Contracts.aiSiteKinds.map { kind ->
                  val style = SiteStyles.all.firstOrNull { it.id == kind.id }
                  OptionCardItem(
                    kind.id, kind.label, kind.blurb, mediaPreviewUrl(style?.preview, origin, null, 480),
                    style?.alt ?: "An example home page in the ${kind.label} style",
                  )
                }
            }
            OptionCardGrid("Style of site", cards, answers.style, { id ->
              val (style, kind) = aiSiteStartStyleAnswer(id)
              answers = answers.copy(style = style, kind = kind)
            }, Modifier.testTag("ai-site-start-style-cards"))
            errors["style"]?.let { Text(it.message, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.error) }
          }
          AiSiteStartStep.DETAILS -> {
            Field(
              "Business phone", answers.extra("phone"), { setExtra("phone", it) }, "(512) 555-0142",
              "Optional. Shown on your site so customers can call.", errors["phone"]?.message, "phone", keyboard = KeyboardType.Phone,
            )
            Field(
              "Business email", answers.extra("email"), { setExtra("email", it) }, "hello@yourbusiness.com",
              "Optional. Shown on your site so customers can write.", errors["email"]?.message, "email", keyboard = KeyboardType.Email,
            )
            SelectField(
              label = "Where do form submissions go?",
              options = Contracts.aiSiteSubmissionChoices.map { SelectOption(it.id.raw, "${it.label} — ${it.blurb}") },
              selected = answers.submissions,
              onSelect = { it?.let { value -> answers = answers.copy(submissions = value) } },
              supporting = errors["submissions"]?.message ?: "You can change this on the form itself afterwards.",
              modifier = Modifier.fillMaxWidth().testTag("ai-site-start-submissions"),
            )
            SelectField(
              label = "Pages",
              options = band.map { SelectOption(it.toString(), it.toString()) },
              selected = answers.pages.toString(),
              onSelect = { it?.toIntOrNull()?.let { pages -> answers = answers.copy(pages = pages) } },
              supporting = errors["pages"]?.message ?: if (freeTaste) Contracts.aiSiteFreePagesNote else null,
              modifier = Modifier.fillMaxWidth().testTag("ai-site-start-pages"),
            )
            if (!freeTaste) {
              SelectField(
                label = "Welcome email",
                options = listOf(SelectOption("yes", "Draft one"), SelectOption("no", "No")),
                selected = if (answers.welcomeEmail) "yes" else "no",
                onSelect = { answers = answers.copy(welcomeEmail = it == "yes") },
                modifier = Modifier.fillMaxWidth().testTag("ai-site-start-welcome-email"),
              )
            }
          }
          else -> {
            SectionCard(null, Modifier.fillMaxWidth().testTag("ai-site-start-review")) {
              aiSiteStartReviewRows(answers, freeTaste).forEach { row ->
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                  Column(Modifier.weight(1f)) {
                    Text(row.label, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    Text(row.value, style = MaterialTheme.typography.bodyMedium)
                  }
                  TextButton(onClick = { edit(row.step) }, modifier = Modifier.semantics { contentDescription = "Edit ${row.label.lowercase()}" }) { Text("Edit") }
                }
              }
            }
            intake?.let { NoticeBanner(aiSiteStartClientNote(it), StatusTone.INFO) }
          }
        }
        if (step != AiSiteStartStep.REVIEW && step != AiSiteStartStep.CHOOSE) {
          var expanded by remember(step) { mutableStateOf(false) }
          Surface(
            shape = MaterialTheme.shapes.medium, border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant),
            modifier = Modifier.fillMaxWidth().testTag("ai-site-start-more-details"),
          ) {
            Column(Modifier.padding(space(2f)), verticalArrangement = Arrangement.spacedBy(space(2f))) {
              Row(Modifier.fillMaxWidth().clickable { expanded = !expanded }, verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                  Text("More details", style = MaterialTheme.typography.titleSmall)
                  Text(moreSummary[step].orEmpty(), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
                Icon(AglynIcons.named(if (expanded) "expand_less" else "expand_more"), contentDescription = null)
              }
              if (expanded) step.moreFields.forEach { ExtraField(it) }
            }
          }
        }
      }
    }
    if (!started) {
      HorizontalDivider()
      Column(Modifier.fillMaxWidth().padding(space(2f)), verticalArrangement = Arrangement.spacedBy(space(1f))) {
        if (reviewing) {
          val estimate = if (freeTaste) {
            val range = aiFreeSiteCreditRange(answers.pages, siteKind)
            freeCredits?.let {
              "${aiCreditRangeText(range)}. You have ${enUS(it.left.toInt())} of your ${enUS(it.total.toInt())} free AI credits left this month, until ${aiFreeCreditsResetLabel(it.resetsOn)}"
            } ?: "${aiCreditRangeText(range)}, of the ${Contracts.freeAiTasteCreditsPerMonth} AI credits you get free each month"
          } else {
            "${aiCreditRangeText(aiSiteCreditRange(answers.pages, answers.welcomeEmail, siteKind))}, estimated"
          }
          Text("$estimate.", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
          refusal?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant) }
        }
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
          // The questions open on the review; the starter-or-AI choice before them is the build step's own.
          if (step != AiSiteStartStep.KIND) {
            TextButton(onClick = { back() }, modifier = Modifier.testTag("ai-site-start-back")) { Text("Back") }
          }
          Spacer(Modifier.weight(1f))
          if (reviewing) {
            Button(onClick = { plan() }, enabled = !busy && refusal == null && !noneLeft, modifier = Modifier.testTag("ai-site-start-plan")) {
              Text(if (busy) "Starting…" else "Plan my site")
            }
          } else {
            Button(onClick = { next() }, modifier = Modifier.testTag("ai-site-start-next")) {
              Text(if (returnTo == AiSiteStartStep.REVIEW) "Back to review" else "Next")
            }
          }
        }
      }
    }
  }

  if (confirmingLeave) {
    AlertDialog(
      onDismissRequest = { confirmingLeave = false },
      title = { Text("Leave without your answers?") },
      text = { Text("What you typed is not saved. Leaving starts your site from the starter site instead.") },
      confirmButton = {
        TextButton(onClick = { confirmingLeave = false; exit() }) { Text("Leave and start blank") }
      },
      dismissButton = { TextButton(onClick = { confirmingLeave = false }) { Text("Keep editing") } },
    )
  }
}

/** A `#rrggbb` color. */
private fun hexColor(hex: String): Color = Color(0xFF000000 or hex.removePrefix("#").toLong(16))
