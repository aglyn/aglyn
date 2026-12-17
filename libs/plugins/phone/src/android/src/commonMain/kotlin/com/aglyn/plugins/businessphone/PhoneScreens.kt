package com.aglyn.plugins.businessphone

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Badge
import androidx.compose.material3.Button
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.aglyn.core.SiteLiveUrl
import com.aglyn.core.StoreBilling
import com.aglyn.core.FilterOp
import com.aglyn.core.FirestoreFilter
import com.aglyn.core.FirestoreOrder
import com.aglyn.core.FirestoreQuery
import com.aglyn.core.Live
import com.aglyn.pluginhost.NativePluginContext
import com.aglyn.ui.AglynIcons
import com.aglyn.ui.AglynListDetail
import com.aglyn.ui.AglynListItem
import com.aglyn.ui.Busy
import com.aglyn.ui.ChipOption
import com.aglyn.ui.ChoiceChipRow
import com.aglyn.ui.EmptyState
import com.aglyn.ui.FormSheet
import com.aglyn.ui.NoticeBanner
import com.aglyn.ui.OutlinedButton
import com.aglyn.ui.SelectionPlaceholder
import com.aglyn.ui.SkeletonList
import com.aglyn.ui.StatusTone
import com.aglyn.ui.StoreBillingLine
import com.aglyn.ui.TextButton
import com.aglyn.ui.problemMessage
import com.aglyn.ui.space
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** One of the workspace's sites: its name for the pickers, its subdomain for `{siteLink}`. */
data class PhoneSite(val id: String, val name: String, val subdomain: String?)

/** The workspace's sites the person holds (`users/{uid}/hostMemberships where orgId ==`), A to Z, as the site pickers list them. */
@Composable
fun rememberPhoneSites(context: NativePluginContext): List<PhoneSite> {
  val orgId = context.orgId ?: return emptyList()
  val flow = remember(orgId, context.uid, context.firestore) {
    context.firestore.observe(
      FirestoreQuery(
        "users/${context.uid}/hostMemberships",
        filters = listOf(FirestoreFilter("orgId", FilterOp.EQ, orgId)),
        orderBy = listOf(FirestoreOrder("nameLower")),
        limit = 100,
      ),
    )
  }
  val live = flow.collectAsState(Live.Loading).value
  return (live as? Live.Ready)?.value.orEmpty().map { doc ->
    val subdomain = doc.string("subdomain")?.ifBlank { null }
    PhoneSite(doc.id, doc.string("displayName")?.ifBlank { null } ?: subdomain ?: doc.id, subdomain)
  }
}

/** What the hub hands every section: the workspace's routes, its status as last read, and a way to read it again. */
class PhoneSectionContext(
  val context: NativePluginContext,
  val api: PhoneApi,
  val status: PhoneStatus,
  val sites: List<PhoneSite>,
  val reload: suspend () -> Unit,
  val open: (PhoneSection) -> Unit,
) {
  fun site(hostId: String?): PhoneSite? = sites.firstOrNull { it.id == hostId }

  /** `{siteLink}`: the number's site's home as this console reaches it (`siteLiveUrlForSlug(site, '/')`). */
  fun siteLink(site: PhoneSite?): String? = site?.let {
    SiteLiveUrl.forSlug(it.subdomain, null, "/", SiteLiveUrl.consoleHostname(context.api.origin))
  }
}

/** The status the hub reads once (`PhoneConsolePage`): loading, refused, or ready. */
private sealed interface PhoneLoaded {
  data object Loading : PhoneLoaded
  data class Ready(val status: PhoneStatus) : PhoneLoaded
  data class Refused(val error: PhoneRouteError) : PhoneLoaded
}

@Composable
private fun rememberPhoneStatus(api: PhoneApi): Pair<PhoneLoaded, suspend () -> Unit> {
  var loaded by remember(api) { mutableStateOf<PhoneLoaded>(PhoneLoaded.Loading) }
  val reload: suspend () -> Unit = {
    loaded = try {
      PhoneLoaded.Ready(api.status())
    } catch (error: Exception) {
      if (error is kotlinx.coroutines.CancellationException) throw error
      PhoneLoaded.Refused(phoneRouteError(error))
    }
  }
  LaunchedEffect(api) { reload() }
  return loaded to reload
}

