package com.aglyn.pluginhost

import androidx.compose.runtime.staticCompositionLocalOf
import kotlinx.serialization.json.JsonElement

/**
 * What Create site hands the widgets in its `hostCreateQuestions` zone (the console's `ConsoleHostCreateQuestionsZoneProps`,
 * AGL-4061): one question a plugin asks before the site exists. The widget hands its answer back under its own plugin id;
 * Create site sends every answer with the create, and the plugin's own server handler saves it once the site exists. Every
 * question is optional and nothing is chosen for anyone. Create site never names the plugins that fill it.
 */
class CreateQuestionsZone(
  val orgId: String,
  /** The create is under way: the question is held as it is. */
  val disabled: Boolean,
  /** This plugin's answer, or null for none to send (unanswered, or not yet one that can be saved). The last call wins. */
  val answer: (pluginId: String, value: JsonElement?) -> Unit,
  /**
   * What is wrong with an answer the person gave and that cannot be saved as it stands (a rate still being typed), in the
   * question's words, or null. Create site refuses the create with it rather than make the site without the answer.
   */
  val problem: (pluginId: String, problem: String?) -> Unit = { _, _ -> },
) {
  companion object {
    /** The zone's name, the console's. */
    const val SLOT = "hostCreateQuestions"
  }
}

/** Create site's questions zone, while one of its widgets is drawn; null anywhere else. */
val LocalCreateQuestionsZone = staticCompositionLocalOf<CreateQuestionsZone?> { null }
