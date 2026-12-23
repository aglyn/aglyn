package com.aglyn.pluginhost

import io.ktor.http.decodeURLPart
import io.ktor.http.decodeURLQueryComponent

/**
 * Turns a console URL or path into where the app should go. Every link the
 * app meets is a console link: an App Link to the console's own domain, an
 * `aglyn://` link, or a notification's `link`. A plugin that answers a path
 * natively registers a deep link for it; a Besigner page opens the Besigner
 * inside the app; anything else is [Unmatched], which the shell answers with
 * its nearest native screen. No link ever opens a console page.
 */
sealed interface NativeLinkTarget {
  data class Screen(val screen: String, val params: NativeParams) : NativeLinkTarget
  data class Besigner(val path: String) : NativeLinkTarget
  data class Unmatched(val path: String) : NativeLinkTarget
}

data class ConsoleScopeSplit(val orgSlug: String? = null, val hostSlug: String? = null, val rest: String)

object DeepLinks {
  /**
   * The console nests most pages under their workspace and site:
   * `/{orgSlug}/hosts/{hostSlug}/redirects` and `/{orgSlug}/crm`. Its own
   * top-level sections are not workspaces and are matched whole.
   */
  val CONSOLE_TOP_LEVEL = setOf("admin", "api", "auth", "billing", "manage", "signin", "signup", "support")

  private val HTTP_URL = Regex("^(https?)://([^/?#]*)([^?#]*)(\\?[^#]*)?(#.*)?$", RegexOption.IGNORE_CASE)
  private val AGLYN_URL = Regex("^aglyn://(.*)$", RegexOption.IGNORE_CASE)

  fun splitConsoleScope(path: String): ConsoleScopeSplit {
    val segments = path.split('/').filter { it.isNotEmpty() }
    if (segments.isEmpty() || segments[0] in CONSOLE_TOP_LEVEL) return ConsoleScopeSplit(rest = path.ifEmpty { "/" })
    val orgSlug = segments[0]
    if (segments.getOrNull(1) == "hosts" && !segments.getOrNull(2).isNullOrEmpty()) {
      return ConsoleScopeSplit(orgSlug, segments[2], "/" + segments.drop(3).joinToString("/"))
    }
    return ConsoleScopeSplit(orgSlug, rest = "/" + segments.drop(1).joinToString("/"))
  }

  /**
   * The console's sections the apps have no screen for, so a link to one stays in the browser (AGL-4059): the same list
   * the console's `apple-app-site-association` excludes (`NATIVE_WEB_ONLY_TOP_LEVEL_SEGMENTS`, `native-app-association.ts`),
   * and the Android manifest's App Link filter refuses on Android 15 and later.
   */
  val WEB_ONLY_TOP_LEVEL = listOf("auth", "edit-access", "kiosk", "oauth", "p", "signin", "signout", "sso")

  /** The pre-sign-in pages the apps finish themselves; only the page itself, never anything under it (`NATIVE_AUTH_LINK_SEGMENTS`). */
  val AUTH_LINK_TOP_LEVEL = listOf("account-recovery", "reset-password", "signup", "verify-email")

  /**
   * Whether a console page link (its path, the query ignored) is one the app opens, as the console's app-link documents
   * claim it: every page but the framework's (`/_…`), the route handlers (`/api`), `/.well-known`, the web-only sections
   * and anything under an auth page. Android before 15 cannot refuse a path in the manifest, so one of these can still
   * reach the app, which hands it back to the browser.
   */
  fun opensInApp(link: String?): Boolean {
    val path = consolePathOf(link)?.substringBefore('?')?.substringBefore('#') ?: return false
    if (path.startsWith("/_") || path == "/api" || path.startsWith("/api/") || path.startsWith("/.well-known/")) return false
    val segments = path.split('/').filter { it.isNotEmpty() }
    val first = segments.firstOrNull() ?: return true
    if (first in WEB_ONLY_TOP_LEVEL) return false
    return !(first in AUTH_LINK_TOP_LEVEL && segments.size > 1)
  }

  /** The path part of a console URL, an `aglyn://` URL, or a bare path. */
  fun consolePathOf(link: String?): String? {
    val value = (link ?: "").trim()
    if (value.isEmpty()) return null
    if (value.startsWith("/")) return if (value.startsWith("//")) null else value
    AGLYN_URL.matchEntire(value)?.let { return "/" + it.groupValues[1].trimStart('/') }
    val match = HTTP_URL.matchEntire(value) ?: return null
    if (match.groupValues[2].isEmpty()) return null
    return match.groupValues[3].ifEmpty { "/" } + match.groupValues[4]
  }

