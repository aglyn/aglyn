/**
 * @license
 * Copyright 2024 Aglyn LLC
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

import { canvas, LAYOUT_SLOT_COMPONENT_ID, NODE_ROOT_ID } from '@aglyn/aglyn'
// Deep import, NOT the barrel (AGL-2486) — see `plugin-styles-ui.tsx`.
import { PluginStyles } from '@aglyn/aglyn/plugin-manager/plugin-styles-ui'
import {
  AglynNodeRenderer,
  Leaf,
  LeafSxTransformContext,
} from '@aglyn/aglyn-node-renderer'
import * as Besigner from '@aglyn/besigner'
import {
  useAglynSiteSchemeThemes,
  useAglynSiteTheme,
} from '@aglyn/aglyn-node-renderer'
import {
  MuiShadowDom,
  type MuiShadowRootProps,
  useMuiShadowDomContext,
} from '@aglyn/shared-ui-jsx'
import {
  SiteSchemeThemesContext,
  styled,
  type Theme,
  ThemeProvider,
  useHostThemeDocument,
} from '@aglyn/shared-ui-theme'
import {
  Box,
  type BoxProps,
  CssBaseline,
  GlobalStyles,
  useTheme,
} from '@mui/material'
import { observer } from 'mobx-react-lite'
// import {MuiShadowDom} from '@aglyn/shared-ui-jsx'
import {
  type ComponentProps,
  forwardRef,
  HTMLAttributes,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react'
import CanvasChromeThemeContext from '../contexts/canvas-chrome-theme-context'
import { CanvasHostTokensProvider } from '../contexts/canvas-host-tokens-context'
import CanvasPageRecordContext from '../contexts/canvas-page-record-context'
import RepeatRecordContext from '../contexts/repeat-record-context'
import CanvasRevealContext, {
  CanvasMutedClassesContext,
} from '../contexts/canvas-reveal-context'
import { useLayoutChromeContext } from '../contexts/layout-chrome-context'
import useAglynBesignerFlag from '../hooks/use-aglyn-besigner-flag'
import {
  createDevicePinnedTheme,
  devicePreviewWidth,
  resolveSxForDeviceWidth,
} from '../utils/device-preview-styles'
import { applyMutedStyles } from '../utils/muted-styles'
import { hoistStateSx } from '../utils/state-sx'
import CanvasDropIndicator from './dnd/canvas-drop-indicator'
import InlineMarkdownEditorComponent from './inline-markdown-editor.component'
import InlineTextEditorComponent from './inline-text-editor.component'
import TableEdgeControlsComponent from './table-edge-controls.component'
import LayoutPartMenu, {
  findComponentInstance,
  findLayoutPart,
  layoutPartMenu,
} from './layout-part-menu.component'
import NodeLeaf, { MediaFactsLeaf } from './node-leaf'
import NodeOverlay from './node-overlay'

const ViewportFrame = styled('div', {
  name: 'AglynViewportFrame',
})(({ theme }) => {
  // In CSS vars mode, theme.palette.* is pinned to the static light-mode values.
  // Use (theme.vars || theme) so these resolve to CSS custom-property references
  // that update automatically when setMode() applies the .dark class.
  const t = theme as any
  const tv = t.vars || theme
  return {
    flexGrow: 1,
    minHeight: '100%',
    width: '100%',
    background: tv.palette.background.paper,
    borderColor: tv.palette.divider,
    borderWidth: `0.3em`,
    borderStyle: 'solid',
    display: 'flex',
    // position: 'relative',
  }
})
ViewportFrame.displayName = 'ViewportFrame'

type SiteShadowDomProps = HTMLAttributes<HTMLDivElement> & MuiShadowRootProps
const SiteShadowDom = styled(MuiShadowDom.div, {
  name: 'AglynViewportShadowDom',
})<SiteShadowDomProps>(({ theme }) => ({
  minHeight: '100%',
  width: '100%',
  /**
   * Positioning hack
   * @see https://stackoverflow.com/a/70422489/16134372
   */
  transform: 'scale(1)',
}))
SiteShadowDom.displayName = 'SiteShadowDom'
const FramePaper = styled('div', {
  name: 'AglynFramePaper',
})<SiteShadowDomProps>(({ theme }) => {
  const tv = (theme as any).vars || theme
  return {
    // CssBaseline styles the document body, which a closed shadow root never
    // sees (and `:host { all: initial }` resets inheritance), so this surface
    // carries the body-level baseline itself.
    ...theme.typography.body1,
    color: tv.palette.text.primary,
    backgroundColor: tv.palette.background.default,
    colorScheme: theme.palette.mode,
    WebkitFontSmoothing: 'antialiased',
    MozOsxFontSmoothing: 'grayscale',
    height: '100%',
    width: '100%',
    [`> [data-aglyn="leaf\\:_@_"]`]: {
      minHeight: '100%',
      width: '100%',
    },
  }
})
FramePaper.displayName = 'FramePaper'

