package com.aglyn.plugins.ai

import com.aglyn.contracts.AiSiteKind
import com.aglyn.contracts.Contracts
import com.aglyn.contracts.normalizeAreaServed
import com.aglyn.contracts.weeklyHoursFromText
import com.aglyn.contracts.weeklyHoursToText
import com.aglyn.pluginhost.HostFirstRunIntake
import kotlin.math.ceil
import kotlin.math.floor
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

// The guided start's questions and the site job they become (`ai-site-start.ts`, `ai-site-start-steps.ts`,
// `ai-site-details.ts`, `ai-site-kinds.ts` and the credit ranges of `ai-site-job.ts`), for the guided start a client build
// opens (AGL-4305). Each function replays the console's own answers in AiSiteStartModelTest, from `functionCases` in
// libs/native/contracts/function-cases.generated.json; the kinds of site, their words and the measured credits are the
// generated contract values, never typed here. The Apple plugin's AiSiteStartModel.swift ports the same.

/* ---------- steps ---------- */

/** A step of the guided start, in order (`AI_SITE_START_STEPS`). `CHOOSE` is the starter-or-AI choice the questions follow. */
enum class AiSiteStartStep(val raw: String) {
  CHOOSE("choose"), KIND("kind"), AUDIENCE("audience"), STYLE("style"), DETAILS("details"), REVIEW("review");

  /** The short name the progress shows (`AI_SITE_START_STEP_LABELS`). */
  val label: String get() = Contracts.aiSiteStartStepLabels[raw] ?: raw
  val next: AiSiteStartStep? get() = entries.getOrNull(ordinal + 1)
  val previous: AiSiteStartStep? get() = entries.getOrNull(ordinal - 1)

  /** The extras its "More details" offers, in the order it draws them (`AI_SITE_START_MORE_FIELDS`). */
  val moreFields: List<String> get() = Contracts.aiSiteStartMoreFields[raw].orEmpty().map { it.raw }

  /** The answers it holds, its "More details" last (`AI_SITE_START_STEP_FIELDS`). */
  val fields: List<String>
    get() = when (this) {
      CHOOSE, REVIEW -> emptyList()
      KIND -> listOf("siteType") + moreFields
      AUDIENCE -> listOf("audience") + moreFields
      STYLE -> listOf("style", "kind", "inspiration") + moreFields
      DETAILS -> listOf("phone", "email", "submissions", "pages", "welcomeEmail") + moreFields
    }

  companion object {
    fun of(raw: String): AiSiteStartStep? = entries.firstOrNull { it.raw == raw }
  }
}

/* ---------- answers ---------- */

/** The details a start may be given (`AI_SITE_DETAIL_KEYS`), by input key. */
val aiSiteDetailKeys = listOf(
  "phone", "email", "tagline", "founded", "serviceArea", "priceRange", "languages", "street", "region", "postalCode", "country",
  "hours", "social",
)

/** The answers beyond each step's own, in the review's order (`AI_SITE_START_EXTRA_KEYS`). */
val aiSiteStartExtraKeys: List<String> get() = Contracts.aiSiteStartExtraKeys.map { it.raw }

/** The page band a site is planned with (`aiSitePagesBand`): four to eight, or one or two on the Free taste. */
fun aiSitePagesBand(freeTaste: Boolean): IntRange = if (freeTaste) 1..2 else 4..8

/** What a person answered (`AiSiteStartAnswers`). The details, the city and the brand are [extras], by key. */
data class AiSiteStartAnswers(
  val siteType: String = "",
  val audience: String = "",
  /** A starter example by id; the guided start a client build opens never sets one. */
  val example: String? = null,
  /** The style card clicked: a kind's id, or `SITE_STYLE_AUTO`; null while none is. */
  val style: String? = null,
  /** The kind picked, null for "Pick for me" or before a style is chosen. */
  val kind: String? = null,
  val pages: Int = 5,
  val submissions: String = "inbox",
  val welcomeEmail: Boolean = true,
  val extras: Map<String, String> = emptyMap(),
) {
  fun extra(key: String): String = extras[key].orEmpty()
  fun withExtra(key: String, value: String) = copy(extras = extras + (key to value))
}

/** A style card clicked, as the answers hold it (`aiSiteStartStyleAnswer`). */
fun aiSiteStartStyleAnswer(id: String): Pair<String, String?> =
  id to (if (id == Contracts.siteStyleAuto) null else aiSiteKind(id)?.id)

/* ---------- text as JavaScript reads it ---------- */

private val jsSpace = Regex("^[\\s\\uFEFF\\u00A0]+|[\\s\\uFEFF\\u00A0]+$")

/** `String.prototype.trim`. */
internal fun jsTrim(text: String): String = text.replace(jsSpace, "")

/** The first `count` UTF-16 units, as `slice(0, count)`. */
private fun jsPrefix(text: String, count: Int): String = if (text.length <= count) text else text.substring(0, count)

/** `n.toLocaleString('en-US')` for a whole number. */
internal fun enUS(number: Int): String {
  val digits = kotlin.math.abs(number).toString()
  val grouped = digits.reversed().chunked(3).joinToString(",").reversed()
  return if (number < 0) "-$grouped" else grouped
}

/* ---------- the kinds of site (`ai-site-kinds.ts`) ---------- */

/** A kind by id, or null (`aiSiteKind`). */
fun aiSiteKind(id: String?): AiSiteKind? = if (id.isNullOrEmpty()) null else Contracts.aiSiteKinds.firstOrNull { it.id == id }

