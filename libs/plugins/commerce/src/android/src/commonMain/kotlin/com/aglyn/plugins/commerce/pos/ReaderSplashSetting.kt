package com.aglyn.plugins.commerce.pos

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.sizeIn
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import com.aglyn.core.AglynConfig
import com.aglyn.core.ApiMethod
import com.aglyn.core.ConsoleApiClient
import com.aglyn.core.ConsoleApiError
import com.aglyn.pluginhost.NativePluginContext
import com.aglyn.site.media.ChosenMedia
import com.aglyn.site.media.MediaChooserDialog
import com.aglyn.ui.ChoiceRow
import com.aglyn.ui.LocalImageLoader
import com.aglyn.ui.NoticeBanner
import com.aglyn.ui.OutlinedButton
import com.aglyn.ui.RemoteImage
import com.aglyn.ui.SectionCard
import com.aglyn.ui.StatusTone
import com.aglyn.ui.decodeImageBytes
import com.aglyn.ui.formatDateTime
import com.aglyn.ui.space
import kotlin.coroutines.cancellation.CancellationException
import kotlin.math.abs
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull

/*
 * "Reader start-up screen" on Card readers (AGL-4305), the console POS devices card's `PosReaderSplashSetting`
 * (AGL-4048): what the store's Stripe smart readers show while they wait for a payment. The platform's screen, the
 * workspace's logo on a white screen, or a full-screen portrait image from the media library; a white-label workspace is
 * never offered the platform's screen. The store route applies the choice; readers pick it up within about ten minutes.
 */

/** The store's route: `status` and `save`. */
const val READER_SPLASH_ROUTE = "/api/commerce/pos-reader-splash"

/** `POS_READER_SPLASH_LARGEST`: the S700 and S710 screen every picked image is checked against. */
const val READER_SPLASH_WIDTH = 1080
const val READER_SPLASH_HEIGHT = 1920

/** `POS_READER_SPLASH_SOURCE_TYPES` and `POS_READER_SPLASH_SOURCE_MAX_BYTES`. */
val READER_SPLASH_SOURCE_TYPES = listOf("image/png", "image/jpeg", "image/webp")
const val READER_SPLASH_SOURCE_MAX_BYTES = 15_000_000L

/** Why a picked image cannot be a start-up screen, in the console's words (`posReaderSplashArtworkProblem`), or null. */
fun readerSplashArtworkProblem(contentType: String?, bytes: Long? = null, width: Int, height: Int): String? {
  if (!contentType.isNullOrEmpty() && contentType !in READER_SPLASH_SOURCE_TYPES) return "Choose a PNG, JPEG or WebP image."
  if (bytes != null && bytes > READER_SPLASH_SOURCE_MAX_BYTES) return "Choose an image under 15 MB."
  if (width <= 0 || height <= 0) return "That image could not be read."
  val ratio = width.toDouble() / height
  val wanted = READER_SPLASH_WIDTH.toDouble() / READER_SPLASH_HEIGHT
  if (abs(ratio - wanted) / wanted > 0.01) return "Choose a portrait image shaped 9:16, such as $READER_SPLASH_WIDTH × $READER_SPLASH_HEIGHT pixels."
  if (width < READER_SPLASH_WIDTH || height < READER_SPLASH_HEIGHT) return "Choose an image at least $READER_SPLASH_WIDTH × $READER_SPLASH_HEIGHT pixels."
  return null
}