/**
 * What `CssBaseline` gives a published page and a closed shadow root never
 * inherits (AGL-3146).
 *
 * `:host { all: initial }` cuts inheritance at the artboard, so the canvas
 * carries the document baseline itself — `FramePaper` takes the body's
 * typography, color and background, and the structural half belongs here,
 * because `box-sizing` is inherited from the root element rather than set on
 * each one. Without it every element on the canvas is `content-box` while the
 * same element on the site is `border-box`, so a band that sets a height AND
 * padding measures the padding twice in the editor and once on the page.
 *
 * The same pair CssBaseline emits, for the same reason: declared on the host
 * and inherited by everything under it, so an author's own `box-sizing` still
 * wins wherever they set one.
 */
export const VIEWPORT_BASELINE_STYLES = {
  ':host': {
    all: 'initial',
    boxSizing: 'border-box',
  },
  '*, *::before, *::after': {
    boxSizing: 'inherit',
  },
} as const

const ViewportGlobalStyles = (
  <GlobalStyles
    styles={{
      ...VIEWPORT_BASELINE_STYLES,
      // Canvas-sense for aglyn-hidden elements (AGL-592): start closed
      // like the live site, and stay closed unless the leaf itself is
      // flagged as revealed. `node-leaf` decides that from the reveal
      // toggle and the selection and stamps the flag on the hidden
      // element — the same element this rule hides — so no wrapper a
      // component renders around its children can separate the two.
      // Expressed as a :not() guard (not hide-then-revert) so a revealed
      // panel keeps its natural display. Injected into the closed shadow
      // root via the shadow-scoped emotion cache — the live tenant is
      // untouched.
      '.aglyn-hidden:not([data-aglyn-revealed])': {
        display: 'none !important',
      },
    }}
  />
)
const ThemedElementContainer = ({ children }) => {
  const shadowDom = useMuiShadowDomContext()
  const hostThemeDoc = useHostThemeDocument()
  const [canvasScheme] = useAglynBesignerFlag('canvasScheme')
  const hostTheme = useAglynSiteTheme({
    container: shadowDom,
    theme: hostThemeDoc,
    scheme: canvasScheme,
  })
  // Artboard device preview (AGL-581): media queries evaluate against
  // the browser viewport, never the artboard, so a selected device pins
  // the canvas subtree instead — a theme whose breakpoint helpers are
  // forced for the device width (responsive sx values, Stack/Grid
  // props, component styles), plus a per-Leaf sx transform that
  // resolves width media keys (visibility bands, custom CSS) at that
  // width. Fluid Responsive leaves both untouched, and the published
  // tenant never mounts any of this.
  const [devicePreview] = useAglynBesignerFlag('devicePreview')
  const deviceWidth = devicePreviewWidth(
    devicePreview,
    hostTheme.breakpoints?.values,
  )
  // The console's own theme, read before the site's replaces it below.
  const chromeTheme = useTheme()
  const canvasTheme = useMemo(
    () =>
      deviceWidth == null
        ? hostTheme
        : createDevicePinnedTheme(hostTheme, deviceWidth),
    [hostTheme, deviceWidth],
  )
  // The other scheme, for an "Always light" / "Always dark" element
  // (AGL-3284), pinned to the same device width so a forced band re-resolves
  // its responsive values at the artboard width like everything around it.
  const pinToDevice = useCallback(
    (theme: Theme) =>
      deviceWidth == null ? theme : createDevicePinnedTheme(theme, deviceWidth),
    [deviceWidth],
  )
  const schemeThemes = useAglynSiteSchemeThemes({
    container: shadowDom,
    theme: hostThemeDoc,
    active: canvasTheme,
    finish: pinToDevice,
  })
  // Interaction-state hold (AGL-2486): while the Styles panel is editing a
  // state slice, the SELECTED element renders as if it were in that state —
  // you cannot hover an element from a side panel, so a state you cannot see
  // is a state you cannot design. Composed into the SAME canvas-only
  // transform the device-width pin uses, so there is still exactly one
  // substitution path and the tenant (which never mounts this provider) is
  // untouched. The hoist runs FIRST so a media key inside the slice reaches
  // the width transform at the top level.
  const [heldState] = useAglynBesignerFlag('heldState')
  const [heldStateNodeId] = useAglynBesignerFlag('heldStateNodeId')
  // Declarations switched off for comparison (AGL-2486). Third rider on the
  // same canvas-only transform, and it runs FIRST: a muted base declaration
  // has to be gone before a held state's slice is folded over it, and a muted
  // slice declaration has to leave the slice so the base shows through.
  const [mutedStyles] = useAglynBesignerFlag('mutedStyles')
  const sxTransform = useMemo(() => {
    const held = heldState && heldStateNodeId ? heldState : null
    const muted = mutedStyles?.length ? mutedStyles : null
    if (deviceWidth == null && !held && !muted) return undefined
    return (sx: unknown, nodeId?: string) => {
      const unmuted = muted ? applyMutedStyles(sx, nodeId, muted) : sx
      const scoped =
        held && nodeId === heldStateNodeId
          ? hoistStateSx(unmuted, held)
          : unmuted
      return deviceWidth == null
        ? scoped
        : resolveSxForDeviceWidth(scoped, deviceWidth)
    }
  }, [deviceWidth, heldState, heldStateNodeId, mutedStyles])
  // Elements the author opened up for designing (AGL-592). Subscribed once
  // here, exactly like the held state above, and handed down by context so a
  // canvas of several hundred leaves carries one subscription rather than one
  // per element.
  const [revealedNodeIds] = useAglynBesignerFlag('revealedNodeIds')
  // Classes switched off for comparison (AGL-2486), subscribed the same way.
  const [mutedClasses] = useAglynBesignerFlag('mutedClasses')
  // A record template's previewed record (AGL-3475), laid over the editable
  // document and its chrome alike, as the published page's composition lays
  // the routed record over both. A repeat inside the page provides its own.
  const pageRecord = useContext(CanvasPageRecordContext)
  const pageScope = useMemo(
    () =>
      pageRecord
        ? {
            record: pageRecord.record,
            model: pageRecord.model,
            datasetsByKey: pageRecord.datasetsByKey,
          }
        : undefined,
    [pageRecord],
  )
  return (
    <SiteSchemeThemesContext.Provider value={schemeThemes}>
      <CanvasChromeThemeContext.Provider value={chromeTheme}>
      <ThemeProvider theme={canvasTheme}>
        <CssBaseline />
        <CanvasRevealContext.Provider value={revealedNodeIds}>
          <CanvasMutedClassesContext.Provider value={mutedClasses}>
            <LeafSxTransformContext.Provider value={sxTransform}>
              {/* The site whose host variables every leaf fills in (AGL-2881),
                  decided once for the editable document and its chrome alike. */}
              <CanvasHostTokensProvider>
                {pageScope ? (
                  <RepeatRecordContext.Provider value={pageScope}>
                    {children}
                  </RepeatRecordContext.Provider>
                ) : (
                  children
                )}
              </CanvasHostTokensProvider>
            </LeafSxTransformContext.Provider>
          </CanvasMutedClassesContext.Provider>
        </CanvasRevealContext.Provider>
      </ThemeProvider>
      </CanvasChromeThemeContext.Provider>
    </SiteSchemeThemesContext.Provider>
  )
}

