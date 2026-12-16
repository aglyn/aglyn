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
  ComponentCategory,
  components,
  defineUiFeatureBundle,
  FEATURE_FLAG,
  FieldComponentType,
  NodeType,
  plugins,
} from '@aglyn/aglyn'
import type { ComponentType } from 'react'
import { BUNDLE_ID, elementId } from './constants/bundle-common'
import {
  mdiAlertCircleOutline,
  mdiCheckboxMarkedOutline,
  mdiContentSaveOutline,
  mdiEyeOutline,
  mdiFolderOutline,
  mdiFormatListBulleted,
  mdiFormatText,
  mdiPaletteOutline,
  mdiViewCarouselOutline,
} from './constants/icons'
import { DesignFields } from './components/fields'
import { DesignChecklist, DesignRights, DesignSave, DesignSummary, DesignViewSwitcher, MyDesigns } from './components/pieces'
import { DesignPreview } from './components/preview'
import { DesignStudio } from './components/studio'
import { STUDIO_COMMANDS } from './components/studio-context'

const ICON_COLOR = '#c2185b'
const icon = (path: string) => ({ path, sx: { color: ICON_COLOR } })

export const ROLES = {
  studio: elementId('studio'),
  preview: elementId('preview'),
  views: elementId('views'),
  fields: elementId('fields'),
  rights: elementId('rights'),
  checklist: elementId('checklist'),
  summary: elementId('summary'),
  save: elementId('save'),
  myDesigns: elementId('my-designs'),
} as const

const leaf = { selfClosing: FEATURE_FLAG.ENABLED }

interface Element {
  role: keyof typeof ROLES
  component: ComponentType<any> // eslint-disable-line @typescript-eslint/no-explicit-any
  displayName: string
  description: string
  iconPath: string
  container?: boolean
  attributes?: Aglyn.ComponentSchema['attributes']
  props?: Record<string, unknown>
  /** What the Interactions panel's "Run an element's command" offers for it. */
  commands?: ReadonlyArray<{ id: string; label: string }>
}

const ELEMENTS: Element[] = [
  {
    role: 'studio',
    component: DesignStudio,
    displayName: 'Design Studio',
    description:
      'Lets the shopper design this product before they buy it. Place it inside a Product element, then lay out the ' +
      'design pieces inside it. It uses the template made for the product in the console’s Design Studio, and adds the ' +
      'design to the line Add to cart and Buy now send.',
    iconPath: mdiPaletteOutline.path,
    container: true,
    commands: [STUDIO_COMMANDS.next, STUDIO_COMMANDS.previous, STUDIO_COMMANDS.save],
    attributes: [
      {
        name: 'templateId',
        description: 'Leave empty to use the template made for this product. Only set it to use one template for every product on the page.',
        component: FieldComponentType.TEXT_FIELD,
        label: 'Template (optional)',
      },
    ],
  },
  {
    role: 'preview',
    component: DesignPreview,
    displayName: 'Design Preview',
    description: 'The design as the shopper builds it, on the view in front. Its picture is what the cart and the order show.',
    iconPath: mdiEyeOutline.path,
    attributes: [
      {
        name: 'showEmptyZones',
        description: 'Outline the spots the shopper has not filled yet, with their names.',
        component: FieldComponentType.SWITCH,
        label: 'Show empty spots?',
      },
      {
        name: 'viewName',
        description: 'Always show one side, by its name on the template ("Back"), instead of the side in front. Put several previews side by side to show every side at once.',
        component: FieldComponentType.TEXT_FIELD,
        label: 'Always show this side (optional)',
      },
    ],
    props: { showEmptyZones: true },
  },
  {
    role: 'views',
    component: DesignViewSwitcher,
    displayName: 'Design View Switcher',
    description: 'A button for each side or piece the shopper can design: front and back, left and right, roof and walls.',
    iconPath: mdiViewCarouselOutline.path,
    commands: [STUDIO_COMMANDS.next, STUDIO_COMMANDS.previous],
  },
  {
    role: 'fields',
    component: DesignFields,
    displayName: 'Design Fields',
    description: 'Where the shopper types names and numbers, picks colors and adds logos: one field for each spot on the template.',
    iconPath: mdiFormatText.path,
    attributes: [
      {
        name: 'show',
        description: 'The fields of the side in front, or every field at once.',
        component: FieldComponentType.SELECT,
        label: 'Show',
        options: [
          { value: 'view', label: 'The side in front' },
          { value: 'all', label: 'Every side' },
        ],
      },
      {
        name: 'field',
        description: 'Show just one field, by its name on the template ("Name on the back"), to place it on its own.',
        component: FieldComponentType.TEXT_FIELD,
        label: 'Just this field (optional)',
      },
    ],
    props: { show: 'view' },
  },
  {
    role: 'rights',
    component: DesignRights,
    displayName: 'Logo Rights',
    description: 'The box the shopper ticks to confirm they may use the logos they add. Shows only once they add one, when the template asks.',
    iconPath: mdiCheckboxMarkedOutline.path,
    attributes: [{ name: 'label', description: 'What the shopper agrees to by ticking the box, such as owning the logos or having permission to print them.', component: FieldComponentType.TEXT_FIELD, label: 'Words' }],
  },
  {
    role: 'checklist',
    component: DesignChecklist,
    displayName: 'Design Checklist',
    description: 'What the shopper still has to fill in before they can buy. Hidden once the design is ready.',
    iconPath: mdiAlertCircleOutline.path,
  },
  {
    role: 'summary',
    component: DesignSummary,
    displayName: 'Design Summary',
    description: 'The design in words, as the order will show it.',
    iconPath: mdiFormatListBulleted.path,
  },
  {
    role: 'save',
    component: DesignSave,
    displayName: 'Save Design',
    description: 'Saves the design so the shopper can come back to it on this device, under My Designs.',
    iconPath: mdiContentSaveOutline.path,
    commands: [STUDIO_COMMANDS.save],
    attributes: [
      { name: 'label', description: 'The button’s words.', component: FieldComponentType.TEXT_FIELD, label: 'Words' },
      {
        name: 'variant',
        description: 'How the button looks.',
        component: FieldComponentType.SELECT,
        label: 'Style',
        options: [
          { value: 'contained', label: 'Filled' },
          { value: 'outlined', label: 'Outlined' },
          { value: 'text', label: 'Text' },
        ],
      },
    ],
    props: { variant: 'outlined' },
  },
  {
    role: 'myDesigns',
    component: MyDesigns,
    displayName: 'My Designs',
    description: 'The designs the shopper saved for this product on this device. Opening one puts it back in the studio.',
    iconPath: mdiFolderOutline.path,
  },
]