/**
 * The Phone hub: Inbox, Calls, Setup and Settings, as the console's page draws them. The shell has already answered the
 * release flag and `phone.use`; this screen reads the workspace's status once and hands it to the section, and shows
 * the add-on notice when the route answers that the workspace does not hold Phone.
 */
@Composable
fun PhoneHubScreen(context: NativePluginContext, initialSection: PhoneSection, initialThread: String?) {
  val orgId = context.orgId ?: return
  val api = remember(orgId, context.api) { PhoneApi(context.api, orgId) }
  var section by rememberSaveable { mutableStateOf(initialSection) }
  val (loaded, reload) = rememberPhoneStatus(api)
  val sites = rememberPhoneSites(context)
  Column(Modifier.fillMaxSize()) {
    ChoiceChipRow(
      PhoneSection.entries.map { ChipOption(it.name, it.label, it.icon) }, section.name, { section = PhoneSection.valueOf(it) },
      Modifier.padding(horizontal = space(2f), vertical = space(1f)),
    )
    when (loaded) {
      PhoneLoaded.Loading -> SkeletonList(rows = 6, modifier = Modifier.padding(space(2f)))
      is PhoneLoaded.Refused -> PhoneRefused(context, loaded.error)
      is PhoneLoaded.Ready -> {
        val shared = PhoneSectionContext(context, api, loaded.status, sites, reload) { section = it }
        when (section) {
          PhoneSection.INBOX -> PhoneInboxSection(shared, initialThread)
          PhoneSection.CALLS -> PhoneCallsSection(shared)
          PhoneSection.SETUP -> PhoneSetupSection(shared)
          PhoneSection.SETTINGS -> PhoneSettingsSection(shared)
        }
      }
    }
  }
}

@Composable
private fun PhoneRefused(context: NativePluginContext, error: PhoneRouteError) {
  Column(Modifier.fillMaxWidth().padding(space(2f)), verticalArrangement = Arrangement.spacedBy(space(1f))) {
    if (error.reason == "entitlement") {
      NoticeBanner(
        "Phone is a \$15 a month add-on: a business number with texts and calls, answered by your team. Add it on Billing.",
        StatusTone.INFO,
      )
      if (StoreBilling.buying) {
        OutlinedButton(onClick = { context.openLink("/${context.orgSlug.orEmpty()}/billing#addons") }, modifier = Modifier.testTag("phone-open-billing")) {
          Text("Open Billing")
        }
      } else {
        StoreBillingLine()
      }
    } else {
      NoticeBanner(error.message, StatusTone.ERROR)
    }
  }
}

/** A notice that a section needs the business number first, with Set up (the console's info alert). */
@Composable
private fun PhoneNeedsNumber(message: String, open: () -> Unit) {
  Column(Modifier.fillMaxWidth().padding(space(2f)), verticalArrangement = Arrangement.spacedBy(space(1f))) {
    NoticeBanner(message, StatusTone.INFO, action = { TextButton(onClick = open, modifier = Modifier.testTag("phone-set-up")) { Text("Set up") } })
  }
}

