package com.aglyn.plugins.commerce.pos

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
import androidx.compose.foundation.layout.Row
import androidx.compose.material3.Button
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.aglyn.core.ConsoleApiError
import com.aglyn.core.HostedPageReturn
import com.aglyn.hardware.CardCollector
import com.aglyn.hardware.CardCollectorKind
import com.aglyn.hardware.CardCollectorState
import com.aglyn.hardware.DeviceReader
import com.aglyn.hardware.ReaderDiscovery
import com.aglyn.hardware.deviceReaders
import com.aglyn.hardware.CardReaderSessionSource
import com.aglyn.hardware.CardReaderSetupError
import com.aglyn.hardware.DeviceReaderControls
import com.aglyn.pluginhost.NativePluginContext
import com.aglyn.ui.ActionDialog
import com.aglyn.ui.OutlinedButton
import com.aglyn.ui.SelectField
import com.aglyn.ui.SelectOption
import com.aglyn.ui.AglynIcons
import com.aglyn.ui.AglynListItem
import com.aglyn.ui.NoticeBanner
import com.aglyn.ui.SectionCard
import com.aglyn.ui.SkeletonList
import com.aglyn.ui.StatusChip
import com.aglyn.ui.StatusTone
import com.aglyn.ui.TextButton
import com.aglyn.ui.WithTooltip
import com.aglyn.ui.space
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.launch
import kotlin.math.roundToInt

/**
 * The register's card readers: whether this store can take cards at all,
 * this device's own reader (Tap to Pay or Bluetooth, through the Stripe
 * Terminal SDK) and the smart readers on the counter, paired and removed
 * here through the readers route the console's card uses.
 */
