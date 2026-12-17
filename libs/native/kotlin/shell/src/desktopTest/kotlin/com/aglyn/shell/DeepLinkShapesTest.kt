package com.aglyn.shell

import com.aglyn.contracts.Contracts
import com.aglyn.pluginhost.DeepLinks
import com.aglyn.pluginhost.NativeDeepLink
import com.aglyn.pluginhost.NativeLinkTarget
import com.aglyn.pluginhost.NativePluginRegistry
import kotlin.test.Test
import kotlin.test.assertEquals

/**
 * Every link shape the server stores, run through the resolver against the platform's real routes (Sites, Pages, the
 * core spec screens) and the plugins' routes as the generated link table declares them (AGL-4215, AGL-4305). The plugin
 * manifest's own test holds the real plugin registrations to the same table.
 */
class DeepLinkShapesTest {
  /** The plugins' routes as the generated link table declares them, which every plugin registers (AGL-4305). */
  private val pluginRoutes = Contracts.nativeDeepLinks.filter { it.plugin != "core" && it.plugin != "site" }
    .map { NativeDeepLink(it.plugin, it.id, it.path, it.screen, it.scope?.raw) }

  private val routes = NativePluginRegistry().also { it.load(PLATFORM_ENTRIES) }.deepLinks() + pluginRoutes

  private fun screen(id: String, vararg params: Pair<String, String>) = NativeLinkTarget.Screen(id, mapOf(*params))

  private val site = arrayOf("orgSlug" to "acme", "hostSlug" to "shop")

  @Test
  fun everyStoredLinkShapeOpensThePageItNames() {
    val cases = listOf(
      // The console's own order address (the Orders card, order notices) opens that order, not the list.
      "/acme/hosts/shop/products/orders?order=o1" to screen("commerce.order", *site, "order" to "o1", "orderId" to "o1"),
      "/acme/hosts/shop/products/orders?quote=q1" to screen("commerce.quote", *site, "quote" to "q1"),
      "/acme/hosts/shop/products/orders?order=" to screen("commerce.orders", *site, "order" to ""),
      "/acme/hosts/shop/products/returns?return=r%201" to screen("commerce.return", *site, "return" to "r 1", "returnId" to "r 1"),
      "/acme/hosts/shop/products/returns" to screen("commerce.returns", *site),
      "/acme/hosts/shop/products/catalog" to screen("commerce.products", *site),
      "/acme/hosts/shop/products/catalog?product=p1" to screen("commerce.product", *site, "product" to "p1", "productId" to "p1"),
      "/acme/hosts/shop/products/shipping" to screen("commerce.settingsShipping", *site),
      "/acme/hosts/shop/products/notifications" to screen("commerce.settingsNotifications", *site),
      "/acme/hosts/shop/products/subscriptions?subscription=s1" to screen("commerce.subscription", *site, "subscription" to "s1", "subscriptionId" to "s1"),
      "/acme/hosts/shop/products/pos" to screen("commerce.hardware", *site),
      // The store sections whose screens the sidebar already opened, now their links too (AGL-4305).
      "/acme/hosts/shop/products/promotions" to screen("commerce.promotions", *site),
      "/acme/hosts/shop/products/analytics" to screen("commerce.sales", *site),
      "/acme/accounting/activity" to screen("accounting.activity", "orgSlug" to "acme"),
      // One email template is its own page (AGL-4305), never the Besigner or the templates list.
      "/acme/hosts/shop/emails/templates/t1" to screen("email.template", *site, "id" to "t1"),
      // The marketplace hub's sections win over a listing's `/marketplace/{id}`.
      "/acme/marketplace/payouts" to screen("marketplace.sell", "orgSlug" to "acme", "section" to "payouts"),
      "/acme/marketplace/listings" to screen("marketplace.sell", "orgSlug" to "acme", "section" to "listings"),
      "/acme/marketplace/licences" to screen("marketplace.licenses", "orgSlug" to "acme"),
      "/acme/marketplace/upload" to screen("marketplace.publish", "orgSlug" to "acme"),
      "/acme/marketplace/l1" to screen("marketplace.listing", "orgSlug" to "acme", "listingId" to "l1"),
      // A workspace's own address (Home), its Sites, and a workspace setting.
      "/acme" to NativeLinkTarget.Unmatched("/acme"),
      "/acme/hosts" to screen("site.sites", "orgSlug" to "acme"),
      "/acme/settings/sso" to screen("core.settings.sso", "orgSlug" to "acme"),
      // A staff link's `#fragment` names a spot on the page, never part of its id.
      "/admin/orgs/org-1#site-care" to screen("core.staff.org", "orgId" to "org-1"),
      // A plugin's staff page opens in the staff scope like core's (AGL-4305).
      "/admin/hardware-orders" to screen("commerce.staffHardwareOrders"),
      "/admin/reader-start-up-screen" to screen("commerce.staffReaderSplash"),
      // A site's Admin and the staff console share `/admin`; each opens in its own scope (AGL-4305).
      "/admin" to screen("core.staff.overview"),
      "/acme/hosts/shop/admin" to screen("core.site.general", *site),
      "/acme/hosts/shop/admin/general" to screen("core.site.general", *site),
      "/acme/hosts/shop/analytics" to NativeLinkTarget.Unmatched("/acme/hosts/shop/analytics"),
      "/acme/crm/leads/l1" to screen("crm.lead", "orgSlug" to "acme", "lead" to "l1"),
      "/acme/hosts/shop/ai-jobs/j1" to screen("ai.job", *site, "jobId" to "j1"),
      withAiJobPath("/acme/hosts/shop?aiJob=j1") to screen("ai.job", *site, "jobId" to "j1"),
      "/acme/hosts/shop/screens/s1" to screen("site.pages", *site, "screenId" to "s1"),
      "/acme/hosts/shop/screens/list" to screen("site.pages", *site),
    )
    for ((link, expected) in cases) assertEquals(expected, DeepLinks.resolve(link, routes), link)
  }

