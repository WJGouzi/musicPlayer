package com.xhd2005.puretone.ui

import android.content.Context
import android.graphics.Canvas
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.RadialGradient
import android.graphics.Shader
import android.view.View
import kotlin.math.max

/**
 * Synchronous native Android DecorView overlay rendered on the exact same UI-thread VSync frame
 * as WindowManager orientation changes. Masks Chromium WebView's asynchronous 3-6 frame compositor
 * resize lag (which otherwise exposes a half-screen white gap) behind a seamless cover-matched
 * fluid radial gradient veil.
 */
class FluidTransitionCurtainView(context: Context) : View(context) {

    private var palette: IntArray = DEFAULT_FLUID_COLORS.copyOf()
    private val basePaint = Paint(Paint.ANTI_ALIAS_FLAG)
    private val orb1Paint = Paint(Paint.ANTI_ALIAS_FLAG)
    private val orb2Paint = Paint(Paint.ANTI_ALIAS_FLAG)
    private val orb3Paint = Paint(Paint.ANTI_ALIAS_FLAG)
    private val scrimPaint = Paint(Paint.ANTI_ALIAS_FLAG)

    init {
        // Intercept stray taps while the curtain covers WebView during rotation
        isClickable = true
        isFocusable = false
        elevation = 9999f
    }

    fun setFluidColors(rawColors: List<String>?) {
        palette = parseFluidColors(rawColors)
        if (width > 0 && height > 0) {
            rebuildShaders(width, height)
        }
        invalidate()
    }

    override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
        super.onSizeChanged(w, h, oldw, oldh)
        if (w > 0 && h > 0) {
            rebuildShaders(w, h)
        }
    }

    private fun rebuildShaders(w: Int, h: Int) {
        val wf = w.toFloat()
        val hf = h.toFloat()
        val maxDim = max(wf, hf).coerceAtLeast(1f)

        val c0 = palette[0]
        val c1 = palette[1]
        val c2 = palette[2]
        val c3 = palette[3]

        basePaint.shader = RadialGradient(
            wf * 0.22f,
            hf * 0.22f,
            maxDim * 0.92f,
            intArrayOf(withAlpha(c0, 232), BASE_DARK_COLOR),
            floatArrayOf(0f, 0.82f),
            Shader.TileMode.CLAMP,
        )

        orb1Paint.shader = RadialGradient(
            wf * 0.18f,
            hf * 0.16f,
            maxDim * 0.68f,
            intArrayOf(withAlpha(c0, 185), withAlpha(c0, 0)),
            floatArrayOf(0f, 1f),
            Shader.TileMode.CLAMP,
        )

        orb2Paint.shader = RadialGradient(
            wf * 0.86f,
            hf * 0.42f,
            maxDim * 0.64f,
            intArrayOf(withAlpha(c1, 175), withAlpha(c1, 0)),
            floatArrayOf(0f, 1f),
            Shader.TileMode.CLAMP,
        )

        orb3Paint.shader = RadialGradient(
            wf * 0.34f,
            hf * 0.86f,
            maxDim * 0.68f,
            intArrayOf(withAlpha(c2, 165), withAlpha(c3, 92), withAlpha(c2, 0)),
            floatArrayOf(0f, 0.46f, 1f),
            Shader.TileMode.CLAMP,
        )

        scrimPaint.shader = LinearGradient(
            0f,
            0f,
            0f,
            hf,
            intArrayOf(
                0x3D000000,
                0x24000000,
                0x61000000,
            ),
            floatArrayOf(0f, 0.45f, 1f),
            Shader.TileMode.CLAMP,
        )
    }

    override fun onDraw(canvas: Canvas) {
        val wf = width.toFloat()
        val hf = height.toFloat()
        if (wf <= 0f || hf <= 0f) return
        // Guarantee 100% opaque base pixel coverage before soft radial blends
        canvas.drawColor(BASE_DARK_COLOR)
        canvas.drawRect(0f, 0f, wf, hf, basePaint)
        canvas.drawRect(0f, 0f, wf, hf, orb1Paint)
        canvas.drawRect(0f, 0f, wf, hf, orb2Paint)
        canvas.drawRect(0f, 0f, wf, hf, orb3Paint)
        canvas.drawRect(0f, 0f, wf, hf, scrimPaint)
    }

    companion object {
        const val BASE_DARK_COLOR: Int = 0xFF0D0D10.toInt()

        val DEFAULT_FLUID_COLORS: IntArray = intArrayOf(
            0xFF233B86.toInt(),
            0xFF192458.toInt(),
            0xFF0E1638.toInt(),
            0xFF241948.toInt(),
        )

        fun withAlpha(argb: Int, alpha: Int): Int {
            return ((alpha and 0xFF) shl 24) or (argb and 0x00FFFFFF)
        }

        /**
         * Pure-Kotlin hex color parser (supports `#RGB`, `#RRGGBB`, `#AARRGGBB` without relying on
         * `android.graphics.Color.parseColor`) so JVM JUnit tests exercise the exact production code.
         */
        fun parseHexColorOrNull(raw: String?): Int? {
            val clean = raw?.trim().orEmpty()
            if (!clean.startsWith("#")) return null
            val hex = clean.substring(1)
            return try {
                when (hex.length) {
                    3 -> {
                        val r = hex[0].digitToInt(16)
                        val g = hex[1].digitToInt(16)
                        val b = hex[2].digitToInt(16)
                        (0xFF shl 24) or ((r * 17) shl 16) or ((g * 17) shl 8) or (b * 17)
                    }
                    6 -> {
                        val rgb = hex.toInt(16)
                        (0xFF shl 24) or (rgb and 0x00FFFFFF)
                    }
                    8 -> {
                        hex.toLong(16).toInt()
                    }
                    else -> null
                }
            } catch (_: Exception) {
                null
            }
        }

        fun parseFluidColors(rawColors: List<String>?): IntArray {
            val out = DEFAULT_FLUID_COLORS.copyOf()
            if (rawColors.isNullOrEmpty()) return out
            for (i in 0 until 4) {
                val parsed = rawColors.getOrNull(i)?.let { parseHexColorOrNull(it) }
                if (parsed != null) {
                    out[i] = parsed
                }
            }
            return out
        }
    }
}
