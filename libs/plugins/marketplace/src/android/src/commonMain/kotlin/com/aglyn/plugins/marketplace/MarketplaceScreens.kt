package com.aglyn.plugins.marketplace

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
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
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch
import com.aglyn.contracts.Contracts
import com.aglyn.contracts.InstallTarget
import com.aglyn.core.FirestoreOrder
import com.aglyn.core.ConsoleApiError
import com.aglyn.core.FirestoreQuery
import com.aglyn.core.Live
import com.aglyn.core.mediaPreviewUrl
import com.aglyn.core.nowMillis
import com.aglyn.core.relativeTime
import com.aglyn.pluginhost.ActionRunner
import com.aglyn.contracts.permissionRefusalText
import com.aglyn.pluginhost.MemberPermissions
import com.aglyn.pluginhost.NativePluginContext
import com.aglyn.pluginhost.rememberWorkspaceSites
import com.aglyn.pluginhost.SiteSharingMode
import com.aglyn.pluginhost.SiteSharingField
import com.aglyn.pluginhost.SharingSite
import com.aglyn.pluginhost.ScopeSharingChoice
import com.aglyn.pluginhost.rememberMemberPermissions
import com.aglyn.ui.ActionDialog
import com.aglyn.ui.AglynIcons
import com.aglyn.ui.AglynListDetail
import com.aglyn.ui.AglynListItem
import com.aglyn.ui.ChipOption
import com.aglyn.ui.ChoiceChipRow
import com.aglyn.ui.DetailRow
import com.aglyn.ui.EmptyState
import com.aglyn.ui.EmptyTone
import com.aglyn.ui.ListHeader
import com.aglyn.ui.LoadContent
import com.aglyn.ui.LoadMoreEffect
import com.aglyn.ui.MediaThumb
import com.aglyn.ui.MenuAction
import com.aglyn.ui.NoticeBanner
import com.aglyn.ui.OutlinedButton
import com.aglyn.ui.OverflowMenu
import com.aglyn.ui.RefreshableBox
import com.aglyn.ui.SectionCard
import com.aglyn.ui.SelectOption
import com.aglyn.ui.SelectField
import com.aglyn.ui.SelectionPlaceholder
import com.aglyn.ui.SkeletonList
import com.aglyn.ui.StatRow
import com.aglyn.ui.StatTile
import com.aglyn.ui.StatusChip
import com.aglyn.ui.StatusTone
import com.aglyn.ui.TextButton
import com.aglyn.ui.space

const val MARKETPLACE_BROWSE_SCREEN = "marketplace.browse"
const val MARKETPLACE_LISTING_SCREEN = "marketplace.listing"
const val MARKETPLACE_INSTALLED_SCREEN = "marketplace.installed"
const val MARKETPLACE_LICENCES_SCREEN = "marketplace.licenses"
const val MARKETPLACE_PLUGIN_SETTINGS_SCREEN = "marketplace.plugin-settings"

/** Publishing to the marketplace is a spec screen (marketplace.screens.json): what this site and the workspace can publish. */
const val MARKETPLACE_PUBLISH_SCREEN = "marketplace.publish"

/** The keys the seller's controls ask (`marketplace-publisher-permissions.ts`), as their routes and rules do. */
internal const val PUBLISHER_PROFILE_KEY = "marketplace.publisherProfile"
internal const val MANAGE_LISTINGS_KEY = "marketplace.manageListings"
internal const val PAYOUTS_KEY = "marketplace.payouts"
internal const val PUBLISH_KEY = "marketplace.publish"
internal const val INSTALL_PLUGINS_KEY = "plugins.install"
internal const val SITE_INSTALL_KEY = "marketplace.siteInstall"

/** Installing asks the workspace's key and, on the site in hand, the site's (`marketplace-site-permissions.ts`), as the routes do. */
private fun canInstall(held: MemberPermissions) = held.can(INSTALL_PLUGINS_KEY) && held.can(SITE_INSTALL_KEY)

private sealed interface ListingDialog {
  data class Install(val scope: InstallTarget?) : ListingDialog
  data class Uninstall(val scope: InstallTarget) : ListingDialog
  data object Review : ListingDialog
  data object Report : ListingDialog
  /** Reporting someone else's review: its reviewer's uid and name. */
  data class ReportReview(val uid: String, val name: String) : ListingDialog
  /** The update review of a copied listing (AGL-1018), before anything is written. */
  data object UpdateReview : ListingDialog
}

/** The marketplace's sections, as the console's hub tabs them. */
@Composable
internal fun SectionTabs(context: NativePluginContext, current: String) {
  ChoiceChipRow(
    listOf(
      ChipOption(MARKETPLACE_BROWSE_SCREEN, "Browse all", "storefront"),
      ChipOption(MARKETPLACE_INSTALLED_SCREEN, "Installed", "extension"),
      ChipOption(MARKETPLACE_LICENCES_SCREEN, "Licenses", "receipt"),
      ChipOption(MARKETPLACE_PUBLISH_SCREEN, "Publish", "upload"),
      ChipOption(MARKETPLACE_SELL_SCREEN, "Selling", "storefront"),
    ),
    current,
    { if (it != current) context.navigate(it) },
  )
}

/**
 * Browse: the listings the workspace may see, by category, search and order,
 * the picked one beside the list on wide windows with its details, versions,
 * reviews and install.
 */
