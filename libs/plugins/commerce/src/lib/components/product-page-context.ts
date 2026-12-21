/**
 * @license
 * Copyright 2026 Aglyn LLC
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *   http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import { createContext, useContext } from 'react'
import type { ProductPageState } from './product-page-state'

/*
 * WHAT A PRODUCT ELEMENT HANDS THE PIECES INSIDE IT.
 *
 * The Product element holds one product page's state; every piece placed
 * inside it (the name, the price, the choices, Buy now…) reads it here and
 * draws its own part. Each piece is its own element in the Besigner, so it
 * can be moved, styled or removed on its own.
 */
export interface ProductPageContextValue {
  state: ProductPageState
  /** A request form for the free mockup is placed in this Product. */
  hasRequestForm: boolean
  /** Each press of a "Get a free mockup" button: the request form opens. */
  mockupSignal: number
  openMockup: () => void
  /** The words on the pieces that others name ("…use Get a free mockup"). */
  labels: { buy?: string; mockup?: string }
  /** A piece says it is on the page, so the Product does not draw its stand-in. */
  register: (piece: ProductPagePiece, label?: string) => () => void
}

/** The pieces the Product needs to know are placed. */
export type ProductPagePiece = 'request-form' | 'checkout' | 'buy' | 'mockup'

export const ProductPageContext = createContext<ProductPageContextValue | null>(null)
ProductPageContext.displayName = 'ProductPageContext'

/** The Product around this piece; null outside one. */
export function useProductPage(): ProductPageContextValue | null {
  return useContext(ProductPageContext)
}

/**
 * The open/closed state of a build bar, for the pieces inside it: on a phone
 * the bar is one row, and its quantity and other buttons open from "Your
 * picks".
 */
export interface BuildBarContextValue {
  open: boolean
  setOpen: (open: boolean) => void
}

export const BuildBarContext = createContext<BuildBarContextValue | null>(null)
BuildBarContext.displayName = 'BuildBarContext'