/** What the store route answers (`PosReaderSplashStatus`). */
data class ReaderSplashStatus(
  val available: Boolean = false,
  val choice: String? = null,
  val effectiveChoice: String = "platform",
  val whiteLabel: Boolean = false,
  val productName: String = AglynConfig.DEFAULT_BRAND_NAME,
  val platformReady: Boolean = false,
  val logoUrl: String? = null,
  val image: Picked? = null,
  val locationReady: Boolean = false,
  val appliedAtMs: Double? = null,
  val problem: String? = null,
) {
  data class Picked(val mediaScope: String, val mediaId: String, val url: String?)

  /** The picture under the choices: the logo, or the image (the one just picked first), none for the platform's. */
  fun preview(picked: String?): String? = when (effectiveChoice) {
    "logo" -> logoUrl
    "image" -> picked ?: image?.url
    else -> null
  }

  /** The line under the setting when nothing went wrong (the console's caption). */
  fun footnote(formatTime: (Double) -> String): String = when {
    !locationReady -> "Your readers show it once you add your first one."
    appliedAtMs != null -> "Sent to your readers ${formatTime(appliedAtMs)}. Readers update within about ten minutes."
    else -> "Readers update within about ten minutes of a change."
  }

  /** The route's problem, shown unless it is only the missing logo the notice above already says. */
  val shownProblem: String? get() = if (effectiveChoice == "logo" && logoUrl == null) null else problem

  companion object {
    fun from(json: JsonElement?): ReaderSplashStatus {
      val fields = json as? JsonObject ?: return ReaderSplashStatus()
      fun text(key: String) = (fields[key] as? JsonPrimitive)?.contentOrNull?.takeIf { it.isNotEmpty() }
      fun flag(key: String) = (fields[key] as? JsonPrimitive)?.booleanOrNull == true
      val picked = fields["image"] as? JsonObject
      return ReaderSplashStatus(
        available = flag("available"),
        choice = text("choice"),
        effectiveChoice = text("effectiveChoice") ?: "platform",
        whiteLabel = flag("whiteLabel"),
        productName = text("productName") ?: AglynConfig.DEFAULT_BRAND_NAME,
        platformReady = flag("platformReady"),
        logoUrl = text("logoUrl"),
        image = (picked?.get("mediaId") as? JsonPrimitive)?.contentOrNull?.let { id ->
          Picked(
            mediaScope = (picked["mediaScope"] as? JsonPrimitive)?.contentOrNull.orEmpty(),
            mediaId = id,
            url = (picked["url"] as? JsonPrimitive)?.contentOrNull,
          )
        },
        locationReady = flag("locationReady"),
        appliedAtMs = (fields["appliedAtMs"] as? JsonPrimitive)?.doubleOrNull,
        problem = text("problem"),
      )
    }
  }
}

/** The two calls the console's `pos-reader-splash-api` makes. */
class ReaderSplashApi(private val api: ConsoleApiClient, private val hostId: String) {
  suspend fun status(): ReaderSplashStatus = ReaderSplashStatus.from(
    api.request(READER_SPLASH_ROUTE, ApiMethod.POST, JsonObject(mapOf("action" to JsonPrimitive("status"), "hostId" to JsonPrimitive(hostId)))),
  )

  suspend fun save(choice: String, mediaScope: String? = null, mediaId: String? = null): ReaderSplashStatus {
    val fields = mutableMapOf<String, JsonElement>(
      "action" to JsonPrimitive("save"),
      "hostId" to JsonPrimitive(hostId),
      "choice" to JsonPrimitive(choice),
    )
    if (mediaScope != null && mediaId != null) {
      fields["mediaScope"] = JsonPrimitive(mediaScope)
      fields["mediaId"] = JsonPrimitive(mediaId)
    }
    return ReaderSplashStatus.from(api.request(READER_SPLASH_ROUTE, ApiMethod.POST, JsonObject(fields)))
  }
}

/** The console's sentence for a person without the permissions it takes. */
const val READER_SPLASH_NOT_ALLOWED =
  "Changing the readers takes the \"Registers and devices\" permission, which site admins and editors hold by default."

/** What a save says once it went through. */
fun readerSplashSavedMessage(status: ReaderSplashStatus): String =
  if (status.locationReady) "Saved. Your readers show it within about ten minutes." else "Saved. Your readers show it once you add one."

