// Copyright 2026 Aglyn LLC
// SPDX-License-Identifier: Apache-2.0

package com.aglyn.plugins.email

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Button
import androidx.compose.material3.Checkbox
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.foundation.text.KeyboardOptions
import com.aglyn.contracts.Contracts
import com.aglyn.contracts.currencyMinorToMajor
import com.aglyn.contracts.customFieldCurrency
import com.aglyn.contracts.deviceTimeZone
import com.aglyn.contracts.formatReceiptTime
import com.aglyn.contracts.parseCurrencyInput
import com.aglyn.contracts.permissionRefusalText
import com.aglyn.core.ApiMethod
import com.aglyn.core.ConsoleApiError
import com.aglyn.core.FilterOp
import com.aglyn.core.FirestoreDoc
import com.aglyn.core.FirestoreFilter
import com.aglyn.core.FirestoreOrder
import com.aglyn.core.FirestoreQuery
import com.aglyn.core.FirestoreTimestamp
import com.aglyn.core.Live
import com.aglyn.core.OrgAccess
import com.aglyn.core.firestoreJson
import com.aglyn.core.listquery.nameSearchKey
import com.aglyn.pluginhost.NativePluginContext
import com.aglyn.pluginhost.rememberMemberPermissions
import com.aglyn.pluginhost.rememberWorkspaceSites
import com.aglyn.ui.FieldEditor
import com.aglyn.ui.FieldKind
import com.aglyn.ui.FieldOption
import com.aglyn.ui.FieldSpec
import com.aglyn.ui.NoticeBanner
import com.aglyn.ui.OutlinedButton
import com.aglyn.ui.StatusTone
import com.aglyn.ui.TextButton
import com.aglyn.ui.space
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull

/*
 * AN AUDIENCE'S FILTERS, natively (AGL-4305; the Swift plugin's `AudienceFilters.swift`): every control of the
 * console's `DynamicListRuleFields`, with its labels and helper words, reading its choices from the collections the
 * console's hooks read, and the sentences that read the rule back above them. The draft is text, as the console's is;
 * [audienceDraftToRule] is the one place it becomes the stored rule.
 */

/** One choice a filter offers: the stored id and how it reads. */
data class AudienceChoice(val id: String, val label: String)

/** A custom contact field the condition rows filter on (`useOrgContactFields`). */
data class AudienceFieldChoice(val key: String, val label: String, val type: String, val options: List<String>, val currency: String?)

/** The choices the filters offer, read as the console's form reads them. */
class AudienceFilterChoices {
  var segments by mutableStateOf(emptyList<AudienceChoice>())
  var views by mutableStateOf(emptyList<AudienceChoice>())
  var lists by mutableStateOf(emptyList<AudienceChoice>())
  var campaigns by mutableStateOf(emptyList<AudienceChoice>())
  var campaignsReady by mutableStateOf(false)
  var team by mutableStateOf(emptyList<AudienceChoice>())
  var teamError by mutableStateOf<String?>(null)
  var fields by mutableStateOf(emptyList<AudienceFieldChoice>())
  var fieldsReady by mutableStateOf(false)
  var companyHits by mutableStateOf(emptyList<AudienceChoice>())
  val companyNames = mutableStateMapOf<String, String>()
  var searching by mutableStateOf(false)

  private suspend fun read(context: NativePluginContext, query: FirestoreQuery): List<FirestoreDoc> =
    runCatching { context.firestore.page(query).docs }.getOrDefault(emptyList())

  private fun named(docs: List<FirestoreDoc>) = docs.map { AudienceChoice(it.id, it.string("name")?.takeIf { n -> n.isNotEmpty() } ?: it.id) }

