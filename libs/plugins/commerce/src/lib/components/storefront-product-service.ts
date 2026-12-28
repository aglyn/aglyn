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
import { useEffect, useMemo, useRef } from 'react'
import {
  STOREFRONT_PRODUCT_CONTRACT,
  type StorefrontLineExtensionSource,
  type StorefrontProductService,
  type StorefrontProductView,
} from '../contracts'
import { BUNDLE_ID } from '../constants/bundle-common'
import { useProductPage } from './product-page-context'

/**
 * The storefront product service (AGL-4289): what an element of another
 * plugin, placed inside a Product, reads and attaches. See the contract's
 * note in `contracts.ts`.
 */

/** The chosen add-ons by group name, option names in the group's order. */
export function chosenAddOns(
  groups: ReadonlyArray<{ id: string; name: string; options: ReadonlyArray<{ id: string; name: string }> }>,
  picks: ReadonlyArray<{ groupId: string; optionId: string }>,
): Record<string, string[]> {
  const chosen: Record<string, string[]> = {}
  for (const group of groups) {
    const names = group.options
      .filter((option) => picks.some((pick) => pick.groupId === group.id && pick.optionId === option.id))
      .map((option) => option.name)
    if (names.length) chosen[group.name] = names
  }
  return chosen
}

function useProduct(): StorefrontProductView | null {
  const page = useProductPage()
  const s = page?.state
  return useMemo(() => {
    if (!s) return null
    const variant = s.variant
    return {
      hostId: s.hostId ?? '',
      dataHostId: s.dataHostId ?? '',
      productId: s.resolved?.id ?? '',
      productName: s.view?.name ?? '',
      variantId: variant?.id ?? null,
      options: { ...((variant?.options as Record<string, string> | undefined) ?? {}) },
      addOns: chosenAddOns(s.resolved?.modifierGroups ?? [], s.addOns ?? []),
      quantity: s.quantity,
      imageUrl: (variant?.imageUrl as string | undefined) ?? s.view?.mediaUrls?.[0] ?? null,
      ready: Boolean(s.resolved) && !s.loading,
      choose: s.chooseByName,
    }
  }, [s])
}

function useLineExtensionSource(source: StorefrontLineExtensionSource | null): void {
  const page = useProductPage()
  const register = page?.state.registerExtensionSource
  // The latest `prepare`, so a source that re-renders on every keystroke is
  // registered once and still answers with what the shopper typed last.
  const latest = useRef(source)
  latest.current = source
  const pluginId = source?.pluginId ?? ''
  useEffect(() => {
    if (!register || !pluginId) return undefined
    return register({
      pluginId,
      prepare: async () => (latest.current ? latest.current.prepare() : null),
    })
  }, [register, pluginId])
  // What it attaches changed: the last add is not what is on the page now.
  const changed = page?.state.noteExtensionChange
  const revision = source?.revision
  const seen = useRef(revision)
  useEffect(() => {
    if (seen.current === revision) return
    seen.current = revision
    changed?.()
  }, [changed, revision])
}

export const STOREFRONT_PRODUCT_SERVICE: StorefrontProductService = {
  useProduct,
  useLineExtensionSource,
}

/** Offers the service, from the site registrar. Idempotent. */
export function registerStorefrontProductService(): void {
  registerPluginService(STOREFRONT_PRODUCT_CONTRACT, STOREFRONT_PRODUCT_SERVICE, { pluginId: BUNDLE_ID })
}
