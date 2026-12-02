package com.aglyn.core

import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertEquals

private class SignedInAuth : AuthSession {
  override val state: StateFlow<AuthState> = MutableStateFlow(AuthState.SignedIn(AuthUser("u1", null, null)))
  override suspend fun idToken(forceRefresh: Boolean) = "token"
  override suspend fun signInWithEmail(email: String, password: String) = Unit
  override suspend fun signOut() = Unit
}

/** [hosts]: each site's own document, by id (a site absent here has none). */
private class MembershipReader(private val hosts: Map<String, Map<String, Any?>> = emptyMap()) : FirestoreReader {
  override suspend fun get(path: String): FirestoreDoc? = null
  override suspend fun page(query: FirestoreQuery) = FirestorePage(emptyList(), null)
  override fun observeDoc(path: String): Flow<Live<FirestoreDoc?>> = flowOf(
    Live.Ready(hosts[path.removePrefix("hosts/")]?.let { FirestoreDoc(path.removePrefix("hosts/"), path, it) }),
  )
  override fun observe(query: FirestoreQuery): Flow<Live<List<FirestoreDoc>>> = flowOf(
    Live.Ready(
      if (query.collectionPath.endsWith("/orgs")) {
        listOf(FirestoreDoc("o1", "users/u1/orgs/o1", mapOf("orgName" to "Acme", "role" to "owner")))
      } else {
        listOf("bakery" to "Bakery", "shop" to "Shop").map { (id, name) ->
          FirestoreDoc(id, "users/u1/hostMemberships/$id", mapOf("orgId" to "o1", "displayName" to name, "role" to "admin"))
        }
      },
    ),
  )
}

class WorkspaceSelectTest {
  @Test
  fun aFreshInstallPicksTheSiteItWasAskedFor() = runTest(UnconfinedTestDispatcher()) {
    val store = WorkspaceStore(backgroundScope, SignedInAuth(), MembershipReader(), InMemoryKeyValueStore())
    assertEquals("bakery", store.state.value.site?.id)
    store.selectSite("shop")
    assertEquals("shop", store.state.value.site?.id)
  }

  @Test
  fun theShownSiteWearsItsOwnDocumentsFaviconOverTheMirror() = runTest(UnconfinedTestDispatcher()) {
    // The membership rows carry no favicon (a favicon that never reached the mirror); the bakery's own document has one.
    val reader = MembershipReader(mapOf("bakery" to mapOf("seo" to mapOf("favicon" to "media:org:o1/fav"))))
    val store = WorkspaceStore(backgroundScope, SignedInAuth(), reader, InMemoryKeyValueStore())
    assertEquals("bakery", store.state.value.site?.id)
    assertEquals("media:org:o1/fav", store.state.value.site?.favicon)
    // Only the shown site wears it; the list keeps the mirror's rows.
    assertEquals(null, store.state.value.sites.first { it.id == "bakery" }.favicon)
    // A site with no picture anywhere stays without one, so its header draws the initials.
    store.selectSite("shop")
    assertEquals("shop", store.state.value.site?.id)
    assertEquals(null, store.state.value.site?.favicon)
  }
}