  /**
   * Matches `/a/:b/c` against a path; returns the `:` params or null. A param may name the values it takes,
   * `:section(payouts|sales)`, or the ones it refuses, `:listingId(!upload)`: a console page whose literal segment sits
   * where an id would never becomes that id (AGL-4215).
   */
  fun matchPathPattern(pattern: String, path: String): Map<String, String>? {
    val want = pattern.split('/').filter { it.isNotEmpty() }
    val have = path.split('/').filter { it.isNotEmpty() }
    if (want.size != have.size) return null
    val params = linkedMapOf<String, String>()
    for (i in want.indices) {
      val param = PathParam.of(want[i])
      if (param != null) {
        val decoded = runCatching { have[i].decodeURLPart() }.getOrNull() ?: return null
        if (!param.admits(decoded)) return null
        params[param.name] = decoded
      } else if (want[i] != have[i]) {
        return null
      }
    }
    return params
  }

  /** One `:name`, `:name(a|b)` or `:name(!a|b)` segment of a route pattern. */
  internal class PathParam(val name: String, val values: Set<String>?, val refuses: Boolean) {
    /** Whether it takes any value but the ones it refuses (an id), rather than one of a few named pages. */
    val open get() = values == null || refuses

    fun admits(value: String) = values == null || (value in values) != refuses

    companion object {
      fun of(segment: String): PathParam? {
        if (!segment.startsWith(":")) return null
        val body = segment.substring(1)
        val at = body.indexOf('(')
        if (at < 0 || !body.endsWith(")")) return PathParam(body, null, false)
        var list = body.substring(at + 1, body.length - 1)
        val refuses = list.startsWith("!")
        if (refuses) list = list.substring(1)
        return PathParam(body.substring(0, at), list.split('|').toSet(), refuses)
      }
    }
  }

  /**
   * A route pattern split into its path and the query keys it needs: `/products/orders?order=:orderId` matches
   * `/products/orders` only when the link carries a non-empty `order`, and binds it as `orderId` (the console's own
   * order and quote addresses, AGL-4215).
   */
  internal class RoutePattern(pattern: String) {
    val path = pattern.substringBefore('?')
    val query: List<Pair<String, String>> = if ('?' !in pattern) emptyList() else pattern.substringAfter('?').split('&').mapNotNull { pair ->
      val key = pair.substringBefore('=', "")
      val value = pair.substringAfter('=', "")
      if (key.isEmpty() || !value.startsWith(":")) null else key to value.substring(1)
    }
    val segments = path.split('/').count { it.isNotEmpty() }

    /** How many segments take any value; a pattern with fewer wins a tie. */
    val openParams = path.split('/').count { PathParam.of(it)?.open == true }

    /** The query params it binds, or null when the link lacks one it needs. */
    fun bind(linkQuery: Map<String, String>): Map<String, String>? {
      val bound = linkedMapOf<String, String>()
      for ((key, param) in query) bound[param] = linkQuery[key]?.takeIf { it.isNotEmpty() } ?: return null
      return bound
    }
  }

  /** A link without its `#fragment`, which names a spot on a page and never a page (`/admin/orgs/{id}#site-care`). */
  fun withoutFragment(link: String): String = link.substringBefore('#')

  internal fun parseQuery(query: String): Map<String, String> = query.split('&')
    .filter { it.isNotEmpty() }
    .associate { pair ->
      val at = pair.indexOf('=')
      val key = if (at < 0) pair else pair.substring(0, at)
      val value = if (at < 0) "" else pair.substring(at + 1)
      key.decodeURLQueryComponent(plusIsSpace = true) to value.decodeURLQueryComponent(plusIsSpace = true)
    }

  fun resolve(link: String?, deepLinks: List<NativeDeepLink>): NativeLinkTarget? {
    val raw = consolePathOf(link) ?: return null
    val full = withoutFragment(raw)
    val at = full.indexOf('?')
    val path = if (at < 0) full else full.substring(0, at)
    val query = if (at < 0) emptyMap() else parseQuery(full.substring(at + 1))
    val scope = splitConsoleScope(path)
    match(scope.rest, query, deepLinks, scope)?.let { (screen, params) ->
      return NativeLinkTarget.Screen(
        screen,
        buildMap {
          putAll(params)
          scope.orgSlug?.let { put("orgSlug", it) }
          scope.hostSlug?.let { put("hostSlug", it) }
        },
      )
    }
    return if (BesignerPaths.isBesignerPath(raw)) NativeLinkTarget.Besigner(raw) else NativeLinkTarget.Unmatched(full)
  }

