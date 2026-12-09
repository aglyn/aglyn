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

import type {
  ConditionDefinition,
  DataType,
  Validator,
} from '@data-driven-forms/react-form-renderer'
import type {
  FieldActions,
  ResolvePropsFunction,
} from '@data-driven-forms/react-form-renderer/common-types'
import type { SvgIconProps } from '@mui/material'
import type { MuiStyledOptions } from '@mui/system/createStyled'
import type { CANVAS_ROOT_ELEMENT_ID } from '../constants/canvas'
import type { ComponentCategory } from '../constants/components'
import type { FEATURE_FLAG, RICH_TEXT_COMMANDS } from '../constants/shared'
import type { AGLYN_OF, SYMBOL_TYPE } from '../constants/symbol'

export enum LinealDirectiveFlag {
  LIMIT_TO = 'limitedTo',
  DISALLOW = 'forbid',
}

export type BundleId = string
export type PluginId = string
export type ComponentId = string
export type PresetId = string
export type NodeId = string

export type ComponentsLinealOrder = [
  directiveType: LinealDirectiveFlag,
  directiveDefinition:
    | Array<ComponentId>
    | { plugins?: Array<PluginId>; components: Array<ComponentId> }
    | { plugins: Array<PluginId>; components?: Array<ComponentId> },
]

export type AglynNodeItemDenormalized<P = JSX.AnyProps> = AglynNodeSchema<P> & {
  nodes?: AglynNodeItemDenormalized[]
}

export type AglynNodesList = Array<AglynNodeItemDenormalized>

export type AglynNodeHierarchy<$ID extends NodeId = NodeId> = [
  root: CANVAS_ROOT_ELEMENT_ID,
  ...nodes: [...ancestors: NodeId[], element: $ID],
]

export interface AglynExoticComponent<PROPS = any, REF = any>
  extends JSX.ForwardRefExoticComponent<
    JSX.PropsWithoutRef<PROPS> & JSX.RefAttributes<REF>
  > {
  [AGLYN_OF]?: SYMBOL_TYPE
  aglyn?: boolean
  schema?: AglynComponentSchema<PROPS>
}

export interface AglynComponentSchema<P = any> {
  $id: ComponentId
  pluginId?: BundleId
  kind?: 'element' | 'plaintext' | 'markdown'

  displayName: string
  title?: string
  subtitle?: string
  description?: string

  /**
   * Icon props for display around besigner
   */
  icon?: SvgIconProps
  /**
   * Options to be passed to styled(Component, \{...styledOptions\})
   */
  styledOptions?: MuiStyledOptions

  /**
   * Define a limitation for nodes allowed as direct descendents
   */
  restrictChildren?: ComponentsLinealOrder
  /**
   * Define a limitation for nodes allowed to be direct ancestors
   */
  restrictParent?: ComponentsLinealOrder

  /**
   * Filter props
   */
  resolveProps?: JSX.ResolveProps<AglynNodeItemDenormalized<P>>

  /**
   * Attribute fields to modify the contextual properties
   * New version
   */
  attributes?: AglynAttributeSchema[]

  /**
   * "Convert to elements" in the Besigner's element menu: a block that draws
   * several visible parts can offer to replace itself with the same layout
   * built from separate elements, each one selectable and styleable on the
   * canvas. `build` gets the element in the nested form (`$id`,
   * `componentId`, `props`, `sx`, `nodes`) and returns the subtree to put in
   * its place; the element keeps its id and position. Undo restores it.
   */
  convertTo?: {
    /** The menu item's words, such as "Convert to elements". */
    label: string
    build: (node: AglynConvertibleNode) => AglynConvertibleNode
  }

  /**
   * Which groups of formatting the inline rich-text toolbar offers for this
   * component (AGL-2557). Read only where `flags.richTextEditable` is on.
   *
   * Omitted means every group, which is what leaves Typography exactly as it
   * was. Naming a subset narrows the toolbar AND the commit: a surface that
   * offers neither lists nor links is phrasing-only, and the sanitizer holds
   * it to that whatever an author pastes in.
   */
  richTextCommands?: RICH_TEXT_COMMANDS[]