@Composable
fun CardReadersScreen(context: NativePluginContext) {
  val hostId = context.hostId ?: return
  var refresh by remember { mutableIntStateOf(0) }
  var readiness by remember { mutableStateOf<Load<TerminalReadiness>>(Load.Loading) }
  var pos by remember { mutableStateOf<PosContext?>(null) }
  // Back from Stripe (AGL-4061): what Stripe said last, whether it is being asked now, the run that asks, whether a run is
  // going (it may be waiting between asks), and whether the last one ran out while Stripe was still checking.
  var paymentsStatus by remember { mutableStateOf<PaymentsSetupStatus?>(null) }
  var checkingPayments by remember { mutableStateOf(false) }
  var paymentsRecheck by remember { mutableIntStateOf(0) }
  var paymentsRechecking by remember { mutableStateOf(false) }
  var paymentsWaitedOut by remember { mutableStateOf(false) }
  var settingUpPayments by remember { mutableStateOf(false) }
  LaunchedEffect(hostId, refresh) {
    readiness = Load.Loading
    readiness = try {
      val value = CommerceTerminalConnection(context.api).readiness(hostId)
      // Not ready, with a Stripe account: what was stored may be older than what Stripe says now, so Stripe is asked once
      // (the row says Checking… meanwhile, never a stale Needed), and kept asking while it is still checking.
      if (value.asksStripeOnOpen && !paymentsRechecking && !settingUpPayments) {
        checkingPayments = true
        paymentsRecheck++
      }
      Load.Ready(value)
    } catch (error: Throwable) {
      if (error is CancellationException) throw error
      Load.Failed(
        (error as? CardReaderSetupError)?.message
          ?: if (error is ConsoleApiError && error.status != 0) error.message else "Card readers could not be checked. Check the connection and try again.",
      )
    }
    pos = runCatching { ConsolePosSaleApi(context.api, hostId).context() }.getOrNull()
  }
  var registers by remember { mutableStateOf<List<PosRegister>>(emptyList()) }
  LaunchedEffect(hostId) {
    registers = try {
      sortRegisters(context.firestore.page(registersQuery(hostId)).docs.map(::posRegisterFrom))
    } catch (error: Throwable) {
      if (error is CancellationException) throw error
      emptyList()
    }
  }
  val collector = context.peripherals.cardCollector
  val maySetUpDevices = com.aglyn.pluginhost.rememberMemberPermissions(context).can(READER_ADDRESS_PERMISSION)
  val uri = LocalUriHandler.current
  val scope = rememberCoroutineScope()
  var addingAddress by remember { mutableStateOf(false) }
  var paymentsSetupError by remember { mutableStateOf<String?>(null) }
  val window = LocalWindowInfo.current
  val focused = window.isWindowFocused
  // Stripe's answer, asked again whenever the owner may have just finished its form, and for as long as Stripe is still
  // checking while the screen is on view in the foreground: leaving the screen or the app ends it, and coming back to the
  // app starts it again.
  LaunchedEffect(hostId, paymentsRecheck, focused) {
    if (paymentsRecheck == 0 || !focused || settingUpPayments) {
      checkingPayments = false
      return@LaunchedEffect
    }
    val setup = PaymentsSetupApi(context.api, hostId)
    val connection = CommerceTerminalConnection(context.api)
    paymentsRechecking = true
    paymentsWaitedOut = false
    try {
      val end = recheckPayments(
        sync = { setup.sync() },
        readiness = { connection.readiness(hostId) },
        onChecking = { checkingPayments = it },
        onStatus = { paymentsStatus = it },
        onReadiness = { readiness = Load.Ready(it) },
      )
      paymentsWaitedOut = end == PaymentsRecheckEnd.WAITED_OUT
    } finally {
      paymentsRechecking = false
    }
  }
  // The app back in the foreground with payments not ready: the owner may have finished Stripe's form elsewhere.
  LaunchedEffect(hostId, window) {
    snapshotFlow { window.isWindowFocused }.drop(1)
      .filter { it && !settingUpPayments && (readiness as? Load.Ready)?.value?.merchantReady == false }
      .collect { paymentsRecheck++ }
  }
  // Sales tax may have been decided elsewhere meanwhile (AGL-4061). Back from the Taxes screen this screen is drawn
  // again, which reads the store again.
  LaunchedEffect(hostId, window) {
    snapshotFlow { window.isWindowFocused }.drop(1)
      .filter { it && (readiness as? Load.Ready)?.value?.tax?.needsDeciding == true }
      .collect { refresh++ }
  }
  val device by (collector?.state ?: remember { MutableStateFlow<CardCollectorState?>(null) }).collectAsState()

  Box(Modifier.fillMaxSize(), contentAlignment = Alignment.TopCenter) {
    Column(
      Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(horizontal = com.aglyn.ui.paneInset(), vertical = space(2f)).testTag("pos-card-readers"),
      verticalArrangement = Arrangement.spacedBy(space(2f)),
    ) {
      SectionCard("This store") {
        when (val ready = readiness) {
          Load.Loading -> SkeletonList(rows = 2)
          is Load.Failed -> NoticeBanner(ready.message, StatusTone.ERROR, action = { OutlinedButton(onClick = { refresh++ }) { Text("Try again") } })
          is Load.Ready -> {
            val value = ready.value
            Check("Card payments offered here", value.available, if (value.testMode) "Test mode: no real cards are charged." else null)
            val payments = PaymentsSetupLine.of(value.merchantReady, paymentsStatus, checkingPayments, paymentsWaitedOut)
            AglynListItem(
              title = "Payments set up",
              supporting = payments.detail,
              icon = AglynIcons.named(if (value.merchantReady) "check_circle" else "warning"),
              trailing = { StatusChip(payments.chip, payments.tone) },
              modifier = Modifier.testTag("payments-status"),
            )
            if (payments.offersCheckAgain) {
              AglynListItem(
                title = "Check again",
                icon = AglynIcons.named("refresh"),
                onClick = if (paymentsRechecking) null else { { paymentsRecheck++ } },
                modifier = Modifier.testTag("payments-check-again"),
              )
            }
            if (payments.offersSetUp) {
              // As the Apple app's row: Stripe's onboarding, on this device, for the store's owner (the route refuses anyone else).
              AglynListItem(
                title = "Set up payments",
                supporting = "With Stripe, on this device. Only the store’s owner can do this.",
                icon = AglynIcons.named("credit_card"),
                onClick = if (settingUpPayments) null else {
                  {
                    settingUpPayments = true
                    paymentsSetupError = null
                    scope.launch {
                      // Stripe's page hands back to this app when it is done (AGL-4061), which closes the secure
                      // browser tab; an expired link continues with a fresh one. However the tab closes, the store is
                      // then asked about again, with Stripe.
                      try {
                        val setup = PaymentsSetupApi(context.api, hostId)
                        var fresh = 0
                        while (true) {
                          val page = setup.setupPage(HostedPageReturn.returnToHere) ?: break
                          HostedPageReturn.expect()
                          uri.openUri(page)
                          val back = HostedPageReturn.await(snapshotFlow { window.isWindowFocused })
                          if (!HostedPageReturn.asksRefresh(back) || fresh >= PAYMENTS_SETUP_REFRESH_LIMIT) break
                          fresh++
                        }
                        paymentsRecheck++
                      } catch (failure: Throwable) {
                        if (failure is CancellationException) throw failure
                        paymentsSetupError = (failure as? ConsoleApiError)?.takeIf { it.status != 0 }?.message
                          ?: "Payments setup could not start. Check the connection and try again."
                      } finally {
                        settingUpPayments = false
                      }
                    }
                  }
                },
                modifier = Modifier.testTag("payments-set-up"),
              )
              paymentsSetupError?.let { NoticeBanner(it, StatusTone.ERROR) }
            }
            Check("Store address for card readers", value.locationReady, if (!value.locationReady) "Add the address card readers are used at." else null)
            if (offersReaderAddress(value.locationReady, maySetUpDevices)) {
              // Its own row, as Set up payments above: a phone has no room for a button beside the sentence.
              AglynListItem(
                title = "Add address",
                icon = AglynIcons.named("location_on"),
                onClick = { addingAddress = true },
                modifier = Modifier.testTag("reader-address-add"),
              )
            }
            // Whether the store has decided sales tax (AGL-4061): beside the payments rows, read from the same answer,
            // and never part of card readiness.
            SalesTaxRow.of(value.tax)?.let { tax ->
              AglynListItem(
                title = "Sales tax",
                supporting = tax.detail,
                // The whole sentence: a refusal says what the owner has to change, and two lines cut it before it does.
                supportingMaxLines = Int.MAX_VALUE,
                icon = AglynIcons.named(if (tax.ready) "check_circle" else "warning"),
                trailing = { StatusChip(tax.chip, tax.tone) },
                modifier = Modifier.testTag("sales-tax-status"),
              )
              if (tax.decides) {
                AglynListItem(
                  title = DECIDE_SALES_TAX_LABEL,
                  icon = AglynIcons.named("percent"),
                  onClick = { context.navigate(COMMERCE_TAX_SCREEN) },
                  modifier = Modifier.testTag("sales-tax-decide"),
                )
              }
            }
          }
        }
      }
      if (collector != null) DeviceReaderSection(context, hostId, collector, device)
      SmartReadersSection(
        api = remember(context.api, hostId) { ConsoleSmartReadersApi(context.api, hostId) },
        readers = pos?.readers.orEmpty(),
        registers = registers,
        loading = pos == null && readiness is Load.Loading,
        needsAddress = (readiness as? Load.Ready)?.value?.locationReady == false,
        onChanged = { refresh++ },
      )
      // What the smart readers show while idle (the console card's `PosReaderSplashSetting`); nothing where readers are
      // not offered.
      ReaderSplashSection(context, hostId)
    }
  }

  if (addingAddress) {
    ReaderAddressDialog(
      save = { address ->
        val connection = CommerceTerminalConnection(context.api)
        saveReaderAddress(address, { connection.registerLocation(hostId, it) }, collector?.deviceReaders, hostId, connection)
      },
      onDismiss = { addingAddress = false },
      onSaved = {
        addingAddress = false
        refresh++
      },
    )
  }
}