private fun stem(word: String): String = when {
  word.length <= 3 -> word
  word.endsWith("ies") -> word.dropLast(3) + "y"
  Regex("(?:ss|x|ch|sh)es$").containsMatchIn(word) -> word.dropLast(2)
  word.endsWith("s") && !Regex("(?:ss|us|is)$").containsMatchIn(word) -> word.dropLast(1)
  else -> word
}

private fun kindTokens(text: String): List<String> {
  val unaccented = decomposed(text).replace(Regex("[\\u0300-\\u036f]"), "")
  return unaccented.lowercase().replace(Regex("'s\\b"), "").split(Regex("[^a-z0-9&]+")).filter { it.isNotEmpty() }.map(::stem)
}

/** Where the head of an answer ends (`HEAD_END`). */
private val headEnd = Regex(
  "[:;,.()—–]|\\s-\\s|\\b(?:with|for|about|that|who|which|where|in|on|at|of|offering|selling|serving|near|from|by|to|booking|touring|playing|performing)\\b",
  RegexOption.IGNORE_CASE,
)

private const val KEYWORD_WEIGHT = 3.0
private const val PHRASE_WEIGHT_PER_WORD = 2.0
private const val HINT_WEIGHT = 1.0
private const val HEAD_NOUN_BONUS = 2.0
private const val HEAD_HINT_BONUS = 1.0
private const val AUDIENCE_SHARE = 0.5
private const val MIN_SCORE = 1.5

private class KindTerm(val kind: String, val words: List<String>, val weight: Double, val keyword: Boolean)

/** Every keyword and hint once per kind, longest phrase first (a stable sort, as the console's). */
private val kindTerms: List<KindTerm> by lazy {
  Contracts.aiSiteKinds.flatMap { kind ->
    val seen = mutableSetOf<String>()
    val terms = mutableListOf<KindTerm>()
    fun add(term: String, keyword: Boolean) {
      val words = kindTokens(term)
      if (words.isEmpty() || !seen.add(words.joinToString(" "))) return
      val weight = if (!keyword) HINT_WEIGHT else if (words.size > 1) PHRASE_WEIGHT_PER_WORD * words.size else KEYWORD_WEIGHT
      terms += KindTerm(kind.id, words, weight, keyword)
    }
    kind.keywords.forEach { add(it, true) }
    kind.hints.forEach { add(it, false) }
    terms
  }.sortedByDescending { it.words.size }
}

private class KindScore(var score: Double, var at: Int)

private class KindMatch(val kind: String, val end: Int, val keyword: Boolean)

/** Scores by kind, in the order each kind was first scored (a JavaScript `Map`; a [LinkedHashMap] keeps it). */
private fun kindScores(text: String, share: Double, scores: LinkedHashMap<String, KindScore>): List<KindMatch> {
  val words = kindTokens(text)
  val matches = mutableListOf<KindMatch>()
  val claimed = BooleanArray(words.size)
  val pending = mutableSetOf<Int>()
  val counted = mutableSetOf<KindTerm>()
  var length = 0
  for (term in kindTerms) {
    if (term.words.size != length) {
      length = term.words.size
      pending.forEach { claimed[it] = true }
      pending.clear()
    }
    var start = 0
    while (start + term.words.size <= words.size) {
      val hit = term.words.withIndex().all { (offset, word) -> words[start + offset] == word && !claimed[start + offset] }
      if (hit) {
        val end = start + term.words.size
        for (index in start until end) pending += index
        val entry = scores.getOrPut(term.kind) { KindScore(0.0, -1) }
        if (counted.add(term)) entry.score += term.weight * share
        entry.at = maxOf(entry.at, end)
        matches += KindMatch(term.kind, end, term.keyword)
      }
      start++
    }
  }
  return matches
}

private fun headKind(head: List<KindMatch>, specific: Boolean): String? {
  val keywords = head.filter { it.keyword }
  if (keywords.isNotEmpty()) return keywords.reduce { last, match -> if (match.end > last.end) match else last }.kind
  if (specific) return null
  for (end in head.map { it.end }.toSet().sortedDescending()) {
    val kinds = head.filter { it.end == end }.map { it.kind }.toSet()
    if (kinds.size == 1) return kinds.first()
  }
  return null
}

/** The kind a "what kind of site" answer suggests, read with "who it's for" (`aiSiteKindFor`). */
fun aiSiteKindFor(siteType: String, audience: String = ""): AiSiteKind {
  val general = Contracts.aiSiteKinds.first()
  val scores = LinkedHashMap<String, KindScore>()
  val found = kindScores(siteType, 1.0, scores).toMutableList()
  val fromAudience = LinkedHashMap<String, KindScore>()
  if (audience.isNotEmpty()) found += kindScores(audience, AUDIENCE_SHARE, fromAudience)
  val head = kindScores(siteType.split(headEnd).firstOrNull().orEmpty(), 0.0, LinkedHashMap())
  headKind(head, found.any { it.keyword })?.let { scores[it] }?.let {
    it.score += if (head.any { match -> match.keyword }) HEAD_NOUN_BONUS else HEAD_HINT_BONUS
  }
  for ((kind, add) in fromAudience) scores.getOrPut(kind) { KindScore(0.0, -1) }.score += add.score
  var best: Triple<String, Double, Int>? = null
  var tied = false
  for ((kind, entry) in scores) {
    val current = best
    if (current == null || entry.score > current.second || (entry.score == current.second && entry.at > current.third)) {
      tied = false
      best = Triple(kind, entry.score, entry.at)
    } else if (entry.score == current.second && entry.at == current.third) {
      tied = true
    }
  }
  val chosen = best ?: return general
  if (chosen.second < MIN_SCORE || tied) return general
  return aiSiteKind(chosen.first) ?: general
}

