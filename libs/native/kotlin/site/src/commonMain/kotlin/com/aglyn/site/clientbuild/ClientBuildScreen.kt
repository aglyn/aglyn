// Copyright 2026 Aglyn LLC
// SPDX-License-Identifier: Apache-2.0

package com.aglyn.site.clientbuild

import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import com.aglyn.contracts.Contracts
import com.aglyn.core.BundleWords
import com.aglyn.core.ConsoleApiClient
import com.aglyn.core.ConsoleApiError
import com.aglyn.core.DEFAULT_TENANT_APEX
import com.aglyn.core.HostStatus
import com.aglyn.core.Live
import com.aglyn.core.siteAddress
import com.aglyn.pluginhost.HostFirstRunClientBuild
import com.aglyn.pluginhost.HostFirstRunIntake
import com.aglyn.pluginhost.HostFirstRunZone
import com.aglyn.pluginhost.LocalHostFirstRunZone
import com.aglyn.pluginhost.NativePluginContext
import com.aglyn.pluginhost.SlotWidgets
import com.aglyn.site.media.FreshPhotoLink
import com.aglyn.site.media.PhotoLinkCode
import com.aglyn.site.media.PhotoLinksApi
import com.aglyn.site.sites.CreateSiteResult
import com.aglyn.site.sites.SUBDOMAIN_PATTERN
import com.aglyn.site.sites.suggestSubdomain
import com.aglyn.ui.AglynIcons
import com.aglyn.ui.AglynListItem
import com.aglyn.ui.ChipOption
import com.aglyn.ui.QrCodeImage
import com.aglyn.ui.ChoiceChipRow
import com.aglyn.ui.FormSheet
import com.aglyn.ui.NoticeBanner
import com.aglyn.ui.OutlinedButton
import com.aglyn.ui.SectionCard
import com.aglyn.ui.StatusChip
import com.aglyn.ui.StatusTone
import com.aglyn.ui.SwitchRow
import com.aglyn.ui.TextButton
import com.aglyn.ui.problemMessage
import com.aglyn.ui.sheetDialogProperties
import com.aglyn.ui.space
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

// The console's `ClientBuildScreen` (AGL-3958) in Compose: the steps in one column, the answered ones summed up in a
// line, the one being answered open. ClientBuild.kt holds the words, rules and routes; the Apple kit's
// ClientBuildScreens.swift draws the same.

/** Build for a client, staff only: the screen says so to anyone else, and the route refuses them. */
@Composable
fun ClientBuildScreen(context: NativePluginContext) {
  val staff by produceState<Boolean?>(null, context) { value = context.isStaff() }
  val orgId = context.orgId
  when {
    staff == null || (staff == true && orgId == null) -> Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
      CircularProgressIndicator(Modifier.testTag("client-build-loading"))
    }
    staff == false || orgId == null -> Box(Modifier.fillMaxSize().padding(space(2f))) {
      NoticeBanner("Building a site for a client is for the platform team.", StatusTone.INFO, Modifier.testTag("client-build-staff-only"))
    }
    else -> ClientBuildFlow(context, ClientBuildApi(context.api, orgId), orgId)
  }
}

/** The screen's state: the stored build, the step open, the details as typed, and the photo links made here. */
private class ClientBuildState {
  var loaded by mutableStateOf(false)
  var loadError by mutableStateOf<String?>(null)
  var capabilities by mutableStateOf(ClientBuildCapabilities())
  var record by mutableStateOf<ClientBuildRecord?>(null)
  var step by mutableStateOf(ClientBuildStep.DETAILS)
  var intake by mutableStateOf(ClientBuildIntake())
  var showErrors by mutableStateOf(false)
  var busy by mutableStateOf(false)
  var notice by mutableStateOf<String?>(null)
  /** The photo link made on this screen, by site: its address is answered once and never stored. */
  val freshLinks = mutableStateMapOf<String, FreshPhotoLink>()

  suspend fun load(api: ClientBuildApi) {
    try {
      val (stored, caps) = api.load()
      record = stored
      stored?.let { intake = it.intake }
      step = clientBuildResumeStep(stored)
      capabilities = caps
    } catch (error: kotlinx.coroutines.CancellationException) {
      throw error
    } catch (error: Exception) {
      loadError = (error as? ConsoleApiError)?.message ?: "The build could not be loaded."
    }
    loaded = true
  }

  /** Saves the patch; the saved record, or null with the route's words said. */
  suspend fun save(api: ClientBuildApi, vararg patch: Pair<String, Any?>): ClientBuildRecord? {
    busy = true
    return try {
      api.save(*patch).also { record = it }
    } catch (error: kotlinx.coroutines.CancellationException) {
      throw error
    } catch (error: Exception) {
      notice = (error as? ConsoleApiError)?.message ?: "The build could not be saved"
      null
    } finally {
      busy = false
    }
  }
}