  /** Whether a link's scope is the one a route is preferred in ([NativeDeepLink.scope]). */
  fun scopeFits(routeScope: String?, link: ConsoleScopeSplit): Boolean = when (routeScope) {
    "staff" -> link.orgSlug == null
    "site" -> link.hostSlug != null
    "workspace" -> link.orgSlug != null && link.hostSlug == null
    else -> true
  }

  /**
   * The registered screen a scoped console path (`/products/orders`, the part after `/{orgSlug}/hosts/{hostSlug}`) and its
   * query open, with the query, the query keys a pattern binds and the path's params; null when no route answers it. When
   * the link's [scope] is known, a route preferred in that scope wins over one that is not (AGL-4305: the staff console's
   * `/admin` is Staff › Overview, a site's is Site admin › General); a route preferred elsewhere still answers when nothing
   * else does.
   */
  fun match(
    rest: String,
    query: Map<String, String>,
    deepLinks: List<NativeDeepLink>,
    scope: ConsoleScopeSplit? = null,
  ): Pair<String, NativeParams>? {
    // Most specific pattern first: in a tie in length, the one that needs more of the query, then the one with fewer
    // segments that take any value (`/marketplace/payouts` and `:section(payouts|…)` before `:listingId`).
    val ordered = deepLinks.map { it to RoutePattern(it.path) }.sortedWith(
      compareByDescending<Pair<NativeDeepLink, RoutePattern>> { it.second.segments }
        .thenByDescending { it.second.query.size }
        .thenBy { it.second.openParams },
    )
    for (preferred in if (scope == null) listOf(false) else listOf(true, false)) {
      for ((candidate, pattern) in ordered) {
        if (preferred && scope != null && !scopeFits(candidate.scope, scope)) continue
        val params = matchPathPattern(pattern.path, rest) ?: continue
        val bound = pattern.bind(query) ?: continue
        return candidate.screen to buildMap {
          putAll(query)
          putAll(bound)
          putAll(params)
        }
      }
    }
    return null
  }

  /**
   * A notification's stored link as the console follows it (`normalizeNotificationLink`, AGL-644): host notifications
   * are stored as `/{hostDocId}/…` and opened at `/{orgSlug}/hosts/{subdomain}/…`, `/org/…` is the workspace's own
   * `/{orgSlug}/…`, and the bare `/hosts` is the workspace's Sites. Anything else, and an absolute URL, is left as it is.
   */
  fun notificationLink(link: String?, orgSlug: String?, hostId: String?, hostSubdomain: String?): String? {
    if (link.isNullOrEmpty()) return null
    if (!link.startsWith("/")) return link
    if (!orgSlug.isNullOrEmpty() && !hostId.isNullOrEmpty() && !hostSubdomain.isNullOrEmpty()) {
      val prefix = "/$hostId"
      if (link == prefix || link.startsWith("$prefix/") || link.startsWith("$prefix?")) {
        return "/$orgSlug/hosts/$hostSubdomain" + link.substring(prefix.length)
      }
    }
    if (!orgSlug.isNullOrEmpty()) {
      if (link == "/org" || link.startsWith("/org/") || link.startsWith("/org?")) return "/$orgSlug" + link.substring("/org".length)
      if (link == "/hosts") return "/$orgSlug/hosts"
    }
    return link
  }
}

/** A plugin's own page path under the picked workspace or site, as the console nests it. */
fun scopedConsolePath(path: String, scope: ConsoleScope, orgSlug: String?, hostSlug: String?): String {
  val rest = if (path.startsWith("/")) path else "/$path"
  if (scope == ConsoleScope.ABSOLUTE) return rest
  if (orgSlug.isNullOrEmpty()) return "/"
  val tail = if (rest == "/") "" else rest
  if (scope == ConsoleScope.ORG) return "/$orgSlug$tail"
  if (hostSlug.isNullOrEmpty()) return "/$orgSlug/hosts"
  return "/$orgSlug/hosts/$hostSlug$tail"
}