const presetId = (componentId: string) => `${BUNDLE_ID}:${componentId}`

function schemaFor(element: Element): Aglyn.ComponentSchema {
  return {
    $id: ROLES[element.role],
    pluginId: BUNDLE_ID,
    displayName: element.displayName,
    description: element.description,
    category: ComponentCategory.INPUT,
    icon: icon(element.iconPath),
    ...(element.container ? {} : { flags: leaf }),
    attributes: element.attributes ?? [],
    ...(element.commands ? { commands: element.commands } : {}),
  } as Aglyn.ComponentSchema
}

const node = (role: keyof typeof ROLES, props: Record<string, unknown> = {}) => ({
  $id: null,
  componentId: ROLES[role],
  pluginId: BUNDLE_ID,
  props,
})

/** The studio as it drops in: every piece inside, ready to rearrange. */
const STUDIO_CHILDREN = [
  node('views'),
  node('preview', { showEmptyZones: true }),
  node('fields', { show: 'view' }),
  node('rights'),
  node('checklist'),
  node('save', { variant: 'outlined' }),
  node('myDesigns'),
]

function presetsFor(element: Element): Aglyn.PresetSchema[] {
  return [
    {
      $id: presetId(ROLES[element.role]),
      type: NodeType.PRESET,
      displayName: element.displayName,
      pluginId: BUNDLE_ID,
      description: element.description.split('. ')[0],
      category: ComponentCategory.INPUT,
      icon: icon(element.iconPath),
      tags: ['customize', 'personalize', 'design', 'jersey', 'wrap', 'print', 'logo'],
      data: {
        ...node(element.role, element.props ?? {}),
        ...(element.role === 'studio' ? { nodes: STUDIO_CHILDREN } : {}),
      },
    } as Aglyn.PresetSchema,
  ]
}

export const DESIGN_STUDIO_BUNDLE: Aglyn.FeatureBundleEntry[] = ELEMENTS.map((element) => ({
  component: element.component,
  schema: schemaFor(element),
  presets: presetsFor(element),
}))

/** The site's elements (AGL-4288): placed on a product page, and offered in the Besigner of a site that has the plugin. */
export function registerDesignStudioSite(): void {
  if (plugins.getDependency(BUNDLE_ID)) return
  plugins.addDependency(
    defineUiFeatureBundle(
      {
        bundleId: BUNDLE_ID,
        displayName: 'Design Studio',
        description: 'Shoppers design the product before they buy it',
        icon: { path: mdiPaletteOutline.path },
        components: DESIGN_STUDIO_BUNDLE,
      },
      components,
    ),
  )
}