  suspend fun load(context: NativePluginContext, orgId: String, hostId: String) {
    // `useOrgContactSegments`, `useOrgLists`: fifty, by name.
    segments = named(read(context, FirestoreQuery("orgs/$orgId/contactSegments", orderBy = listOf(FirestoreOrder("name")), limit = 50)))
    lists = named(read(context, FirestoreQuery("orgs/$orgId/lists", orderBy = listOf(FirestoreOrder("name")), limit = 50)))
    // `useOrgCrmViews`: the Contacts views this reader may list whose every filter an audience can carry.
    views = read(
      context,
      FirestoreQuery(
        "orgs/$orgId/crmViews", filters = listOf(FirestoreFilter("section", FilterOp.EQ, "contacts")),
        orderBy = listOf(FirestoreOrder("name")), limit = 50,
      ),
    ).filter { doc ->
      val listed = doc.bool("shared") == true || (context.uid.isNotEmpty() && doc.string("ownerUid") == context.uid)
      !doc.string("name").isNullOrEmpty() && listed && audienceViewIsOffered(doc.data["filters"])
    }.map { AudienceChoice(it.id, it.string("name") ?: it.id) }
    // `useSiteContainerOptions('campaign', hostId)`: the org's campaigns placed on this site, live ones, A to Z.
    campaigns = read(
      context,
      FirestoreQuery(
        "orgs/$orgId/emailCampaigns",
        filters = listOf(
          FirestoreFilter("visibleTo", FilterOp.ARRAY_CONTAINS_ANY, listOf(OrgAccess.ORG_SCOPE_TOKEN, OrgAccess.hostScopeToken(hostId))),
        ),
        orderBy = listOf(FirestoreOrder("__name__")), limit = 51,
      ),
    ).take(50).filter { it.data["deletedAt"] == null }.map { AudienceChoice(it.id, it.string("name") ?: it.id) }
      .sortedWith(compareBy(String.CASE_INSENSITIVE_ORDER) { it.label })
    campaignsReady = true
    // `useOrgContactFields`: live definitions, in their order.
    fields = read(context, FirestoreQuery("orgs/$orgId/contactFields", limit = 50))
      .filter { it.data["retiredAt"] == null }
      .mapNotNull { doc ->
        val key = doc.string("key") ?: return@mapNotNull null
        ((doc.data["order"] as? Number)?.toDouble() ?: 0.0) to AudienceFieldChoice(
          key, doc.string("label")?.takeIf { it.isNotEmpty() } ?: key, doc.string("type") ?: "text",
          (doc.data["options"] as? List<*>).orEmpty().filterIsInstance<String>(), doc.string("currency"),
        )
      }
      .sortedBy { it.first }.map { it.second }
    fieldsReady = true
    // `useOrgMemberOptions`: the team through the members route, so an owner can be any member.
    try {
      val answer = context.api.request("/api/orgs/members", query = mapOf("orgId" to orgId)) as? JsonObject
      team = (answer?.get("members") as? JsonArray).orEmpty().mapNotNull { member ->
        fun text(key: String) = ((member as? JsonObject)?.get(key) as? JsonPrimitive)?.contentOrNull?.takeIf { it.isNotEmpty() }
        val uid = text("\$id") ?: return@mapNotNull null
        AudienceChoice(uid, text("displayName") ?: text("email") ?: uid)
      }.sortedWith(compareBy(String.CASE_INSENSITIVE_ORDER) { it.label })
    } catch (error: Throwable) {
      teamError = (error as? ConsoleApiError)?.message?.takeIf { it.isNotEmpty() } ?: "The team could not be read."
    }
  }

  /** `useOrgCompanyOptions`: one screen of prefix matches on the typed name; nothing is read until something is typed. */
  suspend fun searchCompanies(context: NativePluginContext, orgId: String, search: String) {
    val key = nameSearchKey(search)
    if (key.isEmpty()) {
      companyHits = emptyList()
      return
    }
    searching = true
    companyHits = read(
      context,
      FirestoreQuery(
        "orgs/$orgId/companies",
        filters = listOf(FirestoreFilter("nameLower", FilterOp.GTE, key), FirestoreFilter("nameLower", FilterOp.LTE, key + "")),
        orderBy = listOf(FirestoreOrder("nameLower")), limit = 20,
      ),
    ).map { AudienceChoice(it.id, it.string("name") ?: it.id) }
    for (hit in companyHits) companyNames[hit.id] = hit.label
    searching = false
  }

