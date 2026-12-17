package com.aglyn.plugins.marketplace

import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.jetbrains.skia.Canvas
import org.jetbrains.skia.Data
import org.jetbrains.skia.EncodedImageFormat
import org.jetbrains.skia.Font
import org.jetbrains.skia.FontMgr
import org.jetbrains.skia.FontStyle
import org.jetbrains.skia.Image
import org.jetbrains.skia.Paint
import org.jetbrains.skia.PaintMode
import org.jetbrains.skia.PaintStrokeJoin
import org.jetbrains.skia.Rect
import org.jetbrains.skia.Surface
import org.jetbrains.skia.TextLine
import org.jetbrains.skia.svg.SVGDOM
import org.jetbrains.skia.svg.SVGLength
import org.jetbrains.skia.svg.SVGLengthUnit

/**
 * The desktop app paints a view with Skia, the way the console's `paintView` draws it: white ground, the artwork fitted,
 * each zone's words shrunk to fit its width (with the outline under them), each zone's pictures fitted side by side. An
 * SVG is drawn by Skia's own SVG renderer, which runs no script and loads nothing.
 */
@Composable
actual fun rememberDesignPainter(): DesignPainter = remember { SkiaDesignPainter }

/** `#rrggbb` as Skia's ARGB. */
private fun argb(hex: String): Int = (0xff shl 24) or (hex.removePrefix("#").toIntOrNull(16) ?: 0)

internal object SkiaDesignPainter : DesignPainter {
  override suspend fun paint(spec: PaintSpec): ByteArray? = withContext(Dispatchers.Default) {
    runCatching { draw(spec) }.getOrNull()
  }

  private fun draw(spec: PaintSpec): ByteArray? {
    val width = maxOf(1, spec.width)
    val height = maxOf(1, spec.height)
    val surface = Surface.makeRasterN32Premul(width, height)
    val canvas = surface.canvas
    if (spec.ground) canvas.drawRect(Rect.makeWH(width.toFloat(), height.toFloat()), Paint().apply { color = argb("#ffffff") })
    spec.artwork?.let { contain(canvas, it, 0f, 0f, width.toFloat(), height.toFloat()) }
    for (zone in spec.zones) {
      val x = zone.x.toFloat()
      val y = zone.y.toFloat()
      val w = zone.width.toFloat()
      val h = zone.height.toFloat()
      canvas.save()
      if (zone.rotation != 0.0) canvas.rotate(zone.rotation.toFloat(), x + w / 2, y + h / 2)
      zone.text?.takeIf { it.isNotEmpty() }?.let { text -> letters(canvas, zone, text, x, y, w, h) }
      if (zone.files.isNotEmpty()) {
        val slot = w / zone.files.size
        zone.files.forEachIndexed { index, file -> file?.let { contain(canvas, it, x + slot * index, y, slot, h) } }
      }
      canvas.restore()
    }
    return surface.makeImageSnapshot().encodeToData(EncodedImageFormat.PNG)?.bytes
  }

  private fun letters(canvas: Canvas, zone: PaintZone, text: String, x: Float, y: Float, w: Float, h: Float) {
    val style = if (zone.font != null) FontStyle.NORMAL else FontStyle.BOLD
    val face = FontMgr.default.matchFamilyStyle(zone.font ?: "sans-serif", style) ?: FontMgr.default.matchFamilyStyle(null, style)
    var size = (h * 0.8f * zone.scale.toFloat())
    var line = TextLine.make(text, Font(face, size))
    if (line.width > w) {
      size = size * w / line.width
      line = TextLine.make(text, Font(face, size))
    }
    val left = x + (w - line.width) / 2
    // The canvas's `middle` baseline: the em box's middle on the zone's middle.
    val baseline = y + h / 2 - (line.ascent + line.descent) / 2
    zone.outline?.let { outline ->
      canvas.drawTextLine(line, left, baseline, Paint().apply { color = argb(outline); mode = PaintMode.STROKE; strokeWidth = size * 0.14f; strokeJoin = PaintStrokeJoin.ROUND })
    }
    canvas.drawTextLine(line, left, baseline, Paint().apply { color = argb(zone.color) })
  }

  /** A picture fitted inside the box, centered. */
  private fun contain(canvas: Canvas, picture: PaintImage, x: Float, y: Float, w: Float, h: Float) {
    if (plainContentType(picture.contentType) == "image/svg+xml") {
      val dom = SVGDOM(Data.makeFromBytes(picture.bytes))
      val root = dom.root ?: return
      val box = root.viewBox
      val naturalWidth = box?.width ?: root.width.takeIf { it.unit != SVGLengthUnit.PERCENTAGE }?.value ?: w
      val naturalHeight = box?.height ?: root.height.takeIf { it.unit != SVGLengthUnit.PERCENTAGE }?.value ?: h
      val scale = minOf(w / naturalWidth, h / naturalHeight)
      val drawnWidth = naturalWidth * scale
      val drawnHeight = naturalHeight * scale
      root.width = SVGLength(drawnWidth)
      root.height = SVGLength(drawnHeight)
      // Without a viewBox the drawing keeps its own units: the canvas scales it instead.
      dom.setContainerSize(drawnWidth, drawnHeight)
      canvas.save()
      canvas.translate(x + (w - drawnWidth) / 2, y + (h - drawnHeight) / 2)
      if (box == null) {
        root.width = SVGLength(naturalWidth)
        root.height = SVGLength(naturalHeight)
        dom.setContainerSize(naturalWidth, naturalHeight)
        canvas.scale(scale, scale)
      }
      dom.render(canvas)
      canvas.restore()
      return
    }
    val image = runCatching { Image.makeFromEncoded(picture.bytes) }.getOrNull() ?: return
    val scale = minOf(w / image.width, h / image.height)
    val drawnWidth = image.width * scale
    val drawnHeight = image.height * scale
    canvas.drawImageRect(image, Rect.makeXYWH(x + (w - drawnWidth) / 2, y + (h - drawnHeight) / 2, drawnWidth, drawnHeight))
  }
}
