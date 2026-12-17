package com.aglyn.plugins.businessphone

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Checkbox
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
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
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import com.aglyn.ui.ActionDialog
import com.aglyn.ui.AglynListItem
import com.aglyn.ui.Busy
import com.aglyn.ui.ChipOption
import com.aglyn.ui.ChoiceChipRow
import com.aglyn.ui.FieldEditor
import com.aglyn.ui.FieldKind
import com.aglyn.ui.FieldOption
import com.aglyn.ui.FieldSpec
import com.aglyn.ui.FormSheet
import com.aglyn.ui.NoticeBanner
import com.aglyn.ui.OutlinedButton
import com.aglyn.ui.SectionCard
import com.aglyn.ui.StatusChip
import com.aglyn.ui.StatusTone
import com.aglyn.ui.SwitchRow
import com.aglyn.ui.TextButton
import com.aglyn.ui.problemMessage
import com.aglyn.ui.space
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch

/** A text field with the console's label, its placeholder and helper text. */
@Composable
internal fun PhoneTextField(
  label: String,
  value: String,
  onChange: (String) -> Unit,
  modifier: Modifier = Modifier,
  enabled: Boolean = true,
  placeholder: String? = null,
  helper: String? = null,
  multiline: Boolean = false,
  keyboard: KeyboardType = KeyboardType.Text,
) {
  OutlinedTextField(
    value = value,
    onValueChange = onChange,
    label = { Text(label) },
    placeholder = placeholder?.let { { Text(it) } },
    supportingText = helper?.let { { Text(it) } },
    enabled = enabled,
    singleLine = !multiline,
    minLines = if (multiline) 2 else 1,
    keyboardOptions = KeyboardOptions(keyboardType = keyboard),
    modifier = modifier.fillMaxWidth().testTag("phone-field-${label.lowercase().replace(' ', '-')}"),
  )
}

/** Runs one Setup action: the done words on success, the route's words on a refusal. */
private fun phoneRun(scope: CoroutineScope, busy: Busy, notice: (Pair<String, StatusTone>) -> Unit, done: String? = null, block: suspend () -> Unit) {
  busy.busy = true
  scope.launch {
    try {
      block()
      if (done != null) notice(done to StatusTone.SUCCESS)
    } catch (error: Exception) {
      if (error is kotlinx.coroutines.CancellationException) throw error
      notice(problemMessage(error) to StatusTone.ERROR)
    } finally {
      busy.busy = false
    }
  }
}

/*---------- setup ----------*/

/**
 * Setup: the business number (choose one, or move an existing one in), its texting registration, and releasing it.
 * Owners and admins only (the route's `phone.manage` answer, `canManage`); everyone else reads where it stands.
 */
@Composable
fun PhoneSetupSection(shared: PhoneSectionContext) {
  var notice by remember { mutableStateOf<Pair<String, StatusTone>?>(null) }
  val status = shared.status
  Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(space(2f)), verticalArrangement = Arrangement.spacedBy(space(2f))) {
    notice?.let { NoticeBanner(it.first, it.second) }
    if (!status.configured) NoticeBanner("Phone is not connected to the phone company on this server yet.", StatusTone.WARNING)
    val number = status.number
    if (number != null) {
      PhoneNumberCard(shared, number) { notice = it }
      androidx.compose.runtime.key(status.complianceStatus ?: "draft") { PhoneComplianceCard(shared, number) { notice = it } }
    } else {
      PhoneChooseNumberCard(shared) { notice = it }
    }
    PhonePortCard(shared) { notice = it }
  }
}