  /**
   * Feature flags
   */
  flags?: {
    /**
     * Disable the use of emotion styled
     */
    emotion?: FEATURE_FLAG
    /**
     * Can the nodes of this component type be cloned?
     */
    cloning?: FEATURE_FLAG
    /**
     * Allow dragging nodes of this component type
     */
    dragging?: FEATURE_FLAG
    /**
     * Allow dropping nodes inside nodes of this component type
     */
    dropping?: FEATURE_FLAG
    /**
     * Allow editing element attributes of this component type
     */
    editing?: FEATURE_FLAG
    /**
     * Allow removing nodes of this component type
     */
    removing?: FEATURE_FLAG
    /**
     * Describe nodes of this component type to be self-closing
     */
    selfClosing?: FEATURE_FLAG
    /**
     * Component renders its `children` prop as text content the editor may
     * edit directly (Attributes "Text" field, inline canvas editing).
     */
    textEditable?: FEATURE_FLAG
    /**
     * Component also accepts basic rich text (AGL-54): sanitized HTML in the
     * `html` prop with `children` as the plain-text fallback.
     */
    richTextEditable?: FEATURE_FLAG
    /**
     * Component reads its children POSITIONALLY (AGL-1237), so the renderer
     * must hand it one React child per node child instead of the single
     * `<Branch>` element it normally passes.
     *
     * MUI's Accordion does `const [summary, ...rest] = Children.toArray(children)`,
     * and `toArray` does not traverse into an element — so with the default
     * wrapping the summary swallowed the whole subtree and the Collapse got
     * nothing. Every accordion on every published site expanded to reveal an
     * empty panel while its content rendered unconditionally inside the
     * summary's `<h3>`.
     *
     * Opt in only for components with this contract; the wrapper is what
     * keeps the Branch/Stem/Leaf seam swappable for everything else.
     */
    positionalChildren?: FEATURE_FLAG
    /**
     * Component takes its text as a plain string `children`: no child
     * elements and no `<aglyn-text>` wrapper around it. For an element whose
     * DOM allows text and nothing else, such as `<option>`, where React and
     * the browser's parser both drop an element child, and with it the text.
     *
     * Not `selfClosing`, which means a void element (`<img>`) and strips
     * `children` altogether: a Select Option flagged that way rendered every
     * dropdown choice on every published site with no words.
     */
    plainTextChildren?: FEATURE_FLAG
  }

  /**
   * Preset items are the available items to add to the canvas
   */
  presets?: AglynNodePresetSchema[]
}

export type NodePresetData = Omit<AglynNodeSchema, '$id' | 'nodes'> & {
  $id?: NodeId
  nodes?: NodePresetData[]
}

export type AglynNodePresetSchema = {
  $id: PresetId
  label: string
  componentId?: ComponentId
  pluginId?: BundleId
  description?: string
  icon?: SvgIconProps
  category?: string | ComponentCategory
  data: NodePresetData
}

