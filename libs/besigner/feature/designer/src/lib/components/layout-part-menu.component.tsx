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

import type * as Aglyn from '@aglyn/aglyn'
import {
  canvas,
  LAYOUT_SLOT_COMPONENT_ID,
  NODE_ROOT_ID,
  REUSABLE_INSTANCE_COMPONENT_ID,
} from '@aglyn/aglyn'
import * as Besigner from '@aglyn/besigner'
import { BesignerPanelTabFlag } from '@aglyn/besigner'
import { Divider, ListSubheader, Menu, MenuItem } from '@mui/material'
import { makeAutoObservable } from 'mobx'
import { observer } from 'mobx-react-lite'
import { useCallback, useContext } from 'react'
import ComponentPromotionContext from '../contexts/component-promotion-context'
import { useLayoutChromeContext } from '../contexts/layout-chrome-context'
import { layoutStyleSelection } from '../contexts/layout-style-selection'
import { useAglynBesignerSetPanel } from '../hooks/use-aglyn-besigner-panel'

const LEAF_STAMP = '[data-aglyn^="leaf:"]'

/** The layout element a click on the canvas landed on. */
export interface LayoutPart {
  /** The element's id in the LAYOUT's own node map. */
  nodeId: string
  /** The element's name as the hierarchy shows it. */
  label: string
}

const leafIdOf = (element: Element) =>
  element.getAttribute('data-aglyn')?.slice('leaf:'.length) ?? ''

/**
 * The layout element under a click on the canvas, or null for anything else.
 *
 * The layout's elements and the page's own share one shadow root, and every
 * one of them carries the same `leaf:<id>` stamp, so the stamp alone cannot
 * say whose a node is. Whose it is: a node the layout's canvas holds, that is
 * not inside the layout's slot — the slot is where the page's own content
 * goes, and the page's ids are free to repeat a layout's.
 */
export function findLayoutPart(
  target: EventTarget | null,
  chromeCanvas: Pick<Aglyn.CanvasManager, 'getNode'> | undefined,
): LayoutPart | null {
  if (!chromeCanvas || !(target instanceof Element)) return null
  const leaf = target.closest(LEAF_STAMP)
  if (!leaf) return null
  const nodeId = leafIdOf(leaf)
  const node = chromeCanvas.getNode(nodeId)
  if (
    !node ||
    nodeId === NODE_ROOT_ID ||
    node.componentId === LAYOUT_SLOT_COMPONENT_ID
  ) {
    return null
  }
  for (
    let above = leaf.parentElement?.closest(LEAF_STAMP);
    above;
    above = above.parentElement?.closest(LEAF_STAMP)
  ) {
    if (
      chromeCanvas.getNode(leafIdOf(above))?.componentId ===
      LAYOUT_SLOT_COMPONENT_ID
    ) {
      return null
    }
  }
  return {
    nodeId,
    label: node.labelShort || node.componentSchema?.displayName || 'Element',
  }
}

/**
 * The page's reusable component instance under a click on the canvas, as its
 * id in the PAGE's node map, or null for anything else.
 *
 * An instance draws its component's elements under grafted ids the page's
 * canvas does not hold, and a click on one of them selects the instance, so
 * the walk goes up to the first element the page holds and answers only when
 * that is an instance. With a layout around the page, only what sits inside
 * the layout's slot is the page's: an id outside it is the layout's, even
 * when the page happens to use the same one.
 */
export function findComponentInstance(
  target: EventTarget | null,
  pageCanvas: Pick<Aglyn.CanvasManager, 'getNode'>,
  chromeCanvas?: Pick<Aglyn.CanvasManager, 'getNode'>,
): string | null {
  if (!(target instanceof Element)) return null
  let found: string | null = null
  for (
    let leaf = target.closest(LEAF_STAMP);
    leaf;
    leaf = leaf.parentElement?.closest(LEAF_STAMP) ?? null
  ) {
    const nodeId = leafIdOf(leaf)
    if (found === null) {
      const node = pageCanvas.getNode(nodeId)
      if (!node) continue
      if (node.componentId !== REUSABLE_INSTANCE_COMPONENT_ID) return null
      found = nodeId
      if (!chromeCanvas) return found
      continue
    }
    if (
      chromeCanvas?.getNode(nodeId)?.componentId === LAYOUT_SLOT_COMPONENT_ID
    ) {
      return found
    }
  }
  return null
}

/** Which menu is open — a layout part's or a component instance's — and where. */
class LayoutPartMenuStore {
  part: LayoutPart | null = null
  /** The selected component instance's id in the page's node map. */
  instanceId: string | null = null
  at: { left: number; top: number } | null = null

  constructor() {
    makeAutoObservable(this)
  }