/** The kind the answers pick, else the one what the site is and who it is for suggest (`aiSiteStartKind`). */
fun aiSiteStartKind(answers: AiSiteStartAnswers): AiSiteKind = aiSiteKind(answers.kind) ?: aiSiteKindFor(answers.siteType, answers.audience)

/* ---------- the details (`ai-site-details.ts`) ---------- */

/** Whether a phone number reads as one (`aiSitePhoneValid`). */
fun aiSitePhoneValid(value: String): Boolean {
  val text = jsTrim(value)
  if (!Regex("^\\+?[0-9\\s().-]+$").matches(text)) return false
  val digits = text.count { it in '0'..'9' }
  return digits in 7..15
}

private fun detailMax(key: String): Int = (Contracts.aiSiteDetailMaxChars[key] ?: 0.0).toInt()

/** Whether an email address reads as one (`aiSiteEmailValid`). */
fun aiSiteEmailValid(value: String): Boolean {
  val text = jsTrim(value)
  return text.length <= detailMax("email") &&
    Regex("^[^\\s@<>()\\[\\]\\\\,;:\"]+@[^\\s@<>()\\[\\]\\\\,;:\"]+\\.[^\\s@<>()\\[\\]\\\\,;:\".]{2,}$").matches(text)
}

private fun asHttps(value: String): String {
  val text = jsTrim(value)
  return when {
    Regex("^https://", RegexOption.IGNORE_CASE).containsMatchIn(text) -> text
    Regex("^http://", RegexOption.IGNORE_CASE).containsMatchIn(text) -> "https://" + text.substring(7)
    Regex("^(?:www\\.)?[a-z0-9-]+(?:\\.[a-z0-9-]+)*\\.[a-z]{2,}(?:[/?#]\\S*)?$", RegexOption.IGNORE_CASE).matches(text) -> "https://$text"
    else -> text
  }
}

/** Whether a link is an https address whose host has a dot, as `new URL` reads its host. */
private fun isHttps(value: String): Boolean {
  if (!value.startsWith("https://", ignoreCase = true)) return false
  val authority = value.substring(8).takeWhile { it != '/' && it != '?' && it != '#' && it != '\\' }
  val host = authority.substringAfterLast('@').let { if (it.startsWith("[")) it else it.substringBefore(':') }
  return host.isNotEmpty() && host.contains('.')
}

/** The profile links a detail names, or null when one is not a link (`aiSiteSocialLinks`). */
fun aiSiteSocialLinks(value: String): List<String>? {
  val links = mutableListOf<String>()
  for (part in value.split(Regex("[\\s,]+"))) {
    if (jsTrim(part).isEmpty()) continue
    val link = asHttps(part)
    if (!isHttps(link)) return null
    if (links.none { it.lowercase() == link.lowercase() }) links += link
  }
  return links.take(Contracts.aiSiteSocialMax.toInt())
}

/** The areas a detail names, each once, at most twenty (`aiSiteServiceAreas`). */
fun aiSiteServiceAreas(value: String): List<String> =
  normalizeAreaServed(value.split(Regex("\\r?\\n|,|;"))).take(Contracts.areaServedMax.toInt())

/** One line of opening hours as `parseOpeningHours` reads it: its days Monday first, and its times in minutes. */
private class HoursRow(val days: List<Int>, val opens: Int, val closes: Int)

private val weekNames = listOf("monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday")

/** A day by the shortest prefix that names one, at least two letters (`dayIndex`). */
private fun dayIndex(token: String): Int {
  val wanted = jsTrim(token).lowercase()
  if (wanted.length < 2) return -1
  return weekNames.indexOfFirst { it.startsWith(wanted) }
}

private val hoursLine = Regex("^(.+?)\\s+([0-9]{1,2}):([0-9]{2})\\s*[-–—]\\s*([0-9]{1,2}):([0-9]{2})$")

/** One line, or null when any part of it does not read (`parseOpeningHoursLine`). */
private fun hoursRow(line: String): HoursRow? {
  val match = hoursLine.find(jsTrim(line)) ?: return null
  val groups = match.groupValues
  fun minutes(hours: String, mins: String): Int? {
    val h = hours.toInt()
    val m = mins.toInt()
    return if (h > 23 || m > 59) null else h * 60 + m
  }
  val opens = minutes(groups[2], groups[3]) ?: return null
  val closes = minutes(groups[4], groups[5]) ?: return null
  val days = mutableListOf<Int>()
  for (part in groups[1].split(",")) {
    val ends = jsTrim(part).split(Regex("\\s*[-–—]\\s*"))
    if (ends.size > 2) return null
    val from = dayIndex(ends.first())
    val to = dayIndex(ends.last())
    if (from < 0 || to < 0) return null
    for (step in 0..((to - from + 7) % 7)) {
      val day = (from + step) % 7
      if (day !in days) days += day
    }
  }
  return if (days.isEmpty()) null else HoursRow(days, opens, closes)
}

/** `parseOpeningHours`. */
private fun hoursRows(value: String): List<HoursRow> {
  val rows = mutableListOf<HoursRow>()
  for (line in value.split(Regex("\\r?\\n"))) {
    if (jsTrim(line).isEmpty()) continue
    hoursRow(line)?.let { rows += it }
    if (rows.size >= Contracts.openingHoursMaxRows) break
  }
  return rows
}

/** The opening hours a detail holds, as the lines that read, one a line (`aiSiteHoursText`). */
fun aiSiteHoursText(value: String): String =
  value.split(Regex("\\r?\\n")).map(::jsTrim).filter { it.isNotEmpty() && hoursRow(it) != null }.joinToString("\n")