export enum FieldComponentType {
  /**
   * Per-breakpoint span editor (AGL-2486): a small row of breakpoint
   * controls (All / xs / sm / md / lg / xl), each offering a column count
   * plus MUI's `auto` and `grow` keywords. The persisted prop is still ONE
   * string in the syntax the Grid element already parses (`"6"`, `"auto"`,
   * `"xs:12 md:6"`) — this is an input affordance, not a shape change, so
   * renderers and existing documents stay untouched. A value the row cannot
   * model (a `{{token}}`, an unknown breakpoint) falls back to free text
   * rather than being clobbered.
   */
  BREAKPOINT_SPAN = 'breakpoint-span',
  BUTTON = 'button',
  BUTTON_GROUP = 'button-group',
  CHECKBOX = 'checkbox',
  COLOR_PICKER = 'color-picker',
  /**
   * Border editor (AGL-2486): a thickness box plus a plain-English line-style
   * picker (solid / dashed / dotted / double / no line). The persisted prop is
   * still ONE CSS shorthand string (`"1px solid"`, `"none"`, `""`), so
   * renderers and existing documents stay untouched. A value the pair cannot
   * model (`thin solid`, `1px solid #f00`, a binding token) falls back to free
   * text rather than being clobbered, and flips back the moment the text is a
   * plain `<width> <style>` again.
   */
  CSS_BORDER = 'css-border',
  /**
   * CSS length editor (AGL-1219): a number box plus a unit picker sharing
   * the styles panel's unit list. The persisted prop is still ONE CSS
   * string (`"920px"`, `"100%"`, `"auto"`, `""`) — this is an input
   * affordance, not a shape change, so renderers stay untouched. Values
   * the picker can't model (`calc(…)`, a binding token) fall back to free
   * text rather than being clobbered.
   */
  CSS_DIMENSION = 'css-dimension',
  /**
   * Background fill editor (AGL-1331): a fill-type switch (default / solid
   * / linear / radial) over an angle box and a colour-stop list, each stop
   * bindable to a palette token or a literal. The persisted prop is ONE CSS
   * string under `backgroundImage` — a solid fill writes the explicit
   * keyword `none` and leaves `backgroundColor` to do the job, while the
   * default choice writes nothing at all (AGL-1338: the two differ on a
   * component instance, where absence means "keep the component's fill") —
   * so renderers stay untouched. Values
   * the editor cannot model (`conic-gradient`, `to bottom right`, a stacked
   * image list) fall back to free text rather than being clobbered.
   */
  CSS_GRADIENT = 'css-gradient',
  /**
   * Row-and-column grid editor for the Table element (AGL-2543).
   *
   * The persisted prop is still ONE string — pipe-delimited rows with the
   * markdown divider carrying per-column alignment — so the renderer and
   * existing documents stay untouched, and a comparison table already
   * authored inside a Markdown element pastes straight in. This is the
   * affordance that makes the element no-code: without it an author edits
   * pipe syntax, which is the audience the besigner exists to spare.
   */
  DATA_TABLE = 'data-table',
  DATE_PICKER = 'date-picker',
  DUAL_LIST_SELECT = 'dual-list-select',
  FIELD_ARRAY = 'field-array',
  ICON_PICKER = 'icon-picker',
  /**
   * markdown-lite document editor (AGL-1616): the WYSIWYG the console
   * already ships for blog entries and marketplace listings, rendered as the
   * attribute's field. The persisted prop is still ONE markdown-lite string,
   * so every renderer stays untouched — this is an input affordance, not a
   * shape change. Declared by an attribute whose value is a whole document
   * rather than a line of text; a plain TEXTAREA meant the Privacy Policy
   * body was edited as a 13 KB raw paste (AGL-1594).
   */
  MARKDOWN = 'markdown',
  INPUT_ADDON_BUTTON_GROUP = 'input-addon-button-group',
  INPUT_ADDON_GROUP = 'input-addon-group',
  PLAIN_TEXT = 'plain-text',
  /**
   * Named-preset picker with a raw escape hatch (AGL-2486): the theme's own
   * answers first, then plain-English presets that PREVIEW themselves, then
   * Custom…. The persisted prop is whatever the property already stored — a
   * number where a bare number is a theme multiple, a CSS string otherwise —
   * and a stored value matching no preset opens the field in its custom state
   * holding that value rather than dropping it.
   */
  PRESET_CHOICE = 'preset-choice',
  RADIO = 'radio',
  /**
   * Select listing the host's screens; the editor resolves the options from
   * the host routing map at render time and writes the chosen screen id.
   */
  SCREEN_SELECT = 'screen-select',
  /**
   * Select listing the canvas's other elements (AGL-557): the editor
   * resolves options from the live canvas at edit time and persists the
   * node id — e.g. the form's reveal-on-submit target.
   */
  NODE_SELECT = 'node-select',
  /**
   * Id-based entity pickers (AGL-343/344): the editor resolves options
   * from EntityPickerContext at edit time and persists the entity id —
   * renames never break the reference.
   */
  /**
   * Select listing the plugins installed for this site (AGL-1030): the editor
   * resolves options from the install set the console publishes and persists
   * the listing id. A picker rather than a typed document id — the same reason
   * every other reference in the designer is one, and here it also removes the
   * "is this installed?" question by construction.
   */
  PLUGIN_SELECT = 'plugin-select',
  /**
   * A placed plugin's declared settings, rendered as real fields (AGL-1049).
   * Reads the sibling plugin selection to know which manifest to offer.
   */
  PLUGIN_SETTINGS = 'plugin-settings',
  PRODUCT_SELECT = 'product-select',
  COLLECTION_SELECT = 'collection-select',
  CATEGORY_SELECT = 'category-select',
  DATASET_SELECT = 'dataset-select',
  /**
   * Select listing the model fields of the nearest ancestor node's chosen
   * dataset (AGL-556): the editor resolves options from
   * EntityPickerContext.entityFields using the ancestor's `datasetId`
   * (or legacy `datasetName` matched by label) and persists the stable
   * model fieldId — field renames never break the mapping.
   */
  DATASET_FIELD_SELECT = 'dataset-field-select',
  /**
   * Select listing the host's form entities (`docs/specs/reusable-forms.md`
   * §2c): the editor resolves options from EntityPickerContext.forms and
   * persists the form id. The same id-first reasoning as every picker in this
   * family, and here it is load-bearing rather than convenient — the string
   * it replaces was the form's whole identity, so a rename split the
   * submission history it named.
   */
  FORM_SELECT = 'form-select',
  SELECT = 'select',
  SLIDER = 'slider',
  SUB_FORM = 'sub-form',
  SWITCH = 'switch',
  TAB_ITEM = 'tab-item',
  TABS = 'tabs',
  TEXT_FIELD = 'text-field',
  TEXTAREA = 'textarea',
  /**
   * Theme-scale combo box (AGL-2486): offers the THEME's own scale for a
   * property — `theme.typography` for font size and weight,
   * `theme.zIndex` for stacking — while still accepting any raw value
   * (`18px`, `1.25rem`, `700`, `1400`), because arbitrary values are
   * legitimate. The persisted value is a theme token PATH
   * (`h4.fontSize`, `fontWeightBold`, `appBar`), which MUI's sx system
   * resolves against the active theme exactly as it resolves
   * `color: 'primary.main'` — so the element keeps following the theme
   * instead of freezing the number it had when it was styled.
   */
  THEME_SCALE = 'theme-scale',
  TIME_PICKER = 'time-picker',
  TOGGLE_BUTTON = 'toggle-button',
  WIZARD = 'wizard',
}