/**
 * Saves the store's reader address, then has this device's reader read the store again, so its notice that asked for
 * the address goes at once rather than at the next Find or Set up press.
 */
internal suspend fun saveReaderAddress(
  address: ReaderAddress,
  save: suspend (ReaderAddress) -> Unit,
  controls: DeviceReaderControls?,
  hostId: String,
  sessions: CardReaderSessionSource,
) {
  save(address)
  try {
    controls?.storeSetupChanged(hostId, sessions)
  } catch (error: Throwable) {
    // The address is saved; the reader's own Find or Set up reads the store again.
    if (error is CancellationException) throw error
  }
}

/**
 * The store's reader address on its own, for a store that takes cards on Tap to Pay or a Bluetooth reader and pairs
 * no smart reader: the same fields and checks as the pairing's address, saved as the store's Terminal Location.
 */
@Composable
private fun ReaderAddressDialog(save: suspend (ReaderAddress) -> Unit, onDismiss: () -> Unit, onSaved: () -> Unit) {
  val scope = rememberCoroutineScope()
  var address by remember { mutableStateOf(ReaderAddress("", "", "", "", "US")) }
  var busy by remember { mutableStateOf(false) }
  var error by remember { mutableStateOf<String?>(null) }
  ActionDialog(
    title = "Add address",
    body = "Where the reader is used. Stripe sets card readers up for this address's country.",
    icon = "location_on",
    confirmLabel = "Save",
    confirmEnabled = checkReaderAddress(address) == null,
    busy = busy,
    error = error,
    onDismiss = { if (!busy) onDismiss() },
    onConfirm = {
      busy = true
      error = null
      scope.launch {
        try {
          save(address)
          onSaved()
        } catch (failure: Throwable) {
          if (failure is CancellationException) throw failure
          error = setupFailureMessage(failure)
        } finally {
          busy = false
        }
      }
    },
  ) {
    ReaderAddressFields(address) { address = it }
  }
}