const EditableScreenRenderer = observer(() => (
  <AglynNodeRenderer
    node={canvas.getNode(NODE_ROOT_ID)!}
    LeafComponent={NodeLeaf}
  />
))
EditableScreenRenderer.displayName = 'EditableScreenRenderer'

/**
 * Leaf for the read-only layout chrome tree: the LayoutSlot renders the
 * editable screen canvas after any chrome the designer left inside the slot
 * (matching composition semantics); everything else renders with the
 * production Leaf, which carries none of the designer's selection/dnd
 * behavior — the chrome is locked by construction.
 */
const LayoutChromeLeaf = forwardRef<any, any>((props, ref) => {
  const { node, children, ...rest } = props
  if (node?.componentId === LAYOUT_SLOT_COMPONENT_ID) {
    return (
      <Leaf ref={ref} node={node} {...rest}>
        {children}
        <EditableScreenRenderer />
      </Leaf>
    )
  }
  // An image or film in the chrome shows its DAM asset's current facts, as the
  // published page composes it (AGL-2838, AGL-2856).
  return (
    <MediaFactsLeaf ref={ref} node={node} {...rest}>
      {children}
    </MediaFactsLeaf>
  )
})
LayoutChromeLeaf.displayName = 'LayoutChromeLeaf'

/** How far a press may travel and still be a click, not a drag. */
const INSTANCE_MENU_DRAG_SLOP_PX = 5
/** How long an instance's menu waits for a second click (a double-click). */
const INSTANCE_MENU_DELAY_MS = 280

