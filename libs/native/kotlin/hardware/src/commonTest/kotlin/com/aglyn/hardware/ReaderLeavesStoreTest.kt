package com.aglyn.hardware

import kotlin.test.Test
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/** A reader readied for one store is let go when the register sells for another (AGL-4061). */
class ReaderLeavesStoreTest {
  @Test
  fun noStoreYetLetsNothingGo() {
    assertFalse(readerLeavesStore(current = null, next = "store-a"))
  }

  @Test
  fun theSameStoreKeepsItsReader() {
    assertFalse(readerLeavesStore(current = "store-a", next = "store-a"))
  }

  @Test
  fun anotherStoreLetsTheReaderGo() {
    assertTrue(readerLeavesStore(current = "store-a", next = "store-b"))
  }
}