  /** The platform registers exactly the core's and the site platform's rows of the generated link table (AGL-4305). */
  @Test
  fun thePlatformRegistersTheGeneratedLinkTable() {
    val registered = NativePluginRegistry().also { it.load(PLATFORM_ENTRIES) }.deepLinks()
      .map { listOf(it.pluginId, it.id, it.path, it.screen, it.scope.orEmpty()) }.toSet()
    val table = Contracts.nativeDeepLinks.filter { it.plugin == "core" || it.plugin == "site" }
      .map { listOf(it.plugin, it.id, it.path, it.screen, it.scope?.raw.orEmpty()) }.toSet()
    assertEquals(table, registered)
  }

  @Test
  fun aNotificationLinkOpensWhereTheConsoleOpensIt() {
    val follow = { link: String? -> DeepLinks.notificationLink(link, "acme", "h1", "shop") }
    assertEquals("/acme/hosts/shop/products/orders?order=o1", follow("/h1/products/orders?order=o1"))
    assertEquals("/acme/hosts/shop?aiJob=j1", follow("/h1?aiJob=j1"))
    assertEquals("/h10/bookings", follow("/h10/bookings"))
    assertEquals("/acme/settings/sso", follow("/org/settings/sso"))
    // A stored `/hosts` is the workspace's Sites, as on the Mac and iPhone, not a workspace called "hosts".
    assertEquals("/acme/hosts", follow("/hosts"))
    assertEquals(screen("site.sites", "orgSlug" to "acme"), DeepLinks.resolve(follow("/hosts"), routes))
    assertEquals(screen("marketplace.sell", "orgSlug" to "acme", "section" to "payouts"), DeepLinks.resolve(follow("/org/marketplace/payouts"), routes))
    assertEquals("https://example.com/x", follow("https://example.com/x"))
    assertEquals(null, follow(null))
    assertEquals("/h1/bookings", DeepLinks.notificationLink("/h1/bookings", "acme", "h1", null))
  }

  @Test
  fun aLinkWithAFragmentStillNamesItsWorkspace() {
    val workspace = com.aglyn.core.WorkspaceState(
      orgs = listOf(com.aglyn.core.WorkspaceOrg("org-acme", "Acme", "acme", "owner")), sites = emptyList(), ready = true,
    )
    assertEquals(LinkScope("org-acme", whole = true), linkScopeOf("/acme#top", workspace))
  }
}