@Composable
private fun PhoneChooseNumberCard(shared: PhoneSectionContext, notice: (Pair<String, StatusTone>) -> Unit) {
  val scope = rememberCoroutineScope()
  val busy = remember { Busy() }
  var kind by remember { mutableStateOf("local") }
  var areaCode by remember { mutableStateOf("") }
  var results by remember { mutableStateOf<List<PhoneAvailableNumber>?>(null) }
  var picked by remember { mutableStateOf<PhoneAvailableNumber?>(null) }
  var hostId by remember(shared.sites) { mutableStateOf(shared.sites.firstOrNull()?.id.orEmpty()) }
  var label by remember { mutableStateOf("Front desk") }
  SectionCard("Choose your business number") {
    Column(verticalArrangement = Arrangement.spacedBy(space(1.5f))) {
      Text(
        "Your Phone add-on includes one number. Customers call and text it, and your team answers here. Already have a number customers know? Move it in below instead.",
        style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant,
      )
      if (!shared.status.canManage) {
        NoticeBanner("Only owners and admins can choose the number.", StatusTone.INFO)
      } else {
        ChoiceChipRow(listOf(ChipOption("local", "Local"), ChipOption("tollFree", "Toll-free")), kind, {
          kind = it
          results = null
          picked = null
        }, Modifier.testTag("phone-number-kind"))
        if (kind == "local") {
          PhoneTextField("Area code", areaCode, { areaCode = it.filter(Char::isDigit).take(3) }, keyboard = KeyboardType.Number)
        }
        OutlinedButton(
          onClick = {
            phoneRun(scope, busy, notice) {
              picked = null
              results = shared.api.searchNumbers(kind, areaCode)
            }
          },
          enabled = !busy.busy,
          modifier = Modifier.testTag("phone-find-numbers"),
        ) { Text("Find numbers") }
        results?.let { found ->
          if (found.isEmpty()) {
            Text("No numbers matched. Try another area code.", style = MaterialTheme.typography.bodyMedium)
          } else {
            for (one in found) {
              AglynListItem(
                title = formatPhoneForDisplay(one.e164),
                supporting = listOfNotNull(one.locality, one.region).filter { it.isNotEmpty() }.joinToString(", ").ifEmpty { null },
                selected = picked?.e164 == one.e164,
                onClick = { picked = one },
                modifier = Modifier.testTag("phone-available-${one.e164}"),
              )
            }
          }
        }
        picked?.let { choice ->
          FieldEditor(
            FieldSpec("phone-number-site", "Site it answers for", FieldKind.SELECT, options = shared.sites.map { FieldOption(it.id, it.name) }, emptyLabel = null),
            hostId, { hostId = it },
          )
          PhoneTextField("Name in the inbox", label, { label = it })
          Button(
            onClick = {
              phoneRun(scope, busy, notice, "${formatPhoneForDisplay(choice.e164)} is your business number.") {
                shared.api.buyNumber(choice.e164, kind, hostId, label)
                shared.reload()
              }
            },
            enabled = !busy.busy && hostId.isNotEmpty(),
            modifier = Modifier.testTag("phone-use-number"),
          ) { Text("Use ${formatPhoneForDisplay(choice.e164)}") }
        }
      }
    }
  }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun PhoneNumberCard(shared: PhoneSectionContext, number: PhoneNumber, notice: (Pair<String, StatusTone>) -> Unit) {
  val scope = rememberCoroutineScope()
  val busy = remember { Busy() }
  var confirming by remember { mutableStateOf(false) }
  SectionCard(
    "Business number",
    action = if (shared.status.canManage) {
      { TextButton(onClick = { confirming = true }, colors = ButtonDefaults.textButtonColors(contentColor = MaterialTheme.colorScheme.error), modifier = Modifier.testTag("phone-release")) { Text("Release") } }
    } else null,
  ) {
    Column(verticalArrangement = Arrangement.spacedBy(space(1f))) {
      Text(formatPhoneForDisplay(number.e164), style = MaterialTheme.typography.titleLarge, modifier = Modifier.testTag("phone-business-number"))
      FlowRow(horizontalArrangement = Arrangement.spacedBy(space(1f))) {
        StatusChip(if (number.kind == "tollFree") "Toll-free" else "Local")
        StatusChip(number.label)
        shared.site(number.hostId)?.let { StatusChip(it.name) }
      }
    }
  }
  if (confirming) {
    ActionDialog(
      title = "Release this number?",
      confirmLabel = "Release",
      dismissLabel = "Keep it",
      destructive = true,
      busy = busy.busy,
      body = "${formatPhoneForDisplay(number.e164)} goes back to the phone company. Calls and texts to it stop reaching you, and you may not be able to get it back. Your conversations stay here.",
      onDismiss = { confirming = false },
      onConfirm = {
        phoneRun(scope, busy, notice, "The number was released.") {
          shared.api.releaseNumber(number.id)
          confirming = false
          shared.reload()
        }
      },
    )
  }
}

@Composable
private fun PhoneComplianceCard(shared: PhoneSectionContext, number: PhoneNumber, notice: (Pair<String, StatusTone>) -> Unit) {
  val scope = rememberCoroutineScope()
  val busy = remember { Busy() }
  var form by remember { mutableStateOf(PhoneComplianceForm.editing(shared.status.complianceForm, number.kind)) }
  val saved = shared.status.complianceStatus
  val locked = saved in setOf("submitted", "in-review", "approved")
  val editable = !locked && shared.status.canManage
  val missing = missingComplianceFields(form)
  SectionCard(
    "Texting registration",
    action = if (locked && shared.status.canManage) {
      {
        TextButton(
          onClick = { phoneRun(scope, busy, notice) { shared.api.refreshCompliance(); shared.reload() } },
          enabled = !busy.busy,
          modifier = Modifier.testTag("phone-compliance-check"),
        ) { Text("Check status") }
      }
    } else null,
  ) {
    Column(verticalArrangement = Arrangement.spacedBy(space(1.5f))) {
      Text(PHONE_COMPLIANCE_STATUS_WORDS[saved ?: "draft"].orEmpty(), style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
      Text(
        if (number.kind == "tollFree") "US carriers deliver texts from a toll-free number once it is verified. Verification usually takes a few business days."
        else "US carriers deliver texts from a local number once your business is registered (A2P 10DLC). Registration usually takes one to two weeks. Sole proprietors without an EIN should use a toll-free number.",
        style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant,
      )
      if (saved == "rejected" && !shared.status.rejectionReason.isNullOrEmpty()) NoticeBanner(shared.status.rejectionReason, StatusTone.ERROR)
      PhoneTextField("Legal business name", form.legalBusinessName, { form = form.copy(legalBusinessName = it) }, enabled = editable)
      FieldEditor(
        FieldSpec("phone-business-type", "Business type", FieldKind.SELECT, options = PHONE_BUSINESS_TYPES.map { FieldOption(it.first, it.second) }, emptyLabel = null),
        form.businessType, { form = form.copy(businessType = it) }, enabled = editable,
      )
      PhoneTextField("EIN", form.ein, { form = form.copy(ein = it) }, enabled = editable)
      PhoneTextField("Website", form.website, { form = form.copy(website = it) }, enabled = editable, keyboard = KeyboardType.Uri)
      PhoneTextField("Street address", form.street, { form = form.copy(street = it) }, enabled = editable)
      PhoneTextField("City", form.city, { form = form.copy(city = it) }, enabled = editable)
      PhoneTextField("State", form.region, { form = form.copy(region = it) }, enabled = editable)
      PhoneTextField("ZIP code", form.postalCode, { form = form.copy(postalCode = it) }, enabled = editable)
      PhoneTextField("Contact first name", form.contactFirstName, { form = form.copy(contactFirstName = it) }, enabled = editable)
      PhoneTextField("Contact last name", form.contactLastName, { form = form.copy(contactLastName = it) }, enabled = editable)
      PhoneTextField("Contact email", form.contactEmail, { form = form.copy(contactEmail = it) }, enabled = editable, keyboard = KeyboardType.Email)
      PhoneTextField("Contact phone", form.contactPhone, { form = form.copy(contactPhone = it) }, enabled = editable, keyboard = KeyboardType.Phone)
      PhoneTextField(
        "What your texts are for", form.useCaseDescription, { form = form.copy(useCaseDescription = it) }, enabled = editable, multiline = true,
        placeholder = "Answering customer questions, booking and reservation reminders, waiver links.",
      )
      PhoneTextField(
        "How customers agree to texts", form.optInDescription, { form = form.copy(optInDescription = it) }, enabled = editable, multiline = true,
        placeholder = "Customers text our number first, or give us their number at checkout and agree to texts.",
      )
      for (index in 0..1) {
        PhoneTextField("Example text ${index + 1}", form.sampleMessages.getOrElse(index) { "" }, { value ->
          val samples = form.sampleMessages.toMutableList()
          while (samples.size <= index) samples.add("")
          samples[index] = value
          form = form.copy(sampleMessages = samples)
        }, enabled = editable)
      }
      if (editable) {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(space(1f), Alignment.End)) {
          TextButton(
            onClick = { phoneRun(scope, busy, notice, "Saved.") { shared.api.saveCompliance(form, false); shared.reload() } },
            enabled = !busy.busy,
            modifier = Modifier.testTag("phone-compliance-save"),
          ) { Text("Save draft") }
          Button(
            onClick = { phoneRun(scope, busy, notice, "Sent to the carriers.") { shared.api.saveCompliance(form, true); shared.reload() } },
            enabled = !busy.busy && missing.isEmpty(),
            modifier = Modifier.testTag("phone-compliance-submit"),
          ) { Text("Submit registration") }
        }
      }
      if (!locked && missing.isNotEmpty()) {
        Text("Still needed: ${missing.joinToString(", ")}.", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
      }
    }
  }
}

@Composable
private fun PhonePortCard(shared: PhoneSectionContext, notice: (Pair<String, StatusTone>) -> Unit) {
  var moving by remember { mutableStateOf(false) }
  SectionCard(
    "Move a number you already have",
    action = if (shared.status.canManage) {
      { TextButton(onClick = { moving = true }, modifier = Modifier.testTag("phone-move-number")) { Text("Move a number") } }
    } else null,
  ) {
    Column(verticalArrangement = Arrangement.spacedBy(space(1f))) {
      Text(
        "Keep the number your customers already call. Moving it from your current carrier usually takes one to three weeks, and calls keep reaching you there until the day it moves.",
        style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant,
      )
      for (port in shared.status.ports) Text(port.line, style = MaterialTheme.typography.bodyMedium)
    }
  }
  if (moving) {
    PhonePortSheet(shared.sites, onDismiss = { moving = false }) { fields ->
      shared.api.requestPort(fields)
      notice("Move requested. The phone company emails you as it goes." to StatusTone.SUCCESS)
      shared.reload()
    }
  }
}

@Composable
private fun PhonePortSheet(sites: List<PhoneSite>, onDismiss: () -> Unit, request: suspend (Map<String, Any?>) -> Unit) {
  val scope = rememberCoroutineScope()
  val busy = remember { Busy() }
  var number by remember { mutableStateOf("") }
  var holder by remember { mutableStateOf("") }
  var carrier by remember { mutableStateOf("") }
  var account by remember { mutableStateOf("") }
  var pin by remember { mutableStateOf("") }
  var street by remember { mutableStateOf("") }
  var city by remember { mutableStateOf("") }
  var region by remember { mutableStateOf("") }
  var postalCode by remember { mutableStateOf("") }
  var hostId by remember { mutableStateOf(sites.firstOrNull()?.id.orEmpty()) }
  FormSheet(
    "Move a number you already have", busy, onDismiss = onDismiss,
    onConfirm = {
      busy.run(scope, onDone = onDismiss) {
        request(
          mapOf(
            "numbers" to listOf(number), "accountHolderName" to holder, "currentCarrier" to carrier, "accountNumber" to account,
            "pin" to pin, "hostId" to hostId,
            "serviceAddress" to mapOf("street" to street, "city" to city, "region" to region, "postalCode" to postalCode, "country" to "US"),
          ),
        )
      }
    },
    confirmLabel = "Request the move", workingLabel = "Request the move",
    confirmEnabled = number.isNotEmpty() && holder.isNotEmpty() && account.isNotEmpty() && carrier.isNotEmpty(),
  ) {
    Column(verticalArrangement = Arrangement.spacedBy(space(1.5f))) {
      Text(
        "Enter the details exactly as your current carrier’s bill shows them. The transfer PIN is sent to the phone company once and is not stored.",
        style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant,
      )
      PhoneTextField("Number to move", number, { number = it }, keyboard = KeyboardType.Phone)
      PhoneTextField("Account holder name", holder, { holder = it })
      PhoneTextField("Current carrier", carrier, { carrier = it })
      PhoneTextField("Account number", account, { account = it })
      PhoneTextField("Transfer PIN", pin, { pin = it })
      PhoneTextField("Service street address", street, { street = it })
      PhoneTextField("City", city, { city = it })
      PhoneTextField("State", region, { region = it })
      PhoneTextField("ZIP code", postalCode, { postalCode = it })
      FieldEditor(
        FieldSpec("phone-port-site", "Site it answers for", FieldKind.SELECT, options = sites.map { FieldOption(it.id, it.name) }, emptyLabel = null),
        hostId, { hostId = it },
      )
    }
  }
}

/*---------- settings ----------*/

/**
 * Settings: business hours, the cells calls forward to, how long they ring, what callers hear, the missed-call text,
 * and saved replies. Everything is read-only without `phone.manage` (`canManage`).
 */
@Composable
fun PhoneSettingsSection(shared: PhoneSectionContext) {
  val scope = rememberCoroutineScope()
  val busy = remember { Busy() }
  var settings by remember { mutableStateOf(shared.status.settings) }
  var forwardText by remember { mutableStateOf(shared.status.settings.forwardTo.joinToString(", ")) }
  var ringText by remember { mutableStateOf(shared.status.settings.ringSeconds.let { if (it % 1.0 == 0.0) it.toLong().toString() else it.toString() }) }
  var notice by remember { mutableStateOf<Pair<String, StatusTone>?>(null) }
  val locked = !shared.status.canManage
  Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(space(2f)), verticalArrangement = Arrangement.spacedBy(space(2f))) {
    notice?.let { NoticeBanner(it.first, it.second) }
    SectionCard("Business hours") {
      Column(verticalArrangement = Arrangement.spacedBy(space(1f))) {
        Text(if (settings.hours.isEmpty()) "Always open" else settings.timeZone, style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        Text(
          "During hours, calls ring the cells below. Outside them, callers hear your closed message and can leave a voicemail. With no days ticked, the number is always open.",
          style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        PhoneTextField("Time zone", settings.timeZone, { settings = settings.copy(timeZone = it) }, enabled = !locked)
        PHONE_DAYS.forEachIndexed { day, name ->
          val span = settings.span(day)
          // The day and its tick on one line, its hours under it: a phone is too narrow for both time fields beside the day.
          Column(verticalArrangement = Arrangement.spacedBy(space(0.5f))) {
            Row(verticalAlignment = Alignment.CenterVertically) {
              Checkbox(
                checked = span != null,
                onCheckedChange = { on -> settings = settings.withSpan(day, if (on) PhoneOpenSpan(day, 9 * 60, 17 * 60) else null) },
                enabled = !locked,
                modifier = Modifier.testTag("phone-day-$day"),
              )
              Text(name, Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium)
              if (span == null) {
                Text("Closed", style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
              }
            }
            if (span != null) {
              Row(horizontalArrangement = Arrangement.spacedBy(space(1f))) {
                FieldEditor(
                  FieldSpec("phone-opens-$day", "Opens", FieldKind.TIME), toClock(span.openMinute),
                  { settings = settings.withSpan(day, span.copy(openMinute = fromClock(it))) }, Modifier.weight(1f), enabled = !locked,
                )
                FieldEditor(
                  FieldSpec("phone-closes-$day", "Closes", FieldKind.TIME), toClock(span.closeMinute),
                  { settings = settings.withSpan(day, span.copy(closeMinute = fromClock(it))) }, Modifier.weight(1f), enabled = !locked,
                )
              }
            }
          }
        }
      }
    }
    SectionCard("Calls") {
      Column(verticalArrangement = Arrangement.spacedBy(space(1.5f))) {
        PhoneTextField(
          "Ring these cell phones", forwardText, { text ->
            forwardText = text
            settings = settings.copy(forwardTo = text.split(',').map { it.trim() }.filter { it.isNotEmpty() })
          },
          enabled = !locked, keyboard = KeyboardType.Phone,
          helper = "Up to five US or Canadian numbers, separated by commas. Every one rings at once; the first to answer takes the call.",
        )
        PhoneTextField(
          "Seconds to ring before voicemail", ringText, { text ->
            ringText = text
            // `Number(value)`: an empty field is 0, which the route raises to its floor.
            settings = settings.copy(ringSeconds = text.trim().let { if (it.isEmpty()) 0.0 else it.toDoubleOrNull() ?: settings.ringSeconds })
          },
          enabled = !locked, keyboard = KeyboardType.Number,
        )
        PhoneTextField("Voicemail greeting", settings.voicemailGreeting, { settings = settings.copy(voicemailGreeting = it) }, enabled = !locked, multiline = true)
        PhoneTextField("Closed message", settings.closedGreeting, { settings = settings.copy(closedGreeting = it) }, enabled = !locked, multiline = true)
        SwitchRow("Write out voicemails as text", settings.voicemailTranscription, { settings = settings.copy(voicemailTranscription = it) }, enabled = !locked)
        PhoneTextField(
          "Text a missed caller", settings.missedCallText, { settings = settings.copy(missedCallText = it) }, enabled = !locked, multiline = true,
          helper = "Sent from your number after a call nobody answered. Leave it empty to send nothing.",
        )
      }
    }
    SectionCard(
      "Saved replies",
      action = if (!locked) {
        {
          TextButton(
            onClick = {
              val id = "t" + com.aglyn.core.nowMillis().toString(36)
              settings = settings.copy(templates = settings.templates + PhoneTemplate(id, "New reply", ""))
            },
            modifier = Modifier.testTag("phone-add-reply"),
          ) { Text("Add reply") }
        }
      } else null,
    ) {
      Column(verticalArrangement = Arrangement.spacedBy(space(1.5f))) {
        Text(
          "Offered under the message box. {siteLink} becomes your site’s address and {businessName} its name. Paste your booking or waiver page’s link into a reply to send it in one tap.",
          style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        settings.templates.forEachIndexed { index, template ->
          fun update(next: PhoneTemplate) { settings = settings.copy(templates = settings.templates.mapIndexed { i, one -> if (i == index) next else one }) }
          Column(verticalArrangement = Arrangement.spacedBy(space(1f))) {
            Row(verticalAlignment = Alignment.CenterVertically) {
              PhoneTextField("Name", template.label, { update(template.copy(label = it)) }, Modifier.weight(1f), enabled = !locked)
              if (!locked) {
                TextButton(onClick = { settings = settings.copy(templates = settings.templates.filterIndexed { i, _ -> i != index }) }, modifier = Modifier.testTag("phone-remove-reply-$index")) {
                  Text("×")
                }
              }
            }
            PhoneTextField("Text", template.body, { update(template.copy(body = it)) }, enabled = !locked, multiline = true)
          }
        }
      }
    }
    if (!locked) {
      Row(Modifier.fillMaxWidth()) {
        Spacer(Modifier.weight(1f))
        Button(
          onClick = {
            phoneRun(scope, busy, { notice = it }, "Saved.") {
              settings = shared.api.saveSettings(settings)
              forwardText = settings.forwardTo.joinToString(", ")
              shared.reload()
            }
          },
          enabled = !busy.busy,
          modifier = Modifier.testTag("phone-save-settings"),
        ) { Text("Save settings") }
      }
    }
  }
}