@Composable
private fun ClientBuildFlow(context: NativePluginContext, api: ClientBuildApi, orgId: String) {
  val state = remember(orgId) { ClientBuildState() }
  LaunchedEffect(state) { state.load(api) }
  val org by remember(orgId) { context.firestore.observeDoc("orgs/$orgId") }.collectAsState(Live.Loading)
  val orgName = (org as? Live.Ready)?.value?.string("name")
  if (!state.loaded) {
    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) { CircularProgressIndicator(Modifier.testTag("client-build-loading")) }
    return
  }
  Column(
    Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(space(2f)).testTag("client-build"),
    verticalArrangement = Arrangement.spacedBy(space(2f)),
  ) {
    Column(verticalArrangement = Arrangement.spacedBy(space(0.5f))) {
      Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(space(1f))) {
        Text("Build for a client", style = MaterialTheme.typography.headlineSmall)
        StatusChip("Staff", StatusTone.INFO)
      }
      Text(
        orgName?.let { "$it: the details, a domain, their photos, the site, then the preview to their phone." }
          ?: "The details, a domain, their photos, the site, then the preview to their phone.",
        style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant,
      )
    }
    state.loadError?.let { NoticeBanner(it, StatusTone.WARNING) }
    state.notice?.let { message ->
      NoticeBanner(message, StatusTone.WARNING, action = { TextButton(onClick = { state.notice = null }) { Text("Dismiss") } })
    }
    val active = state.step.ordinal
    for (step in ClientBuildStep.entries) {
      val done = step.ordinal < active
      val open = step == state.step
      SectionCard(null, Modifier.testTag("client-build-step-${step.key}")) {
        Column(verticalArrangement = Arrangement.spacedBy(space(1.5f))) {
          Row(
            Modifier.fillMaxWidth().let { if (done && step != ClientBuildStep.BUILD) it.clickable { state.step = step } else it },
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(space(1f)),
          ) {
            if (done) {
              Icon(AglynIcons.named("check_circle"), contentDescription = null, tint = MaterialTheme.colorScheme.primary)
            } else {
              Text("${step.ordinal + 1}", style = MaterialTheme.typography.titleSmall, color = if (open) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant)
            }
            Column(Modifier.weight(1f)) {
              Text(step.label, style = MaterialTheme.typography.titleSmall)
              if (done) clientBuildStepSummary(step, state.record)?.let {
                Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
              }
            }
          }
          if (open) {
            when (step) {
              ClientBuildStep.DETAILS -> DetailsStep(state, api)
              ClientBuildStep.DOMAIN -> DomainStep(state, api)
              ClientBuildStep.PHOTOS -> PhotosStep(context, state, api)
              ClientBuildStep.BUILD -> state.record?.let { record ->
                record.hostId?.let { BuildStep(context, state, api, orgId, record, it) }
              }
              ClientBuildStep.SEND -> state.record?.let { record ->
                record.hostId?.let { SendStep(context, state, api, orgId, orgName, record, it) }
              }
            }
          }
        }
      }
    }
  }
}

@Composable
private fun BackAndContinue(onBack: (() -> Unit)?, backEnabled: Boolean = true, content: @Composable () -> Unit) {
  Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
    onBack?.let { TextButton(onClick = it, enabled = backEnabled) { Text("Back") } }
    Spacer(Modifier.weight(1f))
    content()
  }
}

/* ---------- business details ---------- */

@Composable
private fun DetailsStep(state: ClientBuildState, api: ClientBuildApi) {
  val scope = rememberCoroutineScope()
  val errors = clientBuildIntakeErrors(state.intake)
  for (field in ClientBuildField.entries) {
    val error = if (state.showErrors) errors[field] else null
    OutlinedTextField(
      value = state.intake[field],
      onValueChange = { state.intake = state.intake.with(field, it.take(field.limit)) },
      label = { Text(if (field.required) "${field.label} *" else field.label) },
      placeholder = field.placeholder?.let { { Text(it) } },
      isError = error != null,
      supportingText = (error ?: if (field.multiline) "${clientBuildCount(state.intake[field].length)} / ${clientBuildCount(field.limit)}" else null)?.let { { Text(it) } },
      singleLine = !field.multiline,
      minLines = if (field.multiline) 4 else 1,
      keyboardOptions = KeyboardOptions(
        keyboardType = when (field) {
          ClientBuildField.PHONE -> KeyboardType.Phone
          ClientBuildField.EMAIL -> KeyboardType.Email
          else -> KeyboardType.Text
        },
      ),
      modifier = Modifier.fillMaxWidth().testTag("client-build-${field.key}"),
    )
  }
  Text(
    "The preview goes to the phone by text and to the email. The site shows them as how to get in touch.",
    style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
  )
  BackAndContinue(null) {
    Button(
      onClick = {
        state.showErrors = true
        if (errors.isEmpty()) scope.launch { if (state.save(api, "intake" to state.intake.json()) != null) state.step = ClientBuildStep.DOMAIN }
      },
      enabled = !state.busy,
      modifier = Modifier.testTag("client-build-details-continue"),
    ) { Text(if (state.busy) "Saving…" else "Continue") }
  }
}

/* ---------- domain ---------- */

