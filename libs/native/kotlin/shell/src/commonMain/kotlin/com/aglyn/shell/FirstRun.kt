package com.aglyn.shell

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import com.aglyn.core.SignUpRules
import com.aglyn.core.WorkspaceName
import com.aglyn.ui.ActionDialog
import com.aglyn.ui.AglynIcons
import com.aglyn.ui.EmptyState
import com.aglyn.ui.NoticeBanner
import com.aglyn.ui.StatusTone
import com.aglyn.ui.TextButton
import com.aglyn.ui.space
import kotlinx.coroutines.launch

/**
 * What an account with no workspace sees (the console's workspace chooser with nothing in it): the workspace its sign-up asked
 * for being created, the notice when that failed with the name offered back, and creating one.
 */
@Composable
internal fun FirstRunContent(services: ShellServices) {
  val flow = services.authFlow
  var creating by remember { mutableStateOf(false) }
  var name by remember { mutableStateOf("") }
  var slug by remember { mutableStateOf<String?>(null) }
  var busy by remember { mutableStateOf(false) }
  var error by remember { mutableStateOf<String?>(null) }
  var forClient by remember { mutableStateOf(false) }
  var comp by remember { mutableStateOf(com.aglyn.core.ClientComp()) }
  val staff = rememberIsStaff(services)
  val compActive = staff && forClient
  val scope = rememberCoroutineScope()
  InviteJoinEffect(services)

  Column(verticalArrangement = Arrangement.spacedBy(space(2f))) {
    // A pending invite is the reason this person just signed up — lead with it rather than creating a workspace (AGL-851).
    // It joins on its own (AGL-4023): this says it is joining, or that access is almost ready.
    if (flow.firstRun != FirstRunState.Provisioning) InviteJoinList(services)
    when (val state = flow.firstRun) {
      FirstRunState.Provisioning -> Row(
        Modifier.fillMaxWidth().padding(space(4f)),
        horizontalArrangement = Arrangement.spacedBy(space(1f), Alignment.CenterHorizontally),
        verticalAlignment = Alignment.CenterVertically,
      ) {
        CircularProgressIndicator()
        Text("Setting up your workspace…", color = MaterialTheme.colorScheme.onSurfaceVariant)
      }
      is FirstRunState.Failed -> {
        NoticeBanner(
          "We couldn’t create your workspace “${state.name}” during sign-up${state.error?.let { " — $it" } ?: ""}. " +
            "Your account is ready; the workspace still needs creating.",
          StatusTone.WARNING,
          action = {
            TextButton(onClick = { name = state.name; creating = true }, modifier = Modifier.testTag("first-run-retry")) { Text("Create it now") }
          },
        )
        Empty(services) { creating = true }
      }
      FirstRunState.Idle -> Empty(services) { creating = true }
    }
  }

  if (creating) {
    ActionDialog(
      title = "Create an organization",
      confirmLabel = if (compActive) "Create for the client" else "Create",
      onConfirm = {
        if (SignUpRules.organization(name) != null || (compActive && comp.incomplete)) return@ActionDialog
        busy = true
        error = null
        scope.launch {
          val failure = services.createWorkspace(name, slug ?: WorkspaceName.slug(name), comp.takeIf { compActive })
          busy = false
          if (failure == null) creating = false else error = failure
        }
      },
      onDismiss = { creating = false },
      busy = busy,
      error = error,
      confirmEnabled = SignUpRules.organization(name) == null && !(compActive && comp.incomplete),
      dismissLabel = "Cancel",
    ) {
      AuthTextField(
        "Organization name", name, { name = it }, "first-run-organization",
        error = if (name.isNotBlank()) SignUpRules.organization(name) else null,
        supporting = WorkspaceName.helper(services.config.workspaceDomain),
      )
      // The Workspace URL (the console's field): made from the name until the person types their own.
      WorkspaceUrlField(slug ?: WorkspaceName.slug(name), services.config.workspaceDomain) { slug = WorkspaceName.urlInput(it) }
      if (staff) ClientCompSection(forClient, { forClient = it }, comp, { comp = it }, busy)
    }
  }
}

/** Whether the signed-in token says staff, read from the token itself as the console does; false until it is read. */
@Composable
internal fun rememberIsStaff(services: ShellServices): Boolean {
  val staff by androidx.compose.runtime.produceState(false, services) {
    value = com.aglyn.core.TokenClaims.fromIdToken(runCatching { services.auth.idToken(false) }.getOrNull()).isStaff
  }
  return staff
}