const SiteContainer = observer(
  forwardRef<any, SiteShadowDomProps>((props, ref) => {
    const { ...rest } = props
    const { chromeCanvas } = useLayoutChromeContext()
    const chromeRoot = chromeCanvas?.getNode(NODE_ROOT_ID)
    // State, not a ref: the paper mounts inside the shadow root after this
    // component does, and the listener below has to follow it there.
    const [paper, setPaper] = useState<HTMLElement | null>(null)
    useEffect(() => {
      if (!paper) return
      // Where the last press began, so a drag that ends on the canvas is
      // not read as a click on what it dropped onto. Capture phase: a leaf
      // consumes its own presses before they bubble this far.
      let pressAt: { x: number; y: number } | null = null
      let instanceTimer: ReturnType<typeof setTimeout> | undefined
      const cancelInstanceMenu = () => clearTimeout(instanceTimer)
      const onPress = (event: PointerEvent) => {
        cancelInstanceMenu()
        pressAt = { x: event.clientX, y: event.clientY }
      }
      // Native, like every canvas listener: React never sees an event from
      // inside the closed shadow root.
      const onClick = (event: MouseEvent) => {
        const part = findLayoutPart(event.target, chromeCanvas)
        if (part) {
          // A link in the layout's nav would otherwise navigate the editor.
          event.preventDefault()
          layoutPartMenu.open(part, { left: event.clientX, top: event.clientY })
          return
        }
        // A reusable component instance: its own menu, once the click has
        // selected it. Only a plain single click — a modifier click is a
        // multi-select, a second click is the double-click that edits the
        // instance's text, and a press that travelled was a drag.
        if (
          event.detail > 1 ||
          event.shiftKey ||
          event.metaKey ||
          event.ctrlKey ||
          event.altKey ||
          Besigner.pick.isPicking() ||
          (pressAt &&
            Math.hypot(event.clientX - pressAt.x, event.clientY - pressAt.y) >
              INSTANCE_MENU_DRAG_SLOP_PX)
        ) {
          return
        }
        const instanceId = findComponentInstance(
          event.target,
          canvas,
          chromeCanvas,
        )
        if (!instanceId) return
        event.preventDefault()
        const at = { left: event.clientX, top: event.clientY }
        cancelInstanceMenu()
        // Held for a double-click's span, so the second click of one can
        // still reach the instance's text edit with no menu in its way.
        instanceTimer = setTimeout(() => {
          const node = canvas.getNode(instanceId)
          if (node && Besigner.focus.isNodeSelected(node)) {
            layoutPartMenu.openInstance(instanceId, at)
          }
        }, INSTANCE_MENU_DELAY_MS)
      }
      paper.addEventListener('pointerdown', onPress, true)
      paper.addEventListener('click', onClick)
      paper.addEventListener('dblclick', cancelInstanceMenu)
      return () => {
        cancelInstanceMenu()
        paper.removeEventListener('pointerdown', onPress, true)
        paper.removeEventListener('click', onClick)
        paper.removeEventListener('dblclick', cancelInstanceMenu)
      }
    }, [paper, chromeCanvas])
    return (
      <SiteShadowDom
        ref={ref}
        data-aglyn={'viewport:dom'}
        mode="closed"
        {...rest}
      >
        <>
          {ViewportGlobalStyles}
          {/* Plugin stylesheets (AGL-2486). THIS is the gap `8dc718ed4` named
              and left open: a plugin's raw CSS goes into `document.head`,
              which a `mode: 'closed'` shadow root with `:host { all: initial }`
              and no `adoptedStyleSheets` never sees. Measured — the identical
              rule that beats every `@layer mui` declaration on the published
              page had literally NO effect on this canvas. Rendered here as a
              plain `<style>` child, so it lands in the shadow root in the same
              unlayered slot it occupies on the published document; `shadow`
              scope is what pulls in the MIRRORED sheets a bundle injected into
              the console's own head, which is the copy that never crossed. */}
          <PluginStyles scope="shadow" />
          <ThemedElementContainer>
            <FramePaper ref={setPaper}>
              {chromeRoot ? (
                <AglynNodeRenderer
                  node={chromeRoot}
                  LeafComponent={LayoutChromeLeaf}
                />
              ) : (
                <EditableScreenRenderer />
              )}
            </FramePaper>
          </ThemedElementContainer>
        </>
      </SiteShadowDom>
    )
  }),
)