/** The Domain step (`ClientBuildDomainStep`): search, the free address, or one they have. Nothing is bought here. */
@Composable
private fun DomainStep(state: ClientBuildState, api: ClientBuildApi) {
  val scope = rememberCoroutineScope()
  val stored = state.record?.domain
  var mode by remember { mutableStateOf(stored?.choice ?: "free") }
  var query by remember { mutableStateOf((stored as? ClientBuildDomain.Register)?.name ?: clientBuildSlugQuery(state.intake.businessName)) }
  var search by remember { mutableStateOf<ClientBuildDomainSearch?>(null) }
  var searching by remember { mutableStateOf(false) }
  var picked by remember {
    mutableStateOf((stored as? ClientBuildDomain.Register)?.let { ClientBuildDomainResult(it.name, true, it.firstYearUsd, it.renewalUsd) })
  }
  var own by remember { mutableStateOf((stored as? ClientBuildDomain.Own)?.name.orEmpty()) }
  var ownTouched by remember { mutableStateOf(false) }
  // A provider that answered "not set up here" takes the search away.
  var searchGone by remember { mutableStateOf(false) }
  val canSearch = state.capabilities.domainSearch && !searchGone

  LaunchedEffect(mode, canSearch, query) {
    if (mode != "register" || !canSearch) return@LaunchedEffect
    val trimmed = query.trim().lowercase()
    if (trimmed.length < 2) {
      search = null
      return@LaunchedEffect
    }
    searching = true
    try {
      delay(CLIENT_BUILD_DOMAIN_SEARCH_DELAY_MS)
      when (val outcome = api.searchDomains(trimmed)) {
        ClientBuildDomainSearch.Unavailable -> {
          searchGone = true
          mode = "free"
        }
        else -> search = outcome
      }
    } finally {
      searching = false
    }
  }

  val answer: ClientBuildDomain? = when (mode) {
    "free" -> ClientBuildDomain.Free
    "own" -> normalizeClientBuildDomainName(own)?.let { ClientBuildDomain.Own(it) }
    else -> picked?.let { ClientBuildDomain.Register(it.name, it.firstYearUsd, it.renewalUsd) }
  }

  Column(Modifier.testTag("client-build-domain-mode")) {
    val options = buildList {
      add("free" to "Use the free address for now")
      if (canSearch) add("register" to "Find a domain to buy")
      add("own" to "They already have a domain")
    }
    for ((key, label) in options) {
      Row(Modifier.fillMaxWidth().clickable { mode = key }.testTag("client-build-domain-$key"), verticalAlignment = Alignment.CenterVertically) {
        RadioButton(selected = mode == key, onClick = { mode = key })
        Text(label, style = MaterialTheme.typography.bodyLarge)
      }
    }
  }
  when {
    mode == "free" -> Text(
      "The site goes live on its free address. A domain can be added any time from Setup.",
      style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant,
    )
    mode == "register" && canSearch -> {
      OutlinedTextField(
        value = query, onValueChange = { query = it }, label = { Text("Search for a domain") }, singleLine = true,
        trailingIcon = if (searching) ({ CircularProgressIndicator(Modifier.padding(space(1f)).widthIn(max = 18.dp)) }) else null,
        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri),
        modifier = Modifier.fillMaxWidth().testTag("client-build-domain-search"),
      )
      when (val found = search) {
        is ClientBuildDomainSearch.Failed -> NoticeBanner(found.message, StatusTone.WARNING)
        is ClientBuildDomainSearch.Results -> if (found.results.isEmpty()) {
          Text("No names found. Try another word.", style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        } else {
          for (result in found.results) {
            AglynListItem(
              title = result.name,
              supporting = if (result.available) domainPriceText(result.firstYearUsd, result.renewalUsd) else "Not available",
              trailing = {
                if (result.available) {
                  val chosen = picked?.name == result.name
                  if (chosen) Button(onClick = { picked = result }) { Text("Picked") } else OutlinedButton(onClick = { picked = result }) { Text("Pick") }
                } else {
                  StatusChip("Taken")
                }
              },
              modifier = Modifier.testTag("client-build-domain-result-${result.name}"),
            )
          }
        }
        else -> Unit
      }
      picked?.let { NoticeBanner("${it.name}: ${domainPriceText(it.firstYearUsd, it.renewalUsd)}.", StatusTone.SUCCESS) }
      Text(
        "Nothing is bought here. The owner buys the domain on their own phone after they subscribe, from the hand-off link, with their own details.",
        style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
      )
    }
    mode == "own" -> {
      val ownError = ownTouched && normalizeClientBuildDomainName(own) == null
      OutlinedTextField(
        value = own, onValueChange = { own = it }, label = { Text("Their domain") }, placeholder = { Text("example.com") },
        isError = ownError, supportingText = if (ownError) ({ Text("Type a domain like example.com") }) else null, singleLine = true,
        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri),
        modifier = Modifier.fillMaxWidth().testTag("client-build-domain-own"),
      )
      Text(
        "Connecting it needs the owner's login at their domain provider. Do it with them on their phone, or give them the records from Setup → Domain.",
        style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
      )
    }
  }
  BackAndContinue({ state.step = ClientBuildStep.DETAILS }, backEnabled = !state.busy) {
    Button(
      onClick = {
        ownTouched = true
        val chosen = answer ?: return@Button
        scope.launch { if (state.save(api, "domain" to chosen.json()) != null) state.step = ClientBuildStep.PHOTOS }
      },
      enabled = !state.busy && answer != null,
      modifier = Modifier.testTag("client-build-domain-continue"),
    ) { Text(if (state.busy) "Saving…" else "Continue") }
  }
}

/* ---------- site and photos ---------- */