/** The address fields the pairing and the store's address share. */
@Composable
private fun ReaderAddressFields(address: ReaderAddress, onChange: (ReaderAddress) -> Unit) {
  OutlinedTextField(address.line1, { onChange(address.copy(line1 = it)) }, label = { Text("Street") }, singleLine = true, modifier = Modifier.fillMaxWidth().testTag("reader-street"))
  OutlinedTextField(address.city, { onChange(address.copy(city = it)) }, label = { Text("City") }, singleLine = true, modifier = Modifier.fillMaxWidth().testTag("reader-city"))
  // Two fields a row at most: three squeezed the labels onto two lines on a phone.
  Row(horizontalArrangement = Arrangement.spacedBy(space(1f))) {
    OutlinedTextField(address.state, { onChange(address.copy(state = it)) }, label = { Text("State") }, singleLine = true, modifier = Modifier.weight(1f).testTag("reader-state"))
    OutlinedTextField(address.postalCode, { onChange(address.copy(postalCode = it)) }, label = { Text("Postal code") }, singleLine = true, modifier = Modifier.weight(1f).testTag("reader-postal"))
  }
  OutlinedTextField(address.country, { onChange(address.copy(country = it.take(2).uppercase())) }, label = { Text("Country") }, supportingText = { Text("Two letters, like US") }, singleLine = true, modifier = Modifier.fillMaxWidth().testTag("reader-country"))
}

/**
 * This device's own reader: Tap to Pay on the device, or a Bluetooth reader
 * found nearby. Discovery, the pick and the connection run on the reader's
 * controls; the register's tender buttons follow the connection on their own.
 */