const Overlays = forwardRef<any, Partial<BoxProps>>((props, ref) => {
  const { ...rest } = props

  return (
    <Box
      ref={ref}
      data-aglyn="viewport:popover"
      sx={{
        // position: 'relative',
        // Above the canvas content, below the designer chrome (app bars and
        // breadcrumbs sit at zIndex.appBar) within the workspace context.
        zIndex: 10,
      }}
      {...rest}
    >
      {/* Document order is the only thing separating these two. Each
          overlay root is a fixed-position popper and therefore its own
          stacking context, so a z-index declared inside one cannot lift it
          past the other — the roots paint in the order they are rendered.
          The overlay carrying the action strip goes LAST so its buttons stay
          above the other overlay's outline, which draws the SELECTED
          treatment whenever the pointer is resting on the selected node,
          i.e. whenever someone is reaching for those buttons. The canvas
          chrome rendered after them keeps painting above both. */}
      <NodeOverlay data-aglyn="overlay:hovered" variant="hovered" />
      <NodeOverlay data-aglyn="overlay:selected" variant="selected" />
      <CanvasDropIndicator />
      <LayoutPartMenu />
      {/* Before the editors, so a cell editor's toolbar paints over a bar. */}
      <TableEdgeControlsComponent />
      <InlineTextEditorComponent />
      <InlineMarkdownEditorComponent />
    </Box>
  )
})

export interface ViewportFrameComponentProps extends ComponentProps<
  typeof ViewportFrame
> {}

export const ViewportFrameComponent = forwardRef<
  any,
  ViewportFrameComponentProps
>((props, ref) => {
  const { onMouseLeave, ...rest } = props

  const handlePointerLeave = useCallback(
    (e) => {
      // e.stopPropagation()
      Besigner.focus.clearHover()
      onMouseLeave && onMouseLeave(e)
    },
    [onMouseLeave],
  )

  return (
    <ViewportFrame
      ref={ref}
      data-aglyn="viewport:frame"
      onMouseLeave={handlePointerLeave}
      onPointerLeave={handlePointerLeave}
      {...rest}
    >
      <SiteContainer />
      <Overlays />
    </ViewportFrame>
  )
})

ViewportFrameComponent.displayName = 'ViewportFrameComponent'
ViewportFrameComponent.aglyn = true

export default ViewportFrameComponent
