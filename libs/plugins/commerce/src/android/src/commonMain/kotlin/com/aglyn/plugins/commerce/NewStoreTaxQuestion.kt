package com.aglyn.plugins.commerce

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import com.aglyn.pluginhost.LocalCreateQuestionsZone
import com.aglyn.ui.space
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

/*
 * "Do you charge sales tax?" in Create site (AGL-4061): commerce's question in the `hostCreateQuestions` zone, as the
 * console asks it (`new-store-tax-question.component.tsx`, rules in `commerce-tax-step.ts`): three answers, the Taxes
 * editor's three modes, nothing chosen, and optional. The answer is sent with the create; the console's server saves it
 * on the new store as the Taxes editor would. Twin of the Apple app's `NewStoreTaxQuestion.swift`.
 */

/** The plugin id the console's server hands this answer to (`BUNDLE_ID`). */
const val COMMERCE_PLUGIN_ID = "commerce"

/** The three answers, by the value the console sends. */
enum class NewStoreTaxChoice(val wire: String) { NONE("none"), MANUAL("manual"), STRIPE("stripe") }

/** The console's `NEW_STORE_TAX_COPY`, word for word. */
object NewStoreTaxCopy {
  const val QUESTION = "Do you charge sales tax?"
  const val LEDE = "Your store can’t take a sale until this is decided. You can change it any time in Products → Taxes."
  const val NONE_HELP = "This store adds no sales tax to any order."
  const val MANUAL_HELP = "One rate, charged on sales in your country or state."
  const val STRIPE_HELP =
    "Stripe Tax works out the tax for each buyer’s location at checkout. The register can’t calculate it for an in-person sale."
  const val RATE = "Rate %"
  const val COUNTRY = "Country"
  const val STATE = "State"
  const val LATER = "Not sure yet? Leave it, and decide in Products → Taxes before your first sale."

  fun title(choice: NewStoreTaxChoice): String = when (choice) {
    NewStoreTaxChoice.NONE -> "No"
    NewStoreTaxChoice.MANUAL -> "A fixed rate"
    NewStoreTaxChoice.STRIPE -> "Stripe Tax"
  }

  fun help(choice: NewStoreTaxChoice): String = when (choice) {
    NewStoreTaxChoice.NONE -> NONE_HELP
    NewStoreTaxChoice.MANUAL -> MANUAL_HELP
    NewStoreTaxChoice.STRIPE -> STRIPE_HELP
  }
}

/** What the question collected. Unanswered is "decide later": nothing is sent. */
data class NewStoreTaxAnswer(val choice: NewStoreTaxChoice, val pct: String = "", val country: String = "", val state: String = "") {
  /** What is wrong with it, in the words the form shows; null when it can be saved. The console's `newStoreTaxProblem`. */
  val problem: String?
    get() {
      if (choice != NewStoreTaxChoice.MANUAL) return null
      val rate = pct.trim().toDoubleOrNull()
      if (rate == null || !rate.isFinite() || rate <= 0 || rate > 100) return "Enter a rate above 0 and up to 100, like 8.25."
      if (!Regex("^[A-Z]{2}$").matches(country.trim().uppercase())) return "Enter the two-letter country code, like US."
      val st = state.trim().uppercase()
      if (st.isNotEmpty() && !Regex("^[A-Z0-9]{1,3}$").matches(st)) return "Enter the state code, like TX, or leave it blank."
      return null
    }

  /** What the create sends, as the console's widget hands it over; null until it can be saved. */
  val json: JsonElement?
    get() {
      if (problem != null) return null
      val fields = mutableMapOf<String, JsonElement>("choice" to JsonPrimitive(choice.wire))
      if (choice == NewStoreTaxChoice.MANUAL) {
        fields["pct"] = JsonPrimitive(pct.trim())
        fields["country"] = JsonPrimitive(country.trim().uppercase())
        fields["state"] = JsonPrimitive(state.trim().uppercase())
      }
      return JsonObject(fields)
    }
}