@Composable
private fun DeviceReaderSection(context: NativePluginContext, hostId: String, collector: CardCollector, device: CardCollectorState?) {
  val controls = collector.deviceReaders
  val discovery by controls.discovery.collectAsState()
  val connected by controls.connected.collectAsState()
  val update by controls.update.collectAsState()
  val scope = rememberCoroutineScope()
  val sessions = remember(context.api) { CommerceTerminalConnection(context.api) }
  var busy by remember { mutableStateOf(false) }
  fun run(block: suspend () -> Unit) {
    if (busy) return
    busy = true
    scope.launch {
      try {
        block()
      } finally {
        busy = false
      }
    }
  }

  SectionCard("This device") {
    Column(verticalArrangement = Arrangement.spacedBy(space(1f))) {
      when (val state = device) {
        is CardCollectorState.Connected -> AglynListItem(
          title = state.label,
          supporting = listOfNotNull(
            if (state.testMode) "Ready · test mode" else "Ready",
            connected?.batteryLevel?.let { "Battery ${(it * 100).roundToInt()}%" },
          ).joinToString(" · "),
          icon = AglynIcons.named(if (state.kind == CardCollectorKind.TAP_TO_PAY) "contactless" else "bluetooth"),
          trailing = {
            if (controls.kinds.isNotEmpty()) {
              OutlinedButton(onClick = { run { controls.disconnect() } }, enabled = !busy, modifier = Modifier.testTag("device-reader-disconnect")) {
                Text("Disconnect")
              }
            } else {
              StatusChip("Connected", StatusTone.SUCCESS)
            }
          },
        )
        is CardCollectorState.Unavailable -> AglynListItem(
          title = "Tap to Pay and Bluetooth readers",
          supporting = state.reason,
          icon = AglynIcons.named("contactless"),
          trailing = { StatusChip("Not available") },
        )
        CardCollectorState.Disconnected, null -> AglynListItem(
          title = "Not connected",
          supporting = if (controls.kinds.isEmpty()) "Open the register to connect this device's reader." else "Take cards on this device, or on a Bluetooth reader near it.",
          icon = AglynIcons.named("contactless"),
        )
      }
      update?.let { pending ->
        val progress = pending.progress
        if (progress != null) {
          Text("Updating the reader… keep it on and nearby.", style = MaterialTheme.typography.bodyMedium)
          LinearProgressIndicator(progress = { progress.toFloat() }, modifier = Modifier.fillMaxWidth())
        } else {
          NoticeBanner(
            if (pending.required) "This reader needs a software update before its next payment." else "A software update is ready for this reader.",
            if (pending.required) StatusTone.WARNING else StatusTone.INFO,
            action = { TextButton(onClick = { run { controls.installUpdate() } }, enabled = !busy) { Text("Install update") } },
          )
        }
      }
      // A store that was not ready (no reader address yet) can try again once it is.
      if (device !is CardCollectorState.Connected && controls.kinds.isNotEmpty()) {
        // Wraps on a phone, so a button keeps its label on one line.
        FlowRow(
          horizontalArrangement = Arrangement.spacedBy(space(1f)),
          verticalArrangement = Arrangement.spacedBy(space(1f)),
          modifier = Modifier.fillMaxWidth(),
        ) {
          if (CardCollectorKind.TAP_TO_PAY in controls.kinds) {
            Button(
              onClick = { scope.launch { controls.discover(CardCollectorKind.TAP_TO_PAY, hostId, sessions) } },
              enabled = !busy && discovery !is ReaderDiscovery.Searching,
              modifier = Modifier.testTag("device-reader-tap-to-pay"),
            ) { Text("Set up Tap to Pay") }
          }
          if (CardCollectorKind.BLUETOOTH in controls.kinds) {
            OutlinedButton(
              onClick = { scope.launch { controls.discover(CardCollectorKind.BLUETOOTH, hostId, sessions) } },
              enabled = !busy && discovery !is ReaderDiscovery.Searching,
              modifier = Modifier.testTag("device-reader-bluetooth"),
            ) { Text("Find Bluetooth readers") }
          }
        }
      }
      when (val found = discovery) {
        ReaderDiscovery.Idle -> Unit
        is ReaderDiscovery.Failed -> NoticeBanner(found.message, StatusTone.ERROR)
        is ReaderDiscovery.Searching -> {
          LinearProgressIndicator(modifier = Modifier.fillMaxWidth().semantics { contentDescription = "Looking for card readers" })
          // A search lasts until Stop or its timeout; a reader it lists can be connected meanwhile.
          ReaderChoices(found.found, enabled = !busy) { reader -> run { controls.connectTo(reader, hostId, sessions) } }
          TextButton(onClick = { scope.launch { controls.cancelDiscovery() } }) { Text("Stop looking") }
        }
        is ReaderDiscovery.Found -> {
          if (found.found.isEmpty()) {
            Text(
              if (found.kind == CardCollectorKind.TAP_TO_PAY) "Tap to Pay is not available on this device." else "No card reader answered. Turn the reader on, keep it close and try again.",
              style = MaterialTheme.typography.bodyMedium,
            )
          }
          ReaderChoices(found.found, enabled = !busy) { reader -> run { controls.connectTo(reader, hostId, sessions) } }
        }
      }
    }
  }
}

