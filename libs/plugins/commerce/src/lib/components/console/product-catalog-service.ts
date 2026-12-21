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

import { registerPluginService } from '@aglyn/aglyn/plugin-manager/plugin-services'
import {
  ceilingedWindow,
  collectionCeiling,
  useFirestore,
  useFirestoreCollection,
} from '@aglyn/tenant-feature-instance'
import { collection } from 'firebase/firestore'
import { useMemo } from 'react'
import { BUNDLE_ID } from '../../constants/bundle-common'
import {
  PRODUCT_CATALOG_CONTRACT,
  type ProductCatalogEntry,
  type ProductCatalogService,
} from '../../contracts'

/** How many products a picker lists: the newest, as the quote editor does. */
const PRODUCT_WINDOW = 200

const names = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string' && !!entry.trim()) : []

/** A product document as a picker reads it; null for one it should not list. */
export function productCatalogEntry(id: string, doc: Record<string, unknown>): ProductCatalogEntry | null {
  if (doc['deletedAt'] || doc['status'] === 'archived') return null
  const options = (Array.isArray(doc['options']) ? doc['options'] : [])
    .map((option: Record<string, unknown>) => ({ name: String(option?.['name'] ?? '').trim(), values: names(option?.['values']) }))
    .filter((option) => option.name && option.values.length)
  const addOns = (Array.isArray(doc['modifierGroups']) ? doc['modifierGroups'] : [])
    .map((group: Record<string, unknown>) => ({
      name: String(group?.['name'] ?? '').trim(),
      options: (Array.isArray(group?.['options']) ? group['options'] : [])
        .map((option: Record<string, unknown>) => String(option?.['name'] ?? '').trim())
        .filter(Boolean),
    }))
    .filter((group) => group.name && group.options.length)
  const media = names(doc['mediaUrls'])
  return {
    id,
    name: String(doc['name'] ?? '').trim() || 'Untitled product',
    imageUrl: media[0] ?? null,
    options,
    addOns,
  }
}

function useProducts(hostId: string): { ready: boolean; products: ProductCatalogEntry[] } {
  const firestore = useFirestore()
  const { data, status } = useFirestoreCollection<Record<string, unknown>>(
    () => collectionCeiling(collection(firestore, 'hosts', hostId || '_', 'products'), PRODUCT_WINDOW),
    [firestore, hostId],
    { idField: '$id' },
  )
  const products = useMemo(
    () =>
      ceilingedWindow<Record<string, unknown>>(data ?? undefined, PRODUCT_WINDOW)
        .rows.map((doc) => productCatalogEntry(String(doc['$id'] ?? ''), doc))
        .filter((entry): entry is ProductCatalogEntry => !!entry && !!entry.id),
    [data],
  )
  return { ready: Boolean(hostId) && status !== 'loading', products: hostId ? products : [] }
}

export const PRODUCT_CATALOG_SERVICE: ProductCatalogService = { useProducts }

/** Offers the catalog to other plugins' console pages. Idempotent. */
export function registerProductCatalogService(): void {
  registerPluginService(PRODUCT_CATALOG_CONTRACT, PRODUCT_CATALOG_SERVICE, { pluginId: BUNDLE_ID })
}