/** The question, drawn in Create site's zone. It writes nothing; the create sends its answer. */
@Composable
fun NewStoreTaxQuestionWidget() {
  val zone = LocalCreateQuestionsZone.current ?: return
  var choice by remember { mutableStateOf<NewStoreTaxChoice?>(null) }
  var pct by remember { mutableStateOf("") }
  var country by remember { mutableStateOf("") }
  var state by remember { mutableStateOf("") }
  var touched by remember { mutableStateOf(false) }
  val answer = choice?.let { NewStoreTaxAnswer(it, pct, country, state) }
  LaunchedEffect(answer) {
    zone.answer(COMMERCE_PLUGIN_ID, answer?.json)
    zone.problem(COMMERCE_PLUGIN_ID, answer?.problem)
  }
  DisposableEffect(Unit) {
    onDispose {
      zone.answer(COMMERCE_PLUGIN_ID, null)
      zone.problem(COMMERCE_PLUGIN_ID, null)
    }
  }
  val quiet = MaterialTheme.colorScheme.onSurfaceVariant
  Column(Modifier.fillMaxWidth().testTag("new-store-tax-question"), verticalArrangement = Arrangement.spacedBy(space(0.5f))) {
    Text(NewStoreTaxCopy.QUESTION, Modifier.semantics { heading() }, style = MaterialTheme.typography.titleMedium)
    Text(NewStoreTaxCopy.LEDE, style = MaterialTheme.typography.bodyMedium, color = quiet)
    Column(Modifier.selectableGroup()) {
      NewStoreTaxChoice.entries.forEach { option ->
        Row(
          Modifier.fillMaxWidth()
            .selectable(selected = choice == option, enabled = !zone.disabled, role = Role.RadioButton, onClick = { choice = option })
            .padding(vertical = space(0.5f))
            .testTag("new-store-tax-${option.wire}"),
          verticalAlignment = Alignment.Top,
        ) {
          RadioButton(selected = choice == option, onClick = null, enabled = !zone.disabled)
          Column(Modifier.padding(start = space(1f))) {
            Text(NewStoreTaxCopy.title(option), style = MaterialTheme.typography.bodyLarge)
            Text(NewStoreTaxCopy.help(option), style = MaterialTheme.typography.bodySmall, color = quiet)
          }
        }
        if (option == NewStoreTaxChoice.MANUAL && choice == NewStoreTaxChoice.MANUAL) {
          Row(Modifier.padding(start = 40.dp), horizontalArrangement = Arrangement.spacedBy(space(1f))) {
            OutlinedTextField(
              pct, { pct = it; touched = true }, Modifier.width(110.dp).testTag("new-store-tax-rate"),
              label = { Text(NewStoreTaxCopy.RATE) }, placeholder = { Text("8.25") }, singleLine = true, enabled = !zone.disabled,
              keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
            )
            OutlinedTextField(
              country, { country = it.uppercase().take(2); touched = true }, Modifier.width(100.dp).testTag("new-store-tax-country"),
              label = { Text(NewStoreTaxCopy.COUNTRY) }, placeholder = { Text("US") }, singleLine = true, enabled = !zone.disabled,
            )
            OutlinedTextField(
              state, { state = it.uppercase().take(3); touched = true }, Modifier.width(100.dp).testTag("new-store-tax-state"),
              label = { Text(NewStoreTaxCopy.STATE) }, placeholder = { Text("TX") }, singleLine = true, enabled = !zone.disabled,
            )
          }
        }
      }
    }
    val problem = answer?.problem
    when {
      touched && problem != null ->
        Text(problem, Modifier.testTag("new-store-tax-problem"), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.error)
      choice == null -> Text(NewStoreTaxCopy.LATER, style = MaterialTheme.typography.bodySmall, color = quiet)
    }
  }
}
