package com.aglyn.plugins.ai

/** A text in Unicode's canonical decomposition (`normalize('NFD')`), so its accents can be dropped as the console does. */
internal expect fun decomposed(text: String): String

/** This year on the device's calendar, as `new Date().getFullYear()` reads it. */
internal expect fun currentYear(): Int