/** The setting itself, as a section of Card readers; nothing while the store's readers are not offered. */
@Composable
fun ReaderSplashSection(context: NativePluginContext, hostId: String) {
  val splash = remember(context.api, hostId) { ReaderSplashApi(context.api, hostId) }
  val permissions = com.aglyn.pluginhost.rememberMemberPermissions(context)
  // `canManagePos && canSetUpDevices`, as the console's card passes it.
  val mayChange = permissions.can("managePos") && permissions.can("posDevices")
  val loader = LocalImageLoader.current
  val scope = rememberCoroutineScope()
  var status by remember(hostId) { mutableStateOf<ReaderSplashStatus?>(null) }
  var busy by remember { mutableStateOf(false) }
  var picked by remember { mutableStateOf<String?>(null) }
  var choosing by remember { mutableStateOf(false) }
  var notice by remember { mutableStateOf<Pair<String, StatusTone>?>(null) }

  LaunchedEffect(hostId) {
    status = try {
      splash.status()
    } catch (failure: Exception) {
      if (failure is CancellationException) throw failure
      null
    }
  }

  val current = status ?: return
  if (!current.available) return
  val blockedReason = if (!mayChange) READER_SPLASH_NOT_ALLOWED else if (busy) "Saving…" else null

  fun save(choice: String, mediaScope: String? = null, mediaId: String? = null) {
    scope.launch {
      busy = true
      try {
        val answer = splash.save(choice, mediaScope, mediaId)
        status = answer
        if (answer.problem == null) notice = readerSplashSavedMessage(answer) to StatusTone.SUCCESS
      } catch (failure: Exception) {
        if (failure is CancellationException) throw failure
        notice = ((failure as? ConsoleApiError)?.takeIf { it.status != 0 }?.message ?: "The start-up screen could not be saved") to StatusTone.WARNING
      } finally {
        busy = false
      }
    }
  }

  fun pick(chosen: ChosenMedia) {
    scope.launch {
      // The console measures the image before anything is saved; the library's stored size, else the file itself.
      var width = chosen.item.width?.toInt() ?: 0
      var height = chosen.item.height?.toInt() ?: 0
      if ((width == 0 || height == 0) && loader != null && chosen.item.url != null) {
        decodeImageBytes(loader.load(chosen.item.url!!) ?: ByteArray(0))?.let { width = it.width; height = it.height }
      }
      val problem = readerSplashArtworkProblem(chosen.item.contentType, width = width, height = height)
      if (problem != null) {
        notice = problem to StatusTone.WARNING
        return@launch
      }
      picked = chosen.item.url
      save("image", chosen.scope.cdnScope, chosen.item.id)
    }
  }

  fun choose(choice: String) {
    if (blockedReason != null || choice == current.effectiveChoice) return
    when {
      choice == "image" && current.image != null -> save("image", current.image.mediaScope, current.image.mediaId)
      choice == "image" -> choosing = true
      choice == "logo" && current.logoUrl == null -> Unit
      else -> save(choice)
    }
  }

  SectionCard("Reader start-up screen", Modifier.testTag("reader-splash")) {
    Column(verticalArrangement = Arrangement.spacedBy(space(1f))) {
      Text("What your card readers show while they wait for a payment.", style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
      if (!current.whiteLabel) {
        ChoiceRow(
          title = "The ${current.productName} start-up screen",
          selected = current.effectiveChoice == "platform",
          onSelect = { choose("platform") },
          supporting = if (current.platformReady) null else "Until it is ready, your readers show their standard screen.",
          enabled = blockedReason == null,
          modifier = Modifier.testTag("reader-splash-platform"),
        )
      }
      ChoiceRow(
        title = "Your logo",
        selected = current.effectiveChoice == "logo",
        onSelect = { choose("logo") },
        supporting = "Your organization profile’s logo, centered on a white screen.",
        enabled = blockedReason == null && current.logoUrl != null,
        modifier = Modifier.testTag("reader-splash-logo"),
      )
      ChoiceRow(
        title = "Your own image",
        selected = current.effectiveChoice == "image",
        onSelect = { choose("image") },
        supporting = "A full-screen portrait image from your media library, at least $READER_SPLASH_WIDTH × $READER_SPLASH_HEIGHT pixels.",
        enabled = blockedReason == null,
        modifier = Modifier.testTag("reader-splash-image"),
      )
      if (current.logoUrl == null) {
        val slug = context.orgSlug
        NoticeBanner(
          "Add a logo to your organization profile to show it on your card readers.",
          tone = if (current.effectiveChoice == "logo") StatusTone.WARNING else StatusTone.INFO,
          action = slug?.let { { OutlinedButton(onClick = { context.openLink("/$it/settings/profile") }) { Text("Organization profile") } } },
        )
      }
      if (current.effectiveChoice == "image") {
        OutlinedButton(onClick = { choosing = true }, Modifier.testTag("reader-splash-choose"), enabled = blockedReason == null) {
          Text(if (current.image != null) "Choose another image" else "Choose image")
        }
      }
      current.preview(picked)?.let { preview ->
        RemoteImage(preview, null, Modifier.sizeIn(maxWidth = 128.dp, maxHeight = 128.dp).testTag("reader-splash-preview"), contentScale = ContentScale.Fit)
      }
      notice?.let { (message, tone) -> NoticeBanner(message, tone = tone) }
      val problem = current.shownProblem
      if (problem != null) {
        NoticeBanner(problem, tone = StatusTone.WARNING)
      } else {
        Text(
          current.footnote { "${formatDateTime(it.toLong(), withTime = true)} UTC" },
          style = MaterialTheme.typography.bodySmall,
          color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
      }
      if (!mayChange) Text(READER_SPLASH_NOT_ALLOWED, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
  }

  if (choosing) {
    MediaChooserDialog(context, onChoose = { chosen -> choosing = false; pick(chosen) }, onDismiss = { choosing = false }, kind = "image")
  }
}