@Composable
private fun PhotosStep(context: NativePluginContext, state: ClientBuildState, api: ClientBuildApi) {
  val hostId = state.record?.hostId
  if (hostId != null) {
    PhotoLinkPanel(context, state, hostId)
    return
  }
  val scope = rememberCoroutineScope()
  val given = state.intake.businessName
  var name by remember { mutableStateOf(given) }
  var subdomain by remember { mutableStateOf(suggestSubdomain(given)) }
  var edited by remember { mutableStateOf(false) }
  var check by remember { mutableStateOf<ClientBuildAddressCheck>(ClientBuildAddressCheck.Idle) }
  var showErrors by remember { mutableStateOf(false) }
  var creating by remember { mutableStateOf(false) }
  val validShape = SUBDOMAIN_PATTERN.matches(subdomain)

  LaunchedEffect(subdomain) {
    if (!validShape) {
      check = ClientBuildAddressCheck.Idle
      return@LaunchedEffect
    }
    check = ClientBuildAddressCheck.Checking
    delay(CLIENT_BUILD_ADDRESS_CHECK_DELAY_MS)
    check = api.checkAddress(subdomain)
  }

  val usable = name.isNotBlank() && validShape && check !is ClientBuildAddressCheck.Taken
  val addressHelp: Pair<String, Boolean>? = when {
    subdomain.isNotEmpty() && !validShape -> "3–30 chars: lowercase letters, digits, dashes" to true
    check is ClientBuildAddressCheck.Taken -> (check as ClientBuildAddressCheck.Taken).message to true
    showErrors && subdomain.isEmpty() -> "Choose an address for your site" to true
    check == ClientBuildAddressCheck.Checking -> "Checking the address…" to false
    check == ClientBuildAddressCheck.Available -> "$subdomain.$DEFAULT_TENANT_APEX is available" to false
    else -> null
  }

  Text(
    "The site is made now, on the comped plan, so the owner’s photos can go into it before the AI builds it.",
    style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant,
  )
  OutlinedTextField(
    value = name,
    onValueChange = {
      name = it
      if (!edited) subdomain = suggestSubdomain(it)
    },
    label = { Text("Site name") },
    isError = showErrors && name.isBlank(),
    supportingText = if (showErrors && name.isBlank()) ({ Text("Name your site") }) else null,
    singleLine = true,
    modifier = Modifier.fillMaxWidth().testTag("client-build-site-name"),
  )
  OutlinedTextField(
    value = subdomain,
    onValueChange = {
      edited = true
      subdomain = it.lowercase()
    },
    label = { Text("Subdomain") },
    suffix = { Text(".$DEFAULT_TENANT_APEX") },
    isError = addressHelp?.second == true,
    supportingText = addressHelp?.let { (help, _) -> { Text(help) } },
    singleLine = true,
    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri),
    modifier = Modifier.fillMaxWidth().testTag("client-build-subdomain"),
  )
  (check as? ClientBuildAddressCheck.Taken)?.suggestions?.takeIf { it.isNotEmpty() }?.let { suggestions ->
    Row(Modifier.horizontalScroll(rememberScrollState()), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(space(1f))) {
      Text("Available:", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
      for (candidate in suggestions) {
        OutlinedButton(onClick = {
          edited = true
          subdomain = candidate
        }) { Text(candidate) }
      }
    }
  }
  BackAndContinue({ state.step = ClientBuildStep.DOMAIN }, backEnabled = !creating && !state.busy) {
    Button(
      onClick = {
        showErrors = true
        if (creating || !usable) return@Button
        creating = true
        scope.launch {
          try {
            when (val result = api.createSite(name.trim(), subdomain)) {
              is CreateSiteResult.Created -> state.save(api, "hostId" to result.hostId)
              is CreateSiteResult.Refused -> check = ClientBuildAddressCheck.Taken(result.message, result.suggestions)
              is CreateSiteResult.PickRefused -> state.notice = result.refused.message
            }
          } catch (error: kotlinx.coroutines.CancellationException) {
            throw error
          } catch (error: Exception) {
            state.notice = (error as? ConsoleApiError)?.message ?: "The site could not be created"
          } finally {
            creating = false
          }
        }
      },
      enabled = !creating && !state.busy && usable,
      modifier = Modifier.testTag("client-build-create-site"),
    ) { Text(if (creating || state.busy) "Creating…" else "Create the site") }
  }
}

/** The photo link's QR, made once per site on this screen, and how many photos it has brought in. */
@Composable
private fun PhotoLinkPanel(context: NativePluginContext, state: ClientBuildState, hostId: String) {
  val scope = rememberCoroutineScope()
  val clipboard = LocalClipboardManager.current
  val links = remember(hostId) { PhotoLinksApi(context.api, hostId) }
  var received by remember { mutableStateOf(0) }
  var making by remember { mutableStateOf(false) }
  var error by remember { mutableStateOf<String?>(null) }
  suspend fun make() {
    making = true
    error = null
    try {
      state.freshLinks[hostId] = links.create()
    } catch (failure: kotlinx.coroutines.CancellationException) {
      throw failure
    } catch (failure: Exception) {
      error = (failure as? ConsoleApiError)?.message ?: "The photo link could not be made."
    } finally {
      making = false
    }
  }
  // One link per site, made the first time the step is shown; then the count, every 5 seconds while it is open.
  LaunchedEffect(hostId) {
    if (state.freshLinks[hostId] == null) make()
    while (true) {
      try {
        received = links.list().sumOf { it.uploads }
      } catch (failure: kotlinx.coroutines.CancellationException) {
        throw failure
      } catch (_: Exception) {
        // The count is a courtesy; the next read tries again.
      }
      delay(CLIENT_BUILD_PHOTO_POLL_MS)
    }
  }
  Text(
    "The owner scans this with their phone camera and picks their photos. No sign-in. The AI puts their photos on the site before any stock photo.",
    style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant,
  )
  val link = state.freshLinks[hostId]
  when {
    link != null -> PhotoLinkCode(link.url, "Works for 7 days. Photos land in the site’s media library.") { clipboard.setText(AnnotatedString(it)) }
    error != null -> NoticeBanner(error!!, StatusTone.WARNING, action = { TextButton(onClick = { scope.launch { make() } }) { Text("Try again") } })
    else -> Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) { CircularProgressIndicator() }
  }
  NoticeBanner(
    if (received > 0) "$received ${if (received == 1) "photo" else "photos"} received." else "Waiting for photos. This updates on its own.",
    if (received > 0) StatusTone.SUCCESS else StatusTone.INFO,
    Modifier.testTag("client-build-photos-received"),
  )
  if (link != null) {
    OutlinedButton(onClick = { scope.launch { make() } }, enabled = !making, modifier = Modifier.testTag("client-build-new-code")) {
      Icon(AglynIcons.named("qr_code"), contentDescription = null)
      Text("New code", Modifier.padding(start = space(1f)))
    }
  }
  BackAndContinue({ state.step = ClientBuildStep.DOMAIN }) {
    Button(onClick = { state.step = ClientBuildStep.BUILD }, modifier = Modifier.testTag("client-build-photos-continue")) {
      Text(if (received > 0) "Continue" else "Continue without photos")
    }
  }
}

/* ---------- the build ---------- */

/**
 * The build step (the console's BuildStep): the guided AI start, which the AI plugin draws in the `hostFirstRun` zone
 * (AGL-4305), or the starter site, the published Home page and layout every new site is born with. The zone is drawn
 * closed first, so its widget can say whether it is offered here; "Open the guided start" draws it open, full screen.
 */