/** A card's title with the number under it (the console's header and subheader). */
@Composable
internal fun PhoneHeader(title: String, subtitle: String?, modifier: Modifier = Modifier, actions: @Composable () -> Unit = {}) {
  Row(modifier.fillMaxWidth().padding(horizontal = space(2f), vertical = space(1f)), verticalAlignment = Alignment.CenterVertically) {
    Column(Modifier.weight(1f)) {
      Text(title, style = MaterialTheme.typography.titleMedium)
      if (subtitle != null) Text(subtitle, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
    Row(horizontalArrangement = Arrangement.spacedBy(space(1f)), verticalAlignment = Alignment.CenterVertically) { actions() }
  }
}

/*---------- inbox ----------*/

/**
 * The Inbox: every conversation with the business number, the open one beside it on a wide screen, and the composer
 * with saved replies under it. Refreshes itself while open.
 */
@Composable
fun PhoneInboxSection(shared: PhoneSectionContext, initial: String?) {
  val number = shared.status.number
  if (number == null) {
    PhoneNeedsNumber("Choose your business number on Setup, and the texts it receives will show here.") { shared.open(PhoneSection.SETUP) }
    return
  }
  val scope = rememberCoroutineScope()
  var archived by rememberSaveable { mutableStateOf(false) }
  var threads by remember { mutableStateOf<List<PhoneThread>?>(null) }
  var notice by remember { mutableStateOf<Pair<String, StatusTone>?>(null) }
  var composing by remember { mutableStateOf(false) }
  var opened by remember { mutableStateOf<String?>(null) }
  suspend fun loadThreads() {
    try {
      threads = shared.api.threads(archived)
    } catch (error: Exception) {
      if (error is kotlinx.coroutines.CancellationException) throw error
      notice = problemMessage(error) to StatusTone.ERROR
      if (threads == null) threads = emptyList()
    }
  }
  LaunchedEffect(archived) {
    threads = null
    while (true) {
      loadThreads()
      delay(PHONE_POLL_MS)
    }
  }
  AglynListDetail(
    initialSelected = opened ?: initial,
    onItemRemoved = { opened = null },
    list = { selected, onSelect ->
      Column(Modifier.fillMaxSize()) {
        notice?.let { NoticeBanner(it.first, it.second, Modifier.padding(horizontal = space(2f), vertical = space(1f))) }
        if (shared.status.complianceStatus != "approved") {
          NoticeBanner(
            "US carriers block texts from a number that is not registered. Register ${formatPhoneForDisplay(number.e164)} for texting on Setup; calls work in the meantime.",
            StatusTone.WARNING,
            Modifier.padding(horizontal = space(2f), vertical = space(1f)),
          )
        }
        PhoneHeader("Conversations", formatPhoneForDisplay(number.e164)) {
          TextButton(onClick = { archived = !archived }, modifier = Modifier.testTag("phone-archived")) { Text(if (archived) "Inbox" else "Archived") }
          Button(onClick = { composing = true }, modifier = Modifier.testTag("phone-new-text")) { Text("New text") }
        }
        val rows = threads
        when {
          rows == null -> SkeletonList(rows = 6)
          rows.isEmpty() -> Text(
            if (archived) "No archived conversations." else "No texts yet. When a customer texts your number, it shows here.",
            Modifier.padding(space(2f)), style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant,
          )
          else -> LazyColumn(Modifier.fillMaxSize().testTag("phone-conversations")) {
            items(rows, key = { it.id }) { thread ->
              AglynListItem(
                title = thread.title,
                supporting = (if (thread.lastDirection == "outbound") "You: " else "") + thread.lastMessagePreview,
                supportingMaxLines = 1,
                selected = thread.id == selected,
                emphasized = thread.unread > 0,
                trailing = {
                  Column(horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text(formatPhoneTime(thread.lastMessageAtMs), style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1)
                    if (thread.unread > 0) Badge { Text("${thread.unread}") }
                  }
                },
                onClick = { onSelect(thread.id) },
                modifier = Modifier.testTag("phone-thread-${thread.id}"),
              )
            }
          }
        }
      }
    },
    detail = { selected ->
      if (selected == null) {
        SelectionPlaceholder("Pick a conversation to read it and reply.", icon = AglynIcons.named("forum"))
      } else {
        PhoneConversationView(shared, selected, onArchived = { opened = null; scope.launch { loadThreads() } }, onChanged = { loadThreads() })
      }
    },
  )
  if (composing) {
    PhoneNewTextSheet(onDismiss = { composing = false }) { to, body ->
      val threadId = shared.api.send(body, to = to, numberId = number.id)
      loadThreads()
      if (threadId != null) opened = threadId
    }
  }
}

/** One conversation: its texts and calls in time order, Archive or Move to inbox, and the composer with saved replies. */
@Composable
fun PhoneConversationView(shared: PhoneSectionContext, threadId: String, onArchived: () -> Unit, onChanged: suspend () -> Unit) {
  val scope = rememberCoroutineScope()
  // Archiving closes the conversation, as the console's does: the list shows again on a phone.
  val selection = com.aglyn.ui.LocalListDetailSelection.current
  var conversation by remember(threadId) { mutableStateOf<PhoneConversation?>(null) }
  var failure by remember(threadId) { mutableStateOf<String?>(null) }
  var notice by remember(threadId) { mutableStateOf<Pair<String, StatusTone>?>(null) }
  var draft by remember(threadId) { mutableStateOf("") }
  var sending by remember { mutableStateOf(false) }
  var replies by remember { mutableStateOf(false) }
  suspend fun load() {
    try {
      conversation = shared.api.thread(threadId)
      failure = null
    } catch (error: Exception) {
      if (error is kotlinx.coroutines.CancellationException) throw error
      if (conversation == null) failure = problemMessage(error) else notice = problemMessage(error) to StatusTone.ERROR
    }
  }
  LaunchedEffect(threadId) {
    while (true) {
      load()
      delay(PHONE_POLL_MS)
    }
  }
  val open = conversation
  if (open == null) {
    if (failure != null) EmptyState("Could not load this conversation", body = failure, icon = AglynIcons.named("forum"))
    else SkeletonList(rows = 5)
    return
  }
  val thread = open.thread
  val timeline = open.timeline
  val listState = rememberLazyListState()
  LaunchedEffect(timeline.size) { if (timeline.isNotEmpty()) listState.scrollToItem(timeline.size - 1) }
  Column(Modifier.fillMaxSize()) {
    PhoneHeader(thread.title, if (thread.contactName != null) formatPhoneForDisplay(thread.theirs) else null) {
      TextButton(
        onClick = {
          scope.launch {
            try {
              shared.api.archiveThread(thread.id, !thread.archived)
              selection?.close()
              onArchived()
            } catch (error: Exception) {
              if (error is kotlinx.coroutines.CancellationException) throw error
              notice = problemMessage(error) to StatusTone.ERROR
            }
          }
        },
        modifier = Modifier.testTag("phone-archive"),
      ) { Text(if (thread.archived) "Move to inbox" else "Archive") }
    }
    notice?.let { NoticeBanner(it.first, it.second, Modifier.padding(horizontal = space(2f))) }
    LazyColumn(
      Modifier.weight(1f).fillMaxWidth().padding(horizontal = space(2f)).testTag("phone-messages"),
      state = listState,
      verticalArrangement = Arrangement.spacedBy(space(1f)),
    ) {
      items(timeline, key = { it.key }) { entry ->
        when (entry) {
          is PhoneConversation.Entry.Message -> PhoneBubble(entry.message)
          is PhoneConversation.Entry.Call -> Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
            Text(
              "${describeCallForTimeline(entry.call)} · ${formatPhoneTime(entry.call.startedAtMs)}",
              // A long voicemail wraps, so the pill's corners are a fixed radius: a 50% radius on two lines cuts the text.
              Modifier.padding(horizontal = space(2f)).border(1.dp, MaterialTheme.colorScheme.outline, RoundedCornerShape(16.dp))
                .padding(horizontal = space(1.5f), vertical = space(0.5f)).testTag("phone-call-${entry.call.id}"),
              style = MaterialTheme.typography.bodySmall,
              textAlign = TextAlign.Center,
            )
          }
        }
      }
    }
    HorizontalDivider()
    Column(Modifier.fillMaxWidth().padding(space(2f)), verticalArrangement = Arrangement.spacedBy(space(1f))) {
      if (thread.optedOut) {
        NoticeBanner("This person texted STOP. You can text them again after they text START.", StatusTone.INFO)
      } else {
        val templates = shared.status.settings.templates
        val site = shared.site(shared.status.number?.hostId)
        OutlinedTextField(
          value = draft,
          onValueChange = { draft = it.take(PHONE_MAX_BODY_CHARS) },
          label = { Text("Message") },
          minLines = 2,
          modifier = Modifier.fillMaxWidth().testTag("phone-message"),
        )
        Row(verticalAlignment = Alignment.CenterVertically) {
          Box {
            TextButton(onClick = { replies = true }, enabled = templates.isNotEmpty(), modifier = Modifier.testTag("phone-saved-replies")) { Text("Saved replies") }
            DropdownMenu(expanded = replies, onDismissRequest = { replies = false }) {
              for (template in templates) {
                DropdownMenuItem(
                  text = { Text(template.label) },
                  onClick = {
                    val filled = fillPhoneTemplate(template.body, shared.siteLink(site), site?.name)
                    draft = listOf(draft.trim(), filled).filter { it.isNotEmpty() }.joinToString(" ")
                    replies = false
                  },
                )
              }
            }
          }
          Spacer(Modifier.weight(1f))
          Button(
            onClick = {
              if (draft.isBlank()) return@Button
              sending = true
              scope.launch {
                try {
                  shared.api.send(draft, threadId = thread.id)
                  draft = ""
                  load()
                  onChanged()
                } catch (error: Exception) {
                  if (error is kotlinx.coroutines.CancellationException) throw error
                  notice = problemMessage(error) to StatusTone.ERROR
                } finally {
                  sending = false
                }
              }
            },
            enabled = !sending && draft.isNotBlank(),
            modifier = Modifier.testTag("phone-send"),
          ) { Text("Send") }
        }
      }
    }
  }
}

/** One text: the team's on the right in the primary fill, the customer's on the left, its pictures as links, and the time. */
@Composable
private fun PhoneBubble(message: PhoneMessage) {
  val outbound = message.direction == "outbound"
  val colors = MaterialTheme.colorScheme
  val uri = LocalUriHandler.current
  Box(Modifier.fillMaxWidth(), contentAlignment = if (outbound) Alignment.CenterEnd else Alignment.CenterStart) {
    Column(
      Modifier.widthIn(max = 520.dp)
        .background(if (outbound) colors.primary else colors.surfaceVariant, RoundedCornerShape(8.dp))
        .padding(horizontal = space(1.5f), vertical = space(1f))
        .testTag("phone-message-${message.id}"),
      verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
      val ink = if (outbound) colors.onPrimary else colors.onSurface
      Text(message.body, style = MaterialTheme.typography.bodyMedium, color = ink)
      message.mediaUrls.forEachIndexed { index, link ->
        Text(
          "Picture ${index + 1}",
          Modifier.clickable { runCatching { uri.openUri(link) } }.testTag("phone-picture-${message.id}-$index"),
          style = MaterialTheme.typography.labelSmall.copy(textDecoration = TextDecoration.Underline),
          color = ink,
        )
      }
      Text(message.line(), style = MaterialTheme.typography.labelSmall, color = ink.copy(alpha = 0.8f), maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
  }
}

/** New text: To and Message, then Send, which opens the conversation it starts. */
@Composable
private fun PhoneNewTextSheet(onDismiss: () -> Unit, send: suspend (String, String) -> Unit) {
  val scope = rememberCoroutineScope()
  val busy = remember { Busy() }
  var to by remember { mutableStateOf("") }
  var body by remember { mutableStateOf("") }
  FormSheet(
    "New text", busy, onDismiss = onDismiss,
    onConfirm = { busy.run(scope, onDone = onDismiss) { send(to, body) } },
    confirmLabel = "Send", confirmEnabled = to.isNotBlank() && body.isNotBlank(), workingLabel = "Send",
  ) {
    Column(verticalArrangement = Arrangement.spacedBy(space(1.5f))) {
      OutlinedTextField(
        to, { to = it }, label = { Text("To") }, placeholder = { Text("(830) 555-0142") }, singleLine = true,
        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Phone), modifier = Modifier.fillMaxWidth().testTag("phone-new-to"),
      )
      OutlinedTextField(
        body, { body = it.take(PHONE_MAX_BODY_CHARS) }, label = { Text("Message") }, minLines = 3,
        modifier = Modifier.fillMaxWidth().testTag("phone-new-message"),
      )
    }
  }
}

/** A conversation opened on its own (`business-phone.conversation`, the `thread` param): the status read first. */
@Composable
fun PhoneConversationScreen(context: NativePluginContext, threadId: String) {
  val orgId = context.orgId ?: return
  val api = remember(orgId, context.api) { PhoneApi(context.api, orgId) }
  val (loaded, reload) = rememberPhoneStatus(api)
  val sites = rememberPhoneSites(context)
  when (loaded) {
    PhoneLoaded.Loading -> SkeletonList(rows = 5, modifier = Modifier.padding(space(2f)))
    is PhoneLoaded.Refused -> EmptyState("Could not load this conversation", body = loaded.error.message, icon = AglynIcons.named("forum"))
    is PhoneLoaded.Ready -> PhoneConversationView(
      PhoneSectionContext(context, api, loaded.status, sites, reload) { context.navigate(it.screen) }, threadId,
      onArchived = { context.back() }, onChanged = {},
    )
  }
}

/*---------- calls ----------*/

/**
 * Calls: every call to and from the business number, newest first, with each voicemail's transcript, and Call, which
 * rings the member's own cell and connects them to the customer from the business number.
 */
@Composable
fun PhoneCallsSection(shared: PhoneSectionContext) {
  val number = shared.status.number
  if (number == null) {
    PhoneNeedsNumber("Choose your business number on Setup, and its calls will show here.") { shared.open(PhoneSection.SETUP) }
    return
  }
  var calls by remember { mutableStateOf<List<PhoneCall>?>(null) }
  var notice by remember { mutableStateOf<Pair<String, StatusTone>?>(null) }
  var dialing by remember { mutableStateOf(false) }
  suspend fun load() {
    try {
      calls = shared.api.calls()
    } catch (error: Exception) {
      if (error is kotlinx.coroutines.CancellationException) throw error
      notice = problemMessage(error) to StatusTone.ERROR
      if (calls == null) calls = emptyList()
    }
  }
  LaunchedEffect(Unit) { load() }
  Column(Modifier.fillMaxSize()) {
    notice?.let { NoticeBanner(it.first, it.second, Modifier.padding(horizontal = space(2f), vertical = space(1f))) }
    PhoneHeader("Calls", formatPhoneForDisplay(number.e164)) {
      Button(onClick = { dialing = true }, modifier = Modifier.testTag("phone-call")) { Text("Call") }
    }
    val rows = calls
    when {
      rows == null -> SkeletonList(rows = 6)
      rows.isEmpty() -> Text("No calls yet.", Modifier.padding(space(2f)), style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
      else -> LazyColumn(Modifier.fillMaxSize().testTag("phone-calls")) {
        items(rows, key = { it.id }) { call ->
          AglynListItem(
            title = call.contactName ?: formatPhoneForDisplay(call.theirs),
            supporting = listOfNotNull(
              if (call.contactName != null) formatPhoneForDisplay(call.theirs) else null,
              call.whatHappened,
              call.voicemailLine,
            ).joinToString("\n"),
            supportingMaxLines = 6,
            trailing = { Text(formatPhoneTime(call.startedAtMs), style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1) },
            modifier = Modifier.testTag("phone-call-${call.id}"),
          )
        }
      }
    }
  }
  if (dialing) {
    PhoneCallSheet(shared.status.myCell.orEmpty(), onDismiss = { dialing = false }) { to, cell ->
      shared.api.placeCall(to, cell, number.id)
      notice = "Your phone is ringing. Answer it to be connected." to StatusTone.SUCCESS
      load()
    }
  }
}

/** Call from your business number: the number to call and the member's own cell, which rings first. */
@Composable
private fun PhoneCallSheet(initialCell: String, onDismiss: () -> Unit, call: suspend (String, String) -> Unit) {
  val scope = rememberCoroutineScope()
  val busy = remember { Busy() }
  var to by remember { mutableStateOf("") }
  var cell by remember { mutableStateOf(initialCell) }
  FormSheet(
    "Call from your business number", busy, onDismiss = onDismiss,
    onConfirm = { busy.run(scope, onDone = onDismiss) { call(to, cell) } },
    confirmLabel = "Call", confirmEnabled = to.isNotBlank() && cell.isNotBlank(), workingLabel = "Call",
  ) {
    Column(verticalArrangement = Arrangement.spacedBy(space(1.5f))) {
      Text(
        "Phone rings your cell first. When you answer, it calls the customer, and they see your business number.",
        style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant,
      )
      OutlinedTextField(to, { to = it }, label = { Text("Number to call") }, singleLine = true, modifier = Modifier.fillMaxWidth().testTag("phone-call-to"))
      OutlinedTextField(cell, { cell = it }, label = { Text("Your cell") }, singleLine = true, modifier = Modifier.fillMaxWidth().testTag("phone-call-cell"))
    }
  }
}