  /** The names of companies a rule already names, so a chip reads "Acme" months later. */
  suspend fun resolveCompanies(context: NativePluginContext, orgId: String, ids: List<String>) {
    for (id in ids.filter { it !in companyNames }.take(30)) {
      companyNames[id] = runCatching { context.firestore.get("orgs/$orgId/companies/$id") }.getOrNull()?.string("name") ?: id
    }
  }
}

/** The stored ids a picker's options no longer list stay offered as themselves, so saving keeps them. */
private fun options(rows: List<AudienceChoice>, keeping: List<String>): List<FieldOption> {
  val known = rows.map { it.id }.toSet()
  return keeping.filter { it !in known }.map { FieldOption(it, it) } + rows.map { FieldOption(it.id, it.label) }
}

private fun split(value: String) = value.split(',').map { it.trim() }.filter { it.isNotEmpty() }

@Composable
private fun Caption(text: String, modifier: Modifier = Modifier) {
  Text(text, modifier, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
}

@Composable
private fun Heading(text: String) {
  Text(text, style = MaterialTheme.typography.titleSmall)
}

@Composable
private fun Typed(key: String, label: String, placeholder: String, value: String, onChange: (String) -> Unit, help: String? = null) {
  Column {
    OutlinedTextField(
      value, onChange, label = { Text(label) }, placeholder = { Text(placeholder) }, singleLine = true,
      modifier = Modifier.fillMaxWidth().testTag("field-$key"),
    )
    help?.let { Caption(it) }
  }
}

/** Every control of the console's audience rule, in its sections and words. */
@Composable
fun AudienceFilterSections(
  context: NativePluginContext,
  orgId: String,
  /** The site whose people the filters read; its campaigns are the ones offered. */
  hostId: String,
  /** The audience being edited, kept out of its own list pickers: a rule naming its own list would oscillate. */
  listId: String,
  draft: AudienceRuleDraft,
  onChange: (AudienceRuleDraft) -> Unit,
) {
  val choices = remember(hostId) { AudienceFilterChoices() }
  var companySearch by remember { mutableStateOf("") }
  LaunchedEffect(choices) {
    choices.load(context, orgId, hostId)
    choices.resolveCompanies(context, orgId, draft.companyIds)
  }
  LaunchedEffect(choices, companySearch) { choices.searchCompanies(context, orgId, companySearch) }
  fun map(rows: List<AudienceChoice>) = rows.associate { it.id to it.label }
  val names = AudienceRuleNames(
    lists = map(choices.lists), segments = map(choices.segments), views = map(choices.views), campaigns = map(choices.campaigns),
    members = map(choices.team), companies = choices.companyNames.toMap(), fields = choices.fields.associate { it.key to it.label },
  )
  fun number(key: String, label: String, value: String, help: String? = null, set: (String) -> AudienceRuleDraft) =
    @Composable { FieldEditor(FieldSpec(key, label, FieldKind.NUMBER, help = help), value, { onChange(set(it)) }) }

  Column(Modifier.fillMaxWidth().testTag("audience-filters"), verticalArrangement = Arrangement.spacedBy(space(1.5f))) {
    Heading("This audience")
    Column(Modifier.testTag("audience-summary")) {
      for (line in describeAudienceRule(audienceDraftToRule(draft), names)) Text(line, style = MaterialTheme.typography.bodyMedium)
    }
    FieldEditor(
      FieldSpec("sources", "People from", FieldKind.MULTI_SELECT, options = AUDIENCE_SOURCES.map { FieldOption(it, AUDIENCE_SOURCE_LABELS[it] ?: it) }),
      draft.sources.joinToString(","), { onChange(draft.copy(sources = split(it))) },
    )
    FieldEditor(
      FieldSpec(
        "match", "Match", FieldKind.SELECT, options = AudienceMatch.entries.map { FieldOption(it.name, it.label) }, emptyLabel = null,
        help = "A saved segment always applies",
      ),
      draft.match.name, { value -> onChange(draft.copy(match = AudienceMatch.entries.firstOrNull { it.name == value } ?: AudienceMatch.ALL)) },
    )
    FieldEditor(FieldSpec("createdAfter", "Created after", FieldKind.DATE), draft.createdAfter, { onChange(draft.copy(createdAfter = it)) })
    FieldEditor(FieldSpec("createdBefore", "Created before", FieldKind.DATE), draft.createdBefore, { onChange(draft.copy(createdBefore = it)) })
    Typed("formNames", "Submitted form", "Contact us", draft.formNames, { onChange(draft.copy(formNames = it)) }, help = "Form submissions only")
    FieldEditor(
      FieldSpec(
        "campaignIds", "In campaign", FieldKind.MULTI_SELECT, options = options(choices.campaigns, draft.campaignIds),
        help = "Contacts and form submissions filed under any campaign picked. Being in a campaign is not consent to be emailed.",
      ),
      draft.campaignIds.joinToString(","), { onChange(draft.copy(campaignIds = split(it))) },
    )
    if (choices.campaignsReady && choices.campaigns.isEmpty()) {
      Caption("This site has no campaigns yet. Create one from Marketing to build an audience from it.")
    }

    Heading("Contacts")
    if ("contacts" !in draft.sources) {
      Caption(
        "These apply only to people drawn from Contacts. The rule does not draw from Contacts, so they select nobody on their own — the other sources are matched without them.",
      )
    }
    FieldEditor(
      FieldSpec(
        "segmentId", "Saved segment", FieldKind.SELECT, options = options(choices.segments, listOf(draft.segmentId).filter { it.isNotEmpty() }),
        help = "Reuses that segment's tags and sources",
      ),
      draft.segmentId, { onChange(draft.copy(segmentId = it)) },
    )
    FieldEditor(
      FieldSpec(
        "viewId", "Saved view", FieldKind.SELECT, options = options(choices.views, listOf(draft.viewId).filter { it.isNotEmpty() }),
        help = "Reuses that Contacts view's filters",
      ),
      draft.viewId, { onChange(draft.copy(viewId = it)) },
    )
    Typed("tags", "Tagged", "vip, wholesale", draft.tags, { onChange(draft.copy(tags = it)) })
    FieldEditor(
      FieldSpec(
        "captureSources", "Captured by", FieldKind.MULTI_SELECT,
        options = options(audienceCaptureSourceOptions().map { AudienceChoice(it.first, it.second) }, draft.captureSources),
        help = "How the contact reached you",
      ),
      draft.captureSources.joinToString(","), { onChange(draft.copy(captureSources = split(it))) },
    )
    FieldEditor(
      FieldSpec(
        "ownerUids", "Owned by", FieldKind.MULTI_SELECT, options = options(choices.team, draft.ownerUids),
        help = choices.teamError ?: "Any of these team members. Unowned contacts are left out.",
      ),
      draft.ownerUids.joinToString(","), { onChange(draft.copy(ownerUids = split(it))) },
    )
    FieldEditor(
      FieldSpec(
        "lifecycleStages", "Lifecycle stage", FieldKind.MULTI_SELECT,
        options = Contracts.nativeContactLifecycleStages.map { FieldOption(it, audienceStageLabel(it)) }, help = "Any of these stages",
      ),
      draft.lifecycleStages.joinToString(","), { onChange(draft.copy(lifecycleStages = split(it))) },
    )
    // "At company": a search, not a list, with the chosen companies as removable rows.
    Column {
      OutlinedTextField(
        companySearch, { companySearch = it }, label = { Text("At company") }, singleLine = true,
        modifier = Modifier.fillMaxWidth().testTag("field-companyIds"),
      )
      for (id in draft.companyIds) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
          Text(choices.companyNames[id] ?: id, Modifier.weight(1f))
          TextButton({ onChange(draft.copy(companyIds = draft.companyIds - id)) }) { Text("Remove") }
        }
      }
      if (companySearch.isNotEmpty()) {
        val hits = choices.companyHits.filter { it.id !in draft.companyIds }
        if (hits.isEmpty() && !choices.searching) Caption("No company by that name")
        for (hit in hits) {
          TextButton({
            onChange(draft.copy(companyIds = draft.companyIds + hit.id))
            companySearch = ""
          }) { Text(hit.label) }
        }
      } else if (draft.companyIds.isEmpty()) {
        Caption("Type to search companies")
      }
      Caption("Any of these companies")
    }
    number("engagedWithinDays", "Engaged with a campaign within (days)", draft.engagedWithinDays, "Opened or clicked one of your campaigns. Never engaged is left out.") {
      draft.copy(engagedWithinDays = it)
    }()

    CustomConditions(choices, draft, onChange)

    Heading("Purchase history")
    number("ordersCountAtLeast", "Orders at least", draft.ordersCountAtLeast) { draft.copy(ordersCountAtLeast = it) }()
    number("ltvAtLeast", "Spent at least", draft.ltvAtLeast, "Lifetime, in your store's currency") { draft.copy(ltvAtLeast = it) }()
    number("lastPurchaseWithinDays", "Bought within (days)", draft.lastPurchaseWithinDays) { draft.copy(lastPurchaseWithinDays = it) }()
    number("noPurchaseForDays", "Nothing bought for (days)", draft.noPurchaseForDays, "Lapsed customers — never bought is not lapsed") {
      draft.copy(noPurchaseForDays = it)
    }()

    Heading("Email engagement")
    Caption(
      "Opens and clicks across every email this workspace has sent the person. Clicks are the stronger signal: mail apps that preload images record an open the reader never made.",
    )
    number("openedWithinDays", "Opened within (days)", draft.openedWithinDays) { draft.copy(openedWithinDays = it) }()
    number("clickedWithinDays", "Clicked within (days)", draft.clickedWithinDays) { draft.copy(clickedWithinDays = it) }()
    number("notOpenedForDays", "Nothing opened for (days)", draft.notOpenedForDays, "Never opened counts") { draft.copy(notOpenedForDays = it) }()
    number("notClickedForDays", "Nothing clicked for (days)", draft.notClickedForDays, "Never clicked counts") { draft.copy(notClickedForDays = it) }()

    Heading("Other audiences")
    val lists = choices.lists.filter { it.id != listId }
    FieldEditor(
      FieldSpec("inListIds", "Already on", FieldKind.MULTI_SELECT, options = options(lists, draft.inListIds), help = "Members of every audience picked"),
      draft.inListIds.joinToString(","), { onChange(draft.copy(inListIds = split(it))) },
    )
    FieldEditor(
      FieldSpec("notInListIds", "Not on", FieldKind.MULTI_SELECT, options = options(lists, draft.notInListIds), help = "Excludes members of any audience picked"),
      draft.notInListIds.joinToString(","), { onChange(draft.copy(notInListIds = split(it))) },
    )
  }
}