@Composable
fun BrowseScreen(context: NativePluginContext, initialListingId: String? = null, publisher: PublisherProfile? = null) {
  val scope = rememberCoroutineScope()
  // A publisher's page (AGL-4305): their card in place of the sections, and only what they have shared.
  val model = remember(context.orgId, context.firestore, publisher?.id) { BrowseModel(context.orgId, context.firestore, scope, publisher?.id) }
  LaunchedEffect(model) { model.reload() }
  // A card's Install opens its listing with the listing's own Install asked straight away.
  var installFor by remember { mutableStateOf<String?>(null) }
  var view by remember { mutableStateOf(com.aglyn.ui.ListView.LIST) }
  AglynListDetail(
    initialSelected = initialListingId,
    list = { selected, onSelect ->
      val listState = rememberLazyListState()
      LoadMoreEffect(listState, model.hasMore, onLoadMore = model::loadMore)
      Column(Modifier.fillMaxSize()) {
        ListHeader(publisher?.title ?: "Marketplace")
        Column(Modifier.padding(horizontal = space(2f)), verticalArrangement = Arrangement.spacedBy(space(1f))) {
          if (publisher != null) PublisherCard(context, publisher) else SectionTabs(context, MARKETPLACE_BROWSE_SCREEN)
          com.aglyn.ui.ListToolbar(
            model.search, model::type, placeholder = "Search the marketplace", tag = "marketplace",
            sorts = BrowseSort.entries.map { com.aglyn.ui.SortOption(it.name, it.label) },
            sort = model.sort.name,
            onSort = { model.order(BrowseSort.valueOf(it)) },
            view = view,
            onView = { view = it },
          )
          ChoiceChipRow(
            listOf(ChipOption("", "All")) + Contracts.listingCategories.map { ChipOption(it, listingCategoryLabel(it)) },
            model.category ?: "",
            { model.pick(it.ifEmpty { null }) },
          )
        }
        RefreshableBox(model.refreshing, model::refresh) {
          LoadContent(model.rows, onRetry = { model.reload() }, failedTitle = "Could not load the marketplace") { rows ->
            if (rows.isEmpty()) {
              EmptyState("Nothing matches", body = "Try another search or category.", icon = AglynIcons.named("storefront"))
            } else {
              LazyColumn(Modifier.fillMaxSize().testTag("listings"), state = listState) {
                if (publisher == null && model.search.isBlank() && model.category == null) {
                  item(key = "home") {
                    MarketplaceHome(context.firestore, context.orgId, context.api.origin, onOpen = onSelect, onInstall = { id -> installFor = id; onSelect(id) })
                  }
                }
                if (view == com.aglyn.ui.ListView.GRID) {
                  items(rows.chunked(2), key = { chunk -> chunk.first().id }) { chunk ->
                    Row(Modifier.fillMaxWidth().padding(horizontal = space(2f), vertical = space(0.75f)), horizontalArrangement = Arrangement.spacedBy(space(1.5f))) {
                      for (row in chunk) ListingCard(row, context.api.origin, { onSelect(row.id) }, { installFor = row.id; onSelect(row.id) }, Modifier.weight(1f))
                      if (chunk.size == 1) androidx.compose.foundation.layout.Spacer(Modifier.weight(1f))
                    }
                  }
                } else items(rows, key = { it.id }) { row ->
                  AglynListItem(
                    title = row.name,
                    supporting = listOfNotNull(artifactLabel(row.artifactType), row.category, ratingLabel(row), "${row.installCount} installs").joinToString(" · "),
                    icon = AglynIcons.named(if (row.artifactType == "plugin") "extension" else "widgets"),
                    selected = row.id == selected,
                    trailing = { StatusChip(priceLabel(row.priceUsd), if (row.paid) StatusTone.INFO else StatusTone.SUCCESS) },
                    onClick = { onSelect(row.id) },
                    modifier = Modifier.testTag("listing-${row.id}"),
                  )
                }
                if (model.hasMore) item { SkeletonList(rows = 2) }
              }
            }
          }
        }
      }
    },
    detail = { selected ->
      if (selected == null) {
        SelectionPlaceholder("Pick a listing to see it here", icon = AglynIcons.named("storefront"))
      } else {
        ListingDetail(context, selected, startInstall = installFor == selected) { installFor = null }
      }
    },
  )
}

/** One listing on its own, as a link to `/{org}/marketplace/{listingId}` opens it. */
@Composable
fun ListingScreen(context: NativePluginContext, listingId: String) = ListingDetail(context, listingId)

@Composable
private fun ListingDetail(context: NativePluginContext, listingId: String, startInstall: Boolean = false, onInstallAsked: () -> Unit = {}) {
  val scope = rememberCoroutineScope()
  val api = remember(context.api) { MarketplaceApi(context.api) }
  val runner = remember(listingId) { ActionRunner(scope) }
  var dialog by remember(listingId) { mutableStateOf<ListingDialog?>(null) }
  val live by remember(listingId, context.firestore) { context.firestore.observeDoc("$LISTINGS/$listingId") }.collectAsState(Live.Loading)
  when (val value = live) {
    Live.Loading -> SkeletonList(rows = 6, modifier = Modifier.padding(space(2f)))
    is Live.Failed -> EmptyState("Could not load this listing", body = "Check the connection and try again.", icon = AglynIcons.named("error"), tone = EmptyTone.ERROR)
    is Live.Ready -> {
      val listing = value.value?.let(ListingRow::from)
      if (listing == null || listing.deleted || listing.workspaceLocked) {
        return EmptyState("This listing does not exist", body = "It may have been removed.", icon = AglynIcons.named("storefront"))
      }
      val hostId = context.hostId
      val orgId = context.orgId
      val hostPin by remember(hostId, listingId, context.firestore) {
        if (hostId != null) context.firestore.observeDoc("hosts/$hostId/installs/$listingId") else kotlinx.coroutines.flow.flowOf(Live.Ready(null))
      }.collectAsState(Live.Loading)
      val orgPin by remember(orgId, listingId, context.firestore) {
        if (orgId != null) context.firestore.observeDoc("orgs/$orgId/installs/$listingId") else kotlinx.coroutines.flow.flowOf(Live.Ready(null))
      }.collectAsState(Live.Loading)
      val hostDoc = (hostPin as? Live.Ready)?.value
      val orgDoc = (orgPin as? Live.Ready)?.value
      val state = resolvePluginInstallState(
        listing.offeredVersion,
        hostDoc?.data?.get("version")?.let { com.aglyn.pluginhost.jsString(it) },
        hostDoc != null,
        orgDoc?.data?.get("version")?.let { com.aglyn.pluginhost.jsString(it) },
        orgDoc != null,
      )
      val plugin = listing.artifactType == "plugin"
      // Whether the Install card may state anything yet (AGL-4047): "Install" rests on ABSENT pins, so it waits for the
      // workspace pin's and this site's pin's server answers, and a pin that could not be read is said as a failure.
      val pinsPhase = if (!plugin) "ready" else installPictureReadPhase(
        orgPinPending = false,
        orgPin = if (orgId != null) installPinRead(orgPin) else null,
        sitePins = when {
          hostId == null -> "answered"
          hostPin is Live.Failed -> "failed"
          hostDoc == null && (hostPin is Live.Loading || (hostPin as? Live.Ready)?.fromCache == true) -> "loading"
          else -> "answered"
        },
      )
      val mine = listing.profileId != null && listing.profileId == orgId
      // This site's copy of a component or layout listing, and the site itself for a theme, whose copy is the site's theme.
      val copies by remember(hostId, listingId, context.firestore) {
        if (hostId != null && (listing.artifactType == "component" || listing.artifactType == "layout")) {
          context.firestore.observe(FirestoreQuery("hosts/$hostId/components", filters = listOf(com.aglyn.core.FirestoreFilter("marketplace.listingId", com.aglyn.core.FilterOp.EQ, listingId)), limit = 10))
        } else kotlinx.coroutines.flow.flowOf(Live.Ready(emptyList()))
      }.collectAsState(Live.Loading)
      val site by remember(hostId, context.firestore) {
        if (hostId != null) context.firestore.observeDoc("hosts/$hostId") else kotlinx.coroutines.flow.flowOf(Live.Ready(null))
      }.collectAsState(Live.Loading)
      val copy = copyInstall(listing, (copies as? Live.Ready)?.value, (site as? Live.Ready)?.value?.data)
      val held = rememberMemberPermissions(context)
      LaunchedEffect(startInstall, listing.id, pinsPhase) {
        if (!startInstall || pinsPhase == "loading") return@LaunchedEffect
        onInstallAsked()
        val targets = installTargets(listing.artifactType)
        if (pinsPhase == "ready" && state.installedVersion == null && canInstall(held) && context.hostId != null && (!plugin || listing.offeredVersion != null)) {
          dialog = ListingDialog.Install(if (InstallTarget.HOST in targets) InstallTarget.HOST else targets.firstOrNull())
        }
      }
      ListingBody(context, listing, value.value?.data, plugin, state, pinsPhase, mine, runner, api, copy) { dialog = it }
      ListingDialogs(context, listing, dialog, state, api, runner, reopen = { dialog = it }) { dialog = null }
    }
  }
}