export enum FieldValidatorType {
  EXACT_LENGTH = 'exact-length',
  MAX_LENGTH = 'max-length',
  MAX_NUMBER_VALUE = 'max-number-value',
  MIN_ITEMS = 'min-items',
  MIN_LENGTH = 'min-length',
  MIN_NUMBER_VALUE = 'min-number-value',
  PATTERN = 'pattern',
  REQUIRED = 'required',
  URL = 'url',
}

export type FieldDataType =
  | 'boolean'
  | 'float'
  | 'integer'
  | 'number'
  | 'string'

export interface AglynAttributeSchema extends Dictionary<any> {
  name: string
  dataType?: DataType
  component: string | FieldComponentType
  validate?: Validator[]
  condition?: ConditionDefinition | ConditionDefinition[]
  initializeOnMount?: boolean
  initialValue?: unknown
  clearedValue?: unknown
  clearOnUnmount?: boolean
  actions?: FieldActions
  resolveProps?: ResolvePropsFunction
  description?: string
  /**
   * The one kind of media library file this attribute holds (AGL-3716):
   * `image`, `video`, `pdf` or `audio`. Its "Browse media" picker lists and
   * uploads only that kind. Read by the editor, never handed to the field.
   */
  mediaKind?: 'image' | 'video' | 'pdf' | 'audio'
}

export interface AglynNodeSchema<P = JSX.AnyProps> {
  $id: NodeId
  componentId: ComponentId
  pluginId?: BundleId
  parentId?: NodeId
  sx?: JSX.SxProps
  props?: P
  nodes?: NodeId[] | AglynNodeSchema[]
}

/** An element and its children in the nested form `convertTo.build` reads and returns. */
export interface AglynConvertibleNode {
  $id?: string | null
  componentId: string
  pluginId?: string
  props?: Record<string, unknown>
  sx?: Record<string, unknown>
  nodes?: AglynConvertibleNode[]
}