/** The field condition rows: the field, how it compares, and the value, typed by the field's definition. */
@Composable
private fun CustomConditions(choices: AudienceFilterChoices, draft: AudienceRuleDraft, onChange: (AudienceRuleDraft) -> Unit) {
  // The org's definitions, and any key a stored clause names that none does.
  val known = choices.fields.map { it.key }.toSet()
  val fieldOptions = draft.custom.map { it.key }.filter { it !in known }.distinct().map { AudienceChoice(it, it) } +
    choices.fields.map { AudienceChoice(it.key, it.label) }
  fun replace(index: Int, clause: AudienceCustomClause) {
    // A presence test carries no value.
    val held = if (clause.op in AUDIENCE_VALUED_OPS) clause else clause.copy(value = null)
    onChange(draft.copy(custom = draft.custom.toMutableList().also { it[index] = held }))
  }
  draft.custom.forEachIndexed { index, clause ->
    val definition = choices.fields.firstOrNull { it.key == clause.key }
    Column(Modifier.fillMaxWidth().testTag("audience-condition"), verticalArrangement = Arrangement.spacedBy(space(1f))) {
      FieldEditor(
        FieldSpec("customKey", "Field", FieldKind.SELECT, options = fieldOptions.map { FieldOption(it.id, it.label) }, emptyLabel = null),
        clause.key, { replace(index, AudienceCustomClause(it, clause.op, AudienceValue.Text(""))) },
      )
      FieldEditor(
        FieldSpec("customOp", "Condition", FieldKind.SELECT, options = AUDIENCE_CUSTOM_OPS.map { FieldOption(it, AUDIENCE_CUSTOM_OP_LABELS[it] ?: it) }, emptyLabel = null),
        clause.op, { replace(index, clause.copy(op = it)) },
      )
      if (clause.op in AUDIENCE_VALUED_OPS) ClauseValue(clause, definition) { replace(index, clause.copy(value = it)) }
      TextButton({ onChange(draft.copy(custom = draft.custom.filterIndexed { i, _ -> i != index })) }) { Text("Remove") }
    }
  }
  TextButton(
    { fieldOptions.firstOrNull()?.let { onChange(draft.copy(custom = draft.custom + AudienceCustomClause(it.id, "eq", AudienceValue.Text("")))) } },
    Modifier.testTag("audience-add-condition"), enabled = fieldOptions.isNotEmpty(),
  ) { Text("Add a field condition") }
  if (choices.fieldsReady && choices.fields.isEmpty()) {
    Caption("This workspace has no custom contact fields yet. Define them under CRM → Fields to filter on them here.")
  }
}