@Composable
private fun ListingBody(
  context: NativePluginContext,
  listing: ListingRow,
  /** The listing document's fields, which the publisher's Verified card reads. */
  document: Map<String, Any?>?,
  plugin: Boolean,
  state: PluginInstallState,
  /** "loading", "error" or "ready": whether the pins have answered (AGL-4047). */
  pinsPhase: String,
  mine: Boolean,
  runner: ActionRunner,
  api: MarketplaceApi,
  /** This site's copy of a component, layout or theme listing, and how it stands against the listing (AGL-1018). */
  copy: Pair<String, String?>?,
  open: (ListingDialog) -> Unit,
) {
  var versions by remember(listing.id) { mutableStateOf<List<ListingVersion>?>(null) }
  LaunchedEffect(listing.id) { versions = runCatching { api.versions(listing.id) }.getOrNull() ?: emptyList() }
  val reviews by remember(listing.id, context.firestore) {
    context.firestore.observe(FirestoreQuery("$LISTINGS/${listing.id}/reviews", orderBy = listOf(FirestoreOrder("__name__")), limit = 100))
  }.collectAsState(Live.Loading)
  val publisher by remember(listing.profileId, context.firestore) {
    listing.profileId?.let { context.firestore.observeDoc("publisherProfiles/$it") } ?: kotlinx.coroutines.flow.flowOf(Live.Ready(null))
  }.collectAsState(Live.Loading)
  val handle = (publisher as? Live.Ready)?.value?.let { it.string("handle") ?: it.string("displayName") }
  val now = remember(listing.id) { nowMillis() }
  val held = rememberMemberPermissions(context)
  // Buying (AGL-4049): the person's own live purchases, every workspace, decide Buy (AGL-2331); their OWN member document
  // in the publishing workspace, which the rules let anyone read of themselves, switches it off for a publisher's member
  // (AGL-3365).
  val asksToBuy = listing.paid && !mine && context.uid.isNotEmpty()
  // Bumped once a purchase ends, so the licence is read again rather than left to the open listener.
  var purchasesRead by remember(listing.id) { mutableStateOf(0) }
  val purchases by remember(asksToBuy, context.uid, context.firestore, purchasesRead) {
    if (asksToBuy) context.firestore.observe(listingPurchasesQuery(context.uid)) else kotlinx.coroutines.flow.flowOf(Live.Ready(emptyList()))
  }.collectAsState(Live.Loading)
  val ownMembership by remember(asksToBuy, listing.profileId, context.uid, context.firestore) {
    val publisherOrg = listing.profileId
    if (asksToBuy && publisherOrg != null) context.firestore.observeDoc("orgs/$publisherOrg/members/${context.uid}") else kotlinx.coroutines.flow.flowOf(Live.Ready(null))
  }.collectAsState(Live.Loading)
  val purchaseRows = (purchases as? Live.Ready)?.value.orEmpty().map(LicenceRow::from)
  val purchased = hasOrgLicence(purchaseRows, listing.id, context.orgId, context.uid)
  val heldElsewhere = licensedElsewhere(purchaseRows, listing.id, context.orgId, context.uid)
  val buying = purchases is Live.Ready && mustBuy(listing.priceUsd, purchased, mine, state.installedVersion != null)
  val buyBlocked = (ownMembership as? Live.Ready)?.value != null && !mine
  val buyKey = buyPermissionKey(listing.artifactType)
  val canBuy = context.orgId != null && held.can(buyKey)
  var payNotice by remember(listing.id) { mutableStateOf<Pair<String, PayNoticeTone>?>(null) }
  val payScope = rememberCoroutineScope()
  val uri = androidx.compose.ui.platform.LocalUriHandler.current
  val pay = remember(listing.id, context.orgId, context.hostId, context.api) {
    context.orgId?.let { orgId ->
      MarketplacePay(
        MarketplacePayApi(context.api, orgId, context.hostId),
        // Stripe's pages go to the secure browser tab (the in-app browser's own routing).
        openPage = { uri.openUri(it) },
        onFinish = { outcome ->
          payNotice = payOutcomeNotice(outcome, listing.name)
          if (outcome == PayOutcome.Paid || outcome == PayOutcome.Owned) purchasesRead += 1
        },
      )
    }
  }
  val installable = canInstall(held) && context.hostId != null
  val targets = installTargets(listing.artifactType)
  val offered = listing.offeredVersion
  Column(
    Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(space(2f)).testTag("listing-detail"),
    verticalArrangement = Arrangement.spacedBy(space(2f)),
  ) {
    if (runner.error != null) NoticeBanner(runner.error!!, StatusTone.ERROR)
    runner.notice?.let { NoticeBanner(it, StatusTone.SUCCESS, action = { TextButton(onClick = runner::clear) { Text("Dismiss") } }) }
    payNotice?.let { (text, tone) ->
      NoticeBanner(
        text,
        when (tone) {
          PayNoticeTone.SUCCESS -> StatusTone.SUCCESS
          PayNoticeTone.INFO -> StatusTone.INFO
          PayNoticeTone.WARNING -> StatusTone.WARNING
          PayNoticeTone.ERROR -> StatusTone.ERROR
        },
        Modifier.testTag("marketplace-pay-outcome"),
        action = { TextButton(onClick = { payNotice = null }) { Text("Dismiss") } },
      )
    }
    SectionCard(null) {
      Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(space(1.5f))) {
        MediaThumb(mediaPreviewUrl(listing.imageUrl, context.api.origin, null, 160), contentDescription = null, icon = if (plugin) "extension" else "widgets", modifier = Modifier.size(64.dp))
        Column(Modifier.weight(1f)) {
          Text(listing.name, Modifier.semantics { heading() }, style = MaterialTheme.typography.headlineSmall)
          Text(
            listOfNotNull(artifactLabel(listing.artifactType), handle?.let { "@$it" }, offered?.let { "v$it" }).joinToString(" · "),
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            style = MaterialTheme.typography.bodySmall,
          )
        }
        OverflowMenu(
          listOf(
            MenuAction("review", "Rate and review", "star", enabled = !mine) { open(ListingDialog.Review) },
            MenuAction("report", "Report this listing", "warning") { open(ListingDialog.Report) },
          ),
        )
      }
      // The owner's actions on the listing itself: a plugin ships a new version from here, and any listing is edited here.
      if (mine) OwnerActions(context, listing.id, plugin)
      FlowRow(horizontalArrangement = Arrangement.spacedBy(space(1f)), verticalArrangement = Arrangement.spacedBy(space(0.5f))) {
        StatusChip(priceLabel(listing.priceUsd), if (listing.paid) StatusTone.INFO else StatusTone.SUCCESS)
        if (listing.verified) StatusChip("Verified publisher", StatusTone.SUCCESS)
        if (listing.reviewed) StatusChip("Reviewed", StatusTone.SUCCESS)
        if (listing.visibility == "private") StatusChip("Private")
        (listing.categories.ifEmpty { listOfNotNull(listing.category) }).forEach { StatusChip(listingCategoryLabel(it)) }
        if (state.installedVersion != null) {
          StatusChip("Installed (v${state.installedVersion})" + if (state.scope == InstallTarget.ORG) " · Org-wide" else "", StatusTone.SUCCESS)
          if (state.shadowed) StatusChip("Org-wide (shadowed)", StatusTone.WARNING)
        }
      }
      // You own one, just not here (AGL-2331): said before the money moves, so a second charge never reads as a double one.
      if (buying && heldElsewhere) {
        NoticeBanner("You already own this in another workspace. A license covers one organization, so this one needs its own.", StatusTone.INFO)
      }
      // The lookup ran short: "not purchased" is an absence from a window, so a window that stopped early says so.
      if (buying && purchaseRows.size >= PURCHASE_LOOKUP_CEILING) {
        NoticeBanner(
          "Checked against the first $PURCHASE_LOOKUP_CEILING of your purchases, ordered by id; you have more. If you already own or installed this, it may not be reflected here — check your receipts before buying again.",
          StatusTone.WARNING,
        )
      }
      if (pinsPhase == "loading") {
        Row(
          Modifier.testTag("listing-pins-loading"),
          verticalAlignment = Alignment.CenterVertically,
          horizontalArrangement = Arrangement.spacedBy(space(1f)),
        ) {
          CircularProgressIndicator(Modifier.size(16.dp), strokeWidth = 2.dp)
          Text("Loading where it is installed…", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
      } else if (pinsPhase == "error") {
        NoticeBanner("Could not load where this plugin is installed. Go back and open it again.", StatusTone.WARNING)
      } else FlowRow(horizontalArrangement = Arrangement.spacedBy(space(1f)), verticalArrangement = Arrangement.spacedBy(space(1f))) {
        when {
          plugin && state.installedVersion != null -> {
            if (state.updateAvailable && offered != null) {
              Button(onClick = { open(ListingDialog.Install(state.scope)) }, enabled = installable && !runner.busy, modifier = Modifier.testTag("listing-update")) {
                Text("Update to v$offered")
              }
            }
            OutlinedButton(onClick = { open(ListingDialog.Uninstall(state.scope ?: InstallTarget.HOST)) }, enabled = installable && !runner.busy, modifier = Modifier.testTag("listing-uninstall")) {
              Text(if (state.scope == InstallTarget.ORG) "Remove from the workspace" else "Remove from this site")
            }
          }
          // A store build takes no payment to Aglyn (the owner's decision of 2026-11-19): a paid listing says it is paid
          // (its chip) and shows the store line where Buy would be.
          buying && !com.aglyn.core.StoreBilling.buying -> com.aglyn.ui.StoreBillingLine()
          buying -> {
            Button(
              onClick = {
                payNotice = null
                pay?.let { model -> payScope.launch { model.buy(listing.id, listing.name) } }
              },
              enabled = canBuy && !buyBlocked && !runner.busy && pay?.open != true && pay?.busy != true,
              modifier = Modifier.testTag("listing-buy"),
            ) {
              Icon(AglynIcons.named("shopping_bag"), contentDescription = null)
              Text(buyLabel(listing.priceUsd, heldElsewhere), Modifier.padding(start = space(1f)))
            }
          }
          copy != null -> {
            // A copy the site may have edited is never re-installed over: pressing this reviews the update and writes nothing.
            Button(
              onClick = { open(ListingDialog.UpdateReview) },
              enabled = installable && !runner.busy && copy.first != "current",
              modifier = Modifier.testTag("listing-update-review"),
            ) { Text(copyInstallLabel(copy.first, copy.second, offered)) }
          }
          else -> {
            Button(
              onClick = { open(ListingDialog.Install(if (InstallTarget.HOST in targets) InstallTarget.HOST else targets.firstOrNull())) },
              enabled = installable && !runner.busy && (!plugin || offered != null),
              modifier = Modifier.testTag("listing-install"),
            ) {
              Icon(AglynIcons.named("download"), contentDescription = null)
              Text(if (InstallTarget.HOST in targets) "Install on this site" else "Install", Modifier.padding(start = space(1f)))
            }
            if (InstallTarget.ORG in targets && InstallTarget.HOST in targets) {
              OutlinedButton(onClick = { open(ListingDialog.Install(InstallTarget.ORG)) }, enabled = installable && !runner.busy && offered != null) {
                Text("Install for every site")
              }
            }
          }
        }
      }
      if (pinsPhase == "ready" && buying && com.aglyn.core.StoreBilling.buying) {
        when {
          buyBlocked -> NoticeBanner(publisherMemberBuyReason((publisher as? Live.Ready)?.value?.string("displayName") ?: handle), StatusTone.NEUTRAL)
          !canBuy -> NoticeBanner(if (context.orgId == null) "Open one of your workspaces to buy this." else permissionRefusalText(buyKey), StatusTone.NEUTRAL)
        }
        pay?.let { MarketplacePayPanel(context, it) }
      }
      if (plugin && offered == null) NoticeBanner("No reviewed version yet: it can be installed once one passes review.", StatusTone.WARNING)
      if (!installable) NoticeBanner(
        if (canInstall(held)) "Open one of your sites to install this." else permissionRefusalText(if (held.can(INSTALL_PLUGINS_KEY)) SITE_INSTALL_KEY else INSTALL_PLUGINS_KEY),
        StatusTone.NEUTRAL,
      )
    }
    StatRow {
      StatTile("Rating", if (listing.ratingCount > 0 && listing.ratingAverage != null) com.aglyn.pluginhost.jsNumber(listing.ratingAverage) + " ★" else "—", Modifier.weight(1f), if (listing.ratingCount > 0) "${listing.ratingCount} ratings" else "Not yet rated")
      StatTile("Installs", (listing.activeInstalls ?: listing.installCount).toString(), Modifier.weight(1f), "${listing.installCount} all time")
    }
    // The publisher's OAuth app for each connection the plugin declares (AGL-4196), for the listing's own workspace only.
    if (mine && plugin && document != null) ListingVerificationCard(context, listing.id, document)
    if (mine && plugin) ListingConnectionCredentialsCards(context, listing.id)
    // The listing's Publisher card: their name, linked to their page (AGL-869), and their handle.
    listing.profileId?.let { profileId ->
      val profile = (publisher as? Live.Ready)?.value?.let { PublisherProfile.from(it.id, it.data) }
      SectionCard("Publisher") {
        AglynListItem(
          title = profile?.displayName ?: profile?.handle?.let { "@$it" } ?: "…",
          supporting = profile?.handle?.let { "@$it" },
          icon = AglynIcons.named("account_box"),
          onClick = { context.navigate(MARKETPLACE_PUBLISHER_SCREEN, mapOf("publisher" to (profile?.handle ?: profileId))) },
          modifier = Modifier.testTag("listing-publisher"),
        )
      }
    }
    if (listing.description.isNotBlank()) SectionCard("About") { Text(listing.description) }
    listing.readme?.let { readme -> SectionCard("Read me") { Text(readme.take(4000), style = MaterialTheme.typography.bodyMedium) } }
    SectionCard("Versions") {
      when (val list = versions) {
        null -> SkeletonList(rows = 2)
        else -> {
          if (list.isEmpty()) Text("No published versions yet.", color = MaterialTheme.colorScheme.onSurfaceVariant)
          list.forEachIndexed { index, version ->
            if (index > 0) HorizontalDivider()
            AglynListItem(
              title = "v${version.version}",
              supporting = listOfNotNull(version.publishedAtMs?.let { "Published " + relativeTime(it, now) }, version.activeInstalls?.let { "$it active" }, version.changelog).joinToString(" · "),
              icon = AglynIcons.named("history"),
            )
          }
        }
      }
    }
    SectionCard("Reviews", action = { if (!mine) TextButton(onClick = { open(ListingDialog.Review) }) { Text("Write a review") } }) {
      when (val list = reviews) {
        Live.Loading -> SkeletonList(rows = 2)
        is Live.Failed -> Text("Reviews could not be loaded.", color = MaterialTheme.colorScheme.onSurfaceVariant)
        is Live.Ready -> {
          val rows = list.value.mapNotNull(ReviewRow::from).sortedByDescending { it.updatedAtMs ?: 0 }
          if (rows.isEmpty()) Text("No reviews yet.", color = MaterialTheme.colorScheme.onSurfaceVariant)
          rows.forEachIndexed { index, review ->
            if (index > 0) HorizontalDivider()
            AglynListItem(
              title = review.name + (review.rating?.let { " · " + "★".repeat(it.toInt().coerceIn(0, 5)) } ?: ""),
              supporting = listOfNotNull(review.comment, if (review.verifiedInstaller) "Verified installer" else null, review.updatedAtMs?.let { relativeTime(it, now) }).joinToString(" · "),
              icon = AglynIcons.named("person"),
              trailing = if (review.uid == context.uid) ({
                TextButton(onClick = { runner.run("Your review was removed.") { api.deleteReview(listing.id) } }) { Text("Delete") }
              }) else ({
                // Not on your own review: the queue is for what someone else wrote.
                TextButton(onClick = { open(ListingDialog.ReportReview(review.uid, review.name)) }, modifier = Modifier.testTag("review-report-${review.uid}")) { Text("Report") }
              }),
            )
          }
        }
      }
    }
    SectionCard("Details") {
      DetailRow("License", listing.license)
      DetailRow("Homepage", listing.homepageUrl)
      DetailRow("Source", listing.repositoryUrl)
      DetailRow("Listing id", listing.id)
    }
  }
}

@Composable
private fun ListingDialogs(
  context: NativePluginContext,
  listing: ListingRow,
  dialog: ListingDialog?,
  state: PluginInstallState,
  api: MarketplaceApi,
  runner: ActionRunner,
  /** Opens another dialog in this one's place: the update review, when the install route refuses an edited copy. */
  reopen: (ListingDialog) -> Unit,
  close: () -> Unit,
) {
  val hostId = context.hostId
  when (dialog) {
    null -> Unit
    ListingDialog.UpdateReview -> ArtifactUpdateDialog(context, listing, runner, installCopy = { reopen(ListingDialog.Install(InstallTarget.HOST)) }, close = close)
    is ListingDialog.Install -> {
      // "Install to" (AGL-4047): a workspace plugin install runs on every site, or on every site but some, as the console's
      // listing offers it. A site added later gets it either way.
      val choosing = dialog.scope == InstallTarget.ORG && listing.artifactType == "plugin" && !state.updateAvailable
      var installTo by remember(listing.id) { mutableStateOf<ScopeSharingChoice>(ScopeSharingChoice.All) }
      val workspaceSites = rememberWorkspaceSites(context)
      val sites = (workspaceSites as? Live.Ready)?.value.orEmpty().map { SharingSite(it.id, it.name) }
      val except = (installTo as? ScopeSharingChoice.AllExcept)?.exceptHostIds.orEmpty()
      val problem = if (installTo is ScopeSharingChoice.AllExcept && except.isEmpty()) "Choose at least one site to leave out, or choose All sites." else null
      val leftOutNames = except.map { id -> sites.firstOrNull { it.id == id }?.name ?: id }
      ActionDialog(
        title = when {
          state.updateAvailable -> "Update ${listing.name}?"
          dialog.scope == InstallTarget.ORG -> "Install ${listing.name} for every site?"
          else -> "Install ${listing.name}?"
        },
        body = when {
          listing.artifactType == "theme" -> "It replaces this site's theme. Setup → Theme has a way back."
          choosing && leftOutNames.isNotEmpty() -> "This will be installed to every site except ${leftOutNames.joinToString(", ")}, including sites added later."
          dialog.scope == InstallTarget.ORG -> "Every site in the workspace gets it, except a site with its own install of it."
          listing.artifactType == "plugin" -> "It runs on this site's pages once installed."
          else -> marketplaceLandingMessage(listing.artifactType, listing.name)?.let { "Once installed: $it" }
        },
        icon = "download",
        confirmLabel = if (state.updateAvailable) "Update" else "Install",
        busy = runner.busy,
        error = runner.error,
        confirmEnabled = !choosing || problem == null,
        onDismiss = { runner.error = null; close() },
        onConfirm = {
          if (hostId == null) return@ActionDialog
          runner.run {
            try {
              val outcome = api.install(listing, hostId, dialog.scope, if (choosing) except else emptyList())
              runner.notice = outcome.message + (outcome.warning?.let { " $it" } ?: "")
              close()
            } catch (error: ConsoleApiError) {
              // The site's copy was edited: hand it to the review rather than re-installing over it (AGL-1034).
              if ((error.body as? kotlinx.serialization.json.JsonObject)?.get("diverged")?.let { (it as? kotlinx.serialization.json.JsonPrimitive)?.content } == "true") reopen(ListingDialog.UpdateReview)
              else throw error
            }
          }
        },
        content = if (choosing) ({
          Column(verticalArrangement = Arrangement.spacedBy(space(1f))) {
            SiteSharingField(
              value = installTo,
              onChange = { installTo = it },
              sites = sites,
              sitesReady = workspaceSites is Live.Ready,
              label = "Install to",
              modes = listOf(SiteSharingMode.ALL, SiteSharingMode.ALL_EXCEPT),
              problem = problem,
              modeDetails = mapOf(
                SiteSharingMode.ALL to "Every site, including sites you add later.",
                SiteSharingMode.ALL_EXCEPT to "Every site but the ones you leave out, including sites you add later.",
              ),
              modifier = Modifier.testTag("listing-install-to"),
            )
            if (installTo is ScopeSharingChoice.AllExcept) {
              Text(
                "Each site you leave out has the plugin switched off, with the same switch as its own Admin › Plugins page. " +
                  "Leaving a site out takes “${com.aglyn.contracts.orgPermissionLabel("site.manage")}” there, and anyone holding it, " +
                  "which the site’s admins do by default, can turn the plugin back on for that site.",
                style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
              )
            }
          }
        }) else null,
      )
    }
    is ListingDialog.Uninstall -> ActionDialog(
      title = "Remove ${listing.name}?",
      body = if (dialog.scope == InstallTarget.ORG) "It stops running on every site that uses the workspace's install." else "It stops running on this site.",
      icon = "delete",
      confirmLabel = "Remove",
      destructive = true,
      busy = runner.busy,
      error = runner.error,
      onDismiss = { runner.error = null; close() },
      onConfirm = {
        if (hostId == null) return@ActionDialog
        runner.run("Removed \"${listing.name}\".", onDone = close) { api.uninstall(listing.id, hostId, dialog.scope) }
      },
    )
    ListingDialog.Review -> {
      var rating by remember { mutableStateOf(0) }
      var comment by remember { mutableStateOf("") }
      ActionDialog(
        title = "Review ${listing.name}",
        body = "A rating needs an installed copy; a comment alone does not.",
        icon = "star",
        confirmLabel = "Post",
        confirmEnabled = rating > 0 || comment.isNotBlank(),
        busy = runner.busy,
        error = runner.error,
        onDismiss = { runner.error = null; close() },
        onConfirm = { runner.run("Thanks — your review is posted.", onDone = close) { api.review(listing.id, rating.takeIf { it > 0 }, comment) } },
      ) {
        ChoiceChipRow((1..5).map { ChipOption(it.toString(), "★".repeat(it)) }, rating.takeIf { it > 0 }?.toString(), { rating = it.toInt() }, wrap = true)
        OutlinedTextField(comment, { comment = it.take(2000) }, label = { Text("Comment") }, minLines = 3, modifier = Modifier.fillMaxWidth().testTag("review-comment"))
      }
    }
    ListingDialog.Report -> ReportDialog(listing.name, "listing", null, listing.id, api, runner, close)
    is ListingDialog.ReportReview -> ReportDialog("this review by ${dialog.name}", "review", dialog.uid, listing.id, api, runner, close)
  }
}

/** The plugins installed on the picked site and for the whole workspace, with update and remove. */
@Composable
fun InstalledScreen(context: NativePluginContext) {
  val hostId = context.hostId ?: return
  val orgId = context.orgId
  val scope = rememberCoroutineScope()
  val api = remember(context.api) { MarketplaceApi(context.api) }
  val runner = remember(hostId) { ActionRunner(scope) }
  val sitePins by remember(hostId, context.firestore) { context.firestore.observe(FirestoreQuery("hosts/$hostId/installs", limit = 50)) }.collectAsState(Live.Loading)
  val orgPins by remember(orgId, context.firestore) {
    if (orgId != null) context.firestore.observe(FirestoreQuery("orgs/$orgId/installs", limit = 50)) else kotlinx.coroutines.flow.flowOf(Live.Ready(emptyList()))
  }.collectAsState(Live.Loading)
  var removing by remember { mutableStateOf<InstallPinRow?>(null) }
  val installable = canInstall(rememberMemberPermissions(context))
  Column(Modifier.fillMaxSize()) {
    ListHeader("Installed")
    Column(Modifier.padding(horizontal = space(2f)), verticalArrangement = Arrangement.spacedBy(space(1f))) {
      SectionTabs(context, MARKETPLACE_INSTALLED_SCREEN)
      if (removing == null) {
        runner.notice?.let { NoticeBanner(it, StatusTone.SUCCESS, action = { TextButton(onClick = runner::clear) { Text("Dismiss") } }) }
        runner.error?.let { NoticeBanner(it, StatusTone.ERROR) }
      }
    }
    val site = (sitePins as? Live.Ready)?.value?.map { InstallPinRow.from(it, InstallTarget.HOST) }
    val org = (orgPins as? Live.Ready)?.value?.map { InstallPinRow.from(it, InstallTarget.ORG) }
    when {
      site == null || org == null -> SkeletonList(rows = 4, modifier = Modifier.padding(space(2f)))
      site.isEmpty() && org.isEmpty() -> EmptyState("No plugins installed", body = "Browse the marketplace to add one to this site or the whole workspace.", icon = AglynIcons.named("extension"))
      else -> LazyColumn(Modifier.fillMaxSize().testTag("installed-list")) {
        val shadowedIds = site.map { it.listingId }.toSet()
        items(site + org, key = { "${it.scope}-${it.listingId}" }) { pin ->
          AglynListItem(
            title = pin.name,
            supporting = listOfNotNull(
              pin.version?.let { "v$it" },
              if (pin.scope == InstallTarget.ORG) "Every site" else "This site",
              if (pin.scope == InstallTarget.ORG && pin.listingId in shadowedIds) "this site has its own install" else null,
            ).joinToString(" · "),
            icon = AglynIcons.named("extension"),
            trailing = {
              OverflowMenu(
                listOf(
                  MenuAction("open-${pin.listingId}", "Details", "info") { context.navigate(MARKETPLACE_LISTING_SCREEN, mapOf("listing" to pin.listingId)) },
                  MenuAction("remove-${pin.listingId}", "Remove", "delete", destructive = true, enabled = installable) { removing = pin },
                ),
              )
            },
            onClick = { context.navigate(MARKETPLACE_LISTING_SCREEN, mapOf("listing" to pin.listingId)) },
            modifier = Modifier.testTag("pin-${pin.listingId}"),
          )
        }
      }
    }
  }
  removing?.let { pin ->
    ActionDialog(
      title = "Remove ${pin.name}?",
      body = if (pin.scope == InstallTarget.ORG) "It stops running on every site that uses the workspace's install." else "It stops running on this site.",
      icon = "delete",
      confirmLabel = "Remove",
      destructive = true,
      busy = runner.busy,
      error = runner.error,
      onDismiss = { runner.error = null; removing = null },
      onConfirm = { runner.run("Removed \"${pin.name}\".", onDone = { removing = null }) { api.uninstall(pin.listingId, hostId, pin.scope) } },
    )
  }
}

/** The licenses the workspace holds: each live purchase, who bought it, and what was paid. */
@Composable
fun LicencesScreen(context: NativePluginContext) {
  val orgId = context.orgId ?: return EmptyState("Pick a workspace to see its licenses", icon = AglynIcons.named("receipt"))
  var licensedTo by remember(orgId) { mutableStateOf<String?>(null) }
  val heldLive by remember(orgId, context.firestore) { context.firestore.observe(licencesQuery(orgId)) }.collectAsState(Live.Loading)
  val mineLive by remember(licensedTo, context.uid, context.firestore) { context.firestore.observe(boughtByYouQuery(context.uid, licensedTo)) }.collectAsState(Live.Loading)
  val held = (heldLive as? Live.Ready)?.value?.map(LicenceRow::from)
  val mine = (mineLive as? Live.Ready)?.value?.map(LicenceRow::from)
  var listingNames by remember { mutableStateOf<Map<String, String>>(emptyMap()) }
  var orgNames by remember { mutableStateOf<Map<String, String>>(emptyMap()) }
  val listingIds = (held.orEmpty() + mine.orEmpty()).map { it.listingId }.filter { it.isNotEmpty() }.distinct()
  LaunchedEffect(listingIds) {
    for (id in listingIds.filter { it !in listingNames }) {
      runCatching { context.firestore.get("$LISTINGS/$id") }.getOrNull()?.let { listingNames = listingNames + (id to (it.string("displayName") ?: id)) }
    }
  }
  val licensedIds = mine.orEmpty().mapNotNull { it.buyerOrgId }.distinct()
  LaunchedEffect(licensedIds) {
    // The workspace names the person already sees in the switcher; a workspace they have left stays its id.
    for (id in licensedIds.filter { it !in orgNames }) {
      runCatching { context.firestore.get("orgs/$id") }.getOrNull()?.string("name")?.let { orgNames = orgNames + (id to it) }
    }
  }
  val now = remember(held?.size, mine?.size) { nowMillis() }
  @Composable
  fun row(licence: LicenceRow, detail: String) = AglynListItem(
    title = listingNames[licence.listingId] ?: licence.listingId,
    supporting = listOfNotNull(detail, "Paid " + dollars(licence.paidCents.toDouble()), licence.createdAt?.let { relativeTime(it.epochMillis, now) }).joinToString(" · "),
    icon = AglynIcons.named("receipt"),
    onClick = { context.navigate(MARKETPLACE_LISTING_SCREEN, mapOf("listing" to licence.listingId)) },
  )
  Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).testTag("licences-list")) {
    ListHeader("Licenses")
    Column(Modifier.padding(horizontal = space(2f)), verticalArrangement = Arrangement.spacedBy(space(2f))) {
      SectionTabs(context, MARKETPLACE_LICENCES_SCREEN)
      NoticeBanner(
        "A marketplace purchase licenses one organization. Any member with install permission can install what this workspace owns — and a second workspace needs its own license.",
        StatusTone.INFO,
      )
      when {
        heldLive is Live.Failed -> EmptyState("Could not load licenses", body = "This workspace’s licenses could not be loaded. Check the connection and try again.", icon = AglynIcons.named("error"), tone = EmptyTone.ERROR)
        held == null -> SkeletonList(rows = 3)
        held.isEmpty() -> EmptyState("This workspace holds no licenses", body = "Anything bought for this workspace shows up here, whoever on the team paid for it.", icon = AglynIcons.named("receipt"))
        else -> SectionCard("This workspace", modifier = Modifier.testTag("licences-held")) {
          Text("Installable by any member with install permission, whoever on the team bought it", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
          held.forEach { licence -> row(licence, "Bought by " + boughtByLabel(licence, context.uid)) }
        }
      }
      when {
        mineLive is Live.Failed -> EmptyState("Could not load your purchases", body = "Your purchases could not be loaded. Check the connection and try again.", icon = AglynIcons.named("error"), tone = EmptyTone.ERROR)
        mine == null -> SkeletonList(rows = 3)
        mine.isEmpty() && licensedTo == null -> EmptyState("You have not bought anything yet", body = "Your own marketplace receipts appear here, across every workspace you belong to.", icon = AglynIcons.named("receipt"))
        else -> SectionCard("Bought by you", modifier = Modifier.testTag("licences-mine")) {
          Text("Your own receipts, and which workspace each license landed in", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
          SelectField(
            "Licensed to",
            listOf(SelectOption(orgId, "This workspace")) +
              orgNames.filterKeys { it != orgId }.entries.sortedBy { it.value.lowercase() }.map { SelectOption(it.key, it.value) } +
              SelectOption(EVERY_WORKSPACE, "Every workspace you belong to"),
            licensedTo,
            { licensedTo = it },
            Modifier.testTag("licences-licensed-to"),
            noneLabel = "Any workspace",
          )
          if (mine.isEmpty()) Text("None of your purchases is licensed there.", color = MaterialTheme.colorScheme.onSurfaceVariant)
          mine.forEach { licence -> row(licence, "Licensed to " + licensedToLabel(licence, orgId, orgNames)) }
        }
      }
    }
  }
}

/** Publish new version (a plugin's) and Edit listing, as the console's listing page offers its owner. */
@Composable
private fun OwnerActions(context: NativePluginContext, listingId: String, plugin: Boolean) {
  val orgId = context.orgId ?: return
  val scope = rememberCoroutineScope()
  val runner = remember(listingId) { ActionRunner(scope) }
  val api = remember(context.api, orgId) { SellerApi(context.api, orgId) }
  val doc by remember(listingId, context.firestore) { context.firestore.observeDoc("$LISTINGS/$listingId") }.collectAsState(Live.Loading)
  var editing by remember(listingId) { mutableStateOf<SellerListing?>(null) }
  val held = rememberMemberPermissions(context)
  FlowRow(horizontalArrangement = Arrangement.spacedBy(space(1f)), verticalArrangement = Arrangement.spacedBy(space(0.5f))) {
    if (plugin) {
      Button(onClick = { context.navigate("marketplace.publishPlugin", mapOf("listing" to listingId)) }, enabled = held.can(PUBLISH_KEY), modifier = Modifier.testTag("listing-publish-version")) { Text("Publish new version") }
    }
    OutlinedButton(
      onClick = { runner.clear(); editing = (doc as? Live.Ready)?.value?.let(SellerListing::from) },
      enabled = doc is Live.Ready && held.can(MANAGE_LISTINGS_KEY),
      modifier = Modifier.testTag("listing-edit"),
    ) { Text("Edit listing") }
  }
  if (!held.can(MANAGE_LISTINGS_KEY)) {
    Text(permissionRefusalText(MANAGE_LISTINGS_KEY), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.testTag("listing-edit-refusal"))
  }
  editing?.let { listing -> EditListingDialog(context, listing, runner, api) { editing = null } }
}

/** The console's report dialog, for a listing or a review. */
@Composable
private fun ReportDialog(label: String, noun: String, reviewUid: String?, listingId: String, api: MarketplaceApi, runner: ActionRunner, close: () -> Unit) {
  var reason by remember(reviewUid) { mutableStateOf("") }
  ActionDialog(
    title = "Report $label",
    body = "Tell us what is wrong with this $noun. A staff member reads every report. Reporting again updates your report rather than adding another one.",
    icon = "warning",
    confirmLabel = "Send report",
    confirmEnabled = reason.isNotBlank(),
    busy = runner.busy,
    error = runner.error,
    onDismiss = { runner.error = null; close() },
    onConfirm = { runner.run("Thanks — staff will review this report", onDone = close) { api.report(listingId, reason, reviewUid) } },
  ) {
    OutlinedTextField(reason, { reason = it.take(MAX_REPORT_REASON_LENGTH) }, label = { Text("Reason") }, minLines = 3, modifier = Modifier.fillMaxWidth().testTag("report-reason"))
  }
}

/**
 * A copied listing's install on this site, as the console's listing page reads it: the component or layout copy stamped with
 * the listing, or the site's theme when the site runs this listing's theme; null for anything else, or none.
 */
internal fun copyInstall(listing: ListingRow, copies: List<com.aglyn.core.FirestoreDoc>?, site: Map<String, Any?>?): Pair<String, String?>? {
  val installed: Map<String, Any?> = when (listing.artifactType) {
    "component", "layout" -> copies?.firstOrNull { it.data["deletedAt"] == null }?.data ?: return null
    "theme" -> {
      val stamp = site?.get("themeInstalledFrom") as? Map<*, *> ?: return null
      if (stamp["listingId"] != listing.id) return null
      mapOf("installedFrom" to stamp)
    }
    else -> return null
  }
  return copyUpdateState(installed, listing.latestVersion, listing.artifactType)
}

/**
 * `/marketplace/publisher/{handle}`, the console's `PublisherProfilePage` (AGL-4305): the publisher found by handle (or,
 * for an old link, by profile id), a renamed handle followed to its new one, then their card over the browse grid
 * filtered to what they have shared. A workspace with no site is told to add one, as the console does.
 */
@Composable
fun PublisherScreen(context: NativePluginContext, segment: String) {
  var current by remember(segment) { mutableStateOf(segment) }
  val wanted = current.ifEmpty { "-missing-" }
  val byHandle by remember(wanted, context.firestore) {
    context.firestore.observe(FirestoreQuery("publisherProfiles", filters = listOf(com.aglyn.core.FirestoreFilter("handle", com.aglyn.core.FilterOp.EQ, wanted)), limit = 1))
  }.collectAsState(Live.Loading)
  val byId by remember(wanted, context.firestore) { context.firestore.observeDoc("publisherProfiles/$wanted") }.collectAsState(Live.Loading)
  val tombstone by remember(wanted, context.firestore) { context.firestore.observeDoc("publisherHandles/$wanted") }.collectAsState(Live.Loading)
  val profile = (byHandle as? Live.Ready)?.value?.firstOrNull()?.let { PublisherProfile.from(it.id, it.data) }
    ?: (byId as? Live.Ready)?.value?.let { PublisherProfile.from(it.id, it.data) }
  val answered = byHandle !is Live.Loading && byId !is Live.Loading && tombstone !is Live.Loading
  // A handle that moved: its tombstone names the new one, and the page follows it.
  val movedTo = if (answered && profile == null) (tombstone as? Live.Ready)?.value?.string("movedTo").orEmpty() else ""
  LaunchedEffect(movedTo) { if (movedTo.isNotEmpty() && movedTo != current) current = movedTo }
  // The console's acting site: the open one, else any of the workspace's.
  val sites = if (context.hostId != null) null else (rememberWorkspaceSites(context) as? Live.Ready)?.value
  val shown = profile ?: PublisherProfile.from("", emptyMap())
  when {
    !answered && profile == null -> com.aglyn.ui.SkeletonList(rows = 6)
    sites != null && sites.isEmpty() -> Column(Modifier.fillMaxSize().padding(horizontal = space(2f)), verticalArrangement = Arrangement.spacedBy(space(1f))) {
      ListHeader(shown.title)
      PublisherCard(context, shown)
      NoticeBanner("Add a site to your organization to browse and install marketplace items.", StatusTone.INFO)
    }
    else -> BrowseScreen(context, publisher = shown)
  }
}

/** The publisher's card: logo (or initial), `@handle`, bio (or the console's line), and their contact links. */
@Composable
fun PublisherCard(context: NativePluginContext, profile: PublisherProfile) {
  val uri = androidx.compose.ui.platform.LocalUriHandler.current
  Row(Modifier.fillMaxWidth().testTag("publisher-card"), horizontalArrangement = Arrangement.spacedBy(space(2f))) {
    androidx.compose.foundation.layout.Box(Modifier.size(64.dp), contentAlignment = Alignment.Center) {
      if (profile.avatarUrl != null) {
        MediaThumb(mediaPreviewUrl(profile.avatarUrl, context.api.origin, null, 128), contentDescription = null, icon = "account_box", modifier = Modifier.size(64.dp))
      } else {
        Text(profile.title.take(1).uppercase(), style = MaterialTheme.typography.titleLarge, color = MaterialTheme.colorScheme.onSurfaceVariant)
      }
    }
    Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(space(0.5f))) {
      profile.handle?.let { Text("@$it", style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant) }
      if (profile.bio != null) {
        Text(profile.bio, style = MaterialTheme.typography.bodyMedium)
      } else {
        Text("Everything this publisher has shared to the marketplace.", style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
      }
      if (profile.supportEmail != null || profile.links.isNotEmpty()) {
        Row(horizontalArrangement = Arrangement.spacedBy(space(0.5f))) {
          profile.supportEmail?.let { email ->
            androidx.compose.material3.IconButton(onClick = { uri.openUri("mailto:$email") }) {
              Icon(AglynIcons.named("mail"), contentDescription = "Email support at $email")
            }
          }
          for (link in profile.links) {
            androidx.compose.material3.IconButton(onClick = { uri.openUri(link.url) }, modifier = Modifier.testTag("publisher-link-${link.key}")) {
              Icon(AglynIcons.named(publisherLinkIcon(link.key)), contentDescription = link.label)
            }
          }
        }
      }
    }
  }
}

private fun publisherLinkIcon(key: String): String = when (key) {
  "website" -> "language"
  "supportUrl" -> "support"
  "githubUrl" -> "code"
  "xUrl" -> "alternate_email"
  else -> "link"
}
