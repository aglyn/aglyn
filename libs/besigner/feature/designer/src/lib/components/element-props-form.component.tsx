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

import PluginSettingsField, {
  PLUGIN_SETTINGS_FIELD_COMPONENT,
} from './plugin-settings-field.component'
import type * as Aglyn from '@aglyn/aglyn'
import { isMediaPickerKind } from '@aglyn/aglyn/app-utils/media-picker-context'
import {
  ANIMATION_DEFAULT_DELAY_MS,
  ANIMATION_DEFAULT_DURATION_MS,
  ANIMATION_DEFAULT_EASE,
  ANIMATION_DEFAULT_STAGGER_STEP_MS,
  ANIMATION_DEFAULT_TRIGGER,
  ANIMATION_MAX_DURATION_MS,
  ANIMATION_MAX_STAGGER_STEP_MS,
  ANIMATION_NONE,
  ANIMATION_PRESETS,
  canvas,
  COMPONENT_PROP_NAME_PATTERN,
  components,
  displayBindingTokens,
  ENTITY_PICKER_BROWSE_LIMIT,
  entityListState,
  EntityPickerContext,
  entityValueNeedsResolution,
  FEATURE_FLAG,
  FieldComponentType,
  getKnownPluginInstalls,
  getKnownPluginInstallsVersion,
  hasBindings,
  inheritedMediaAlt,
  intrinsicMediaSize,
  linkTargetKind,
  matchWholeItemToken,
  RECORD_ICON_FIELD_TYPE,
  RECORD_ICON_PATH_PART,
  VIDEO_COMPONENT_ID,
  videoMediaProps,
  MISSING_BINDING_LABEL,
  NODE_ANIMATION_DELAY_PROP,
  NODE_ANIMATION_DURATION_PROP,
  NODE_ANIMATION_EASE_PROP,
  NODE_ANIMATION_PROP,
  NODE_ANIMATION_REPEAT_PROP,
  NODE_ANIMATION_STAGGER_PROP,
  NODE_ANIMATION_STAGGER_STEP_PROP,
  NODE_ANIMATION_TRIGGER_PROP,
  NODE_HIDE_IF_PROP,
  isPlacedFormNode,
  formPropsOnBind,
  FORM_COMPONENT_ID,
  NODE_HIDE_UNLESS_PROP,
  NODE_SHOW_TO_PROP,
  normalizeBindingTokens,
  readInstanceIconValue,
  readReusablePropValue,
  readYesNoValue,
  reusablePropConditionValue,
  reusablePropDefaultValue,
  reusablePropKind,
  reusablePropTakesSeveral,
  evaluateReusablePropRule,
  REUSABLE_INSTANCE_COMPONENT_ID,
  REUSABLE_INSTANCE_PROP_HTML_KEY,
  REUSABLE_INSTANCE_PROP_VALUES_KEY,
  listPropFedTextNodeIds,
  ScreenLinkContext,
  screenLinkTargetOptions,
  SHOW_TO_EVERYONE,
  SHOW_TO_SIGNED_IN,
  SHOW_TO_SIGNED_OUT,
  subscribeKnownPluginInstalls,
  unresolvedScreenOption,
} from '@aglyn/aglyn'
// By path, not the `@aglyn/aglyn` barrel: a repeat's bounds and the sources
// an editor offers are editor business, and a published page must not pull
// either in behind them.
import { repeatScope } from '@aglyn/aglyn/app-utils/expand-repeatables'
import {
  entityFieldsPickerForAttribute,
  entityPickerForAttribute,
  pluginEntityPicker,
} from '@aglyn/aglyn/plugin-manager/plugin-entity-pickers'
import { REPEAT_NODE_CAPABILITY } from '@aglyn/aglyn/app-utils/node-capabilities'
import {
  type RepeatSource,
  repeatKeyOptionLabel,
  repeatSourceOf,
} from '@aglyn/aglyn/app-utils/repeat-sources'
import { useAglynSiteTheme } from '@aglyn/aglyn-node-renderer'
import {
  FormRenderer,
  type FormRendererProps,
  FormSpy,
  type FormTemplateRenderProps,
  FIELD_MAP_BREAKPOINT_SPAN,
  FIELD_MAP_CHECKBOX,
  FIELD_MAP_COLOR_PICKER,
  FIELD_MAP_CSS_BORDER,
  FIELD_MAP_CSS_DIMENSION,
  FIELD_MAP_CSS_GRADIENT,
  FIELD_MAP_DATA_TABLE,
  FIELD_MAP_DUAL_LIST_SELECT,
  FIELD_MAP_ICON_PICKER,
  FIELD_MAP_PRESET_CHOICE,
  FIELD_MAP_RADIO,
  FIELD_MAP_SLIDER,
  FIELD_MAP_THEME_SCALE,
  FIELD_MAP_TOGGLE_BUTTON,
  simpleComponentMapper,
  useFormApi,
} from '@aglyn/shared-ui-jsx-forms'
import { useHostThemeDocument } from '@aglyn/shared-ui-theme'
import {
  getMdiIconPath,
  iconPathPropName,
  mdiContentSave,
} from '@aglyn/shared-data-mdi'
import {
  HelpTip,
  MdiIcon,
} from '@aglyn/shared-ui-jsx'
import {
  Alert,
  IconButton,
  NoSsr,
  Stack,
  Switch,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import FormControl from '@mui/material/FormControl'
import MuiMenuItem from '@mui/material/MenuItem'
import { alpha, Grid, useTheme } from '@mui/material'
import { reaction } from 'mobx'
import { observer } from 'mobx-react-lite'
import {
  attributeFocusRequest,
  clearAttributeFocusRequest,
} from '../utils/attribute-focus-request'
import * as Besigner from '@aglyn/besigner'
import { forwardRef, memo, type SyntheticEvent, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import {
  BindingPickerContext,
  type BindingPickerContextValue,
} from '../contexts/binding-picker-context'
import { InsertTokenMenu } from './insert-token-menu.component'
import {
  TokenTextField,
  TOKEN_TEXT_FIELD_COMPONENT,
} from './token-text-field.component'
import {
  RICH_TEXT_FIELD_COMPONENT,
  RichTextField,
  type RichTextFieldSpec,
} from './rich-text-field.component'
import { richTextCommandGroups } from '../utils/rich-text-commands'
import {
  MarkdownAttributeField,
  MARKDOWN_ATTRIBUTE_FIELD_COMPONENT,
} from './markdown-attribute-field.component'
import {
  ScreenLinkField,
  ScreenTargetField,
  SCREEN_LINK_FIELD_COMPONENT,
  SCREEN_TARGET_FIELD_COMPONENT,
} from './screen-link-field.component'
import {
  PropertyBindingField,
  type PropertyBindingControl,
  PROPERTY_BINDING_FIELD_COMPONENT,
  withPropertyBinding,
} from './property-binding-field.component'
import { readAttributeFieldValue } from '../utils/attribute-field-value'
import { besignerDocsUrl } from '../utils/docs-help'
import { buildStyleThemeScales } from '../utils/theme-scale-options'
import { numericTextValue } from '../utils/numeric-text-value'
import useInsertTokenOptions, { itemFieldBindingOptions } from '../hooks/use-insert-token-options'
import useRepeatSources from '../hooks/use-repeat-sources'
import {
  InteractionsContext,
  nodeElementSelector,
  type InteractionTriggerEvent,
} from '../contexts/interactions-context'
import { MediaPickerContext } from '../contexts/media-picker-context'
import { ComponentPromotionContext } from '../contexts/component-promotion-context'
import { InstanceAttrOverrides } from './instance-attr-overrides.component'
import useDeleteElementCallback from '../hooks/use-delete-element-callback'

// The AGL-567 debounce now lives in `../hooks/use-debounced-commit` so the
// draft snapshotter can share it (AGL-1256) without importing this form and
// its whole data-driven-forms dependency tree. Re-exported here because this
// is where every existing caller and test imports it from.
export {
  ATTRIBUTE_COMMIT_DEBOUNCE_MS,
  useDebouncedCommit,
} from '../hooks/use-debounced-commit'
export { readAttributeFieldValue } from '../utils/attribute-field-value'
import { useDebouncedCommit } from '../hooks/use-debounced-commit'
import { useNodeWithMediaAssetFacts } from '../hooks/use-media-asset-facts-overlay'

// Subscribes to form value changes via FormSpy and schedules a debounced
// commit when dirty. The spy is needed because MUI Select uses a Portal, so
// its onChange never bubbles through the <form> element as a DOM event.
const AutoSaveOnChange = memo(function AutoSaveOnChange({
  values,
  pristine,
  valid,
  onSchedule,
}: {
  values: unknown
  pristine: boolean
  valid: boolean
  onSchedule: () => void
}) {
  const isFirstRender = useRef(true)
  useEffect(() => {
    if (isFirstRender.current) {
      isFirstRender.current = false
      return
    }
    if (!pristine && valid) {
      onSchedule()
    }
  }, [values]) // eslint-disable-line react-hooks/exhaustive-deps
  return null
})

/**
 * @TODO ⚠️ remove and reimplement following PR merge
 *   https://github.com/data-driven-forms/react-forms/pull/1218
 */
/**
 * Whether a node's text is FORMATTED — it carries a `html` prop the renderer
 * draws in preference to `children` (AGL-2486).
 *
 * An instance's text rides its props instead: formatted when any of them has
 * markup in `propHtml` beside its value.
 */
export function isFormattedText(
  node: Aglyn.NodeSchema<any> | undefined | null,
): boolean {
  if (!node) return false
  if (node.componentId === REUSABLE_INSTANCE_COMPONENT_ID) {
    return Object.keys(instanceFormattedProps(node.props)).length > 0
  }
  const html = (node.props as { html?: unknown } | undefined)?.html
  return typeof html === 'string' && html.length > 0
}

/** An instance's formatted props, as their non-empty markup by prop name. */
export function instanceFormattedProps(
  props: unknown,
): Record<string, string> {
  const stored = (props as Record<string, unknown> | undefined)?.[
    REUSABLE_INSTANCE_PROP_HTML_KEY
  ]
  const formatted: Record<string, string> = {}
  if (!stored || typeof stored !== 'object' || Array.isArray(stored)) {
    return formatted
  }
  for (const [name, markup] of Object.entries(stored)) {
    if (typeof markup === 'string' && markup) formatted[name] = markup
  }
  return formatted
}

/**
 * The same props with the formatting dropped and the words kept
 * (AGL-2486).
 *
 * `children` is deliberately untouched. It already holds the plain reading
 * of the markup — and since `richTextToPlain` keeps line breaks, that
 * reading has the author's breaks in it — so the element goes on saying the
 * same thing in the same shape, in a form this panel can edit.
 */
export function withoutFormatting(
  props: Record<string, unknown> | undefined,
): Record<string, unknown> {
  const next = { ...(props ?? {}) }
  delete next['html']
  // An instance's props keep their words in `propValues` the same way.
  delete next[REUSABLE_INSTANCE_PROP_HTML_KEY]
  return next
}

/**
 * Something drawn BETWEEN the Attributes form's fields (AGL-3288): after the
 * first `afterFieldCount` fields, as a full-width row of the same grid.
 */
export interface ElementPropsFormInsert {
  afterFieldCount: number
  content: JSX.Node
}

export const ElementPropsFormTemplate = forwardRef<
  any,
  FormTemplateRenderProps & { insert?: ElementPropsFormInsert | null }
>((props, ref) => {
  const { formFields, schema, insert, ...rest } = props
  const { handleSubmit } = useFormApi()
  const { schedule, flush } = useDebouncedCommit(handleSubmit)
  const fields = formFields as unknown as JSX.Node[]
  return (
    <form
      ref={ref}
      onSubmit={handleSubmit}
      noValidate
      {...rest}
      // Focus leaving any field (clicking another node, tabbing away, pressing
      // Save) forces the pending debounced commit out immediately, so an edit
      // is never stranded in the debounce window while switching selection
      // (AGL-567). Placed after {...rest} so this handler always wins.
      onBlur={flush}
    >
      {schema.title}
      <Grid spacing={2} container>
        {insert && Array.isArray(fields) ? (
          <>
            {fields.slice(0, insert.afterFieldCount)}
            <Grid size={12}>{insert.content}</Grid>
            {fields.slice(insert.afterFieldCount)}
          </>
        ) : (
          (formFields as unknown as JSX.Node)
        )}
      </Grid>
      <FormSpy subscription={{ values: true, pristine: true, valid: true }}>
        {({ values, pristine, valid }) => (
          <AutoSaveOnChange
            values={values}
            pristine={pristine}
            valid={valid}
            onSchedule={schedule}
          />
        )}
      </FormSpy>
      <FormSpy>
        {({ submitting, pristine, valid }) => (
          <Box sx={{ mt: 2 }}>
            <FormControl margin="normal" fullWidth>
              <Button
                color="primary"
                disabled={submitting || !valid || pristine}
                startIcon={<MdiIcon path={mdiContentSave.path} />}
                style={{ marginRight: 8 }}
                type="submit"
                variant="contained"
                fullWidth
              >
                Save Element
              </Button>
            </FormControl>
          </Box>
        )}
      </FormSpy>
    </form>
  );
})
ElementPropsFormTemplate.displayName = 'ElementPropsFormTemplate'
ElementPropsFormTemplate.aglyn = true

export interface ElementPropsFormProps
  extends Omit<FormRendererProps, 'schema' | 'componentMapper'> {
  node?: Aglyn.NodeSchema<any>
  /**
   * Supplied by the component, not the caller: `ElementPropsFormRaw` reads
   * `node.componentSchema` and ignores anything passed in, and the production
   * mount (`withLastSelectedNode(withTabPanelInner(...))`) passes neither. They
   * stayed required only because the interface extended `FormRendererProps`
   * wholesale, so any direct render was a type error for props the component
   * discards.
   */
  schema?: FormRendererProps['schema']
  componentMapper?: FormRendererProps['componentMapper']
}

// Attribute editors available to canvas component schemas: the simple set
// plus pickers components actually declare (icon picker AGL-146, checkbox
// AGL-162, color picker AGL-584 — the email blocks declare 5 color
// attributes and an unregistered type makes the form renderer throw,
// which blanked the email designer's whole attributes panel).
export const elementPropsComponentMapper = {
  ...simpleComponentMapper,
  [FieldComponentType.ICON_PICKER]: FIELD_MAP_ICON_PICKER,
  [FieldComponentType.CHECKBOX]: FIELD_MAP_CHECKBOX,
  [FieldComponentType.COLOR_PICKER]: FIELD_MAP_COLOR_PICKER,
  // Number + unit editor for CSS length attributes (AGL-1219): width,
  // height and friends were free text, so the author had to type the unit
  // and a bare `320` silently did nothing.
  [FieldComponentType.CSS_DIMENSION]: FIELD_MAP_CSS_DIMENSION,
  // Background fill editor for gradient-capable attributes (AGL-1331);
  // the Styles panel reaches it through the shared componentMapper.
  [FieldComponentType.CSS_GRADIENT]: FIELD_MAP_CSS_GRADIENT,
  [FieldComponentType.DATA_TABLE]: FIELD_MAP_DATA_TABLE,
  // Per-breakpoint span/offset row for Grid cells (AGL-2486). Registered
  // here or the attributes memo's unknown-editor filter drops Span and
  // Offset from the panel entirely rather than throwing (AGL-584).
  [FieldComponentType.BREAKPOINT_SPAN]: FIELD_MAP_BREAKPOINT_SPAN,
  // The rest of the attribute schema's value-holding field kinds (AGL-2893).
  // A coded component could always declare them and the panel silently
  // dropped them; a component or layout property of the same kind is edited
  // with the same control, so each is registered here once, for both.
  [FieldComponentType.CSS_BORDER]: FIELD_MAP_CSS_BORDER,
  [FieldComponentType.PRESET_CHOICE]: FIELD_MAP_PRESET_CHOICE,
  [FieldComponentType.THEME_SCALE]: FIELD_MAP_THEME_SCALE,
  [FieldComponentType.RADIO]: FIELD_MAP_RADIO,
  [FieldComponentType.SLIDER]: FIELD_MAP_SLIDER,
  [FieldComponentType.TOGGLE_BUTTON]: FIELD_MAP_TOGGLE_BUTTON,
  [FieldComponentType.DUAL_LIST_SELECT]: FIELD_MAP_DUAL_LIST_SELECT,
  // Pill-rendering editor for token-capable free-text attributes
  // (AGL-586); the attributes memo rewrites TEXT_FIELD/TEXTAREA to it.
  [TOKEN_TEXT_FIELD_COMPONENT]: TokenTextField,
  // Formatted text, edited with its formatting (AGL-2486); the resolver
  // rewrites a text field to it where the element takes markup.
  [RICH_TEXT_FIELD_COMPONENT]: RichTextField,
  // Screen picker + external-URL escape hatch for `Link`-typed component
  // props (AGL-1335), which were plain text boxes storing a raw path.
  [SCREEN_LINK_FIELD_COMPONENT]: ScreenLinkField,
  // The attributes' own Screen pickers (`SCREEN_SELECT`), searchable and
  // offering entries (AGL-3119); `resolveAttributeField` rewrites to it.
  [SCREEN_TARGET_FIELD_COMPONENT]: ScreenTargetField,
  // The markdown-lite WYSIWYG for document-valued attributes (AGL-1616),
  // registered under BOTH the schema-declared type and the internal key so a
  // schema can ask for it directly and the memo below can rewrite to it.
  [FieldComponentType.MARKDOWN]: MarkdownAttributeField,
  [MARKDOWN_ATTRIBUTE_FIELD_COMPONENT]: MarkdownAttributeField,
  // A placed plugin's declared settings as real fields (AGL-1049); the
  // attributes memo rewrites the plugin's JSON attribute to it.
  [PLUGIN_SETTINGS_FIELD_COMPONENT]: PluginSettingsField,
  // A field with no text box inside a component editor, wrapped so it can be
  // bound to one of the component's properties; the attributes memo wraps
  // them (see `withPropertyBinding`).
  [PROPERTY_BINDING_FIELD_COMPONENT]: PropertyBindingField,
}

/**
 * A number-typed field persists a NUMBER, not the text that was typed.
 *
 * Every control in this panel can only hand back a string, and for a prop
 * the renderer reads as a number that changes what the value DOES: MUI
 * renders `size: 24` as 24px and passes the string `'24'` through verbatim,
 * where it is not CSS and the declaration is dropped — the icon silently
 * goes back to its default size. Clearing the box to retype the same number
 * is enough to do it.
 *
 * Gated on the field's declared `type: 'number'` rather than on the value's
 * shape, which is how the styles panel decides ({@link numericTextValue}):
 * every value there is CSS, while an attribute holds arbitrary authored
 * content, and a Text element reading `2026` is text that must stay text.
 *
 * Implemented as final-form's `parse` rather than data-driven-forms'
 * `dataType`, which converts the same way but ALSO attaches a pattern
 * validator. These fields are token-capable, so a `{{var:id}}` binding —
 * legitimate in a numeric prop — would make the form invalid, and this
 * panel's autosave only commits while it is valid: every attribute on the
 * element would stop saving, with nothing on screen to say so.
 */
export function withNumericValueParse<T extends Record<string, unknown>>(
  field: T,
): T {
  if (field['type'] !== 'number') return field
  return {
    ...field,
    FieldProps: {
      ...((field['FieldProps'] as Record<string, unknown>) ?? {}),
      parse: numericTextValue,
    },
  }
}

/**
 * The field, with its `resolveProps` handed the element it edits as a fourth
 * argument (see {@link Aglyn.AttributeFieldContext}).
 *
 * data-driven-forms calls `resolveProps` with the field's value and the form's
 * values, which are the element's own props. A warning about the element as a
 * whole also needs what is inside it — a Link Container holding only an icon
 * renders an unnamed link (AGL-2886) — and nothing else tells a field which
 * element on the canvas it belongs to.
 *
 * The context is read when the field renders, not when this runs, so the
 * lookup answers from the live canvas rather than from a copy taken when the
 * element was selected. A field that declares no `resolveProps` is returned
 * untouched.
 */
export function withAttributeFieldContext<T extends Record<string, unknown>>(
  field: T,
  context: Aglyn.AttributeFieldContext | undefined,
): T {
  const resolveProps = field['resolveProps']
  if (!context || typeof resolveProps !== 'function') return field
  return {
    ...field,
    resolveProps: (
      ...args: Parameters<Aglyn.AttributeResolveProps>
    ): ReturnType<Aglyn.AttributeResolveProps> =>
      (resolveProps as Aglyn.AttributeResolveProps)(
        args[0],
        args[1],
        args[2],
        context,
      ),
  }
}

/**
 * The switch's position as the page stores it: a real boolean, read with the
 * spellings every Yes / no reader accepts, so a value stored as the text
 * `'false'` or `'off'` shows off rather than on.
 *
 * Unset is not a position a switch has, and it is the one a page needs to hand
 * the choice back to the default — so the field's clear button is the way
 * there, and it removes the value rather than storing either answer.
 */
export function parseYesNoPropValue(value: unknown): boolean | undefined {
  if (value === undefined || value === null || value === '') return undefined
  return readYesNoValue(value)
}

/**
 * The path each icon picker's companion prop should hold once these values
 * are saved: `iconId` → `iconPath`, `startIconId` → `startIconPath`
 * (AGL-1212).
 *
 * The id stays the source of truth and the path travels with the document,
 * because the catalog is ~2.9 MB, only picker surfaces load it, and a
 * published page has to draw the icon without it.
 *
 * The lookup runs on every save of the panel, and the panel saves edits to
 * every other attribute too — from the moment it opens, before the picker has
 * finished loading the catalog (AGL-2879). So a miss is not evidence the icon
 * has no path: for an id that did NOT change it keeps the path already
 * stored. For a changed id the lookup decides, and a miss clears the path,
 * because the old icon's path is never the new icon's.
 */
export function iconPathsForSave(
  attributes: readonly Aglyn.AglynAttributeSchema[] | undefined | null,
  values: Record<string, unknown>,
  stored: Record<string, unknown> | undefined | null,
): Record<string, string | undefined> {
  const paths: Record<string, string | undefined> = {}
  for (const attribute of attributes ?? []) {
    if (attribute?.component !== FieldComponentType.ICON_PICKER) continue
    const pathProp = iconPathPropName(attribute.name)
    if (pathProp === attribute.name) continue
    const pickedId = values[attribute.name]
    if (typeof pickedId !== 'string' || !pickedId) {
      paths[pathProp] = undefined
      continue
    }
    // Bound to a record's icon field (AGL-4190): each copy of the repeat
    // reads its own record's path, so the path follows the same field.
    const recordField = matchWholeItemToken(pickedId)
    if (recordField) {
      paths[pathProp] = `{{item.${recordField}.${RECORD_ICON_PATH_PART}}}`
      continue
    }
    const unchanged = pickedId === stored?.[attribute.name]
    const storedPath = stored?.[pathProp]
    paths[pathProp] =
      getMdiIconPath(pickedId) ??
      (unchanged && typeof storedPath === 'string' ? storedPath : undefined)
  }
  return paths
}

/**
 * An icon property's stored pick as the icon picker shows it: the icon's id,
 * or `''` for nothing picked.
 */
export function formatIconPropValue(value: unknown): string {
  return readInstanceIconValue(value)?.iconId ?? ''
}

/**
 * The icon picker's choice as the instance stores it: the id AND its SVG path,
 * or unset.
 *
 * The path is looked up here, at the moment of the pick, for the reason
 * `handleElementSave` stores `iconPath` beside an Icon element's `iconId`
 * (AGL-1212): a published page never loads the icon catalog, so an id alone
 * draws the empty Icon placeholder. This is the one moment the catalog is
 * certainly loaded — the picker needed it to offer the icon — and an
 * untouched field is never parsed again, so no later edit can look the id up
 * against a catalog that has not arrived.
 */
export function parseIconPropValue(
  value: unknown,
): Aglyn.ReusableComponentIcon | undefined {
  if (typeof value !== 'string' || !value) return undefined
  const iconPath = getMdiIconPath(value)
  return iconPath ? { iconId: value, iconPath } : { iconId: value }
}

/** Who a property belongs to, in the words its fields speak. */
export type PropertyOwnerNoun = 'component' | 'layout'

/** How {@link buildPropertyField} draws one property. */
export interface PropertyFieldOptions {
  /** The form path the field saves to, e.g. `propValues.headline`. */
  name: string
  /**
   * `value` for a page setting the property, where an empty field means "use
   * the default" and says so; `default` for the Properties dialog declaring
   * that default, where it means "no default".
   */
  role: 'value' | 'default'
  /** Every property the owner declares, so a condition can read the others. */
  declared?: readonly Aglyn.ReusableComponentProp[]
  /** The form path a declared property's value sits at, by name. */
  valuePath?: (propName: string) => string
  noun?: PropertyOwnerNoun
  /** Token-capable fields offer these in their `{}` menu. */
  tokenOptions?: unknown
  tokenLabelContext?: unknown
  /** The site theme's scales, for the Theme scale and Theme preset kinds. */
  themeScales?: Partial<Record<string, unknown>>
}

/** The attribute controls that draw the reset-to-unset corner button. */
const CLEARABLE_FIELD_KINDS: ReadonlySet<string> = new Set([
  FieldComponentType.CHECKBOX,
  FieldComponentType.COLOR_PICKER,
  FieldComponentType.CSS_BORDER,
  FieldComponentType.CSS_DIMENSION,
  FieldComponentType.CSS_GRADIENT,
  FieldComponentType.ICON_PICKER,
  FieldComponentType.PRESET_CHOICE,
  FieldComponentType.RADIO,
  FieldComponentType.SELECT,
  FieldComponentType.SLIDER,
  FieldComponentType.SWITCH,
  FieldComponentType.THEME_SCALE,
  FieldComponentType.TOGGLE_BUTTON,
  // Drawn as dropdowns once resolved.
  FieldComponentType.CATEGORY_SELECT,
  FieldComponentType.COLLECTION_SELECT,
  FieldComponentType.DATASET_FIELD_SELECT,
  FieldComponentType.DATASET_SELECT,
  FieldComponentType.FORM_SELECT,
  FieldComponentType.NODE_SELECT,
  FieldComponentType.PLUGIN_SELECT,
  FieldComponentType.PRODUCT_SELECT,
])

/** A property's answers as a field's options: by label, falling back to the value. */
function propertyAnswers(
  prop: Aglyn.ReusableComponentProp,
): Array<{ value: string; label: string }> {
  return (prop.options ?? [])
    .filter((option) => option?.value)
    .map((option) => ({ value: option.value, label: option.label || option.value }))
}

/**
 * The line under a page's field naming the default an empty field falls back
 * to, or `undefined` where there is none to name or the control names it
 * itself.
 */
function describePropertyDefault(
  prop: Aglyn.ReusableComponentProp,
  answers: Array<{ value: string; label: string }>,
): string | undefined {
  const fallback = reusablePropDefaultValue(prop)
  if (fallback === undefined) return undefined
  if (answers.length) {
    const chosen = (Array.isArray(fallback) ? fallback : [fallback])
      .map((value) => answers.find((answer) => answer.value === value)?.label)
      .filter(Boolean)
    return chosen.length ? `Defaults to ${chosen.join(', ')}` : undefined
  }
  const text = Array.isArray(fallback) ? fallback.join(', ') : String(fallback)
  return text ? `Defaults to "${text}"` : undefined
}

/**
 * A property's condition as the form renderer evaluates one (AGL-2893): each
 * rule reads the named property's field, and compares what that property is
 * worth on the page — its own value, else its default — the way the published
 * page compares it, so the field shows exactly where the value applies.
 *
 * The operators are data-driven-forms' own; each rule becomes a function `is`
 * only so an unset field can be read as its default first.
 */
export function propertyFieldCondition(
  condition: Aglyn.ReusableComponentProp['condition'],
  declared: readonly Aglyn.ReusableComponentProp[],
  valuePath: (propName: string) => string,
): unknown {
  if (condition == null) return undefined
  const byName = new Map(declared.map((prop) => [prop.name, prop]))
  const convert = (entry: unknown): unknown => {
    if (Array.isArray(entry)) return entry.map(convert)
    if (!entry || typeof entry !== 'object') return entry
    if ('and' in entry) {
      const and = (entry as { and: unknown }).and
      return { and: (Array.isArray(and) ? and : [and]).map(convert) }
    }
    if ('or' in entry) {
      const or = (entry as { or: unknown }).or
      return { or: (Array.isArray(or) ? or : [or]).map(convert) }
    }
    if ('not' in entry) return { not: convert((entry as { not: unknown }).not) }
    const { when, ...rule } = entry as Aglyn.ReusableComponentPropRule
    const target = byName.get(when)
    return {
      when: valuePath(when),
      is: (value: unknown) => {
        const own = readReusablePropValue(value, target)
        return evaluateReusablePropRule(
          rule,
          reusablePropConditionValue(
            target,
            own === undefined ? reusablePropDefaultValue(target) : own,
          ),
        )
      },
    }
  }
  return convert(condition)
}

/**
 * One component or layout property as an Attributes field (AGL-1247,
 * AGL-2893): the attribute schema field its kind names — a switch for a
 * Yes / no, the icon picker for an Icon, the color picker for a Color — with
 * the kind's options and settings, and the property's condition.
 *
 * The result is an attribute field like any coded component's, so it is
 * finished by {@link resolveAttributeField} and drawn by
 * `elementPropsComponentMapper`: the Properties dialog's Default, an
 * instance's Attributes and a screen's layout values all edit a property with
 * the control a coded component's attribute of that kind gets.
 */
export function buildPropertyField(
  prop: Aglyn.ReusableComponentProp,
  options: PropertyFieldOptions,
): Record<string, unknown> {
  const {
    name,
    role,
    declared = [],
    valuePath = (propName: string) => propName,
    noun = 'component',
    tokenOptions,
    tokenLabelContext,
    themeScales,
  } = options
  const kind = reusablePropKind(prop.type)
  const type = prop.type ?? 'text'
  const label = prop.label || prop.name
  const settings = prop.settings ?? {}
  const answers = propertyAnswers(prop)
  const pageSets = role === 'value'
  const defaultNote = pageSets ? describePropertyDefault(prop, answers) : undefined
  const condition = pageSets
    ? propertyFieldCondition(prop.condition, declared, valuePath)
    : undefined
  const base: Record<string, unknown> = {
    name,
    label,
    component: kind.field,
    ...(kind.fieldProps ?? {}),
    ...(prop.description
      ? { help: { title: label, excerpt: prop.description } }
      : {}),
    ...(defaultNote ? { description: defaultNote } : {}),
    ...(condition ? { condition } : {}),
    // The corner ✕ that hands a value back to unset, on the controls that
    // draw one; a free-text field empties by being emptied.
    ...(CLEARABLE_FIELD_KINDS.has(kind.field) ? { clearable: true } : {}),
  }
  const ownersDefault = `the ${noun} default`

  switch (type) {
    case 'boolean':
    case FieldComponentType.CHECKBOX: {
      if (reusablePropTakesSeveral(prop)) {
        return { ...base, clearable: undefined, options: answers }
      }
      // Yes, No, or the owner's default — three answers, and a switch shows
      // two. So an empty field shows the position of the default it renders
      // with, says that is where the position comes from, and the corner ✕
      // is the way back to it once the page has chosen.
      const fallback = pageSets ? prop.defaultValue : undefined
      const fallbackAnswer = readYesNoValue(fallback) === true ? 'Yes' : 'No'
      return {
        ...base,
        description: undefined,
        // The default's position while the page has set nothing, since that
        // is what the page renders.
        unsetChecked: readYesNoValue(fallback) === true,
        // Read with the spellings every Yes / no reader accepts, so a value
        // stored as the text `'false'` shows off rather than on.
        FieldProps: { parse: parseYesNoPropValue },
        ...(pageSets
          ? {
              resolveProps: (
                _props: unknown,
                _field: unknown,
                formOptions?: { getFieldState?: (path: string) => { value?: unknown } | undefined },
              ) => {
                const stored = formOptions?.getFieldState?.(name)?.value
                return stored === undefined || stored === null || stored === ''
                  ? { description: `Uses ${ownersDefault} (${fallbackAnswer})` }
                  : {}
              },
            }
          : {}),
      }
    }
    case 'choice': {
      const several = reusablePropTakesSeveral(prop)
      const fallback = reusablePropDefaultValue(prop)
      const fallbackLabels = (Array.isArray(fallback) ? fallback : [fallback])
        .map((value) => answers.find((answer) => answer.value === value)?.label)
        .filter(Boolean)
      return {
        ...base,
        options: answers,
        ...(several ? { isMulti: true } : {}),
        description: undefined,
        placeholder: pageSets
          ? fallbackLabels.length
            ? `Use ${ownersDefault} (${fallbackLabels.join(', ')})`
            : 'Not set'
          : 'No default',
      }
    }
    case FieldComponentType.RADIO:
    case FieldComponentType.TOGGLE_BUTTON:
    case FieldComponentType.DUAL_LIST_SELECT:
      return { ...base, options: answers }
    case 'icon':
      // An icon has no placeholder to show, so what unset means is said in
      // the help tip, and the corner ✕ is the way back to it.
      return {
        ...base,
        description: undefined,
        ...(pageSets
          ? {
              help: {
                title: label,
                excerpt: [
                  prop.description,
                  prop.defaultValue
                    ? `Leave it unset to show the ${noun}'s default icon.`
                    : 'Leave it unset to show no icon.',
                ]
                  .filter(Boolean)
                  .join(' '),
              },
            }
          : {}),
        FieldProps: {
          format: formatIconPropValue,
          parse: parseIconPropValue,
        },
      }
    case 'href':
      // The screen picker a Button's own "Link to screen" field offers, with
      // the external-address escape hatch built in (AGL-1335). The default
      // travels under its own key: `defaultValue` would be read by the form
      // renderer as an initial value and saved onto every instance.
      return {
        ...base,
        component: SCREEN_LINK_FIELD_COMPONENT,
        description: undefined,
        ...(pageSets
          ? { propDefault: prop.defaultValue, propDefaultOwner: noun }
          : { emptyLabel: 'No default' }),
      }
    case 'number':
      return {
        ...base,
        ...(pageSets && prop.defaultValue !== undefined
          ? { placeholder: String(prop.defaultValue) }
          : {}),
      }
    case FieldComponentType.SLIDER:
      return {
        ...base,
        ...(['min', 'max', 'step'] as const).reduce<Record<string, number>>(
          (range, key) => {
            const numeric = Number(settings[key])
            if (settings[key] !== undefined && Number.isFinite(numeric)) {
              range[key] = numeric
            }
            return range
          },
          {},
        ),
      }
    case FieldComponentType.THEME_SCALE:
      return {
        ...base,
        scaleOptions: themeScales?.[String(settings['scale'] ?? '')] ?? [],
      }
    case FieldComponentType.PRESET_CHOICE: {
      const presets = String(settings['presets'] ?? '')
      return {
        ...base,
        choices: themeScales?.[presets] ?? [],
        ...(presets === 'shadow' || presets === 'fontFamily'
          ? { previewKind: presets === 'shadow' ? 'shadow' : 'font' }
          : {}),
      }
    }
    case FieldComponentType.DATASET_FIELD_SELECT:
      return {
        ...base,
        ...(settings['datasetId'] ? { datasetId: String(settings['datasetId']) } : {}),
      }
    case FieldComponentType.PLUGIN_SETTINGS: {
      const pluginProperty = String(settings['pluginProperty'] ?? '')
      const plugin = declared.find((entry) => entry.name === pluginProperty)
      const pluginDefault = reusablePropDefaultValue(plugin)
      return {
        ...base,
        ...(pluginProperty
          ? {
              listingField: pageSets ? valuePath(pluginProperty) : undefined,
              listingFallback:
                typeof pluginDefault === 'string' ? pluginDefault : undefined,
            }
          : {}),
      }
    }
    case 'text':
    case 'richText':
    case 'image':
      // Token-capable, so an override can itself carry a `{{var:id}}`: the
      // graft substitutes first and the binding resolver runs after it, so
      // those still resolve.
      return {
        ...base,
        ...(pageSets && prop.defaultValue !== undefined
          ? { placeholder: String(prop.defaultValue) }
          : {}),
        tokenOptions,
        tokenLabelContext,
      }
    default:
      return base
  }
}

/**
 * One Attributes field per prop a reusable component declares (AGL-1247),
 * so the same hero can carry different copy on eleven pages instead of
 * being copied onto each — each drawn by {@link buildPropertyField} and
 * finished by {@link resolveAttributeField}, like the component's own
 * attributes.
 *
 * Fields are named for the `propValues.<name>` path the graft reads, so the
 * form round-trips them through final-form's nested-path handling with no
 * flatten/unflatten step. A name that is not an identifier is skipped
 * rather than rendered as a field that could not save.
 */
export function buildInstancePropFields(
  declared: Aglyn.ReusableComponentProp[] | undefined,
  tokenOptions?: unknown,
  tokenLabelContext?: unknown,
  context?: AttributeFieldResolveContext & {
    themeScales?: Partial<Record<string, unknown>>
  },
): Array<Record<string, unknown>> {
  return buildPropertyValueFields(declared, {
    pathOf: (name) => `${REUSABLE_INSTANCE_PROP_VALUES_KEY}.${name}`,
    noun: 'component',
    context: { ...context, insertOptions: tokenOptions, tokenLabelContext },
    themeScales: context?.themeScales,
  })
}

/**
 * One field per declared property for a page setting their values, at the
 * paths `pathOf` names — an instance's `propValues`, or a screen's values for
 * its layout.
 */
export function buildPropertyValueFields(
  declared: readonly Aglyn.ReusableComponentProp[] | undefined,
  options: {
    pathOf: (propName: string) => string
    noun: PropertyOwnerNoun
    context?: AttributeFieldResolveContext
    themeScales?: Partial<Record<string, unknown>>
  },
): Array<Record<string, unknown>> {
  if (!declared?.length) return []
  const valid = declared.filter((prop) =>
    COMPONENT_PROP_NAME_PATTERN.test(prop?.name ?? ''),
  )
  return valid.map((prop) =>
    resolveAttributeField(
      buildPropertyField(prop, {
        name: options.pathOf(prop.name),
        role: 'value',
        declared: valid,
        valuePath: options.pathOf,
        noun: options.noun,
        tokenOptions: options.context?.insertOptions,
        tokenLabelContext: options.context?.tokenLabelContext,
        themeScales: options.themeScales,
      }),
      options.context,
    ),
  )
}

/** What {@link resolveAttributeField} reads beyond the field itself. */
export interface AttributeFieldResolveContext {
  /** The routing map and screen names, for Screen pickers. */
  screens?: Aglyn.ScreenLinkContextValue['screens']
  labels?: Aglyn.ScreenLinkContextValue['labels']
  /** The values the form holds, so a picker can name what is stored. */
  values?: Record<string, unknown> | null
  entityOptions?: Aglyn.EntityPickerContextValue
  /** The canvas's other elements, for element pickers. */
  nodeOptions?: ReadonlyArray<{ value: string; label: string }>
  /** The dataset of the nearest ancestor that chose one. */
  ancestorDatasetId?: string
  /** Whether the edited element's text is formatted markup. */
  hasFormattedText?: boolean
  /**
   * The text fields that edit formatted text, by field name: the element's
   * own `children` where its component takes markup, and each instance prop
   * every element it fills takes markup in.
   */
  richTextFields?: Readonly<Record<string, RichTextFieldSpec>>
  insertOptions?: unknown
  tokenLabelContext?: unknown
  /**
   * Each content collection's own entry fields, by slug (AGL-4292
   * follow-up), for a Select that declares `collectionFieldOptions`.
   */
  collectionFields?: BindingPickerContextValue['collectionFields']
  /**
   * Bumped when the installed-plugin set changes, so a memo holding this
   * context re-resolves the Plugin picker (AGL-1030).
   */
  pluginInstallsVersion?: number
}

/**
 * An attribute field as the panel draws it: a declared kind that needs the
 * site's data resolved into a dropdown the form renderer knows, a free-text
 * field upgraded to the token editor, and every other field as declared.
 *
 * Pure, and the one place this happens — the element's own attributes, a
 * component instance's properties and a screen's layout values all pass
 * through it, so a kind cannot draw one way as an attribute and another as a
 * property.
 */
/**
 * A Select's own options followed by the entry fields of a collection
 * (AGL-4292 follow-up) — the Collection Entries block's Sort by.
 *
 * The collection is the element's own `collectionSlug`; blank (a list
 * template, which repeats the collection from the URL) offers every
 * collection's fields, each named once. A stored name the list no longer
 * has is kept as an option of its own, so the block never reads as unsorted
 * while a field is being renamed.
 */
export function collectionFieldSelectOptions(
  base: ReadonlyArray<{ value: string; label: string }>,
  collectionFields: BindingPickerContextValue['collectionFields'],
  collectionSlug: unknown,
  stored: unknown,
): Array<{ value: string; label: string }> {
  const slug = typeof collectionSlug === 'string' ? collectionSlug.trim() : ''
  const lists = slug
    ? [collectionFields?.[slug] ?? []]
    : Object.values(collectionFields ?? {})
  const options = base.map((option) => ({ ...option }))
  const seen = new Set(options.map((option) => option.value))
  for (const list of lists) {
    for (const field of list) {
      if (seen.has(field.name)) continue
      seen.add(field.name)
      options.push({ value: field.name, label: field.label || field.name })
    }
  }
  if (typeof stored === 'string' && stored && !seen.has(stored)) {
    options.push({ value: stored, label: `${stored} (not a field of this collection)` })
  }
  return options
}

export function resolveAttributeField<T extends Record<string, any>>(
  field: T,
  context: AttributeFieldResolveContext = {},
): Record<string, any> {
  const {
    screens,
    labels,
    values,
    entityOptions = {} as Aglyn.EntityPickerContextValue,
    nodeOptions = [],
    ancestorDatasetId,
    hasFormattedText,
    richTextFields,
    insertOptions,
    tokenLabelContext,
    collectionFields,
  } = context
  const stored = readAttributeFieldValue(values, field.name)
  if (
    field.component === FieldComponentType.SELECT &&
    field['collectionFieldOptions']
  ) {
    return {
      ...field,
      options: collectionFieldSelectOptions(
        (field['options'] as Array<{ value: string; label: string }>) ?? [],
        collectionFields,
        values?.['collectionSlug'],
        stored,
      ),
    }
  }
  if (field.component === FieldComponentType.SCREEN_SELECT) {
    // The host's screens by path, then its collection listings
    // (AGL-2799) and feeds — built by the function the `Link`-typed prop
    // picker uses too, so neither can offer a target the other does not.
    const options = [
      { value: '', label: 'None (use external URL)' },
      ...screenLinkTargetOptions(screens, labels, 'path').map(
        ({ value, label }) => ({ value, label }),
      ),
    ]
    // A stored target the host no longer has renders as a BLANK
    // picker, which reads as "no link set" while the element still
    // behaves as linked (AGL-1893). Naming it is the only way the
    // author finds out before publishing rather than after. An entry is
    // not stranded for being absent here — the map holds no entries, and
    // the lookup names one by reading it (AGL-3119).
    const stranded = unresolvedScreenOption(stored, screens)
    if (
      stranded &&
      linkTargetKind(stranded.value) !== 'entry' &&
      !options.some((o) => o.value === stranded.value)
    ) {
      options.push(stranded)
    }
    // Drawn by the searchable lookup (AGL-3119), which offers these and
    // finds entries as the author types.
    return {
      ...field,
      component: SCREEN_TARGET_FIELD_COMPONENT,
      options,
    }
  }
  if (field.component === FieldComponentType.PLUGIN_SETTINGS) {
    // Rendered by a bespoke editor rather than expanded into N fields
    // here: the settings live in ONE stored JSON attribute, and the
    // editor reads the sibling plugin selection to know which manifest's
    // props to offer.
    return {
      ...field,
      component: PLUGIN_SETTINGS_FIELD_COMPONENT,
    }
  }
  if (field.component === FieldComponentType.PLUGIN_SELECT) {
    // Installed plugins (AGL-1030), from the set the console publishes
    // for the drawer — host and org pins both, host winning where it
    // shadows. No extra read: the pins already carry the display name.
    const installs = getKnownPluginInstalls()
    return {
      ...field,
      component: FieldComponentType.SELECT,
      options: [
        {
          value: '',
          label: installs.length
            ? 'None'
            : 'No plugins installed for this site',
        },
        ...installs.map((install) => ({
          value: install.listingId,
          label:
            install.displayName ??
            /* An install with no name is still choosable — better a raw
               id in one option than a plugin that cannot be placed. */
            install.listingId,
        })),
      ],
    }
  }
  if (field.component === FieldComponentType.NODE_SELECT) {
    // Canvas-element picker (AGL-557).
    return {
      ...field,
      component: FieldComponentType.SELECT,
      options: [{ value: '', label: 'None' }, ...nodeOptions],
    }
  }
  if (field.component === FieldComponentType.DATASET_FIELD_SELECT) {
    // Declared order, never alphabetized — it mirrors the schema dialog. A
    // field naming its own dataset (a Dataset field property) reads that
    // one; every other reads the nearest ancestor's.
    const boundId =
      typeof field['datasetId'] === 'string' && field['datasetId']
        ? field['datasetId']
        : ancestorDatasetId
    const fieldsKind = entityFieldsPickerForAttribute(field.component)?.kind
    const modelFields =
      boundId && fieldsKind
        ? entityOptions.entityFields?.[fieldsKind]?.[boundId] ?? []
        : []
    return {
      ...field,
      component: FieldComponentType.SELECT,
      options: [
        {
          value: '',
          label: modelFields.length
            ? 'None (match by field name)'
            : 'No dataset selected on the form',
        },
        ...modelFields.map((modelField) => ({
          value: modelField.id,
          label: modelField.label,
        })),
      ],
    }
  }
  // Id-based entity pickers (AGL-343/344), including the Form element's
  // `formId`. Recognised by the attribute's declared type, so a surface
  // whose picker context is missing renders a picker that SAYS so instead
  // of one that is not there. The stored value travels with the field: a
  // selection outside the browse window is offered from its own keyed read,
  // so a bound element never renders as unbound.
  const entityKind = entityPickerKindOf(field.component)
  if (entityKind) {
    return buildEntityPickerField(
      field as unknown as Aglyn.AglynAttributeSchema,
      entityKind,
      entityOptions,
      stored,
    )
  }
  if (
    field.component === FieldComponentType.DATE_PICKER ||
    field.component === FieldComponentType.TIME_PICKER
  ) {
    // The browser's own date and time inputs, storing `YYYY-MM-DD` and
    // `HH:mm` — the text every renderer reads (a Video's publication date is
    // one). The date-picker editors hand back a date object instead, and need
    // a date adapter the besigner does not load, so a field declared as one
    // is drawn as the input that stores what it means.
    return {
      ...field,
      component: FieldComponentType.TEXT_FIELD,
      type: field.component === FieldComponentType.DATE_PICKER ? 'date' : 'time',
    }
  }
  // Formatted text, where the element takes it, is edited WITH its
  // formatting (AGL-2486) — the same tools as the canvas editor, and both
  // halves written together.
  const rich = richTextFields?.[field.name]
  if (
    rich &&
    !(field as any).isReadOnly &&
    (field.component === FieldComponentType.TEXT_FIELD ||
      field.component === FieldComponentType.TEXTAREA ||
      field.component === TOKEN_TEXT_FIELD_COMPONENT)
  ) {
    return {
      ...field,
      component: RICH_TEXT_FIELD_COMPONENT,
      markupName: rich.markupName,
      richCommands: rich.commands,
      tokenOptions: insertOptions,
      tokenLabelContext,
    }
  }
  // Markup on an element that cannot take it any more — its component
  // stopped declaring rich text. Shown, with the reason, rather than
  // silently editable into a prop the renderer ignores.
  const formattedProp =
    field.name.startsWith(`${REUSABLE_INSTANCE_PROP_VALUES_KEY}.`) &&
    Boolean(
      instanceFormattedProps(values)[
        field.name.slice(REUSABLE_INSTANCE_PROP_VALUES_KEY.length + 1)
      ],
    )
  if ((field.name === 'children' && hasFormattedText) || formattedProp) {
    return {
      ...field,
      component: TOKEN_TEXT_FIELD_COMPONENT,
      multiline: true,
      isReadOnly: true,
      description:
        'This text is formatted — double-click the element on the ' +
        'canvas to edit it. Remove formatting to edit it here.',
      tokenOptions: insertOptions,
      tokenLabelContext,
    }
  }
  if (
    (field.component === FieldComponentType.TEXT_FIELD ||
      field.component === FieldComponentType.TEXTAREA) &&
    !(field as any).isReadOnly
  ) {
    // Token-capable free-text fields (children, href, src, …)
    // render through the pill editor (AGL-586): stored `{{...}}`
    // tokens display as named colored pills, the {x} adornment
    // inserts at the caret (AGL-583), and raw {{...}} typing keeps
    // working (it materializes into a pill on blur).
    return {
      ...field,
      component: TOKEN_TEXT_FIELD_COMPONENT,
      multiline: field.component === FieldComponentType.TEXTAREA,
      tokenOptions: field['tokenOptions'] ?? insertOptions,
      tokenLabelContext: field['tokenLabelContext'] ?? tokenLabelContext,
    }
  }
  return field
}

/**
 * What a "Browse media" pick should ALSO write for `alt` (AGL-1896).
 *
 * The DAM has stored per-asset alt text since AGL-173 and nothing ever read
 * it back, so an author placing the same logo on eight pages typed its alt
 * eight times — and a field that must be retyped per placement is a field
 * that ships blank, on the customer's published site.
 *
 * Exported and pure so the decision is testable on real inputs; the handler
 * that calls it is inside a component wired to the live canvas.
 *
 * Two narrowings, both deliberate:
 *
 * * **`src` only.** The Browse button is offered on every media-ish
 *   attribute — `poster`, `background`, `thumbnail`, `logo`. A poster
 *   frame's description is not the element's alt text, and no attribute
 *   pairing anywhere says which of those an `alt` belongs to. Guessing would
 *   put the wrong sentence on the element and look like a bug.
 * * **Only where the SCHEMA declares an `alt`.** Read off the element's own
 *   attributes rather than assumed, so a component without one is never
 *   handed a prop its renderer would drop on the floor.
 *
 * Returns `{}` — not `{ alt: undefined }` — whenever nothing should change,
 * because the caller spreads the result into a props object that
 * `updateNodeProps` REPLACES wholesale. An `alt` key present with an
 * undefined value is indistinguishable from an authored empty alt to
 * everything downstream, and would silently clear one.
 */
export function inheritedAltPatch(options: {
  /** The attribute the Browse button was pressed for. */
  propName: string
  /** Whether this element's schema declares an `alt` attribute at all. */
  declaresAlt: boolean
  /** The node's CURRENT props, snapshotted from the canvas. */
  props?: Record<string, unknown> | null
  /** The chosen DAM asset's own stored alt. */
  assetAlt?: unknown
}): { alt?: string } {
  const { propName, declaresAlt, props, assetAlt } = options ?? ({} as never)
  if (!declaresAlt || propName !== 'src') return {}
  const alt = inheritedMediaAlt({
    placementAlt: props?.['alt'],
    // The author's explicit "screen readers should skip this" (AGL-1305).
    // `image.tsx` forces `alt=""` over any alt text when it is on, so
    // inheriting into such a node writes text the renderer discards.
    decorative: props?.['decorative'],
    assetAlt,
  })
  return alt ? { alt } : {}
}

/**
 * The one kind of file a "Browse media" pick can place in an attribute, or
 * `undefined` where the picker stays unnarrowed (AGL-2953).
 *
 * The Video element's `src` plays a film and its `poster` is the still shown
 * before anyone presses play, so each opens a picker that lists only what it
 * can use and uploads nothing else. Every other media attribute is left as it
 * was, because nothing on it says what the element's renderer accepts.
 *
 * Exported and pure for the reason {@link inheritedAltPatch} is; keyed on the
 * persisted component id, which is never renamed.
 */
export function browseMediaKind(options: {
  /** The element being written to. */
  componentId?: unknown
  /** The attribute the Browse button was pressed for. */
  propName: string
  /**
   * The kind the attribute's own schema declares (`mediaKind`, AGL-3716), so
   * a plugin's element narrows its picker without core naming its id: the
   * Music player's `src` lists only audio.
   */
  attributeKind?: unknown
}): Aglyn.MediaPickerKind | undefined {
  const { componentId, propName, attributeKind } = options ?? ({} as never)
  if (isMediaPickerKind(attributeKind)) return attributeKind
  if (componentId !== VIDEO_COMPONENT_ID) return undefined
  if (propName === 'src') return 'video'
  if (propName === 'poster') return 'image'
  return undefined
}

/**
 * Whether an element is offered the two visibility fields: inside a component
 * editor, inside a repeat, where each copy reads a directive bound to an
 * `{{item.*}}` token against its own record (AGL-4212), and wherever it
 * already carries a directive, like the logo and name of a new site's header
 * (AGL-4119), so what decides whether it shows can be read and changed where
 * the element is edited.
 */
export function offersVisibilityFields(
  nodeProps: Record<string, unknown> | null | undefined,
  inComponentEditor: boolean,
  inRepeat = false,
): boolean {
  return (
    inComponentEditor ||
    inRepeat ||
    Boolean(nodeProps?.[NODE_HIDE_IF_PROP] || nodeProps?.[NODE_HIDE_UNLESS_PROP])
  )
}

/**
 * The two visibility fields every node inside a component definition gets
 * (AGL-1314), so "this part is optional" is something an author declares by
 * clicking rather than something the component hard-codes.
 *
 * Token-capable, because the value that decides is almost always the
 * definition's own `{{prop.*}}`: `hideIf` takes a `boolean` prop ("Hide the
 * mockup"), `hideUnless` takes the prop that would have supplied the
 * content ("no link, no button" — AGL-1348).
 *
 * Offered where `{{prop.*}}` exists — inside a component editor, signalled by
 * `BindingPickerContext.componentProps` exactly as the insert picker uses it —
 * where `{{item.*}}` does, inside a repeat (AGL-4212), and on an element that
 * already carries one ({@link offersVisibilityFields}).
 * Anywhere else a directive is inert (the graft is the only thing that
 * evaluates a literal one), and a field that silently does nothing is worse
 * than no field.
 */
export function buildVisibilityFields(
  tokenOptions?: unknown,
  tokenLabelContext?: unknown,
): Array<Record<string, unknown>> {
  const field = (name: string, label: string, description: string) => ({
    name,
    label,
    description,
    // Same tooltip treatment the schema attributes get (AGL-600); this
    // list never reaches the `withAttributeHelp` map above.
    help: { title: label, excerpt: description },
    component: TOKEN_TEXT_FIELD_COMPONENT,
    tokenOptions,
    tokenLabelContext,
  })
  return [
    field(
      NODE_HIDE_IF_PROP,
      'Hide when',
      'Remove this element (and everything inside it) from pages where ' +
        'this value is on. Usually a property of this component, e.g. ' +
        '{{prop.hideMedia}}.',
    ),
    field(
      NODE_HIDE_UNLESS_PROP,
      'Hide unless',
      'The reverse: remove this element from pages that leave this value ' +
        'empty. Point it at the property that fills the element — a button ' +
        'bound to {{prop.ctaLink}} then disappears instead of shipping a ' +
        'link with nowhere to go.',
    ),
  ]
}

/**
 * "Show to" (AGL-4231), offered on every element: everyone, signed-in visitors
 * or signed-out visitors — "Sign in" in a header for visitors and "Account"
 * for members, a welcome only members see. Decided in the visitor's browser on
 * the published site; the canvas shows every element so each can be edited.
 *
 * "Everyone" is a real value rather than `''`, for the reason the animation
 * "None" is (AGL-1451): an empty value cannot persist, so the choice could
 * never be taken back.
 */
export function buildAudienceFields(): Array<Record<string, unknown>> {
  const description =
    'Which visitors see this element on the live site. Signed in means ' +
    "signed in to this site's account. It decides what shows, not what is " +
    'private: put members-only content on a members-only page. In the ' +
    'Besigner every element shows, so you can edit it.'
  return [
    {
      name: NODE_SHOW_TO_PROP,
      label: 'Show to',
      description,
      help: { title: 'Show to', excerpt: description },
      component: FieldComponentType.SELECT,
      options: [
        { value: SHOW_TO_EVERYONE, label: 'Everyone' },
        { value: SHOW_TO_SIGNED_IN, label: 'Signed-in visitors' },
        { value: SHOW_TO_SIGNED_OUT, label: 'Signed-out visitors' },
      ],
    },
  ]
}

/**
 * The animation fields every element gets (AGL-2486).
 *
 * Presets rather than a keyframes box, because the audience includes people
 * who have never written CSS: an author picks "Slide up", "on scroll into
 * view", and adjusts a few obvious knobs. The knobs named — duration,
 * delay, easing — plus stagger, and this is that list and nothing more. There
 * is deliberately no keyframe editor and no general trigger picker; the
 * things that are NOT offered (the distance a slide travels, the difference
 * between a transition and a keyframe run, arbitrary curves) are decided for
 * the author, and an author who needs them has the sx tab.
 *
 * Easing is a named list, never a `cubic-bezier()` text box. That keeps the
 * curve out of author free-text — the id becomes a class and the curve is
 * looked up in the tenant's own stylesheet — so there is nothing here for the
 * sx sanitizer to have to catch.
 *
 * "Stagger children" is the one control that changes WHAT animates rather
 * than how: the element stops animating and its children animate in
 * sequence instead. It reads as a switch rather than a separate "Stagger"
 * preset because stagger is orthogonal to fade/slide/zoom — a "Stagger"
 * preset would have had to answer "stagger which animation?".
 *
 * Offered on every element, unlike the visibility directives above, because an
 * animation is meaningful on any node on any screen — there is no context in
 * which the field would be inert.
 *
 * The "None" option carries a real value, never `''` (AGL-1451/AGL-1191): an
 * empty value cannot persist, so an author who picked a preset could never
 * turn it back off.
 *
 * The dependent fields are gated on the PRESET rather than on "not none", so
 * an element that has never been animated shows one dropdown and nothing else.
 * `is` takes the explicit list; a `notMatch` against `'none'` would be true for
 * the undefined case too and would show all five fields on every element.
 */
export function buildAnimationFields(): Array<Record<string, unknown>> {
  const animated = {
    when: NODE_ANIMATION_PROP,
    is: ANIMATION_PRESETS.filter(
      (preset) => preset !== ANIMATION_NONE,
    ),
  }
  // Stagger is an entrance idea. Named rather than inlined twice so the
  // switch and its step field can never drift apart and leave a step control
  // visible for a trigger that ignores it.
  const staggerable = {
    when: NODE_ANIMATION_TRIGGER_PROP,
    is: ['scroll', 'load'],
  }
  const help = (label: string, description: string) => ({
    label,
    description,
    // Same tooltip treatment the schema attributes get (AGL-600); this list
    // never reaches the `withAttributeHelp` map above.
    help: { title: label, excerpt: description },
  })
  return [
    {
      name: NODE_ANIMATION_PROP,
      ...help(
        'Animation',
        'Adds movement to this element. Motion is skipped automatically for ' +
          'visitors who have asked their device to reduce it.',
      ),
      component: FieldComponentType.SELECT,
      options: [
        { value: ANIMATION_NONE, label: 'None' },
        { value: 'fade', label: 'Fade in' },
        { value: 'slide-up', label: 'Slide up' },
        { value: 'slide-down', label: 'Slide down' },
        { value: 'slide-left', label: 'Slide left' },
        { value: 'slide-right', label: 'Slide right' },
        { value: 'zoom-in', label: 'Zoom in' },
        { value: 'zoom-out', label: 'Zoom out' },
      ],
    },
    {
      name: NODE_ANIMATION_TRIGGER_PROP,
      ...help(
        'Plays',
        'When the animation runs. "On scroll into view" is the usual choice ' +
          'for anything below the top of the page.',
      ),
      component: FieldComponentType.SELECT,
      condition: animated,
      initialValue: ANIMATION_DEFAULT_TRIGGER,
      options: [
        { value: 'scroll', label: 'On scroll into view' },
        { value: 'load', label: 'On page load' },
        { value: 'hover', label: 'On hover' },
      ],
    },
    {
      name: NODE_ANIMATION_DURATION_PROP,
      ...help(
        'Duration (ms)',
        `How long the animation takes, in milliseconds. ${ANIMATION_DEFAULT_DURATION_MS} is a ` +
          `natural default; anything over ${ANIMATION_MAX_DURATION_MS} is capped.`,
      ),
      component: FieldComponentType.TEXT_FIELD,
      type: 'number',
      condition: animated,
      initialValue: ANIMATION_DEFAULT_DURATION_MS,
    },
    {
      name: NODE_ANIMATION_DELAY_PROP,
      ...help(
        'Delay (ms)',
        'How long to wait before starting. Stagger a row of cards by giving ' +
          'each one a slightly larger delay.',
      ),
      component: FieldComponentType.TEXT_FIELD,
      type: 'number',
      condition: animated,
      initialValue: ANIMATION_DEFAULT_DELAY_MS,
    },
    {
      name: NODE_ANIMATION_EASE_PROP,
      ...help(
        'Easing',
        'The shape of the motion — whether it eases off as it arrives, moves ' +
          'at one steady speed, or travels a little past its mark and comes ' +
          'back to it.',
      ),
      component: FieldComponentType.SELECT,
      condition: animated,
      initialValue: ANIMATION_DEFAULT_EASE,
      options: [
        { value: 'smooth', label: 'Smooth' },
        { value: 'steady', label: 'Steady' },
        { value: 'gentle-start', label: 'Gentle start' },
        { value: 'gentle-end', label: 'Gentle end' },
        { value: 'gentle-both', label: 'Gentle start and end' },
        // The LABEL changed, the value did not (AGL-2486). `overshoot` is the
        // stored id: it is written into `aglynAnimationEase` on every node
        // that uses it, published as the `aglyn-anim-ease--overshoot` class,
        // and keyed in `EASE_CURVES`. Renaming the value would silently drop
        // the easing from every document already using it, which is why only
        // the human-facing string here moves.
        { value: 'overshoot', label: 'Settles into place' },
      ],
    },
    {
      name: NODE_ANIMATION_STAGGER_PROP,
      ...help(
        'Stagger children',
        'Animate the things inside this element one after another, instead ' +
          'of animating the element as a whole. Turn this on for a row of ' +
          'cards or a list.',
      ),
      component: FieldComponentType.SWITCH,
      // Not offered for hover: a hover effect has to reverse the moment the
      // pointer leaves, and a staggered one would strand half a row.
      condition: [animated, staggerable],
    },
    {
      name: NODE_ANIMATION_STAGGER_STEP_PROP,
      ...help(
        'Stagger step (ms)',
        `How much later each one starts than the one before it. ` +
          `${ANIMATION_DEFAULT_STAGGER_STEP_MS} is a natural default; ` +
          `anything over ${ANIMATION_MAX_STAGGER_STEP_MS} is capped, ` +
          `because this gap multiplies down the row.`,
      ),
      component: FieldComponentType.TEXT_FIELD,
      type: 'number',
      // `is` accepts the string form too: a switch that has been round-tripped
      // through a text-shaped store comes back as `'true'`, and a step field
      // that silently stopped appearing would be blamed on the switch.
      condition: [animated, staggerable, { when: NODE_ANIMATION_STAGGER_PROP, is: [true, 'true'] }],
      initialValue: ANIMATION_DEFAULT_STAGGER_STEP_MS,
    },
    {
      name: NODE_ANIMATION_REPEAT_PROP,
      ...help(
        'Replay each time',
        'Play the animation again every time the element scrolls back into ' +
          'view, instead of only the first time.',
      ),
      component: FieldComponentType.SWITCH,
      // Both conditions must hold: DDF ANDs an array of conditions. Replay is
      // meaningless for the other two triggers — a page loads once, and hover
      // is a transition that already reverses.
      condition: [
        animated,
        { when: NODE_ANIMATION_TRIGGER_PROP, is: 'scroll' },
      ],
    },
  ]
}

/**
 * The Repeat fields every element gets (AGL-3111).
 *
 * Repeating used to be one component's feature: only the MUI Stack declared
 * `repeatDataset`, so a card, an image or a placed component could not be
 * data-driven at all. It is a node capability now, offered here the way
 * visibility and animation are — and on a component instance too, which is the
 * shape most authors reach for first.
 *
 * WHAT an element repeats over is not decided here. Each registered
 * {@link RepeatSource} contributes its own key field under its own prop name,
 * and the plugin that owns the rows registers it; this list names no kind of
 * data. With nothing registered there is no Repeat section at all, which is
 * correct rather than degraded: an editor with no source has nothing to repeat
 * over.
 *
 * The bounds are shared by every source, because they are properties of the
 * REPEAT and not of the rows: the composition applies the same filter, sort
 * and limit whatever answered with the records. They are declared once, in
 * core, as {@link REPEAT_NODE_CAPABILITY} — this panel draws them, and
 * anything that has to describe what an author can build reads the same list.
 * While the list lived here it was invisible to every other reader, and a
 * reader that walked component schemas to find repeat found nothing at all.
 *
 * `hasChildren` decides whether the scope field is offered at all. An element
 * with nothing inside it has only one possible reading — it repeats itself —
 * and a control whose two options do the same thing is worse than no control.
 */
export function buildRepeatFields(options: {
  sources: readonly RepeatSource[]
  /** Whether the edited node holds a child list, which the scope field needs. */
  hasChildren: boolean
  /** Finishes a key field that names an entity picker, as an attribute is. */
  resolveKeyField: (
    field: Record<string, unknown>,
  ) => Record<string, unknown>
}): Array<Record<string, unknown>> {
  const { sources, hasChildren, resolveKeyField } = options
  if (!sources.length) return []
  const help = (label: string, description: string, anchor?: string) => ({
    label,
    description,
    // Same tooltip treatment the schema attributes get (AGL-600); these
    // fields never reach the `withAttributeHelp` map above. The docs link is
    // the one thing a tooltip cannot carry: which scope to pick and what the
    // hundred-record ceiling means are a page, not a sentence.
    help: {
      title: label,
      excerpt: description,
      href: besignerDocsUrl('repeat', anchor as never),
    },
  })
  /**
   * True while the element repeats over ANYTHING. One rule per source, ORed,
   * so a second source added later widens it without touching the fields the
   * bounds are on.
   */
  const repeating =
    sources.length === 1
      ? { when: sources[0].keyProp, isNotEmpty: true }
      : {
          or: sources.map((source) => ({
            when: source.keyProp,
            isNotEmpty: true,
          })),
        }
  return [
    ...sources.map((source) =>
      resolveKeyField({
        ...source.keyAttribute,
        name: source.keyProp,
        help: {
          title: source.keyAttribute.label ?? source.label,
          excerpt: source.keyAttribute.description ?? '',
          href: besignerDocsUrl('repeat'),
        },
        // A source with nothing to pick on this site (AGL-4212) is drawn
        // only where it is already set, so the repeat can be cleared.
        ...(source.offered === false
          ? { condition: { when: source.keyProp, isNotEmpty: true } }
          : {}),
      } as Record<string, unknown>),
    ),
    ...REPEAT_NODE_CAPABILITY.attributes
      .filter((attribute) => hasChildren || !attribute.requiresChildren)
      .map((attribute) => {
        const {
          label,
          description,
          docsAnchor,
          requiresChildren: _requiresChildren,
          ...field
        } = attribute
        return {
          ...field,
          ...help(String(label ?? ''), description ?? '', docsAnchor),
          condition: repeating,
        }
      }),
  ]
}

/**
 * The kind of entity an attribute type's picker DISPLAYS, or `undefined` for
 * an attribute that is no picker.
 *
 * Read from the kinds the plugins declare (`plugin-entity-pickers`), the one
 * table the provider reads too, because the demand signal and the option list
 * have to agree about which list a picker means. When they disagreed the
 * failure was silent and total: the panel would open a listener on one
 * collection and read its options out of another, and the dropdown stayed
 * empty on a site full of data.
 *
 * A field attribute — `DATASET_FIELD_SELECT` — is deliberately not a picker
 * of its kind. Its options are the fields of the entity an ANCESTOR chose, so
 * it needs that kind's list to resolve against but is not itself a picker OF
 * it — it asks for the list below and renders its own options.
 */
export function entityPickerKindOf(
  component: string | undefined,
): Aglyn.EntityPickerKind | undefined {
  return entityPickerForAttribute(component)?.kind
}

/**
 * Where an author makes more of a kind, named in the empty picker — the words
 * its plugin declares, or the kind itself for one no plugin here declares.
 */
function entityPickerWords(kind: Aglyn.EntityPickerKind): {
  singular: string
  plural: string
  page: string
} {
  const declared = pluginEntityPicker(kind)
  return declared ?? { singular: kind, plural: kind, page: 'its page' }
}

/**
 * The label on an entity picker's empty first option.
 *
 * An empty dropdown and a broken dropdown look identical, and an author who
 * cannot tell them apart goes looking for a form they already made. So the
 * four reasons a picker has nothing say four different things, and only the
 * settled one claims anything about the site.
 */
export function entityPickerPlaceholder(
  kind: Aglyn.EntityPickerKind,
  state: Aglyn.EntityListState,
  count: number,
): string {
  if (count > 0) return 'None'
  const { plural, page } = entityPickerWords(kind)
  switch (state) {
    case 'error':
      return `Could not load ${plural} — reopen this panel to try again`
    case 'loading':
      return `Loading ${plural}…`
    case 'unavailable':
      return `This editor cannot list ${plural}`
    default:
      return `No ${plural} yet — add one on ${page}`
  }
}

/**
 * What a picker owes the reader about the list it is showing.
 *
 * A browse window is a PAGE of the site's catalog, and a page that does not
 * say so is the silent-truncation defect: "not in the picker" and "does not
 * exist" are the same absence to look at, and only one of them is a fact
 * about their site. The inbox's form filter carries the same sentence for the
 * same reason.
 *
 * Two sentences, because the second half is only true for a kind whose
 * documents carry the name-search keys. A picker that promised to search the
 * whole catalog and then searched 25 rows would be a worse lie than saying
 * nothing.
 */
export function entityPickerBrowseNotice(
  kind: Aglyn.EntityPickerKind,
  context: Aglyn.EntityPickerContextValue | undefined,
): string | undefined {
  if (!context?.truncated?.[kind]) return undefined
  const { plural } = entityPickerWords(kind)
  const first = `Showing the first ${ENTITY_PICKER_BROWSE_LIMIT} ${plural} — this site has more. `
  return context.searchable?.[kind]
    ? `${first}Type to search all of them.`
    : `${first}Typing narrows these ${ENTITY_PICKER_BROWSE_LIMIT} only.`
}

/**
 * What the dropdown says when the reader's typing matches nothing it holds.
 *
 * On a truncated list that cannot be searched on the server, "no match" is a
 * statement about the WINDOW and must not be read as one about the site —
 * this is where an author concludes a form they already made does not exist
 * and makes a second one.
 */
export function entityPickerNoMatchText(
  kind: Aglyn.EntityPickerKind,
  context: Aglyn.EntityPickerContextValue | undefined,
): string {
  const { plural } = entityPickerWords(kind)
  if (context?.truncated?.[kind] && !context?.searchable?.[kind]) {
    return `No match in the first ${ENTITY_PICKER_BROWSE_LIMIT} ${plural} — this site has more.`
  }
  return `No ${plural} match.`
}

/**
 * The extra option a picker needs when its stored value is not in the window.
 *
 * The counterpart to {@link Aglyn.unresolvedScreenOption}, and it exists for
 * the same reason: a picker whose value matches no option renders BLANK, which
 * reads as "nothing chosen" on an element that is bound. An author repairs
 * that by choosing again — which is how a correct reference gets replaced with
 * a different one.
 *
 * Returns the stored value UNCHANGED as the option's value. Naming a
 * selection must never rewrite it.
 *
 * A value nothing has answered for yet shows as the raw id, NOT as a warning.
 * Flashing "unavailable" over every live reference for the beat before the
 * keyed read lands would teach authors to ignore the one warning that means
 * something — the same call `unavailableScreenLabel` makes.
 *
 * The exception is a picker that has settled and has no way to look anything
 * up. There is no answer coming, so the raw value is all there will ever be,
 * and left unmarked it would read as a resolved name — which is exactly what
 * a free-text caption stored where an id belongs looks like.
 */
export function entitySelectionOption(
  context: Aglyn.EntityPickerContextValue | undefined,
  kind: Aglyn.EntityPickerKind,
  value: unknown,
): { value: string; label: string } | undefined {
  const id = typeof value === 'string' ? value.trim() : ''
  if (!id) return undefined
  if ((context?.options?.[kind] ?? []).some((entity) => entity.id === id)) {
    return undefined
  }
  const resolved = context?.resolved?.[kind]?.[id]
  if (resolved) return { value: id, label: resolved.label }
  const { singular } = entityPickerWords(kind)
  if (resolved === null) {
    return { value: id, label: `⚠ Unavailable ${singular} (${id}) — deleted` }
  }
  const settledWithNoLookup =
    entityListState(context, kind) === 'ready' && !context?.resolve
  return {
    value: id,
    label: settledWithNoLookup ? `⚠ Unrecognized ${singular} (${id})` : id,
  }
}

/**
 * An entity picker rendered as the SELECT the form renderer knows how to
 * draw, resolved against whatever the surface's picker context can offer.
 *
 * Three things this must not do, each of which renders as something other
 * than a broken picker.
 *
 * Every option carries the entity's ID, never its label. The label is
 * resolved fresh at edit time and a rename moves it; the id is the whole
 * reference, and for a form it is the difference between one submission list
 * and two (`docs/specs/reusable-forms.md` §2c).
 *
 * The field is decided by the attribute's own TYPE, not by whether a list
 * happens to have arrived. Keying off the list meant a surface with no picker
 * context dropped the attribute from the panel entirely — no control, no
 * explanation, indistinguishable from a component that simply has no such
 * setting. A picker with nothing to offer must still be a picker, and must
 * say what is wrong.
 *
 * And the STORED VALUE is offered whether or not the browse window contains
 * it, which is what lets that window be a console page rather than hundreds
 * of documents. A picker that took its options and its current selection from
 * one list needs the list wide enough to hold whatever an author picked last
 * month, and past that width renders a bound element as unbound anyway. The
 * selection is a keyed read; this is where its answer is offered.
 */
export function buildEntityPickerField<
  T extends Aglyn.AglynAttributeSchema,
>(
  field: T,
  kind: Aglyn.EntityPickerKind,
  context: Aglyn.EntityPickerContextValue | undefined,
  value?: unknown,
) {
  const entities = context?.options?.[kind] ?? []
  const selected = entitySelectionOption(context, kind, value)
  const notice = entityPickerBrowseNotice(kind, context)
  const search = context?.search
  const request = context?.request
  return {
    ...field,
    component: FieldComponentType.SELECT,
    /*
     * Opening the dropdown asks for the list (AGL-703, AGL-3111).
     *
     * The demand used to come only from the selected node's SCHEMA, which
     * worked while a picker was something a component declared. Repeat is
     * offered on every element now, so a schema-driven demand would read the
     * dataset list the moment any element was selected — the read AGL-703
     * removed, back again under a different name.
     *
     * Asking here instead is the same signal at its narrowest: an author who
     * opens the picker is the author who wants the list. `request` is
     * idempotent, so an already-demanded kind costs nothing, and the schema
     * demand below still runs for the pickers a component declares — a field
     * an author expects to arrive populated should not have to be opened
     * twice.
     */
    ...(request ? { onOpen: () => request(kind) } : {}),
    // The dropdown's input is read-only without this, so a list of any size
    // could only be scrolled. Narrowing 25 rows by typing is the cheapest
    // half of reaching past them.
    isSearchable: true,
    ...(search
      ? {
          // `onSearchInput` and NOT `onInputChange`: the latter is owned by
          // `@data-driven-forms/common/select`, which assigns it after
          // spreading the field's props, so a handler declared here would be
          // overwritten before the mapper saw it — and a dropped handler is
          // invisible, since the dropdown still opens and still filters.
          //
          // Only a typed character asks for anything. A `reset` fires when
          // the field takes its own value back on mount and when a choice is
          // made, and treating those as a query would spend a search read on
          // opening the panel — the read this whole arc is about not making.
          onSearchInput: (text: string, reason?: string) => {
            if (reason && reason !== 'input') return
            search(kind, text)
          },
        }
      : {}),
    ...(notice ? { helperText: notice } : {}),
    noOptionsText: () => entityPickerNoMatchText(kind, context),
    options: [
      {
        value: '',
        label: entityPickerPlaceholder(
          kind,
          entityListState(context, kind),
          entities.length,
        ),
      },
      ...[...entities]
        .sort((a, b) => a.label.localeCompare(b.label))
        .map((entity) => ({ value: entity.id, label: entity.label })),
      ...(selected ? [selected] : []),
    ],
  }
}

/**
 * Which entity lists a node's attributes will need (AGL-703).
 *
 * The provider that owns those lists reads them from Firestore, and it used
 * to read all four the moment the besigner opened — up to 300 products, 200
 * catalog collections, 200 categories and 200 datasets — for pickers most
 * editing sessions never open. This is the demand signal that replaced that:
 * a node whose schema declares the picker.
 *
 * A field attribute (`DATASET_FIELD_SELECT`) asks for the kind whose fields it
 * offers and not for some list of its own, which is the one mapping worth
 * stating: its options are the fields of the entity an ANCESTOR chose, so it
 * cannot resolve one without that kind's list to resolve it against.
 *
 * Exported for the test that pins the mapping — a picker silently missing
 * from the declarations renders as a permanently empty dropdown, which looks
 * exactly like a site with no products.
 */
export function entityKindsForAttributes(
  attributes: readonly Aglyn.AglynAttributeSchema[] | undefined,
): Aglyn.EntityPickerKind[] {
  const kinds = new Set<Aglyn.EntityPickerKind>()
  for (const field of attributes ?? []) {
    const kind =
      entityPickerKindOf(field.component) ??
      entityFieldsPickerForAttribute(field.component)?.kind
    if (kind) kinds.add(kind)
  }
  return [...kinds]
}

const ElementPropsFormRaw = forwardRef<any, ElementPropsFormProps>(
  (props, ref) => {
    const { node, ...rest } = props
    const schema = node?.componentSchema
    const nodeProps = node?.props
    const deleteElementCallback = useDeleteElementCallback()
    const rawAttributes = schema?.attributes
    // Reusable-component flows (AGL-35): actions appear only when the host
    // app provides callbacks; locked nodes (layout chrome) never promote.
    const { onPromote, onDemote, onEditComponent, definitions, names } =
      useContext(ComponentPromotionContext)
    const isInstance =
      node?.componentId === REUSABLE_INSTANCE_COMPONENT_ID
    const unlocked = Besigner.dnd.canDragNode(node)
    // The properties the placed component declares (AGL-1247), when this is
    // an instance.
    const instanceDeclared = useMemo(() => {
      if (!isInstance) return undefined
      const refId = (node?.props as { refId?: string } | undefined)?.refId
      return refId ? definitions?.[refId]?.props : undefined
    }, [isInstance, node, definitions])
    const instanceRefId = isInstance
      ? (node?.props as { refId?: string } | undefined)?.refId
      : undefined
    const instanceName = instanceRefId ? names?.[instanceRefId] : undefined
    // Every field the panel will draw, as its schema DECLARES it — the
    // element's attributes and the instance's properties as the attribute
    // kinds they are edited with. What the panel reads for its pickers
    // (entity lists, canvas elements, the ancestor dataset) follows this, so
    // a property of a picker kind is fed exactly as an attribute of one.
    const demandAttributes = useMemo<Aglyn.AglynAttributeSchema[]>(
      () => [
        ...(rawAttributes ?? []),
        ...(instanceDeclared ?? []).map((prop) => ({
          name: `${REUSABLE_INSTANCE_PROP_VALUES_KEY}.${prop?.name}`,
          component: reusablePropKind(prop?.type).field,
        })),
      ],
      [rawAttributes, instanceDeclared],
    )
    // Screen-select fields can't carry static options (the host's screens
    // are only known at edit time), so resolve them here from the routing
    // map + labels the console provides via ScreenLinkContext. Entity
    // pickers (AGL-343/344) resolve the same way from EntityPickerContext.
    const { screens, labels } = useContext(ScreenLinkContext)
    const entityOptions = useContext(EntityPickerContext)
    /**
     * Ask for the entity lists this node's pickers will actually show
     * (AGL-703).
     *
     * The provider used to read all four collections when the besigner
     * opened — up to 900 documents on a site with a catalog — for pickers
     * most editing sessions never open. Moving a heading does not need the
     * product list.
     *
     * The demand signal is the node's own schema, which is already scanned
     * twice below for exactly this kind of question (`wantsNodes`,
     * `hasDatasetFieldSelect`). `DATASET_FIELD_SELECT` asks for `datasets`
     * too: its options come from the chosen dataset's model, so it cannot
     * resolve one without the list.
     */
    const requestEntities = entityOptions.request
    useEffect(() => {
      if (!requestEntities) return
      for (const kind of entityKindsForAttributes(demandAttributes)) {
        requestEntities(kind)
      }
    }, [demandAttributes, requestEntities])
    /**
     * Learn the name of the entity this node is ALREADY bound to.
     *
     * The browse list is a page now, so it answers this only by luck. A keyed
     * read answers it always, and asking for one is gated hard: only for a
     * node that carries a value, only once the browse read has settled
     * without supplying it, and never twice for the same id. A site whose
     * catalog fits in the window makes no such read at all.
     */
    const resolveEntity = entityOptions.resolve
    useEffect(() => {
      if (!resolveEntity) return
      for (const field of demandAttributes) {
        const kind = entityPickerKindOf(field.component)
        if (!kind) continue
        const id = entityValueNeedsResolution(
          entityOptions,
          kind,
          readAttributeFieldValue(nodeProps, field.name),
        )
        if (id) resolveEntity(kind, id)
      }
    }, [demandAttributes, nodeProps, entityOptions, resolveEntity])
    /**
     * The same keyed read for the entity a REPEAT already names (AGL-3111).
     *
     * Its picker is not in `demandAttributes` — Repeat is offered on every
     * element, so a schema-shaped demand there would read a whole list for
     * every selection. This asks for the one document instead, and only for a
     * node that already repeats, so an existing repeat opens showing its
     * dataset's name rather than a bare id.
     */
    const repeatSources = useRepeatSources()
    useEffect(() => {
      if (!resolveEntity) return
      const repeat = repeatSourceOf({ props: nodeProps })
      const kind = repeat && entityPickerKindOf(repeat.source.keyAttribute.component)
      if (!kind) return
      const id = entityValueNeedsResolution(entityOptions, kind, repeat?.key)
      if (id) resolveEntity(kind, id)
    }, [repeatSources, nodeProps, entityOptions, resolveEntity])

    // Canvas-node options for NODE_SELECT attributes (AGL-557): every
    // other element on the canvas, labeled by component name + a text
    // snippet, with a short id suffix to tell repeats apart. The edited
    // node itself is excluded (revealing yourself is never meaningful).
    const nodeOptions = useMemo(() => {
      const wantsNodes = demandAttributes.some(
        (field) =>
          field.component === FieldComponentType.NODE_SELECT,
      )
      if (!wantsNodes) return []
      const canvasNodes = (canvas.toJSON().nodes ?? {}) as Record<
        string,
        any
      >
      return Object.entries(canvasNodes)
        .filter(([id]) => id && id !== node?.$id)
        .map(([id, candidate]) => {
          const displayName =
            components.getSchema(candidate?.componentId)
              ?.displayName ??
            candidate?.componentId ??
            'Element'
          const text =
            typeof candidate?.props?.children === 'string'
              ? candidate.props.children.trim().slice(0, 24)
              : ''
          return {
            value: id,
            label: `${displayName}${text ? ` "${text}"` : ''} · ${id.slice(
              0,
              6,
            )}`,
          }
        })
        .sort((a, b) => a.label.localeCompare(b.label))
    }, [demandAttributes, node?.$id])
    // Dataset-field selects (AGL-556) list the model fields of the nearest
    // ancestor's chosen dataset (e.g. the form field's parent form). The
    // ancestor persists the dataset id; legacy nodes carrying only a name
    // resolve it by matching the current display labels.
    const hasDatasetFieldSelect = demandAttributes.some(
      (field) =>
        field.component === FieldComponentType.DATASET_FIELD_SELECT,
    )
    // The kind those fields come from, whose list a legacy name is matched in.
    const fieldsKind = entityFieldsPickerForAttribute(
      FieldComponentType.DATASET_FIELD_SELECT,
    )?.kind
    const fieldsKindOptions = fieldsKind ? entityOptions.options?.[fieldsKind] : undefined
    const ancestorDatasetId = useMemo(() => {
      if (!hasDatasetFieldSelect || !node?.$id) return undefined
      const nodes = canvas.toJSON().nodes as Record<string, any>
      let current = nodes[node.$id]
      for (let hops = 0; current && hops < 100; hops += 1) {
        const props = current.props ?? {}
        if (typeof props.datasetId === 'string' && props.datasetId) {
          return props.datasetId as string
        }
        if (typeof props.datasetName === 'string' && props.datasetName) {
          const byLabel = (fieldsKindOptions ?? []).find(
            (dataset) => (dataset.name ?? dataset.label) === props.datasetName,
          )
          if (byLabel) return byLabel.id
        }
        current = current.parentId ? nodes[current.parentId] : undefined
      }
      return undefined
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [hasDatasetFieldSelect, node, fieldsKindOptions])
    // Insert-picker options + pill display-name inputs (AGL-583/586),
    // assembled from this node's ancestor context — shared with the
    // inline text editor via the extracted hook.
    const {
      options: insertOptions,
      labelContext: tokenLabelContext,
      inRepeat,
      itemFields,
      itemNoun,
      entityLabel: repeatEntityLabel,
    } = useInsertTokenOptions(node)
    /**
     * Inside a repeat, an Icon picker can follow a record's icon field
     * (AGL-4190), which each copy then draws with its own record's icon.
     * Only icon fields are offered: anything else would hand the picker a
     * value that is no icon.
     */
    const recordIconBindings = useMemo(
      () =>
        itemFieldBindingOptions(
          { itemFields, itemNoun, entityLabel: repeatEntityLabel },
          RECORD_ICON_FIELD_TYPE,
        ),
      [itemFields, itemNoun, repeatEntityLabel],
    )
    // Re-render when the installed-plugin set changes (AGL-1030).
    const knownPluginInstallsVersion = useSyncExternalStore(
      subscribeKnownPluginInstalls,
      getKnownPluginInstallsVersion,
      getKnownPluginInstallsVersion,
    )

    /**
     * Whether this element's text is FORMATTED, i.e. it carries a `html`
     * prop that the renderer draws in preference to `children` (AGL-2486).
     *
     * When it does, the two fields disagree about which one is the content:
     * the canvas draws `html`, and this panel's Text field edits `children`,
     * so typing here changes a prop nothing renders. The field appears to do
     * nothing, which is the worst of the three possible behaviours.
     *
     * Letting a plain edit silently clear `html` was rejected: typing one
     * character would lose every link in the paragraph, with no sign until
     * the damage was done. Merging plain text back into markup was rejected
     * too: mapping arbitrary text onto a marked-up tree has no correct answer
     * once the edit is structural. So the field edits the MARKUP itself — a
     * rich field with the canvas editor's tools — wherever the element takes
     * it (`richTextFields`), and is read-only only for markup on an element
     * that no longer does. Dropping the formatting stays an explicit,
     * undoable act — see {@link handleRemoveFormatting}.
     */
    const hasFormattedText = isFormattedText(node)

    /**
     * The text fields that edit formatted text (AGL-2486), by field name.
     *
     * An element's own Text where its component takes markup. An instance's
     * text prop where EVERY element the prop fills takes markup — the graft
     * hands the prop's markup to each of them — with the formatting the
     * first one allows, as the canvas editor decides it.
     */
    const richTextFields = useMemo(() => {
      const fields: Record<string, RichTextFieldSpec> = {}
      const takesMarkup = (componentSchema: Aglyn.ComponentSchema<any> | undefined) =>
        ((componentSchema?.flags?.richTextEditable ?? FEATURE_FLAG.DISABLED) &
          FEATURE_FLAG.ENABLED) !==
        0
      if (takesMarkup(schema)) {
        fields['children'] = {
          markupName: 'html',
          commands: [...richTextCommandGroups(schema)],
        }
      }
      const refId = (node?.props as { refId?: string } | undefined)?.refId
      const definition = isInstance && refId ? definitions?.[refId] : undefined
      for (const prop of instanceDeclared ?? []) {
        if (!prop?.name || !definition?.nodes) continue
        const fed = listPropFedTextNodeIds(definition.nodes, prop.name)
        const schemas = fed.map((id) =>
          components.getSchema(
            (definition.nodes as Record<string, { componentId?: string }>)[id]
              ?.componentId as Aglyn.ComponentId,
          ),
        )
        if (!schemas.length || !schemas.every(takesMarkup)) continue
        fields[`${REUSABLE_INSTANCE_PROP_VALUES_KEY}.${prop.name}`] = {
          markupName: `${REUSABLE_INSTANCE_PROP_HTML_KEY}.${prop.name}`,
          commands: [...richTextCommandGroups(schemas[0])],
        }
      }
      return fields
    }, [schema, node, isInstance, definitions, instanceDeclared])

    // The props of the component being edited, set ONLY inside a component
    // editor — the same "am I editing a definition" signal the insert picker
    // keys `{{prop.*}}` off. It decides whether a field with no text box can
    // be bound to a property, and whether the visibility directives below
    // are offered.
    const {
      componentProps: editedComponentProps,
      componentPropsOwner,
      collectionFields,
    } = useContext(BindingPickerContext)

    // What an attribute's `resolveProps` may read beyond the element's props:
    // the element itself and the canvas lookup for what is inside it.
    const fieldContext = useMemo<Aglyn.AttributeFieldContext | undefined>(
      () =>
        node ? { node, getNode: (id: string) => canvas.getNode(id) } : undefined,
      [node],
    )

    // The site theme's own scales, for Theme scale and Theme preset
    // properties — the lists the Styles panel offers through the same
    // controls (AGL-2486).
    const hostThemeDoc = useHostThemeDocument()
    const siteTheme = useAglynSiteTheme({ theme: hostThemeDoc })
    const themeScales = useMemo(
      () => buildStyleThemeScales(siteTheme as any) as unknown as Record<string, unknown>,
      [siteTheme],
    )

    // What `resolveAttributeField` reads beyond each field. Its identity
    // moves when a different node is selected or a save commits — the form
    // owns the values the author is typing, so not on every keystroke.
    const resolveContext = useMemo<AttributeFieldResolveContext>(
      () => ({
        screens,
        labels,
        // Read by the Screen pickers to name a target the map has lost
        // (AGL-1893), and by entity pickers to offer what is stored.
        values: nodeProps,
        entityOptions,
        nodeOptions,
        ancestorDatasetId,
        hasFormattedText,
        richTextFields,
        insertOptions,
        tokenLabelContext,
        // The installed-plugin set arrives from a live subscription and can
        // land after this memo first ran (AGL-1030) — without it the picker
        // would sit on "No plugins installed for this site" until the panel
        // remounted.
        pluginInstallsVersion: knownPluginInstallsVersion,
        collectionFields,
      }),
      [
        collectionFields,
        screens,
        labels,
        nodeProps,
        entityOptions,
        nodeOptions,
        ancestorDatasetId,
        hasFormattedText,
        richTextFields,
        insertOptions,
        tokenLabelContext,
        knownPluginInstallsVersion,
      ],
    )

    const attributes = useMemo(() => {
      // Every described attribute gets a help tooltip beside the field
      // (AGL-600) — the definition's own description, no docs link since
      // attributes are component-specific.
      const withAttributeHelp = <T extends Aglyn.AglynAttributeSchema>(
        field: T,
      ): T =>
        field.description && !field['help']
          ? {
              ...field,
              help: {
                title: field['label'] ?? field.name,
                excerpt: field.description,
              },
            }
          : field

      return (rawAttributes ?? [])
        .map(withAttributeHelp)
        .map((field) => resolveAttributeField(field, resolveContext))
        .map((field, index) =>
          // One field in, one out, so `index` still names the attribute as
          // the schema DECLARED it. The rewrites above change `component` —
          // a Screen picker is the link lookup by now — and what a field can
          // be bound to follows what it holds, not how it is drawn.
          withPropertyBinding(field, {
            declaredComponent: rawAttributes?.[index]?.component,
            declaredField: rawAttributes?.[index],
            componentProps: editedComponentProps,
            recordBindings:
              rawAttributes?.[index]?.component === FieldComponentType.ICON_PICKER
                ? recordIconBindings
                : undefined,
            owner: componentPropsOwner,
            control: (
              elementPropsComponentMapper as Record<
                string,
                PropertyBindingControl
              >
            )[field.component as string],
            tokenLabelContext,
          }),
        )
        // Every rewrite above spreads the field, so a declared `resolveProps`
        // is still on it here to be handed the element.
        .map((field) => withAttributeFieldContext(field, fieldContext))
        .filter((field) => {
          // Unknown editor types must degrade to a skipped attribute, never
          // kill the whole form: the renderer throws on unregistered
          // components, which blanked the email designer's attributes panel
          // when COLOR_PICKER wasn't mapped (AGL-584).
          const known =
            (field.component as string) in elementPropsComponentMapper
          if (!known && process.env.NODE_ENV !== 'production') {
            console.warn(
              `[ElementPropsForm] attribute "${field.name}" uses unregistered ` +
                `editor "${field.component}" — skipped; register it in ` +
                'elementPropsComponentMapper.',
            )
          }
          return known
        })
    }, [
      rawAttributes,
      resolveContext,
      tokenLabelContext,
      editedComponentProps,
      componentPropsOwner,
      fieldContext,
      recordIconBindings,
    ])

    // The placed component's properties (AGL-1247), each drawn with the
    // control its kind names and finished by the same resolver as the
    // attributes above (AGL-2893).
    const instancePropFields = useMemo(
      () =>
        isInstance
          ? buildInstancePropFields(
              instanceDeclared,
              insertOptions,
              tokenLabelContext,
              { ...resolveContext, themeScales },
            )
          : [],
      [
        isInstance,
        instanceDeclared,
        insertOptions,
        tokenLabelContext,
        resolveContext,
        themeScales,
      ],
    )

    // Visibility directives (AGL-1314). `componentProps` is the same "am I
    // editing a definition" signal the insert picker keys `{{prop.*}}` off,
    // and `inRepeat` the one it keys `{{item.*}}` off (AGL-4212).
    const offersVisibility = offersVisibilityFields(
      nodeProps as Record<string, unknown> | undefined,
      Boolean(editedComponentProps),
      inRepeat,
    )
    const visibilityFields = useMemo(
      () =>
        offersVisibility
          ? buildVisibilityFields(insertOptions, tokenLabelContext)
          : [],
      [offersVisibility, insertOptions, tokenLabelContext],
    )

    // Element animation (AGL-2486). Static, so it is built once rather than
    // per render; unlike the visibility directives it is offered everywhere.
    const animationFields = useMemo(
      () => [...buildAudienceFields(), ...buildAnimationFields()],
      [],
    )

    /**
     * Repeat (AGL-3111), offered on every element and every instance — the
     * whole point of the capability — from whatever sources the loaded plugins
     * registered. Nothing registered, no section.
     *
     * The key field is finished by the same resolver the schema attributes go
     * through, so a source that names an entity picker gets the real picker
     * with its options, its search and its stored value resolved.
     */
    const repeatFields = useMemo(
      () =>
        buildRepeatFields({
          sources: repeatSources,
          hasChildren: Boolean((node?.nodes as unknown[] | undefined)?.length),
          resolveKeyField: (field) =>
            resolveAttributeField(field as never, resolveContext),
        }),
      [repeatSources, node?.nodes, resolveContext],
    )

    /**
     * What this element's repeat does, in words, or nothing when it does not
     * repeat (AGL-168, AGL-3111).
     *
     * Named through {@link repeatSourceOf} rather than by reading a prop, so
     * the sentence follows whatever source the author picked and core stays
     * free of the word "dataset".
     */
    const repeatNotice = useMemo(() => {
      const repeat = repeatSourceOf({ props: nodeProps })
      if (!repeat) return ''
      // The key as an author knows it, when the source's control is a picker
      // that can name it. A source drawn with anything else — and a picker
      // whose list has not answered — is named by the stored key itself.
      const kind = entityPickerKindOf(repeat.source.keyAttribute.component)
      const label =
        (kind
          ? entitySelectionOption(entityOptions, kind, repeat.key)?.label
          : repeatKeyOptionLabel(repeat.source, repeat.key)) ?? repeat.key
      return repeatScope({ props: nodeProps, nodes: node?.nodes }) === 'self'
        ? `This element renders once per record of ${repeat.source.label.toLowerCase()} "${label}" on the live site.`
        : `What is inside this element renders once per record of ${repeat.source.label.toLowerCase()} "${label}" on the live site.`
      // `repeatSources` keys it: a source registering later changes the answer.
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [nodeProps, node?.nodes, entityOptions, repeatSources])

    const formFieldSchema = useMemo(
      () =>
        [
          ...attributes,
          ...instancePropFields,
          ...visibilityFields,
          ...animationFields,
          ...repeatFields,
        ]
          // `mediaKind` is read by the picker (AGL-3716), never by the field
          // it would otherwise reach as an unknown DOM attribute.
          .map(({ mediaKind: _mediaKind, ...field }: any) => field)
          .map(withNumericValueParse),
      [
        attributes,
        instancePropFields,
        visibilityFields,
        animationFields,
        repeatFields,
      ],
    )

    // Image-typed declared props get the same library browse button the
    // component's own media attributes get (AGL-341).
    const instanceMediaProps = useMemo(() => {
      if (!isInstance) return []
      return (instanceDeclared ?? [])
        .filter(
          (prop) =>
            prop?.type === 'image' &&
            COMPONENT_PROP_NAME_PATTERN.test(prop.name ?? ''),
        )
        .map((prop) => ({
          name: prop.name,
          label: prop.label || prop.name,
        }))
    }, [isInstance, instanceDeclared])

    // Text elements (AGL-130): text-editable elements and any element
    // declaring text attributes.
    const textEditable =
      ((schema?.flags?.textEditable ?? FEATURE_FLAG.DISABLED) &
        FEATURE_FLAG.ENABLED) !==
      0
    const hasTextAttributes = (schema?.attributes ?? []).some(
      (field) =>
        field.component === FieldComponentType.TEXT_FIELD ||
        field.component === FieldComponentType.TEXTAREA,
    )

    // Insert binding (AGL-100): appends a {{token}} to the element text.
    // Variable/function docs come from the host app; the commit spreads
    // current props — updateNodeProps REPLACES the props object.
    const { variables: bindingVariables, functions: bindingFunctions } =
      useContext(BindingPickerContext)
    const [bindingAnchor, setBindingAnchor] = useState<HTMLElement | null>(
      null,
    )
    // Friendly summary of bound string props (AGL-193): id tokens display
    // as current names; missing referents surface in warning color.
    const boundPropSummaries = useMemo(() => {
      const summaries: Array<{
        prop: string
        display: string
        missing: boolean
      }> = []
      for (const [key, value] of Object.entries(nodeProps ?? {})) {
        if (typeof value !== 'string' || !hasBindings(value)) continue
        const display = displayBindingTokens(
          value,
          (bindingVariables ?? {}) as any,
          (bindingFunctions ?? {}) as any,
        )
        summaries.push({
          prop: key,
          display,
          missing: display.includes(MISSING_BINDING_LABEL),
        })
      }
      return summaries
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [JSON.stringify(nodeProps ?? {}), bindingVariables, bindingFunctions])

    const handleInsertBinding = useCallback(
      (token: string) => {
        setBindingAnchor(null)
        const current = (canvas.toJSON().nodes as Record<string, any>)[
          node?.$id
        ]
        const text =
          typeof current?.props?.children === 'string'
            ? (current.props.children as string)
            : ''
        canvas.updateNodeProps(node, {
          ...current?.props,
          children: text ? `${text} ${token}` : token,
        })
      },
      [node],
    )

    // Browse media (AGL-106): elements with a `src` attribute can pick an
    // asset from the host's media library; the commit spreads current props
    // (updateNodeProps REPLACES the props object).
    const { onPickMedia } = useContext(MediaPickerContext)
    // Interactions (AGL-258): element-scoped automations + section A/B.
    const interactions = useContext(InteractionsContext)
    const nodeSelector = node?.$id ? nodeElementSelector(node.$id) : ''
    const nodeAutomations = (interactions.automations ?? []).filter(
      (automation) => automation.selector === nodeSelector,
    )
    const nodeExperiment = (interactions.sectionExperiments ?? []).find(
      (experiment) => experiment.nodeId === node?.$id,
    )
    // Media-bearing attributes (AGL-341): every image/media URL field gets
    // a library browse button; the text field itself stays as the manual
    // URL escape hatch.
    const mediaAttributes = useMemo(
      () =>
        (rawAttributes ?? []).filter(
          (field: any) =>
            field?.component === FieldComponentType.TEXT_FIELD &&
            typeof field?.name === 'string' &&
            /^(src|poster)$|(image|logo|avatar|media|thumbnail|photo|background)(Url)?$/i.test(
              field.name,
            ),
        ),
      [rawAttributes],
    )
    /**
     * True when this element declares an `alt` attribute of its own — Image
     * and Email image today. Read off the SCHEMA rather than assumed, so a
     * component without one is never handed a prop its renderer would drop.
     */
    const declaresAlt = useMemo(
      () => (rawAttributes ?? []).some((field: any) => field?.name === 'alt'),
      [rawAttributes],
    )
    /**
     * Drops the formatting and keeps the words (AGL-2486).
     *
     * Destructive to formatting and labelled as such. It is ONE
     * `updateNodeProps`, so it is one undo entry — undo restores the markup,
     * not merely the text, which is what makes offering it honest.
     *
     * `children` is left exactly as it is: since the projection keeps line
     * breaks it already holds the plain reading of the markup, so the
     * element goes on saying the same thing in the same shape.
     */
    const handleRemoveFormatting = useCallback(() => {
      if (!node?.$id) return
      const current = (canvas.toJSON().nodes as Record<string, any>)[
        node.$id
      ]
      canvas.updateNodeProps(node, withoutFormatting(current?.props))
    }, [node])

    const handleBrowseMedia = useCallback(
      (propName: string) => () => {
        // The one kind this attribute can hold, when there is one (AGL-2953).
        const kind = browseMediaKind({
          componentId: node?.componentId,
          propName,
          attributeKind: (rawAttributes ?? []).find(
            (field: any) => field?.name === propName,
          )?.mediaKind,
        })
        // Written through verbatim: the host app decides the persisted form
        // (today a media reference — AGL-1215), the renderer resolves it.
        onPickMedia?.((value, asset) => {
          const current = (
            canvas.toJSON().nodes as Record<string, any>
          )[node?.$id]
          canvas.updateNodeProps(node, {
            ...current?.props,
            [propName]: value,
            ...inheritedAltPatch({
              propName,
              declaresAlt,
              props: current?.props,
              assetAlt: asset?.alt,
            }),
            // The asset's own pixel size, so the published `<img>` can
            // reserve its box before the bytes arrive (AGL-2486). Gated on
            // the component id inside the helper: an element whose renderer
            // does not read these would spread them onto the DOM.
            ...intrinsicMediaSize({
              componentId: node?.componentId,
              propName,
              assetWidth: asset?.width,
              assetHeight: asset?.height,
            }),
            // The video companions (AGL-2749): the running time a published
            // page's `VideoObject` needs, the pixel pair that reserves the
            // player's box before any byte of video arrives, and a flag
            // saying the DAM generated a poster still. Gated on the component
            // id inside the helper for the same reason as the pair above.
            // Spread AFTER `intrinsicMediaSize` deliberately — a video's
            // dimensions come from its own `video` record, and this is the
            // one that has them.
            ...videoMediaProps({
              componentId: node?.componentId,
              propName,
              assetVideo: asset?.video,
              assetPoster: asset?.poster,
            }),
          })
        }, { kind })
      },
      [onPickMedia, node, declaresAlt, rawAttributes],
    )

    // The same picker for an instance's image-typed declared prop, writing
    // into the nested `propValues` object (AGL-1247). Both levels are
    // spread because `updateNodeProps` REPLACES the props object rather
    // than merging into it.
    const handleBrowseInstanceMedia = useCallback(
      (propName: string) => () => {
        if (!node?.$id) return
        onPickMedia?.((value) => {
          const current = (
            canvas.toJSON().nodes as Record<string, any>
          )[node.$id]
          canvas.updateNodeProps(node, {
            ...current?.props,
            [REUSABLE_INSTANCE_PROP_VALUES_KEY]: {
              ...current?.props?.[REUSABLE_INSTANCE_PROP_VALUES_KEY],
              [propName]: value,
            },
          })
        })
      },
      [onPickMedia, node],
    )

    /**
     * Hang the media browser off the FIELDS it fills (AGL-2236).
     *
     * The picker has existed since AGL-341, but as full-width buttons after
     * the form — below `Save Element`, past every attribute the element
     * declares. The `src` field's own helper text says to "Pick from your
     * media library with 'Browse media'", so an author who read it looked
     * beside the field, found nothing, and concluded the only way to change
     * an image was to hand-type a `media:org:…/…` reference. Attaching the
     * control to the field makes the instruction true.
     *
     * Only fields the token editor renders get one: a read-only attribute
     * keeps no picker, because a control that writes an unwritable field is
     * the same class of lie this issue is about.
     */
    const fieldsWithMediaPickers = useMemo(() => {
      if (!onPickMedia) return formFieldSchema
      const browse = new Map<string, () => void>()
      for (const field of mediaAttributes) {
        browse.set(field.name, handleBrowseMedia(field.name))
      }
      for (const field of instanceMediaProps) {
        browse.set(
          `${REUSABLE_INSTANCE_PROP_VALUES_KEY}.${field.name}`,
          handleBrowseInstanceMedia(field.name),
        )
      }
      if (!browse.size) return formFieldSchema
      return formFieldSchema.map((field: any) =>
        browse.has(field.name) &&
        field.component === TOKEN_TEXT_FIELD_COMPONENT
          ? { ...field, onBrowseMedia: browse.get(field.name) }
          : field,
      )
    }, [
      formFieldSchema,
      mediaAttributes,
      instanceMediaProps,
      onPickMedia,
      handleBrowseMedia,
      handleBrowseInstanceMedia,
    ])

    /**
     * Which running time the published page uses, beside the one the field
     * holds (AGL-2838).
     *
     * The page lays a placed film's current DAM records over its node, and the
     * asset's running time wins over the one the pick stored, so after a
     * replace the field can hold a number the page no longer publishes. The
     * field goes on editing the stored value — nothing here writes a draft —
     * and says which value the page uses rather than implying it is this one.
     */
    const shownNode = useNodeWithMediaAssetFacts(node)
    const answered = shownNode !== node
    const answeredSeconds = answered
      ? (shownNode?.props as Record<string, unknown> | undefined)?.[
          'durationSeconds'
        ]
      : undefined
    const storedSeconds = (nodeProps as Record<string, unknown> | undefined)?.[
      'durationSeconds'
    ]
    const fieldsWithAssetFacts = useMemo(() => {
      if (!answered || answeredSeconds === storedSeconds) {
        return fieldsWithMediaPickers
      }
      const note =
        answeredSeconds === undefined
          ? 'The media library no longer records a running time for this ' +
            'film, so the published page gives none.'
          : `The media library records ${answeredSeconds} seconds for this ` +
            'film, and the published page uses that.'
      return fieldsWithMediaPickers.map((field: any) =>
        field.name === 'durationSeconds' ? { ...field, helperText: note } : field,
      )
    }, [fieldsWithMediaPickers, answered, answeredSeconds, storedSeconds])

    // The field names whose value is a number, instance overrides included
    // under the `propValues.` path the schema names them by.
    const numericFieldNames = useMemo(
      () =>
        new Set(
          formFieldSchema
            .filter((field: any) => field?.type === 'number')
            .map((field: any) => field.name as string),
        ),
      [formFieldSchema],
    )

    /**
     * "Change it on this page only" (AGL-1899, AGL-3288), drawn directly
     * after the element's own fields and the placement's declared
     * properties — Headline, Lede and the rest — and BEFORE visibility,
     * animation and repeat, which belong to the element on every page. An
     * author changing one page's copy of a component reads those two groups
     * together; with the whole Attributes form between them, the per-page
     * section read as something unrelated at the bottom of the panel.
     *
     * It runs a form of its own and shares no value plumbing with the one it
     * sits in: it writes `node.attrOverrides` and reads the component
     * DEFINITION's values, so it cannot become a second writer on anything
     * the form around it owns. Its template renders no `<form>` element, so
     * the markup stays valid, and it stops Return from submitting the outer
     * form.
     */
    const placementFieldCount = useMemo(() => {
      const trailing = new Set(
        [...visibilityFields, ...animationFields, ...repeatFields].map(
          (field: any) => field?.name as string,
        ),
      )
      const index = fieldsWithAssetFacts.findIndex((field: any) =>
        trailing.has(field?.name),
      )
      return index === -1 ? fieldsWithAssetFacts.length : index
    }, [fieldsWithAssetFacts, visibilityFields, animationFields, repeatFields])
    const isPlacement = isInstance || isPlacedFormNode(node)
    const placementInsert = useMemo<ElementPropsFormInsert | null>(
      () =>
        isPlacement && node
          ? {
              afterFieldCount: placementFieldCount,
              content: (
                <InstanceAttrOverrides
                  node={node}
                  componentMapper={elementPropsComponentMapper}
                />
              ),
            }
          : null,
      [isPlacement, node, placementFieldCount],
    )

    const handleFormCancel = useCallback((e: SyntheticEvent, reason?: string) => {}, [])
    /**
     * Brings a field the canvas asked for into view (see
     * `attributeFocusRequest`): scrolled to, focused and briefly ringed, once
     * this form is showing the element it was asked for. The form renders a
     * frame or two after a selection changes, so the field is looked for until
     * it appears rather than once.
     */
    const panelTheme = useTheme()
    useEffect(
      () =>
        reaction(
          () => attributeFocusRequest.get(),
          (request) => {
            if (!request || request.nodeId !== node?.$id) return
            let frames = 0
            const find = () => {
              const input = document.querySelector<HTMLElement>(
                `[id="aglyn:panel-right"] [name="${request.field}"]`,
              )
              const field =
                input?.closest<HTMLElement>('.MuiFormControl-root') ?? input
              if (!field) {
                if (frames++ < 30) requestAnimationFrame(find)
                else clearAttributeFocusRequest()
                return
              }
              clearAttributeFocusRequest()
              field.scrollIntoView({ block: 'center', behavior: 'smooth' })
              const control =
                field.querySelector<HTMLElement>('[role="combobox"], input:not([type="hidden"])') ??
                input
              control?.focus({ preventScroll: true })
              field.animate?.(
                [
                  { boxShadow: `0 0 0 ${panelTheme.spacing(0.25)} ${panelTheme.palette.secondary.main}` },
                  { boxShadow: `0 0 0 ${panelTheme.spacing(0.25)} ${alpha(panelTheme.palette.secondary.main, 0)}` },
                ],
                { duration: 1600, easing: 'ease-out' },
              )
            }
            find()
          },
          { fireImmediately: true },
        ),
      [node?.$id, panelTheme],
    )

    const handleElementSave = useCallback(
      (values: Record<string, unknown>) => {
        // Hand-typed {{name}} tokens normalize to their rename-safe
        // {{var:id}} form at save (AGL-186); unknown names pass through.
        const normalizeToken = (value: unknown) =>
          typeof value === 'string' && hasBindings(value)
            ? normalizeBindingTokens(
                value,
                (bindingVariables ?? {}) as any,
                (bindingFunctions ?? {}) as any,
              )
            : value
        // Numbers typed as text are converted by the field's own `parse`
        // (see `withNumericValueParse`) — repeated here because a document
        // authored before that landed carries the string, and an untouched
        // field never parses. The element goes on rendering at its default
        // until something rewrites the prop, so the next commit does.
        const normalizeNumeric = (name: string, value: unknown) =>
          numericFieldNames.has(name) ? numericTextValue(value) : value
        const normalized: Record<string, unknown> = { ...values }
        for (const [key, value] of Object.entries(values)) {
          normalized[key] = normalizeNumeric(key, normalizeToken(value))
        }
        // A component instance's overrides sit one level down (AGL-1247),
        // so the walk above skips them — normalize inside, or a hand-typed
        // {{name}} in an override would persist in its rename-unsafe form.
        const overrides = values[REUSABLE_INSTANCE_PROP_VALUES_KEY]
        if (overrides && typeof overrides === 'object') {
          const nextOverrides: Record<string, unknown> = {}
          for (const [key, value] of Object.entries(overrides)) {
            nextOverrides[key] = normalizeNumeric(
              `${REUSABLE_INSTANCE_PROP_VALUES_KEY}.${key}`,
              normalizeToken(value),
            )
          }
          normalized[REUSABLE_INSTANCE_PROP_VALUES_KEY] = nextOverrides
        }
        // Formatting cleared from every prop leaves no container behind, so
        // the stored instance reads as one that was never formatted.
        if (
          REUSABLE_INSTANCE_PROP_HTML_KEY in normalized &&
          !Object.keys(instanceFormattedProps(normalized)).length
        ) {
          delete normalized[REUSABLE_INSTANCE_PROP_HTML_KEY]
        }
        // Denormalize each picked icon's SVG path next to its id (AGL-1212) —
        // see `iconPathsForSave` for why a miss does not always clear it.
        Object.assign(
          normalized,
          iconPathsForSave(
            node?.componentSchema?.attributes,
            normalized,
            node?.props as Record<string, unknown> | undefined,
          ),
        )
        // Picking a saved form drops what the page's form node started with
        // (AGL-3494) — a preset's button text kept here would mask the form's
        // own for good. See `formPropsOnBind`.
        canvas.updateNodeProps(
          node,
          node?.componentId === FORM_COMPONENT_ID
            ? formPropsOnBind(
                node?.props as Record<string, unknown> | undefined,
                normalized,
              )
            : normalized,
        )
      },
      [node, bindingVariables, bindingFunctions, numericFieldNames],
    )

    return (
      <>
        <NoSsr>
          <FormRenderer
            componentMapper={elementPropsComponentMapper}
            onCancel={handleFormCancel}
            onSubmit={handleElementSave}
            initialValues={nodeProps}
            schema={{ fields: fieldsWithAssetFacts }}
            {...rest}
          >
            {({ formFields, schema, ...rest }) => (
              <>
                {/* A component instance's own actions lead the tab: what an
                    author selecting one most often wants is the component
                    itself. Below every field, beside Delete, nobody found
                    them. Edit component (AGL-1303) is navigation, not a
                    mutation of THIS document, so unlike Detach it is not
                    gated on the node being unlocked — locked layout-chrome
                    instances need it most. The canvas offers the same two
                    in the menu a click on an instance opens. */}
                {isInstance && (onEditComponent || (onDemote && unlocked)) ? (
                  <Box
                    data-aglyn="instance-actions"
                    sx={{
                      mb: 2,
                      p: 1.5,
                      borderRadius: 1,
                      border: 1,
                      borderColor: 'divider',
                    }}
                  >
                    <Box
                      component="span"
                      sx={{
                        display: 'block',
                        fontSize: 12,
                        color: 'text.secondary',
                        mb: 1,
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {instanceName
                        ? `Reusable component "${instanceName}"`
                        : 'Reusable component'}
                    </Box>
                    <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1 }}>
                      {onEditComponent ? (
                        <Button
                          variant="contained"
                          size="small"
                          color="primary"
                          onClick={() => onEditComponent(node)}
                          sx={{ flex: '1 1 auto' }}
                        >
                          Edit component
                        </Button>
                      ) : null}
                      {onDemote && unlocked ? (
                        <Button
                          variant="outlined"
                          size="small"
                          color="primary"
                          onClick={() => onDemote(node)}
                          sx={{ flex: '1 1 auto' }}
                        >
                          Detach from component
                        </Button>
                      ) : null}
                    </Box>
                  </Box>
                ) : null}
                {/* Text-capable elements only (AGL-2167): the Text
                    attribute here and double-click-to-edit on the canvas
                    are the same value, which is the single thing about
                    this panel that surprises people. */}
                {textEditable || hasTextAttributes || hasFormattedText ? (
                  <Box
                    sx={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'flex-end',
                      // The pull-up closes the gap under a row that holds
                      // only the help icon, which is shorter than the line
                      // box it sits in. `Remove formatting` is a full-height
                      // Button, so the same -8px drives its label into the
                      // outlined field's notch and overprints the `Text`
                      // legend (AGL-2486) — found while capturing the docs
                      // shot of this exact control.
                      mb: hasFormattedText ? 0 : -1,
                    }}
                  >
                    {/* The escape hatch beside the read-only field
                        (AGL-2486). Named for what it DOES — it throws the
                        formatting away — and it is one `updateNodeProps`,
                        so a single undo brings the markup back. */}
                    {hasFormattedText ? (
                      /* A warning-coloured button named for a deletion has to
                         say WHAT it deletes before it is pressed, not after
                         (AGL-2486). The words and the line breaks survive —
                         which is the half an author actually worries about —
                         so the tooltip leads with that, then names what goes,
                         then says it is undoable. Without it the only way to
                         find out is to press it. */
                      <Tooltip
                        title={
                          'Keeps every word and line break. Removes bold, ' +
                          'italic, underline, links and lists, so the text ' +
                          'becomes editable in this field. One undo brings ' +
                          'the formatting back.'
                        }
                      >
                        <Button
                          size="small"
                          color="warning"
                          onClick={handleRemoveFormatting}
                          sx={{ mr: 'auto', textTransform: 'none' }}
                        >
                          {'Remove formatting'}
                        </Button>
                      </Tooltip>
                    ) : null}
                    {/* The help tip follows the state the author is IN: with
                        formatted text the live question is how to format here
                        and what that button does, so it deep-links there
                        rather than to the section's opening paragraph. */}
                    {hasFormattedText ? (
                      <HelpTip
                        title="This text is formatted"
                        excerpt="Click into the field for the formatting toolbar, or double-click the element on the canvas. Remove formatting keeps the words and line breaks."
                        href={besignerDocsUrl(
                          'textEditing',
                          '#text-field-formatting',
                        )}
                        sx={{ fontSize: '0.9em' }}
                      />
                    ) : (
                      <HelpTip
                        title="Editing text"
                        excerpt="The Text attribute and double-clicking the element on the canvas edit the same value. Rich text is opt-in per element."
                        href={besignerDocsUrl(
                          'textEditing',
                          '#the-text-attribute',
                        )}
                        sx={{ fontSize: '0.9em' }}
                      />
                    )}
                  </Box>
                ) : null}
                <ElementPropsFormTemplate
                  formFields={formFields}
                  schema={schema}
                  insert={placementInsert}
                  {...rest}
                />

                {boundPropSummaries.length ? (
                  <Box sx={{ mt: 2 }}>
                    <Box
                      component="span"
                      sx={{
                        fontSize: 12,
                        color: 'text.secondary',
                        textTransform: 'uppercase',
                        letterSpacing: 0.5,
                      }}
                    >
                      {'Bindings on this element'}
                      {/* AGL-2167. A summary in warning color is the only
                          signal that a referent went missing, and nothing
                          here says what to do about it. */}
                      <HelpTip
                        title="Bindings on this element"
                        excerpt="Each row is a bound attribute, shown with its current value. A row in warning color means the variable or function it points at no longer exists."
                        href={besignerDocsUrl('bindings', '#where-used--safety')}
                        sx={{ ml: 0.25, fontSize: '0.9em' }}
                      />
                    </Box>
                    {boundPropSummaries.map((summary) => (
                      <Box
                        key={summary.prop}
                        sx={{
                          display: 'flex',
                          gap: 1,
                          fontSize: 13,
                          mt: 0.5,
                          color: summary.missing
                            ? 'warning.main'
                            : 'text.primary',
                        }}
                      >
                        <Box component="span" sx={{ color: 'text.secondary' }}>
                          {summary.prop}
                        </Box>
                        <Box
                          component="span"
                          sx={{
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {summary.display}
                        </Box>
                      </Box>
                    ))}
                  </Box>
                ) : null}
                {insertOptions.length && textEditable ? (
                  <FormControl margin="none" fullWidth>
                    <Button
                      color="primary"
                      onClick={(event) =>
                        setBindingAnchor(event.currentTarget)
                      }
                      sx={{ mt: 2 }}
                      fullWidth
                    >
                      Insert binding
                    </Button>
                    {/* Element-level picker (AGL-100), now serving the
                        full catalog (AGL-583); appends to the text. */}
                    <InsertTokenMenu
                      anchorEl={bindingAnchor}
                      open={Boolean(bindingAnchor)}
                      onClose={() => setBindingAnchor(null)}
                      options={insertOptions}
                      onInsert={handleInsertBinding}
                    />
                  </FormControl>
                ) : null}
                {/* The "Browse media" buttons that used to sit here — after
                    the form, below Save Element — now ride on the fields
                    themselves as end adornments (AGL-2236). See
                    `fieldsWithMediaPickers`. */}
                {/* Interactions moved to their own panel tab.
                    They are not attributes: a behaviour authored in a
                    dialog rather than a field, and sitting below every
                    declared attribute put them under the fold on anything
                    with more than a handful. See
                    `element-interactions-form.component.tsx`. */}
                {repeatNotice ? (
                  <FormControl margin="none" fullWidth>
                    {/* What this element's repeat DOES, in the panel where it
                        was set (AGL-168, AGL-3111). The canvas carries the
                        badge; this says which of the two scopes applies,
                        which the canvas cannot show without naming it. */}
                    <Alert severity="info" sx={{ mt: 2 }}>
                      {repeatNotice}
                    </Alert>
                  </FormControl>
                ) : null}
                {onPromote && !isInstance && unlocked ? (
                  <FormControl margin="none" fullWidth>
                    <Button
                      color="primary"
                      onClick={() => onPromote(node)}
                      sx={{ mt: 2 }}
                      fullWidth
                    >
                      Save as reusable component
                    </Button>
                  </FormControl>
                ) : null}
                <FormControl margin="none" fullWidth>
                  <Button
                    onClick={() => deleteElementCallback(node)}
                    sx={{ mt: 2, color: 'error.main' }}
                    fullWidth
                  >
                    Delete Element
                  </Button>
                </FormControl>
                {/* The element's description and ids follow, full width,
                    from the panel that holds this form — see
                    `ElementPropsFormWithExtras`. */}
              </>
            )}
          </FormRenderer>
        </NoSsr>
      </>
    )
  },
)
ElementPropsFormRaw.displayName = 'ElementPropsForm'
ElementPropsFormRaw.aglyn = true

export const ElementPropsForm = observer(ElementPropsFormRaw)
export default ElementPropsForm