@Composable
private fun ReaderChoices(readers: List<DeviceReader>, enabled: Boolean, onConnect: (DeviceReader) -> Unit) {
  for (reader in readers) {
    AglynListItem(
      title = reader.label,
      supporting = listOfNotNull(
        if (reader.kind == CardCollectorKind.TAP_TO_PAY) "This device" else "Bluetooth",
        reader.batteryLevel?.let { "Battery ${(it * 100).roundToInt()}%" },
      ).joinToString(" · "),
      icon = AglynIcons.named(if (reader.kind == CardCollectorKind.TAP_TO_PAY) "contactless" else "bluetooth"),
      trailing = { Button(onClick = { onConnect(reader) }, enabled = enabled) { Text("Connect") } },
      modifier = Modifier.testTag("device-reader-${reader.id}"),
    )
  }
}

@Composable
private fun Check(title: String, ok: Boolean, detail: String?) {
  AglynListItem(
    title = title,
    supporting = detail,
    icon = AglynIcons.named(if (ok) "check_circle" else "warning"),
    trailing = { StatusChip(if (ok) "Ready" else "Needed", if (ok) StatusTone.SUCCESS else StatusTone.WARNING) },
  )
}

/**
 * The smart readers on the counter (WisePOS E, S700): pair one with the code
 * it shows, or remove one. A store with no reader address yet gives it here.
 */