@Composable
private fun BuildStep(
  context: NativePluginContext, state: ClientBuildState, api: ClientBuildApi, orgId: String, record: ClientBuildRecord, hostId: String,
) {
  val scope = rememberCoroutineScope()
  val zoned = context.slotWidgets(HostFirstRunZone.SLOT).isNotEmpty()
  // Whether the zone's widget may be offered: null while it is asked, as the console's `ready`.
  var available by remember(orgId) { mutableStateOf(if (zoned) null else false) }
  var open by remember { mutableStateOf(false) }
  var hidden by remember { mutableStateOf(false) }
  var started by remember { mutableStateOf(false) }
  var starting by remember { mutableStateOf(false) }
  var starterError by remember { mutableStateOf<String?>(null) }
  val ready = available != null
  val offered = available == true && !hidden
  // Recorded only once the starter exists (written now, or already there from an earlier try).
  val giveStarter: (String?) -> Unit = { style ->
    open = false
    if (!starting) {
      starting = true
      starterError = null
      scope.launch {
        try {
          if (api.requestStarter(hostId, style) == ClientBuildStarterOutcome.FAILED) {
            starterError = "The starter site could not be added. Try again."
          } else if (state.save(api, "starter" to true) == null) {
            starterError = "The starter site was added, but the build could not be saved. Try again."
          } else {
            state.step = ClientBuildStep.SEND
          }
        } finally {
          starting = false
        }
      }
    }
  }
  val intake = record.intake
  fun zone(opened: Boolean) = HostFirstRunZone(
    orgId = orgId,
    orgSlug = context.orgSlug,
    hostId = hostId,
    host = record.host,
    open = opened,
    available = { available = it },
    startBlank = giveStarter,
    // Closing after the start began: the job builds the site.
    leave = {
      open = false
      if (started) state.step = ClientBuildStep.SEND
    },
    clientBuild = HostFirstRunClientBuild(
      intake = HostFirstRunIntake(
        businessName = intake[ClientBuildField.BUSINESS_NAME], whatTheyDo = intake[ClientBuildField.WHAT_THEY_DO],
        towns = intake[ClientBuildField.TOWNS], phone = intake[ClientBuildField.PHONE], email = intake[ClientBuildField.EMAIL],
        hours = intake[ClientBuildField.HOURS], ownerWords = intake[ClientBuildField.OWNER_WORDS],
      ),
      onStarted = { jobId ->
        started = true
        scope.launch { state.save(api, "jobId" to jobId) }
      },
      ready = { shown ->
        if (!shown) {
          hidden = true
          open = false
        }
      },
    ),
  )
  // The zone, closed: its widget draws nothing and answers whether it is offered.
  if (zoned) CompositionLocalProvider(LocalHostFirstRunZone provides zone(false)) { SlotWidgets(context, HostFirstRunZone.SLOT) }
  when {
    !ready -> LinearProgressIndicator(
      Modifier.fillMaxWidth().testTag("client-build-guided-start-checking").semantics { contentDescription = "Checking the guided start…" },
    )
    offered -> Text(
      "The guided start opens on its review, filled in from the details. Check it with the owner, then plan the site. " +
        "It builds and publishes the site in a few minutes.",
      style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant,
      modifier = Modifier.testTag("client-build-guided-start-offered"),
    )
    else -> NoticeBanner(
      "The guided AI start is not available on this workspace: it needs ${Contracts.platformBrandName} AI, which can be added " +
        "to the comp from the staff organization page. Or give the site the starter for now.",
      StatusTone.WARNING, Modifier.testTag("client-build-guided-start-unavailable"),
      action = { TextButton(onClick = { context.navigate("core.staff.org", mapOf("orgId" to orgId)) }) { Text("Staff page") } },
    )
  }
  starterError?.let { NoticeBanner(it, StatusTone.WARNING, action = { TextButton(onClick = { giveStarter(null) }, enabled = !starting) { Text("Try again") } }) }
  BackAndContinue({ state.step = ClientBuildStep.PHOTOS }, backEnabled = !starting) {
    Row(horizontalArrangement = Arrangement.spacedBy(space(1f))) {
      OutlinedButton(onClick = { giveStarter(null) }, enabled = !starting && ready, modifier = Modifier.testTag("client-build-use-starter")) {
        Text(if (starting) "Adding the starter…" else "Use the starter site")
      }
      Button(onClick = { open = true }, enabled = offered && !starting, modifier = Modifier.testTag("client-build-open-guided-start")) {
        Text("Open the guided start")
      }
    }
  }
  if (open) {
    Dialog(onDismissRequest = {}, properties = sheetDialogProperties(dismissOnClickOutside = false)) {
      Surface(Modifier.fillMaxSize()) {
        CompositionLocalProvider(LocalHostFirstRunZone provides zone(true)) { SlotWidgets(context, HostFirstRunZone.SLOT) }
      }
    }
  }
}

/* ---------- the preview and the hand-off ---------- */