  open(part: LayoutPart, at: { left: number; top: number }) {
    this.part = part
    this.instanceId = null
    this.at = at
  }

  openInstance(instanceId: string, at: { left: number; top: number }) {
    this.part = null
    this.instanceId = instanceId
    this.at = at
  }

  close() {
    this.part = null
    this.instanceId = null
    this.at = null
  }
}

export const layoutPartMenu = new LayoutPartMenuStore()

/**
 * What a click on the shared layout's header, footer or any other part of it
 * offers: edit the layout in a new tab, or restyle that part for this page.
 * A click on a reusable component instance on the page gets the same menu,
 * for the component: edit it in a new tab, restyle this instance on this
 * page, or detach it into ordinary elements.
 *
 * The layout's elements are locked on a page — their content is the
 * layout's — and they used to answer a click with nothing at all. The way to
 * the layout was the banner above the canvas, which a phone hides most of
 * the canvas to show. A new tab keeps the page open where it was. An
 * instance's way to its component sat at the foot of the Attributes tab,
 * under every field, where it went unfound.
 *
 * Rendered in the console's layer, not the canvas's: the canvas is themed as
 * the site, and a menu there would wear the site's palette.
 */
export const LayoutPartMenu = observer(() => {
  const { layout } = useLayoutChromeContext()
  const { onEditComponent, onDemote, names } = useContext(
    ComponentPromotionContext,
  )
  const setPanel = useAglynBesignerSetPanel()
  const { part, instanceId, at } = layoutPartMenu
  const instance = instanceId ? canvas.getNode(instanceId) : undefined
  const close = useCallback(() => layoutPartMenu.close(), [])

  const openStyles = useCallback(
    () =>
      setPanel('panelRight', (prev) => ({
        ...prev,
        toggled: true,
        tab: BesignerPanelTabFlag.ELEMENT_STYLES,
      })),
    [setPanel],
  )

  const editInNewTab = useCallback(() => {
    if (layout?.editHref) {
      window.open(layout.editHref, '_blank', 'noopener')
    }
    layoutPartMenu.close()
  }, [layout?.editHref])

  const restyle = useCallback(() => {
    if (part && layout) {
      layoutStyleSelection.select({
        layoutId: layout.id,
        layoutName: layout.name,
        nodeId: part.nodeId,
        label: part.label,
      })
      openStyles()
    }
    layoutPartMenu.close()
  }, [part, layout, openStyles])

  // The instance is already the selection — the click that opened this menu
  // selected it — so restyling it on this page is its Styles tab.
  const restyleInstance = useCallback(() => {
    openStyles()
    layoutPartMenu.close()
  }, [openStyles])

  const editComponent = useCallback(() => {
    if (instance) onEditComponent?.(instance)
    layoutPartMenu.close()
  }, [instance, onEditComponent])

  const detach = useCallback(() => {
    if (instance) onDemote?.(instance)
    layoutPartMenu.close()
  }, [instance, onDemote])

  if (instanceId) {
    const refId = (instance?.props as { refId?: string } | undefined)?.refId
    const name = refId ? names?.[refId] : undefined
    return (
      <Menu
        open={Boolean(instance && at)}
        onClose={close}
        anchorReference="anchorPosition"
        anchorPosition={at ?? undefined}
      >
        <ListSubheader sx={{ lineHeight: 2.5 }}>
          {name ? `Reusable component "${name}"` : 'Reusable component'}
        </ListSubheader>
        <MenuItem dense disabled={!onEditComponent} onClick={editComponent}>
          {'Edit component in a new tab'}
        </MenuItem>
        <MenuItem dense onClick={restyleInstance}>
          {'Restyle on this page'}
        </MenuItem>
        {onDemote && instance && Besigner.dnd.canDragNode(instance) ? (
          [
            <Divider key="divider" />,
            <MenuItem key="detach" dense onClick={detach}>
              {'Detach from component'}
            </MenuItem>,
          ]
        ) : null}
      </Menu>
    )
  }

  return (
    <Menu
      open={Boolean(part && at && layout)}
      onClose={close}
      anchorReference="anchorPosition"
      anchorPosition={at ?? undefined}
    >
      <ListSubheader sx={{ lineHeight: 2.5 }}>
        {`${part?.label ?? ''} · ${
          layout?.name ? `Layout "${layout.name}"` : 'Shared layout'
        }`}
      </ListSubheader>
      <MenuItem dense disabled={!layout?.editHref} onClick={editInNewTab}>
        {'Edit layout in a new tab'}
      </MenuItem>
      <MenuItem dense onClick={restyle}>
        {'Restyle on this page'}
      </MenuItem>
    </Menu>
  )
})
LayoutPartMenu.displayName = 'LayoutPartMenu'

export default LayoutPartMenu