private val shortDays = listOf("Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun")

private fun clock(minutes: Int): String {
  val hour = minutes / 60
  val minute = minutes % 60
  val twelve = if (hour % 12 == 0) 12 else hour % 12
  return "$twelve${if (minute != 0) ":" + minute.toString().padStart(2, '0') else ""}${if (hour < 12) "am" else "pm"}"
}

/** The opening hours as a person reads them: "Mon–Fri 9am–5pm; Sat 10am–2pm" (`aiSiteHoursSentence`). */
fun aiSiteHoursSentence(value: String): String = hoursRows(value).joinToString("; ") { row ->
  val at = row.days.sorted()
  val run = at.withIndex().all { (position, index) -> position == 0 || index == at[position - 1] + 1 }
  val days = if (run && at.size > 2) "${shortDays[at.first()]}–${shortDays[at.last()]}" else at.joinToString(", ") { shortDays[it] }
  "$days ${clock(row.opens)}–${clock(row.closes)}"
}

/** Why a detail cannot be used (`AiSiteDetailProblem`). */
data class AiSiteStartProblem(val code: String, val message: String)

/** What is wrong with one detail, or null when it may be used (`aiSiteDetailProblem`). */
fun aiSiteDetailProblem(key: String, raw: String, year: Int = currentYear()): AiSiteStartProblem? {
  val value = jsTrim(raw)
  if (value.isEmpty()) return null
  val max = detailMax(key)
  if (value.length > max) return AiSiteStartProblem("too_long", "Keep this under $max characters.")
  return when (key) {
    "phone" -> if (aiSitePhoneValid(value)) null else AiSiteStartProblem(
      "invalid", "Enter the phone number with its area code, like (512) 555-0142 or +44 20 7946 0958.",
    )
    "email" -> if (aiSiteEmailValid(value)) null else AiSiteStartProblem("invalid", "Enter an email address, like hello@yourbusiness.com.")
    "founded" -> {
      val given = value.toIntOrNull() ?: 0
      if (Regex("^[0-9]{4}$").matches(value) && given >= 1000 && given <= year) null
      else AiSiteStartProblem("invalid", "Enter the year as four digits, like ${year - 10}.")
    }
    "social" -> if (aiSiteSocialLinks(value) != null) null else AiSiteStartProblem(
      "invalid", "Paste each profile’s address, one a line, like instagram.com/yourbusiness.",
    )
    else -> null
  }
}

/** A detail held to its rule and tidied, or `""` when it breaks it (`aiSiteDetailsOf`, one key). */
internal fun aiSiteDetailOf(key: String, raw: String): String {
  if (aiSiteDetailProblem(key, raw) != null) return ""
  val value = jsTrim(raw)
  if (value.isEmpty()) return ""
  return when (key) {
    "social" -> aiSiteSocialLinks(value).orEmpty().joinToString("\n")
    "serviceArea" -> aiSiteServiceAreas(value).joinToString("\n")
    "hours" -> aiSiteHoursText(value)
    else -> value.replace(Regex("[ \\t]+"), " ")
  }
}

/** What is wrong with one extra, or null (`aiSiteStartExtraProblem`). */
fun aiSiteStartExtraProblem(key: String, value: String): AiSiteStartProblem? {
  if (key == "city" || key == "brand") {
    val max = Contracts.aiSiteInputMaxChars
    return if (jsTrim(value).length > max) AiSiteStartProblem("too_long", "Keep this under $max characters.") else null
  }
  return aiSiteDetailProblem(key, value)
}

/** The extras given, in the review's order (`aiSiteStartExtrasGiven`). */
fun aiSiteStartExtrasGiven(answers: AiSiteStartAnswers): List<String> = aiSiteStartExtraKeys.filter { jsTrim(answers.extra(it)).isNotEmpty() }

/* ---------- what the answers become (`ai-site-start.ts`) ---------- */

/** Why these answers cannot start a site, or null (`aiSiteStartRefusal`). The sites a person likes are never asked here. */
fun aiSiteStartRefusal(answers: AiSiteStartAnswers, freeTaste: Boolean = false): String? {
  val band = aiSitePagesBand(freeTaste)
  val max = Contracts.aiSiteInputMaxChars
  val siteType = jsTrim(answers.siteType)
  if (siteType.isEmpty()) return "Say what kind of site this is."
  if (siteType.length > max) return "Keep what kind of site this is under $max characters."
  if (jsTrim(answers.audience).length > max) return "Keep who the site is for under $max characters."
  if (answers.pages !in band) return "A site is planned with ${band.first} to ${band.last} pages."
  if (answers.example != null) return "Pick one of the examples, or none of them."
  if (answers.submissions !in listOf("inbox", "lead")) return "Say where the contact form’s submissions go."
  for (key in aiSiteStartExtraKeys) aiSiteStartExtraProblem(key, answers.extra(key))?.let { return it.message }
  return null
}

/** The brief the `site` job is created with (`aiSiteStartBrief`). */
fun aiSiteStartBrief(answers: AiSiteStartAnswers): String {
  val siteType = jsTrim(answers.siteType)
  val audience = jsTrim(answers.audience)
  val sentences = mutableListOf("A ${answers.pages}-page website for $siteType.")
  if (audience.isNotEmpty()) sentences += "It is for $audience."
  sentences += "Make it a ${aiSiteStartKind(answers).label.lowercase()} site."
  sentences += if (answers.pages == 1) {
    "Plan the page around what a visitor comes to do, with a contact form on it."
  } else {
    "Plan a page for each thing a visitor comes to do, with the contact form on the page a visitor opens to get in touch."
  }
  if (audience.isNotEmpty()) sentences += "Ask the contact form for what $audience would be asked for."
  return sentences.joinToString(" ")
}

