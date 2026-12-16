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

import { definePluginServiceContract, resolvePluginService } from '@aglyn/aglyn'

/*==========================================
 * The site's products, as commerce's catalog service lists them in the
 * console (AGL-4291). A plugin never imports another plugin, so the contract
 * is declared here with commerce's id and setting.
 *=========================================*/

export interface CatalogProduct {
  id: string
  name: string
  imageUrl: string | null
  options: Array<{ name: string; values: string[] }>
  addOns: Array<{ name: string; options: string[] }>
}

interface ProductCatalogService {
  useProducts(hostId: string): { ready: boolean; products: CatalogProduct[] }
}

const PRODUCT_CATALOG_CONTRACT = definePluginServiceContract<ProductCatalogService>('commerce.productCatalog', {
  multiple: false,
})

const NONE = { ready: true, products: [] as CatalogProduct[] }

/** The site's products; none when the store is not on the site. A React hook. */
export function useCatalogProducts(hostId: string): { ready: boolean; products: CatalogProduct[] } {
  // Resolved once per mount: the same hook is called on every render.
  const service = resolvePluginService(PRODUCT_CATALOG_CONTRACT)
  return service ? service.useProducts(hostId) : NONE
}

/** A choice a piece can depend on: a variant option or an add-on group, with its values. */
export interface CatalogChoice {
  name: string
  kind: 'option' | 'addOn'
  values: string[]
}

/** The choices of the given products, merged by name, values in first-seen order. */
export function catalogChoices(products: readonly CatalogProduct[], productIds: readonly string[]): CatalogChoice[] {
  const choices = new Map<string, CatalogChoice>()
  const add = (name: string, kind: CatalogChoice['kind'], values: readonly string[]) => {
    const entry = choices.get(name) ?? { name, kind, values: [] }
    for (const value of values) if (!entry.values.includes(value)) entry.values.push(value)
    choices.set(name, entry)
  }
  for (const product of products) {
    if (!productIds.includes(product.id)) continue
    for (const option of product.options) add(option.name, 'option', option.values)
    for (const group of product.addOns) add(group.name, 'addOn', group.options)
  }
  return [...choices.values()]
}