/**
 * Create an organization's staff "Build for a client" switch (AGL-3952): staff comp the workspace as they create it, then
 * build the client's site on one screen and hand it off. Drawn for staff only; the route refuses it from anyone else.
 */
@Composable
internal fun ClientCompSection(
  forClient: Boolean, onForClient: (Boolean) -> Unit, comp: com.aglyn.core.ClientComp, onComp: (com.aglyn.core.ClientComp) -> Unit, busy: Boolean,
) {
  val words = com.aglyn.core.ClientCompWords
  androidx.compose.material3.Surface(
    color = MaterialTheme.colorScheme.surfaceVariant, shape = MaterialTheme.shapes.small, modifier = Modifier.fillMaxWidth(),
  ) {
    Column(Modifier.padding(space(1.5f)), verticalArrangement = Arrangement.spacedBy(space(1.5f))) {
      com.aglyn.ui.SwitchRow(
        "Build for a client", forClient, onForClient,
        supporting = "Comp a plan, then build their site on one screen and hand it off. You take no seat.",
        enabled = !busy, badge = { com.aglyn.ui.StatusChip("Staff", StatusTone.INFO) },
        modifier = Modifier.testTag("create-workspace-for-client"),
      )
      if (forClient) {
        Text("Comp plan", style = MaterialTheme.typography.labelLarge)
        com.aglyn.ui.ChoiceChipRow(
          words.plans.map { com.aglyn.ui.ChipOption(it, com.aglyn.core.BundleWords.planLabels[it] ?: it) }, comp.plan, { onComp(comp.copy(plan = it)) },
        )
        Text("Reason", style = MaterialTheme.typography.labelLarge)
        com.aglyn.ui.ChoiceChipRow(
          words.reasons.map { com.aglyn.ui.ChipOption(it, words.reasonLabels[it] ?: it) }, comp.reason, { onComp(comp.copy(reason = it)) }, wrap = true,
        )
        androidx.compose.material3.OutlinedTextField(
          comp.note, { onComp(comp.copy(note = it.take(words.noteMax))) },
          label = { Text("Note (staff only)") }, placeholder = { Text("The event, the owner, the deal") },
          enabled = !busy, modifier = Modifier.fillMaxWidth().testTag("create-workspace-comp-note"),
        )
        Text(comp.caption, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
      }
    }
  }
}

/** The console's empty home (AGL-3761): the first site sets the workspace up, or a workspace is made on its own. */
@Composable
private fun Empty(services: ShellServices, onCreate: () -> Unit) {
  var starting by remember { mutableStateOf(false) }
  var siteError by remember { mutableStateOf<String?>(null) }
  val scope = rememberCoroutineScope()
  EmptyState(
    "Create your first site",
    body = "Your first site sets up your workspace automatically — no separate setup needed.",
    icon = AglynIcons.named("web"),
    action = {
      Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(space(1f))) {
        siteError?.let { NoticeBanner(it, StatusTone.ERROR) }
        Button(
          shape = com.aglyn.ui.controlShape(),
          enabled = !starting,
          onClick = {
            starting = true
            siteError = null
            scope.launch {
              siteError = services.createFirstSite()
              starting = false
            }
          },
          modifier = Modifier.testTag("first-run-create-site"),
        ) { Text(if (starting) "Setting up your workspace…" else "Create site") }
        TextButton(onClick = onCreate, modifier = Modifier.testTag("first-run-create")) { Text("Create an organization") }
      }
    },
  )
}

/** The console's Workspace URL field: the address, with the workspace domain after it, lower case as it is typed. */
@Composable
internal fun WorkspaceUrlField(value: String, workspaceDomain: String, onChange: (String) -> Unit) {
  androidx.compose.material3.OutlinedTextField(
    value,
    onChange,
    label = { Text("Workspace URL") },
    suffix = { Text(".$workspaceDomain") },
    singleLine = true,
    keyboardOptions = androidx.compose.foundation.text.KeyboardOptions(keyboardType = androidx.compose.ui.text.input.KeyboardType.Uri, autoCorrectEnabled = false),
    modifier = Modifier.fillMaxWidth().testTag("create-workspace-url"),
  )
}