/** The `site` job's scalar inputs (`aiSiteStartInputs`). */
fun aiSiteStartInputs(answers: AiSiteStartAnswers): Map<String, JsonElement> {
  val kind = aiSiteStartKind(answers)
  val inputs = linkedMapOf<String, JsonElement>(
    "businessType" to JsonPrimitive(jsTrim(answers.siteType)),
    "audience" to JsonPrimitive(jsTrim(answers.audience)),
    "starter" to JsonPrimitive(kind.starter),
    "siteKind" to JsonPrimitive(kind.id),
    "pages" to JsonPrimitive(answers.pages),
    "businessName" to JsonPrimitive(""),
    "city" to JsonPrimitive(jsTrim(answers.extra("city"))),
    "brand" to JsonPrimitive(jsTrim(answers.extra("brand"))),
    "submissions" to JsonPrimitive(answers.submissions),
    "welcomeEmail" to JsonPrimitive(answers.welcomeEmail),
  )
  for (key in aiSiteDetailKeys) {
    val value = jsTrim(answers.extra(key))
    if (value.isNotEmpty()) inputs[key] = JsonPrimitive(value)
  }
  return inputs
}

/* ---------- a build staff run for a client ---------- */

/** Shortens an answer to what a scalar input admits, on a word where it can (`bounded`). */
internal fun bounded(value: String, max: Int): String {
  val trimmed = jsTrim(value).replace(Regex("\\s+"), " ")
  if (trimmed.length <= max) return trimmed
  val cut = jsPrefix(trimmed, max)
  val space = cut.lastIndexOf(' ')
  return jsTrim(if (space > max / 2.0) cut.substring(0, space) else cut)
}

private val twelveHourTime = Regex("\\b([0-9]{1,2})(?::([0-9]{2}))?\\s*([ap])\\.?m\\.?(?![a-z])", RegexOption.IGNORE_CASE)

/** The hours an owner gave, in the hours picker's shape (`clientBuildHours`). */
internal fun clientBuildHours(hours: String): String {
  val lines = hours
    .replace(twelveHourTime) { match ->
      val h = match.groupValues[1].toInt()
      if (h < 1 || h > 12) return@replace match.value
      val minutes = match.groups[2]?.value ?: "00"
      val clock = h % 12 + if (match.groupValues[3].lowercase() == "p") 12 else 0
      "${clock.toString().padStart(2, '0')}:$minutes"
    }
    .replace(Regex("\\s+to\\s+", RegexOption.IGNORE_CASE), "-")
    .replace(Regex("([0-9]{1,2}:[0-9]{2})\\s*,\\s*"), "$1\n")
    .replace(";", "\n")
  val week = weeklyHoursFromText(lines).hours
  return if (week.any { it.isNotEmpty() }) weeklyHoursToText(week) else ""
}

/** The towns an intake serves, one a line (`clientBuildServiceArea`). */
internal fun clientBuildServiceArea(towns: String): String =
  towns.split(Regex("\\r?\\n|[,;]|\\s+(?:and|&)\\s+", RegexOption.IGNORE_CASE)).map(::jsTrim).filter { it.isNotEmpty() }.joinToString("\n")

/** The questions' answers for a site staff are building for a client (`aiSiteStartAnswersFromClientBuild`). */
fun aiSiteStartAnswersFromClientBuild(intake: HostFirstRunIntake): AiSiteStartAnswers {
  val (style, kind) = aiSiteStartStyleAnswer(Contracts.siteStyleAuto)
  return AiSiteStartAnswers(
    siteType = bounded(intake.whatTheyDo, Contracts.aiSiteInputMaxChars.toInt()),
    style = style,
    kind = kind,
    extras = mapOf(
      "phone" to aiSiteDetailOf("phone", intake.phone),
      "email" to aiSiteDetailOf("email", intake.email),
      "serviceArea" to aiSiteDetailOf("serviceArea", clientBuildServiceArea(intake.towns)),
      "hours" to aiSiteDetailOf("hours", clientBuildHours(intake.hours)),
    ),
  )
}

/** The per-site inputs the intake fills (`aiSiteStartClientInputs`). */
fun aiSiteStartClientInputs(intake: HostFirstRunIntake, answers: AiSiteStartAnswers?): Map<String, JsonElement> {
  val max = Contracts.aiSiteInputMaxChars.toInt()
  val addressed = answers != null && (jsTrim(answers.extra("street")).isNotEmpty() || jsTrim(answers.extra("postalCode")).isNotEmpty())
  return linkedMapOf(
    "businessName" to JsonPrimitive(bounded(intake.businessName, max)),
    "city" to JsonPrimitive(bounded(if (addressed) answers?.extra("city").orEmpty() else intake.towns, max)),
  )
}

/** The intake as sentences added to the brief (`aiSiteStartClientBrief`). */
fun aiSiteStartClientBrief(intake: HostFirstRunIntake): String {
  val name = jsTrim(intake.businessName)
  val towns = jsTrim(intake.towns)
  val phone = jsTrim(intake.phone)
  val email = jsTrim(intake.email)
  val hours = jsTrim(intake.hours)
  val words = jsTrim(intake.ownerWords).replace(Regex("\\s+"), " ")
  val sentences = mutableListOf<String>()
  if (name.isNotEmpty()) sentences += "The business is called $name."
  if (towns.isNotEmpty()) sentences += "It serves $towns."
  val contact = listOf(if (phone.isNotEmpty()) "call $phone" else "", if (email.isNotEmpty()) "email $email" else "").filter { it.isNotEmpty() }
  if (contact.isNotEmpty()) {
    sentences += "Visitors reach it to ${contact.joinToString(" or ")}; say so wherever the site tells them how to get in touch."
  }
  if (hours.isNotEmpty()) sentences += "Its hours are $hours."
  if (words.isNotEmpty()) sentences += "In the owner's own words: \"$words\" Write the copy so it sounds like them."
  return sentences.joinToString(" ")
}

