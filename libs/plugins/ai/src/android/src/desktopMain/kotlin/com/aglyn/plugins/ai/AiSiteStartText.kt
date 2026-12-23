package com.aglyn.plugins.ai

import java.text.Normalizer
import java.time.LocalDate

internal actual fun decomposed(text: String): String = Normalizer.normalize(text, Normalizer.Form.NFD)

internal actual fun currentYear(): Int = LocalDate.now().year