@Composable
private fun SmartReadersSection(
  api: SmartReadersApi,
  readers: List<PosSmartReader>,
  registers: List<PosRegister>,
  loading: Boolean,
  needsAddress: Boolean,
  onChanged: () -> Unit,
) {
  val scope = rememberCoroutineScope()
  var pairing by remember { mutableStateOf(false) }
  var removing by remember { mutableStateOf<PosSmartReader?>(null) }
  var editing by remember { mutableStateOf<PosSmartReader?>(null) }
  var busy by remember { mutableStateOf(false) }
  var error by remember { mutableStateOf<String?>(null) }
  fun run(call: suspend () -> Unit) {
    busy = true
    error = null
    scope.launch {
      try {
        call()
        pairing = false
        removing = null
        editing = null
        onChanged()
      } catch (failure: Throwable) {
        if (failure is CancellationException) throw failure
        error = (failure as? ConsoleApiError)?.takeIf { it.status != 0 }?.message ?: "That did not go through. Check the connection and try again."
      } finally {
        busy = false
      }
    }
  }

  SectionCard(
    "Smart readers",
    action = { OutlinedButton(onClick = { error = null; pairing = true }, Modifier.testTag("pair-reader")) { Text("Pair a reader") } },
  ) {
    if (loading) {
      SkeletonList(rows = 2)
    } else if (readers.isEmpty()) {
      Text("No smart reader is paired with this store. Pair a WisePOS E or S700 with the code it shows.", style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
    } else {
      for (reader in readers) {
        AglynListItem(
          title = reader.label,
          supporting = listOf(
            registers.firstOrNull { it.id == reader.registerId }?.name ?: "Any register",
            if (reader.livemode) "Live" else "Test mode",
          ).joinToString(" · "),
          icon = AglynIcons.named("point_of_sale"),
          trailing = {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(space(0.5f))) {
              StatusChip(if (reader.online) "Online" else "Offline", if (reader.online) StatusTone.SUCCESS else StatusTone.NEUTRAL)
              WithTooltip("Edit ${reader.label}") { IconButton(onClick = { error = null; editing = reader }, Modifier.testTag("edit-reader-${reader.id}")) {
                Icon(AglynIcons.named("edit"), contentDescription = "Edit ${reader.label}")
              } }
              WithTooltip("Remove ${reader.label}") { IconButton(onClick = { error = null; removing = reader }, Modifier.testTag("remove-reader-${reader.id}")) {
                Icon(AglynIcons.named("delete"), contentDescription = "Remove ${reader.label}")
              } }
            }
          },
          modifier = Modifier.testTag("reader-${reader.id}"),
        )
      }
    }
  }

  if (pairing) {
    var code by remember { mutableStateOf("") }
    var label by remember { mutableStateOf("") }
    var typed by remember { mutableStateOf(ReaderAddress("", "", "", "", "US")) }
    var registerId by remember { mutableStateOf("") }
    val address = if (needsAddress) typed else null
    val problem = checkReaderPairing(code, address)
    ActionDialog(
      title = "Pair a smart reader",
      body = "On the reader, open Settings and choose Generate pairing code, then enter the code here.",
      icon = "point_of_sale",
      confirmLabel = "Pair reader",
      confirmEnabled = problem == null,
      busy = busy,
      error = error,
      onDismiss = { if (!busy) pairing = false },
      onConfirm = { run { api.pair(code, label, address, registerId) } },
    ) {
      OutlinedTextField(code, { code = it }, label = { Text("Pairing code") }, singleLine = true, modifier = Modifier.fillMaxWidth().testTag("reader-code"))
      OutlinedTextField(label, { label = it }, label = { Text("Name (optional)") }, placeholder = { Text("Front counter") }, singleLine = true, modifier = Modifier.fillMaxWidth())
      if (registers.isNotEmpty()) {
        SelectField(
          label = "Register",
          options = registers.map { SelectOption(it.id, it.name) },
          selected = registerId.ifEmpty { null },
          onSelect = { registerId = it.orEmpty() },
          noneLabel = "Any register",
          modifier = Modifier.fillMaxWidth(),
        )
      }
      if (needsAddress) {
        Text("Where the reader is used", style = MaterialTheme.typography.labelLarge)
        ReaderAddressFields(typed) { typed = it }
      }
    }
  }

  editing?.let { reader ->
    var name by remember(reader.id) { mutableStateOf(reader.label) }
    var registerId by remember(reader.id) { mutableStateOf(reader.registerId.orEmpty()) }
    ActionDialog(
      title = "Edit ${reader.label}",
      body = "Rename the reader, or choose the register it takes payments for.",
      icon = "edit",
      confirmLabel = "Save",
      confirmEnabled = name.isNotBlank(),
      busy = busy,
      error = error,
      onDismiss = { if (!busy) editing = null },
      onConfirm = {
        run {
          api.update(
            reader.id,
            label = name.takeIf { it.trim() != reader.label },
            registerId = registerId.takeIf { it != reader.registerId.orEmpty() },
          )
        }
      },
    ) {
      OutlinedTextField(name, { name = it }, label = { Text("Name") }, singleLine = true, modifier = Modifier.fillMaxWidth().testTag("reader-name"))
      if (registers.isNotEmpty()) {
        SelectField(
          label = "Register",
          options = registers.map { SelectOption(it.id, it.name) },
          selected = registerId.ifEmpty { null },
          onSelect = { registerId = it.orEmpty() },
          noneLabel = "Any register",
          modifier = Modifier.fillMaxWidth(),
        )
      }
    }
  }

  removing?.let { reader ->
    ActionDialog(
      title = "Remove ${reader.label}?",
      body = "The reader is unpaired from this store. Pair it again with a new code to use it.",
      icon = "delete",
      confirmLabel = "Remove reader",
      destructive = true,
      busy = busy,
      error = error,
      onDismiss = { if (!busy) removing = null },
      onConfirm = { run { api.remove(reader.id) } },
    )
  }
}