@Composable
private fun ClauseValue(clause: AudienceCustomClause, definition: AudienceFieldChoice?, set: (AudienceValue?) -> Unit) {
  val text = clause.value?.text ?: ""
  when (definition?.type) {
    "select" -> FieldEditor(
      FieldSpec("customValue", "Value", FieldKind.SELECT, options = definition.options.map { FieldOption(it, it) }),
      text, { set(AudienceValue.Text(it)) },
    )
    "checkbox" -> FieldEditor(
      FieldSpec("customValue", "Value", FieldKind.SELECT, options = listOf(FieldOption("true", "Checked"), FieldOption("false", "Not checked"))),
      when (clause.value) { AudienceValue.Flag(true) -> "true"; AudienceValue.Flag(false) -> "false"; else -> "" },
      { set(if (it.isEmpty()) null else AudienceValue.Flag(it == "true")) },
    )
    "currency" -> {
      // Typed in major units and stored as the minor units its values are, so the matcher compares like with like.
      val currency = customFieldCurrency(definition.currency)
      val stored = (clause.value as? AudienceValue.Num)?.let { audienceNumberText(currencyMinorToMajor(it.number, currency)) } ?: text
      var typed by remember(clause.key) { mutableStateOf<String?>(null) }
      val shown = typed?.takeIf { t -> parseCurrencyInput(t, currency)?.toDouble() == (clause.value as? AudienceValue.Num)?.number } ?: stored
      OutlinedTextField(
        shown,
        { input ->
          typed = input
          set(parseCurrencyInput(input, currency)?.let { AudienceValue.Num(it.toDouble()) } ?: AudienceValue.Text(input))
        },
        label = { Text("Value (${currency.uppercase()})") }, singleLine = true,
        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal), modifier = Modifier.fillMaxWidth().testTag("field-customValue"),
      )
    }
    // A number field stores a number; half-typed text stays text until it parses.
    "number" -> OutlinedTextField(
      text,
      { input -> set(input.trim().takeIf { it.isNotEmpty() }?.toDoubleOrNull()?.takeIf { it.isFinite() }?.let { AudienceValue.Num(it) } ?: AudienceValue.Text(input)) },
      label = { Text("Value") }, singleLine = true, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
      modifier = Modifier.fillMaxWidth().testTag("field-customValue"),
    )
    "date" -> FieldEditor(FieldSpec("customValue", "Value", FieldKind.DATE), text, { set(AudienceValue.Text(it)) })
    else -> OutlinedTextField(
      text, { set(AudienceValue.Text(it)) }, label = { Text("Value") }, singleLine = true,
      modifier = Modifier.fillMaxWidth().testTag("field-customValue"),
    )
  }
}