/** What the review says the client build adds beyond its own rows (`aiSiteStartClientNote`). */
fun aiSiteStartClientNote(intake: HostFirstRunIntake): String {
  val parts = listOf(jsTrim(intake.businessName), if (jsTrim(intake.ownerWords).isNotEmpty()) "the owner's own words" else "")
    .filter { it.isNotEmpty() }
  if (parts.isEmpty()) return "Built from the client’s details."
  return "Also from the client’s details: ${parts.joinToString(" and ")}."
}

/* ---------- each step's reasons not to go forward (`ai-site-start-steps.ts`) ---------- */

private val coreFields = setOf("siteType", "audience", "style", "kind", "inspiration", "pages", "submissions", "welcomeEmail")

/** Every answer's reason not to go forward, by field (`aiSiteStartFieldErrors`). */
fun aiSiteStartFieldErrors(answers: AiSiteStartAnswers, freeTaste: Boolean = false): Map<String, AiSiteStartProblem> {
  val errors = linkedMapOf<String, AiSiteStartProblem>()
  val max = Contracts.aiSiteInputMaxChars
  val siteType = jsTrim(answers.siteType)
  if (siteType.isEmpty()) {
    errors["siteType"] = AiSiteStartProblem("required", "Say what kind of site this is.")
  } else if (siteType.length > max) {
    errors["siteType"] = AiSiteStartProblem("too_long", "Keep what kind of site this is under $max characters.")
  }
  if (jsTrim(answers.audience).length > max) {
    errors["audience"] = AiSiteStartProblem("too_long", "Keep who the site is for under $max characters.")
  }
  if (answers.style == null) errors["style"] = AiSiteStartProblem("required", Contracts.aiSiteStartStyleRequired)
  val band = aiSitePagesBand(freeTaste)
  if (answers.pages !in band) errors["pages"] = AiSiteStartProblem("out_of_range", "A site is planned with ${band.first} to ${band.last} pages.")
  if (answers.submissions !in listOf("inbox", "lead")) {
    errors["submissions"] = AiSiteStartProblem("invalid", "Say where the contact form’s submissions go.")
  }
  for (field in AiSiteStartStep.entries.flatMap { it.fields }) {
    if (field in errors || field in coreFields) continue
    aiSiteStartExtraProblem(field, answers.extra(field))?.let { errors[field] = it }
  }
  return errors
}

/** One step's reasons not to go forward, in the order its fields are drawn (`aiSiteStartStepErrors`). */
fun aiSiteStartStepErrors(step: AiSiteStartStep, answers: AiSiteStartAnswers, freeTaste: Boolean = false): List<Pair<String, AiSiteStartProblem>> {
  val errors = aiSiteStartFieldErrors(answers, freeTaste)
  return step.fields.mapNotNull { field -> errors[field]?.let { field to it } }
}

/** The first step holding an answer that cannot go forward (`aiSiteStartFirstInvalidStep`). */
fun aiSiteStartFirstInvalidStep(answers: AiSiteStartAnswers, freeTaste: Boolean = false): AiSiteStartStep? =
  AiSiteStartStep.entries.firstOrNull { aiSiteStartStepErrors(it, answers, freeTaste).isNotEmpty() }

/* ---------- what a start is likely to cost (`ai-site-job.ts`, `ai-credit-estimate.ts`) ---------- */

/** A job's cost as it is quoted: likely, nine times in ten, and at its worst (`AiCreditRange`). */
data class AiCreditRange(val likely: Int, val p90: Int, val ceiling: Int)

/** `aiCreditRangeOrdered`. */
internal fun aiCreditRangeOrdered(likely: Double, p90: Double, ceiling: Double): AiCreditRange {
  val top = maxOf(0, ceil(ceiling).toInt())
  val low = minOf(maxOf(0, ceil(likely).toInt()), top)
  return AiCreditRange(low, minOf(maxOf(low, ceil(p90).toInt()), top), top)
}

/** "About 106 credits (up to 650)" (`aiCreditRangeText`). */
fun aiCreditRangeText(range: AiCreditRange): String =
  if (range.likely >= range.ceiling) "About ${enUS(range.ceiling)} credits"
  else "About ${enUS(range.likely)} credits (up to ${enUS(range.ceiling)})"

private fun aiSiteStartContent(siteKind: String?): String? = when (siteKind) {
  "store" -> "products"
  "blog" -> "posts"
  else -> null
}

/** About what a scaffold of this many pages costs at most (`aiSiteCreditEstimate`). */
internal fun aiSiteCreditEstimate(pages: Int, welcomeEmail: Boolean, siteKind: String?): Long {
  val content = aiSiteStartContent(siteKind)
  val passes = 1 + maxOf(0, pages) * (Contracts.aiSiteNominalSections + 1) + 2 + (if (welcomeEmail) 1 else 0) +
    (if (content == "products") 1 else if (content == "posts") Contracts.aiSiteStartPosts else 0)
  return passes * Contracts.aiSitePassCredits
}