@Composable
private fun SendStep(
  context: NativePluginContext, state: ClientBuildState, api: ClientBuildApi, orgId: String, orgName: String?, record: ClientBuildRecord, hostId: String,
) {
  val scope = rememberCoroutineScope()
  val uri = LocalUriHandler.current
  val site by remember(hostId) { context.firestore.observeDoc("hosts/$hostId") }.collectAsState(Live.Loading)
  val siteData = (site as? Live.Ready)?.value?.data
  val published = HostStatus.publishedScreenCount(siteData) > 0
  val previewUrl = siteAddress((siteData?.get("subdomain") as? String) ?: record.host)?.let { "https://$it" }
  var sending by remember { mutableStateOf(false) }
  var outcome by remember { mutableStateOf<ClientBuildPreviewOutcome?>(null) }
  var handingOff by remember { mutableStateOf(false) }
  var handoffNotice by remember { mutableStateOf<String?>(null) }
  val channels = clientBuildChannels(record.intake, state.capabilities)
  val blocked = clientBuildSendBlocked(published, channels)

  if (published) {
    NoticeBanner("The site is published." + (previewUrl?.let { "\n${it.removePrefix("https://")}" } ?: ""), StatusTone.SUCCESS, Modifier.testTag("client-build-site-state"))
  } else {
    Column(Modifier.testTag("client-build-site-state"), verticalArrangement = Arrangement.spacedBy(space(1f))) {
      LinearProgressIndicator(Modifier.fillMaxWidth())
      Text("Building the site. This updates on its own when it is published.", style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
  }
  if (record.intake.phone.isNotEmpty() && !state.capabilities.text) {
    Text("Texting is not set up in this deployment, so the preview goes by email only.", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
  }
  Row(horizontalArrangement = Arrangement.spacedBy(space(1f)), verticalAlignment = Alignment.CenterVertically) {
    Button(
      onClick = {
        sending = true
        scope.launch {
          try {
            val result = api.sendPreview()
            outcome = result
            if (result.sent) state.record = state.record?.copy(previewSentAt = com.aglyn.core.nowMillis().toDouble())
          } catch (error: kotlinx.coroutines.CancellationException) {
            throw error
          } catch (error: Exception) {
            state.notice = (error as? ConsoleApiError)?.message ?: "The preview could not be sent"
          } finally {
            sending = false
          }
        }
      },
      enabled = !sending && blocked == null,
      modifier = Modifier.testTag("client-build-send-preview"),
    ) {
      Icon(AglynIcons.named("send"), contentDescription = null)
      Text(clientBuildSendLabel(sending, record.previewSentAt != null, channels), Modifier.padding(start = space(1f)))
    }
    if (previewUrl != null && published) {
      OutlinedButton(onClick = { uri.openUri(previewUrl) }) { Text("Open the site") }
    }
  }
  if (blocked != null && published) Text(blocked, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
  outcome?.let {
    NoticeBanner(clientBuildPreviewOutcomeText(it, record.intake.phone, record.intake.email), if (it.sent) StatusTone.SUCCESS else StatusTone.WARNING)
  }
  clientBuildSiteAddress(record.domain, previewUrl)?.let { Text("It will live at $it.", style = MaterialTheme.typography.bodyLarge) }
  HorizontalDivider()
  Text("Hand off", style = MaterialTheme.typography.titleSmall)
  Text(clientBuildHandoffSummary(record.intent), style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
  handoffNotice?.let { NoticeBanner(it, StatusTone.SUCCESS) }
  OutlinedButton(onClick = { handingOff = true }, modifier = Modifier.testTag("client-build-hand-off")) { Text("Hand off") }
  if (handingOff) {
    // The domain line is for the site the build made, named as the owner knows it.
    val siteName = record.intake.businessName.ifEmpty { record.host ?: hostId }
    HandoffSheet(context.api, orgId, orgName, record.intent, hostId to siteName, onSent = {
      handoffNotice = it
      handingOff = false
    }) { handingOff = false }
  }
}

/** The build's hand-off (the console's `StaffOrgOwnerHandoff`, opened on the build's intent). */
@Composable
private fun HandoffSheet(
  api: ConsoleApiClient, orgId: String, orgName: String?, intent: ClientBuildIntent, site: Pair<String, String>?,
  onSent: (String) -> Unit, onDismiss: () -> Unit,
) {
  val scope = rememberCoroutineScope()
  val clipboard = LocalClipboardManager.current
  var email by remember { mutableStateOf("") }
  var previousOwner by remember { mutableStateOf("stay") }
  var draft by remember(intent) { mutableStateOf(ClientBuildBundleDraft.from(intent)) }
  var domain by remember(intent) { mutableStateOf(ClientBuildBundleDomain.from(intent, site?.first)) }
  var note by remember { mutableStateOf("") }
  var busy by remember { mutableStateOf(false) }
  var error by remember { mutableStateOf<String?>(null) }
  var domainsAvailable by remember { mutableStateOf<Boolean?>(null) }
  var projects by remember { mutableStateOf<List<ChargeForWorkProject>>(emptyList()) }
  var minting by remember { mutableStateOf(false) }
  var linkNotice by remember { mutableStateOf<Pair<String, StatusTone>?>(null) }
  var shown by remember { mutableStateOf<MintedBundleLink?>(null) }
  LaunchedEffect(orgId) {
    domainsAvailable = clientBuildDomainsAvailable(api)
    projects = clientBuildChargeForWorkProjects(api, orgId)
  }
  val linkBlocked = domain.problem ?: draft.feeProblem
  val mint: (Boolean) -> Unit = { copy ->
    minting = true
    linkNotice = null
    scope.launch {
      try {
        mintClientBuildBundleLink(api, orgId, draft, domain).fold(
          onSuccess = { minted ->
            if (minted.droppedAddons) linkNotice = "Some add-ons are not sold on this plan and were left off the link" to StatusTone.INFO
            if (copy) {
              clipboard.setText(AnnotatedString(minted.url))
              linkNotice = "Bundle link copied. It works for 24 hours." to StatusTone.SUCCESS
            } else {
              shown = minted
            }
          },
          onFailure = { linkNotice = (it.message ?: "The bundle link could not be made") to StatusTone.WARNING },
        )
      } finally {
        minting = false
      }
    }
  }
  FormSheet(
    title = "Hand off ${orgName ?: "this workspace"}",
    busy = busy,
    error = error,
    onDismiss = onDismiss,
    onConfirm = {
      busy = true
      error = null
      scope.launch {
        try {
          onSent(sendClientBuildHandoff(api, orgId, email, previousOwner, draft, note))
        } catch (failure: kotlinx.coroutines.CancellationException) {
          throw failure
        } catch (failure: Exception) {
          error = (failure as? ConsoleApiError)?.message ?: problemMessage(failure)
        } finally {
          busy = false
        }
      }
    },
    confirmLabel = "Hand off and propose",
    confirmEnabled = clientBuildEmailValid(email) && draft.feeProblem == null,
    workingLabel = "Sending…",
  ) {
    Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(space(1.5f))) {
      // "Copy bundle link" and "QR" (`StaffBundleLinkActions`): each press mints a fresh link.
      Row(horizontalArrangement = Arrangement.spacedBy(space(1f))) {
        val enabled = !minting && !busy && linkBlocked == null
        OutlinedButton(onClick = { mint(true) }, enabled = enabled, modifier = Modifier.testTag("client-build-bundle-copy")) {
          Icon(AglynIcons.named("content_copy"), contentDescription = null)
          Text("Copy bundle link", Modifier.padding(start = space(1f)))
        }
        Button(onClick = { mint(false) }, enabled = enabled, modifier = Modifier.testTag("client-build-bundle-qr")) {
          Icon(AglynIcons.named("qr_code"), contentDescription = null)
          Text("QR", Modifier.padding(start = space(1f)))
        }
      }
      linkBlocked?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant) }
      linkNotice?.let { (text, tone) -> NoticeBanner(text, tone) }
      Text(CLIENT_BUILD_HANDOFF_HINT, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
      val emailError = email.isNotBlank() && !clientBuildEmailValid(email)
      OutlinedTextField(
        value = email, onValueChange = { email = it }, label = { Text("New owner's email") }, singleLine = true, isError = emailError,
        supportingText = if (emailError) ({ Text("Enter a valid email address") }) else null,
        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email), enabled = !busy,
        modifier = Modifier.fillMaxWidth().testTag("client-build-handoff-email"),
      )
      Text("Current owner", style = MaterialTheme.typography.labelLarge)
      ChoiceChipRow(CLIENT_BUILD_PREVIOUS_OWNER_LABELS.map { ChipOption(it.first, it.second) }, previousOwner, { previousOwner = it }, wrap = true)
      HorizontalDivider()
      Text(
        "The plan is proposed with the handoff: the email carries a link to Billing with all of it chosen, and accepting opens it.",
        style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant,
      )
      BundleFields(draft, busy) { draft = it }
      OutlinedTextField(
        value = note, onValueChange = { note = it.take(CLIENT_BUILD_NOTE_MAX) }, label = { Text("Note to the owner (optional)") }, minLines = 2,
        enabled = !busy, modifier = Modifier.fillMaxWidth(),
      )
      DomainFields(domain, site, domainsAvailable, busy) { domain = it }
      intent.existingDomain?.let {
        NoticeBanner("$it is the owner’s own domain, so the link carries none to buy. Connect it with them on the site’s Custom Domain page.", StatusTone.INFO)
      }
      BuildFeeFields(draft, projects, busy) { draft = it }
    }
  }
  shown?.let { link -> BundleLinkQrDialog(link) { shown = null } }
}

/** The bundle picker (`StaffBundleFields`): plan, cadence, every add-on the plan sells with its price, and a coupon. */
@Composable
private fun BundleFields(draft: ClientBuildBundleDraft, disabled: Boolean, onChange: (ClientBuildBundleDraft) -> Unit) {
  Text("Plan", style = MaterialTheme.typography.labelLarge)
  ChoiceChipRow(BundleWords.proposalPlans.map { ChipOption(it, BundleWords.planLabels[it] ?: it) }, draft.plan, { onChange(draft.withPlan(it)) })
  Text("Billing cadence", style = MaterialTheme.typography.labelLarge)
  ChoiceChipRow(CLIENT_BUILD_INTERVALS.map { ChipOption(it.first, it.second) }, draft.interval, { onChange(draft.copy(interval = it)) }, wrap = true)
  if (draft.interval == "yearMonthly") {
    Text(
      "The yearly price charged monthly, on a 12-month commitment the owner agrees to at checkout. Turn on \"Yearly plans paid monthly\" for this workspace first, under early access.",
      style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
    )
  }
  Text("ADD-ONS", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
  val listed = bundleListedAddons(draft.plan)
  for (kind in listed.filter { it in BundleWords.toggles }) {
    val unsold = bundleAddonNeeds(kind, draft.plan)
    SwitchRow(
      BundleWords.labels[kind] ?: kind, (draft.addons[kind] ?: 0) > 0, { on -> onChange(draft.withQuantity(kind, if (on) 1 else 0)) },
      supporting = unsold ?: bundleAddonPriceLabel(kind, draft.plan), enabled = !disabled && unsold == null,
    )
  }
  for (kind in listed.filter { it !in BundleWords.toggles }) {
    val unsold = bundleAddonNeeds(kind, draft.plan)
    OutlinedTextField(
      value = (if (unsold != null) 0 else draft.addons[kind] ?: 0).toString(),
      onValueChange = { typed -> onChange(draft.withQuantity(kind, typed.filter(Char::isDigit).take(4).toIntOrNull() ?: 0)) },
      label = { Text(bundleCountedLabel(kind)) }, singleLine = true, enabled = !disabled && unsold == null,
      supportingText = { Text(unsold ?: bundleAddonPriceLabel(kind, draft.plan)) },
      keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number), modifier = Modifier.fillMaxWidth(),
    )
  }
  OutlinedTextField(
    value = draft.coupon,
    onValueChange = { onChange(draft.copy(coupon = it.filterNot(Char::isWhitespace).take(CLIENT_BUILD_COUPON_MAX))) },
    label = { Text("Coupon code (optional)") }, singleLine = true, enabled = !disabled,
    supportingText = { Text("A code from the staff Coupons page, applied at checkout.") },
    modifier = Modifier.fillMaxWidth(),
  )
}

/** The optional domain line (`StaffBundleDomainFields`), off with why on a deployment that does not sell domains. */
@Composable
private fun DomainFields(
  domain: ClientBuildBundleDomain, site: Pair<String, String>?, available: Boolean?, disabled: Boolean, onChange: (ClientBuildBundleDomain) -> Unit,
) {
  val off = disabled || available != true
  val problem = domain.problem
  Text("DOMAIN (OPTIONAL)", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
  if (available == false) {
    NoticeBanner("Buying a domain is not live on this deployment yet, so a link cannot carry one. The site hands off on its free address.", StatusTone.INFO)
  }
  OutlinedTextField(
    value = domain.name, onValueChange = { onChange(domain.copy(name = it.trim().lowercase())) }, label = { Text("Domain name") },
    placeholder = { Text("example.com") }, singleLine = true, enabled = !off, isError = problem != null && domain.name.isNotEmpty(),
    supportingText = { Text(problem ?: "Search it on the site’s Custom Domain page first; the price is checked again at purchase.") },
    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri), modifier = Modifier.fillMaxWidth(),
  )
  Row(horizontalArrangement = Arrangement.spacedBy(space(1.5f))) {
    OutlinedTextField(
      value = domain.firstYear, onValueChange = { onChange(domain.copy(firstYear = it)) }, label = { Text("First year") }, prefix = { Text("$") },
      singleLine = true, enabled = !off, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal), modifier = Modifier.weight(1f),
    )
    OutlinedTextField(
      value = domain.renewal, onValueChange = { onChange(domain.copy(renewal = it)) }, label = { Text("Renews yearly at") }, prefix = { Text("$") },
      singleLine = true, enabled = !off, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal), modifier = Modifier.weight(1f),
    )
  }
  Text("For the site", style = MaterialTheme.typography.labelLarge)
  if (site == null) {
    Text("This workspace has no site yet.", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
  } else if (!off) {
    ChoiceChipRow(listOf(ChipOption(site.first, site.second)), domain.hostId.ifEmpty { null }, { onChange(domain.copy(hostId = it)) })
  } else {
    Text(if (domain.hostId == site.first) site.second else "", style = MaterialTheme.typography.bodyMedium)
  }
}

/** The optional one-time website build fee (`StaffBuildFeeFields`) and what the owner sees (`StaffBundleOwnerSummary`). */
@Composable
private fun BuildFeeFields(draft: ClientBuildBundleDraft, projects: List<ChargeForWorkProject>, disabled: Boolean, onChange: (ClientBuildBundleDraft) -> Unit) {
  val problem = draft.feeProblem
  Text("WEBSITE BUILD FEE (OPTIONAL)", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
  OutlinedTextField(
    value = draft.feeAmount, onValueChange = { onChange(draft.copy(feeAmount = it.replace(Regex("[^\\d.,$]"), ""))) },
    label = { Text("Amount") }, prefix = { Text("$") }, singleLine = true, enabled = !disabled, isError = problem != null,
    supportingText = { Text(problem ?: "Charged once, with the first payment, plus sales tax.") },
    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
    modifier = Modifier.fillMaxWidth().testTag("client-build-build-fee-amount"),
  )
  OutlinedTextField(
    value = draft.feeLabel, onValueChange = { onChange(draft.copy(feeLabel = it.take(BUILD_FEE_LABEL_MAX))) },
    label = { Text("Line the owner sees") }, placeholder = { Text(BUILD_FEE_DEFAULT_LABEL) }, singleLine = true, enabled = !disabled,
    modifier = Modifier.fillMaxWidth(),
  )
  val fee = if (problem == null) draft.fee else null
  if (fee != null) chargeForWorkOverlapWarning(projects)?.let { NoticeBanner(it, StatusTone.WARNING) }
  Column(verticalArrangement = Arrangement.spacedBy(space(0.25f))) {
    Text("WHAT THE OWNER SEES", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
    Text(draft.summary, style = MaterialTheme.typography.bodyMedium)
    fee?.let { (cents, label) -> Text(describeBuildFee(cents, label.ifEmpty { BUILD_FEE_DEFAULT_LABEL }), style = MaterialTheme.typography.bodyMedium) }
    Text(
      if (fee != null) "Billing shows the total due today, the plan and the build fee with sales tax, before they pay."
      else "Billing shows the total due today, with sales tax, before they pay.",
      style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
    )
  }
}

/** "Scan to subscribe": the bundle link's QR for an owner standing in front of you, with what it proposes. */
@Composable
private fun BundleLinkQrDialog(link: MintedBundleLink, onDone: () -> Unit) {
  AlertDialog(
    onDismissRequest = onDone,
    title = { Text("Scan to subscribe") },
    text = {
      Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(space(1.5f))) {
        Text(
          "The owner scans this with their phone, signs in, and Billing opens with everything chosen. One tap pays with the card they add.",
          style = MaterialTheme.typography.bodyMedium,
        )
        Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
          QrCodeImage(link.url, size = 240.dp, description = "Bundle checkout link QR code")
        }
        Text(link.summary, style = MaterialTheme.typography.titleSmall)
        link.domainLine?.let { Text("Domain: $it", style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant) }
        link.buildFeeLine?.let {
          Text("$it, charged with the first payment, plus sales tax", style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        OutlinedTextField(value = link.url, onValueChange = {}, readOnly = true, label = { Text("Link") }, singleLine = true, modifier = Modifier.fillMaxWidth())
        Text(
          "Works until ${com.aglyn.ui.formatDateTime(link.expiresAt.toLong(), withTime = true)} UTC.",
          style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
      }
    },
    confirmButton = { TextButton(onClick = onDone) { Text("Done") } },
  )
}