/*---------- The audience page's rule ----------*/

/** `email/list-rule-preview`: who the filters select, as a batch one add can carry, with its consent readout. Writes nothing. */
suspend fun EmailActions.findPeople(listId: String, rule: AudienceRule, enrollHostId: String): FoundPeople =
  FoundPeople.of(
    context.api.request(
      "/api/email/list-rule-preview", ApiMethod.POST, firestoreJson(mapOf("hostId" to enrollHostId, "listId" to listId, "rule" to rule)),
    ),
  )

/** `email/list-members-add` for the people a search found, with the operator's one attestation over the batch. */
suspend fun EmailActions.addFoundPeople(listId: String, emails: List<String>, attest: Boolean, enrollHostId: String): JsonElement? =
  context.api.request(
    LIST_MEMBERS_ADD_ROUTE, ApiMethod.POST,
    firestoreJson(mapOf("hostId" to enrollHostId, "listId" to listId, "emails" to emails, "attestConsent" to attest)),
  )

/**
 * The rule's part of an audience's page (`ListDetailCard` with `ListMembersPanel`'s find control): how membership is
 * decided, a live list's filters in sentences, the site the page is worked as on the workspace's page, and on a fixed
 * list with filters, finding the people they select and adding them through the same consent gate as typed addresses.
 */