/** A paid site start's range before its plan (`aiSiteCreditRange`). */
fun aiSiteCreditRange(pages: Int, welcomeEmail: Boolean, siteKind: String?): AiCreditRange {
  val count = maxOf(0, pages)
  val measured = Contracts.aiMeasuredPaidSiteCredits
  val pass = Contracts.aiMeasuredPassCredits
  val content = aiSiteStartContent(siteKind)
  val parts = mutableListOf(
    measured.plan.median.toDouble() to measured.plan.p90.toDouble(),
    measured.theme.median.toDouble() to measured.theme.p90.toDouble(),
    measured.layout.median.toDouble() to measured.layout.p90.toDouble(),
    measured.form.median.toDouble() to measured.form.p90.toDouble(),
  )
  repeat(count) { parts += measured.page.median.toDouble() to measured.page.p90.toDouble() }
  if (welcomeEmail) parts += measured.email.median.toDouble() to measured.email.p90.toDouble()
  if (content == "products") parts += measured.products.median.toDouble() to measured.products.p90.toDouble()
  if (content == "posts") parts += pass.median to pass.p90
  return aiCreditRangeOrdered(
    parts.sumOf { it.first }, parts.sumOf { it.second }, aiSiteCreditEstimate(count, welcomeEmail, siteKind).toDouble(),
  )
}

private fun aiFreeSitePosts(siteKind: String?): Int = if (aiSiteStartContent(siteKind) == "posts") Contracts.aiSiteFreePosts.toInt() else 0

private fun aiFreeSiteWorstCaseCredits(pages: Int, posts: Int, sections: Long): Double {
  val worst = Contracts.aiFreeSiteWorstCaseCredits
  return worst.plan + worst.look + worst.layout + worst.form + maxOf(1, pages) * (worst.page + worst.listing) +
    sections * worst.section + worst.retry + maxOf(0, posts) * worst.post
}

/** What a Free site start of this many pages can cost at its worst (`aiFreeSiteCreditEstimate`). */
internal fun aiFreeSiteCreditEstimate(pages: Int, siteKind: String?): Double {
  val count = maxOf(1, pages)
  val posts = aiFreeSitePosts(siteKind)
  val taste = Contracts.freeAiTasteCreditsPerMonth.toDouble()
  val before = aiFreeSiteWorstCaseCredits(count, posts, 0)
  var sections = 0L
  if (before <= taste) {
    val section = Contracts.aiFreeSiteWorstCaseCredits.section
    val paid = if (section > 0) floor((taste - before) / section).toLong() else Long.MAX_VALUE
    sections = minOf(Contracts.aiFreeSiteMaxSections, count * Contracts.aiSiteMaxSections, paid)
  }
  return aiFreeSiteWorstCaseCredits(count, posts, sections)
}

/** A Free site start's range before its plan (`aiFreeSiteCreditRange`). */
fun aiFreeSiteCreditRange(pages: Int, siteKind: String?): AiCreditRange {
  val count = maxOf(1, pages)
  val unit = Contracts.aiMeasuredUnitCredits
  val sections = Contracts.aiSiteNominalSections.toDouble()
  val perPage = Contracts.aiMeasuredPageSections.toDouble()
  val pageMedian = ceil(unit.page.median * sections / perPage)
  val pageP90 = ceil(unit.page.p90 * sections / perPage)
  val likely = (unit.plan.median + unit.theme.median + unit.layout.median + unit.form.median) + count * pageMedian
  val p90 = (unit.plan.p90 + unit.theme.p90 + unit.layout.p90 + unit.form.p90) + count * pageP90
  val posts = aiFreeSitePosts(siteKind) * Contracts.aiFreeSiteWorstCaseCredits.post
  return aiCreditRangeOrdered(likely + posts, p90 + posts, aiFreeSiteCreditEstimate(count, siteKind))
}

/** What a Free workspace has left of its Free AI credits this month (`AiFreeCreditsLeft`), as the jobs route answers it. */
data class AiFreeCreditsLeft(val left: Double, val total: Double, val resetsOn: String)

/** A reset day as a person reads it: "November 1" (`aiFreeCreditsResetLabel`). */
fun aiFreeCreditsResetLabel(resetsOn: String): String {
  val match = Regex("^([0-9]{4})-([0-9]{2})-([0-9]{2})$").find(resetsOn) ?: return "the first of next month"
  val month = match.groupValues[2].toInt()
  val day = match.groupValues[3].toInt()
  if (month !in 1..12 || day !in 1..31) return "the first of next month"
  return "${monthNames[month - 1]} $day"
}

private val monthNames = listOf(
  "January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December",
)

/** Why a Free start is refused outright: nothing at all is left (`aiFreeCreditsNoneLeftText`). */
fun aiFreeCreditsNoneLeftText(resetsOn: String): String =
  "You have no free AI credits left this month. They are shared by all your Free workspaces and " +
    "renew on ${aiFreeCreditsResetLabel(resetsOn)}. Upgrade this workspace to build with AI now."

/* ---------- the review (`ai-site-start-steps.component.tsx`) ---------- */

/** The brand colors "More details" offers, by name (`AI_SITE_START_BRAND_COLORS`). */
val aiSiteStartBrandColors: List<Pair<String, String>> = listOf(
  "Red" to "#c62828", "Orange" to "#e65100", "Gold" to "#b28704", "Green" to "#2e7d32", "Teal" to "#00796b", "Blue" to "#1565c0",
  "Navy" to "#1a237e", "Purple" to "#6a1b9a", "Pink" to "#ad1457", "Brown" to "#5d4037", "Charcoal" to "#37474f",
)

/** What a brand color the swatches do not name is called (`AI_SITE_START_OWN_BRAND_LABEL`). */
const val AI_SITE_START_OWN_BRAND_LABEL = "Chosen color"