@Composable
fun AudienceRulePanel(
  context: NativePluginContext,
  actions: EmailActions,
  listId: String,
  data: Map<String, Any?>,
  modifier: Modifier = Modifier,
  /** Told when people were added, so the page can say so. */
  onAdded: (String) -> Unit,
) {
  val coroutines = rememberCoroutineScope()
  val dynamic = data["kind"] == "dynamic"
  val rule = remember(data["rule"]) { normalizeAudienceRule(data["rule"]) }
  val hasFilters = !(rule["sources"] as? List<*>).isNullOrEmpty()
  val sites = (rememberWorkspaceSites(context) as? Live.Ready)?.value.orEmpty()
  var chosenHostId by remember(listId) { mutableStateOf("") }
  // Under a site, that site; on the workspace's page, the reader's choice, else the site the filters draw from, else the only site.
  val listHostId = data["hostId"] as? String ?: ""
  val enrollHostId = context.hostId ?: chosenHostId.ifEmpty {
    if (sites.any { it.id == listHostId }) listHostId else sites.singleOrNull()?.id.orEmpty()
  }
  // The routes ask the site's "Add people to marketing lists" and the workspace's "Manage data".
  val permissions = rememberMemberPermissions(context)
  val holdsLists = if (context.hostId != null) permissions.can("email.lists") else permissions.workspace["email.lists"] == true
  val refusal = when {
    !holdsLists -> permissionRefusalText("email.lists")
    permissions.workspace["data.manage"] != true -> permissionRefusalText("data.manage")
    else -> null
  }
  var found by remember(listId, enrollHostId) { mutableStateOf<FoundPeople?>(null) }
  var attested by remember(listId, enrollHostId) { mutableStateOf(false) }
  var notAdded by remember(listId, enrollHostId) { mutableStateOf(emptyList<String>()) }
  var problem by remember(listId, enrollHostId) { mutableStateOf<Pair<String, StatusTone>?>(null) }
  var busy by remember { mutableStateOf(false) }

  Column(modifier.fillMaxWidth().testTag("audience-rule"), verticalArrangement = Arrangement.spacedBy(space(1f))) {
    val evaluated = when (val at = data["lastEvaluatedAt"]) {
      is FirestoreTimestamp -> at.epochMillis
      is Number -> at.toLong()
      else -> null
    }
    Caption(
      when {
        !dynamic -> "Fixed membership"
        evaluated != null -> "Rule · ${formatReceiptTime(evaluated, deviceTimeZone())}"
        else -> "Rule · not yet evaluated"
      },
      Modifier.testTag("audience-membership"),
    )
    // A live list's filters are stated here: they answer "why is this person not in the audience".
    if (dynamic && hasFilters) {
      for (line in describeAudienceRule(rule)) Text(line, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
    if (context.hostId == null) {
      FieldEditor(
        FieldSpec(
          "enrollAs", "Enroll as", FieldKind.SELECT, options = sites.map { FieldOption(it.id, it.name.ifEmpty { it.address ?: it.id }) },
          help = "People you add are enrolled as this site, and the Consent column reads what they agreed to with it.",
        ),
        enrollHostId, { chosenHostId = it },
      )
      if (enrollHostId.isEmpty()) {
        Text(
          "Choose the site to work this audience as. Whether someone may be emailed depends on what they agreed to with a site, so the members and their consent are read for one site at a time.",
          style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
      }
    }
    // Offered only on a FIXED list: a live list's membership is the sweep's to decide.
    if (!dynamic && hasFilters && enrollHostId.isNotEmpty()) {
      Surface(
        Modifier.fillMaxWidth().testTag("audience-find-people"), shape = MaterialTheme.shapes.small,
        border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant),
      ) {
        Column(Modifier.padding(space(1.5f)), verticalArrangement = Arrangement.spacedBy(space(1f))) {
          Text("FIND PEOPLE", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
          for (line in describeAudienceRule(rule)) Text(line, style = MaterialTheme.typography.bodyMedium)
          refusal?.let { NoticeBanner(it) }
          problem?.let { NoticeBanner(it.first, it.second) }
          OutlinedButton(
            onClick = {
              coroutines.launch {
                busy = true
                problem = null
                try {
                  val answer = actions.findPeople(listId, rule, enrollHostId)
                  found = answer
                  attested = false
                  notAdded = emptyList()
                  if (answer.matched == 0L) problem = "These filters match nobody" to StatusTone.INFO
                } catch (error: CancellationException) {
                  throw error
                } catch (error: Throwable) {
                  problem = ((error as? ConsoleApiError)?.message?.takeIf { it.isNotEmpty() } ?: "The audience could not be worked out.") to StatusTone.WARNING
                } finally {
                  busy = false
                }
              }
            },
            enabled = !busy && refusal == null, modifier = Modifier.testTag("audience-find"),
          ) { Text(if (busy && found == null) "Searching…" else "Find matching people") }
          found?.let { batch ->
            NoticeBanner(foundPeopleText(batch), if (batch.matched > 0) StatusTone.INFO else StatusTone.WARNING)
            // The count, in front of the operator, BEFORE the attestation control exists.
            foundConsentText(batch).takeIf { it.isNotEmpty() }?.let { NoticeBanner(it, if (batch.enrollable > 0) StatusTone.INFO else StatusTone.WARNING) }
            for (line in batch.refusals) Caption(line)
            if (batch.needAttestation > 0) {
              Row(verticalAlignment = Alignment.CenterVertically) {
                Checkbox(attested, { attested = it }, Modifier.testTag("audience-attest"))
                Text(attestationText(batch.needAttestation), style = MaterialTheme.typography.bodyMedium)
              }
            }
            if (batch.enrollable > 0) {
              Button(
                onClick = {
                  coroutines.launch {
                    busy = true
                    problem = null
                    try {
                      val answer = actions.addFoundPeople(listId, batch.emails, attested, enrollHostId)
                      val added = ((answer as? JsonObject)?.get("added") as? JsonPrimitive)?.contentOrNull?.toDoubleOrNull()?.toLong() ?: 0L
                      found = null
                      attested = false
                      notAdded = notAddedLines(answer)
                      if (added > 0) onAdded(addedPeopleText(added)) else problem = addedPeopleText(added) to StatusTone.WARNING
                    } catch (error: CancellationException) {
                      throw error
                    } catch (error: Throwable) {
                      problem = ((error as? ConsoleApiError)?.message?.takeIf { it.isNotEmpty() } ?: "Nobody was added to the list") to StatusTone.WARNING
                    } finally {
                      busy = false
                    }
                  }
                },
                enabled = !busy && refusal == null && (batch.needAttestation == 0L || attested), modifier = Modifier.testTag("audience-add-found"),
              ) { Text(if (busy) "Adding…" else "Add ${batch.enrollable}") }
            }
          }
          for (line in notAdded) Caption(line)
          Caption(
            "Whoever you add stays on this list. It does not keep growing — change the membership to live on the edit page if you want new matches enrolled automatically.",
          )
        }
      }
    }
  }
}