/** A brand color's name (`aiSiteStartBrandLabel`). */
fun aiSiteStartBrandLabel(brand: String): String {
  aiSiteStartBrandColors.firstOrNull { it.second == brand }?.let { return it.first }
  return if (Regex("^#[0-9a-f]{6}$", RegexOption.IGNORE_CASE).matches(brand)) AI_SITE_START_OWN_BRAND_LABEL else brand
}

/** The price ranges offered, as a search listing writes them (`PRICE_RANGES`). */
val aiSiteStartPriceRanges: List<Pair<String, String>> = listOf(
  "$" to "$ — budget", "$$" to "$$ — moderate", "$$$" to "$$$ — premium", "$$$$" to "$$$$ — luxury",
)

/** One answer on the review, with the step that asks it. */
data class AiSiteStartReviewRow(val label: String, val value: String, val step: AiSiteStartStep)

/** The extras on the review, each as a person reads it (`aiSiteStartExtraRows`). */
fun aiSiteStartExtraRows(answers: AiSiteStartAnswers): List<AiSiteStartReviewRow> {
  val rows = mutableListOf<AiSiteStartReviewRow>()
  fun add(label: String, value: String, step: AiSiteStartStep) {
    val text = jsTrim(value)
    if (text.isNotEmpty()) rows += AiSiteStartReviewRow(label, text, step)
  }
  add("Phone", answers.extra("phone"), AiSiteStartStep.DETAILS)
  add("Email", answers.extra("email"), AiSiteStartStep.DETAILS)
  add("Tagline", answers.extra("tagline"), AiSiteStartStep.KIND)
  add("Year founded", answers.extra("founded"), AiSiteStartStep.KIND)
  add("Areas you serve", aiSiteServiceAreas(answers.extra("serviceArea")).joinToString(", "), AiSiteStartStep.AUDIENCE)
  add("Price range", answers.extra("priceRange"), AiSiteStartStep.AUDIENCE)
  add("Languages", answers.extra("languages"), AiSiteStartStep.AUDIENCE)
  add("Brand color", if (answers.extra("brand").isEmpty()) "" else aiSiteStartBrandLabel(answers.extra("brand")), AiSiteStartStep.STYLE)
  val regional = listOf(answers.extra("region"), answers.extra("postalCode")).map(::jsTrim).filter { it.isNotEmpty() }.joinToString(" ")
  val address = listOf(answers.extra("street"), answers.extra("city"), regional, answers.extra("country")).map(::jsTrim)
    .filter { it.isNotEmpty() }.joinToString(", ")
  add("Address", address, AiSiteStartStep.DETAILS)
  add("Opening hours", aiSiteHoursSentence(answers.extra("hours")), AiSiteStartStep.DETAILS)
  add("Social profiles", aiSiteSocialLinks(answers.extra("social")).orEmpty().joinToString(", ") { it.removePrefix("https://") }, AiSiteStartStep.DETAILS)
  return rows
}

/** Every answer on the review (`ReviewStep`'s rows). The sites a person likes are never asked here. */
fun aiSiteStartReviewRows(answers: AiSiteStartAnswers, freeTaste: Boolean): List<AiSiteStartReviewRow> {
  val kind = aiSiteStartKind(answers)
  val submissions = Contracts.aiSiteSubmissionChoices.firstOrNull { it.id.raw == answers.submissions }
  val rows = mutableListOf(
    AiSiteStartReviewRow("Kind of site", jsTrim(answers.siteType), AiSiteStartStep.KIND),
    AiSiteStartReviewRow("Who it is for", jsTrim(answers.audience).ifEmpty { "Anyone (not said)" }, AiSiteStartStep.AUDIENCE),
    AiSiteStartReviewRow(
      "Style",
      if (answers.style == null) "Not chosen yet" else if (answers.kind != null) kind.label else "${kind.label}, picked for you",
      AiSiteStartStep.STYLE,
    ),
    AiSiteStartReviewRow("Form submissions", submissions?.label ?: answers.submissions, AiSiteStartStep.DETAILS),
    AiSiteStartReviewRow("Pages", answers.pages.toString(), AiSiteStartStep.DETAILS),
  )
  if (!freeTaste) rows += AiSiteStartReviewRow("Welcome email", if (answers.welcomeEmail) "Draft one" else "No", AiSiteStartStep.DETAILS)
  return rows + aiSiteStartExtraRows(answers)
}

/** "a restaurant or cafe" as a card title: "Restaurant or cafe" (`startTypeTitle`). */
fun aiSiteStartTypeTitle(type: String): String =
  type.replace(Regex("^(a|an)\\s+", RegexOption.IGNORE_CASE), "").replaceFirstChar { it.uppercase() }

/** The body `POST /api/ai/jobs` takes for a client build's start, as the console's guided start sends it. */
fun aiSiteStartJobBody(orgId: String, hostId: String, answers: AiSiteStartAnswers, intake: HostFirstRunIntake?): JsonObject {
  val inputs = LinkedHashMap(aiSiteStartInputs(answers))
  if (intake != null) inputs.putAll(aiSiteStartClientInputs(intake, answers))
  inputs[Contracts.aiJobAutoConfirmInput] = JsonPrimitive(true)
  val brief = listOf(aiSiteStartBrief(answers), intake?.let(::aiSiteStartClientBrief).orEmpty()).filter { it.isNotEmpty() }.joinToString(" ")
  return JsonObject(
    mapOf(
      "orgId" to JsonPrimitive(orgId), "hostId" to JsonPrimitive(hostId), "kind" to JsonPrimitive("site"),
      "brief" to JsonPrimitive(brief), "inputs" to JsonObject(inputs),
    ),
  )
}
