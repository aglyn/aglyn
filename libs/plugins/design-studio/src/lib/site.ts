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
  mdiRestart,
  mdiUndo,
  mdiViewCarouselOutline,
  mdiViewSplitVertical,
} from './constants/icons'
import { DesignFields } from './components/fields'
import {
  DesignChecklist,
  DesignRights,
  DesignSave,
  DesignStartOver,
  DesignSummary,
  DesignUndo,
  DesignViewSwitcher,
} from './components/pieces'
import { MyDesigns } from './components/my-designs'
import { DesignPreview, DesignSide } from './components/preview'
import { DesignStudio } from './components/studio'
import { STUDIO_COMMANDS } from './components/studio-context'

const ICON_COLOR = '#c2185b'
const icon = (path: string) => ({ path, sx: { color: ICON_COLOR } })

export const ROLES = {
  studio: elementId('studio'),
  preview: elementId('preview'),
  side: elementId('side'),
  views: elementId('views'),
  fields: elementId('fields'),
  rights: elementId('rights'),
  checklist: elementId('checklist'),
  summary: elementId('summary'),
  save: elementId('save'),
  myDesigns: elementId('my-designs'),
  undo: elementId('undo'),
  startOver: elementId('start-over'),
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

type Attribute = NonNullable<Aglyn.ComponentSchema['attributes']>[number]

const BUTTON_STYLES = [
  { value: 'contained', label: 'Filled' },
  { value: 'outlined', label: 'Outlined' },
  { value: 'text', label: 'Text' },
]
const words = (description: string, label = 'Words'): Attribute =>
  ({ name: 'label', description, component: FieldComponentType.TEXT_FIELD, label }) as Attribute
const text = (name: string, label: string, description: string): Attribute =>
  ({ name, description, component: FieldComponentType.TEXT_FIELD, label }) as Attribute
const buttonStyle = (name = 'variant', label = 'Style', description = 'How the button looks.'): Attribute =>
  ({ name, description, component: FieldComponentType.SELECT, label, options: BUTTON_STYLES }) as Attribute
const buttonSize: Attribute = {
  name: 'size',
  description: 'How big the button is.',
  component: FieldComponentType.SELECT,
  label: 'Size',
  options: [
    { value: 'small', label: 'Small' },
    { value: 'medium', label: 'Medium' },
    { value: 'large', label: 'Large' },
  ],
} as Attribute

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
    commands: [STUDIO_COMMANDS.next, STUDIO_COMMANDS.previous, STUDIO_COMMANDS.save, STUDIO_COMMANDS.undo, STUDIO_COMMANDS.startOver],
    attributes: [
      {
        name: 'templateId',
        description: 'Leave empty to use the template made for this product. Only set it to use one template for every product on the page.',
        component: FieldComponentType.TEXT_FIELD,
        label: 'Template (optional)',
      },
      {
        name: 'autoSave',
        description:
          'Keep the design as the shopper works, one unfinished design for each product, and put it back when they return: on this device, or on any device once they sign in.',
        component: FieldComponentType.SWITCH,
        label: 'Keep unfinished designs?',
      } as Attribute,
    ],
    props: { autoSave: true },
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
        name: 'sampleWords',
        description:
          'Where nothing is typed yet, show the template’s sample words (such as YOURNAME and 123) at full strength in their own lettering, and no box where a logo can go: the side looks finished from the start.',
        component: FieldComponentType.SWITCH,
        label: 'Sample words at full strength?',
      },
      {
        name: 'viewName',
        description: 'Always show one side, by its name on the template ("Back"), instead of the side in front. Put several previews side by side to show every side at once. Inside a Design Side, leave it empty.',
        component: FieldComponentType.TEXT_FIELD,
        label: 'Always show this side (optional)',
      },
    ],
    props: { showEmptyZones: true },
  },
  {
    role: 'side',
    component: DesignSide,
    displayName: 'Design Side',
    description:
      'Holds one side of the product (its preview, its name, a note) so they show and hide together. With the side buttons, it shows only while they are on All or on this side.',
    iconPath: mdiViewSplitVertical.path,
    container: true,
    attributes: [
      {
        name: 'viewName',
        description: 'The side, by its name on the template ("Front", "Left sleeve"). A Design Preview inside shows this side.',
        component: FieldComponentType.TEXT_FIELD,
        label: 'Side',
      },
      {
        name: 'followViews',
        description: 'Show this side only while the View Switcher is on All or on this side. Off, it always shows.',
        component: FieldComponentType.SWITCH,
        label: 'Follow the side buttons?',
      } as Attribute,
      {
        name: 'clickToOpen',
        description: 'While every side shows, clicking this one opens it on its own, as its side button does.',
        component: FieldComponentType.SWITCH,
        label: 'Click to open this side?',
      } as Attribute,
    ],
    props: { viewName: 'Front', followViews: true, clickToOpen: true },
  },
  {
    role: 'views',
    component: DesignViewSwitcher,
    displayName: 'Design View Switcher',
    description: 'A button for each side or piece the shopper can design: front and back, left and right, roof and walls.',
    iconPath: mdiViewCarouselOutline.path,
    commands: [STUDIO_COMMANDS.next, STUDIO_COMMANDS.previous],
    attributes: [
      buttonStyle('selectedVariant', 'Side in front', 'How the button of the side in front looks.'),
      buttonStyle('otherVariant', 'Other sides', 'How the other sides’ buttons look.'),
      buttonSize,
      {
        name: 'fullWidth',
        description: 'The buttons share the whole row.',
        component: FieldComponentType.SWITCH,
        label: 'Fill the row?',
      } as Attribute,
      text('allLabel', 'All button (optional)', 'The words on a first button that shows every Design Side at once, such as “All”. Empty, there is no such button.'),
    ],
    props: { selectedVariant: 'contained', otherVariant: 'outlined', size: 'small' },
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
      text('printNote', 'Print color note', 'Where the template prints in CMYK, what follows the ink values of a color the shopper picked, such as “Shown close to how it prints.”'),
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
    attributes: [
      text('heading', 'Heading (optional)', 'A line above the list, such as “Before you add it to your cart”.'),
      {
        name: 'severity',
        description: 'The box’s color.',
        component: FieldComponentType.SELECT,
        label: 'Color',
        options: [
          { value: 'info', label: 'Note' },
          { value: 'warning', label: 'Warning' },
        ],
      } as Attribute,
    ],
    props: { severity: 'info' },
  },
  {
    role: 'summary',
    component: DesignSummary,
    displayName: 'Design Summary',
    description: 'The design in words, as the order will show it.',
    iconPath: mdiFormatListBulleted.path,
    attributes: [text('heading', 'Heading (optional)', 'A heading above the lines, such as “Your design”.')],
  },
  {
    role: 'save',
    component: DesignSave,
    displayName: 'Save Design',
    description: 'Saves the design under My Designs: in the shopper’s account when they are signed in to your site, on this device when not.',
    iconPath: mdiContentSaveOutline.path,
    commands: [STUDIO_COMMANDS.save],
    attributes: [
      words('The button’s words.'),
      buttonStyle(),
      buttonSize,
      text('savedText', 'Once saved', 'What shows under the button once the design is saved on this device.'),
      text('accountSavedText', 'Once saved, signed in', 'What shows under the button once the design is saved to the shopper’s account.'),
      text('changesLabel', 'Button, with changes', 'The button’s words while the shopper has a saved design open and has changed it, such as “Save changes”.'),
      text('changesText', 'With changes', 'What shows under the button until those changes are saved, such as “Unsaved changes”.'),
      {
        name: 'screenId',
        description: 'The page where shoppers sign in. Those who are not signed in are offered it under the button. With no page and no address, sign-in is not offered.',
        component: FieldComponentType.SCREEN_SELECT,
        label: 'Sign-in page (optional)',
      } as Attribute,
      text('href', 'Sign-in address (optional)', 'The sign-in page’s address, when it is not one of the pages listed.'),
      text('signInText', 'Sign-in words', 'What offers the sign-in, such as “Sign in to keep your designs on every device.”'),
      text('signInLabel', 'Sign-in button', 'The words on the sign-in button.'),
    ],
    props: { variant: 'outlined' },
  },
  {
    role: 'myDesigns',
    component: MyDesigns,
    displayName: 'My Designs',
    description: 
      'The designs the shopper saved: their account’s when they are signed in to your site, this device’s when not. Inside a Design Studio it lists this product’s, and opening one puts it back in the studio. On any other page, such as your account page, it lists every design, and opening one goes to the page it was made on.',
    iconPath: mdiFolderOutline.path,
    attributes: [
      text('heading', 'Heading', 'The heading above the list.'),
      text('openLabel', 'Open button', 'The words on each design’s button.'),
      {
        name: 'allowRename',
        description: 'Let the shopper give each design a name of their own.',
        component: FieldComponentType.SWITCH,
        label: 'Shoppers can rename?',
      } as Attribute,
      text('renameLabel', 'Rename button', 'The words on the button that names a design.'),
      {
        name: 'allowDelete',
        description: 'Let the shopper delete a design, after asking first. One in a cart or on an order only leaves their list.',
        component: FieldComponentType.SWITCH,
        label: 'Shoppers can delete?',
      } as Attribute,
      text('deleteLabel', 'Delete button', 'The words on the button that deletes a design.'),
      text('deleteQuestion', 'Delete question', 'What the shopper is asked first. Empty, it is “Delete” with the design’s name.'),
      text('deleteYesLabel', 'Delete, yes button', 'The words on the button that goes ahead.'),
      text('deleteNoLabel', 'Delete, no button', 'The words on the button that keeps the design.'),
      text('changesText', 'With changes', 'What marks the design being edited until its changes are saved, such as “Unsaved changes”.'),
      {
        name: 'showPictures',
        description: 'Show a small picture of each design beside its name.',
        component: FieldComponentType.SWITCH,
        label: 'Show pictures?',
      } as Attribute,
      text('limit', 'How many to list (optional)', 'List only this many, the newest first, with a button for the rest. Empty lists them all.'),
      {
        name: 'screenId',
        description: 'The page that lists every design, such as your account page. The button for the rest goes there. With no page, the button shows the rest right here.',
        component: FieldComponentType.SCREEN_SELECT,
        label: 'Page with every design (optional)',
      } as Attribute,
      text('href', 'Its address (optional)', 'That page’s address, when it is not one of the pages listed.'),
      text('allLabel', 'See all button', 'The words on the button for the rest, such as “See all my designs”.'),
      {
        name: 'designScreenId',
        description: 'Outside a Design Studio, the page every design opens on. Leave empty to open each one on the page it was made on. Pick a page only when that page has the studio for the product.',
        component: FieldComponentType.SCREEN_SELECT,
        label: 'Open designs on (optional)',
      } as Attribute,
      text('designHref', 'Open designs on, by address (optional)', 'That page’s address, when it is not one of the pages listed.'),
      text('emptyText', 'With no designs', 'Outside a Design Studio, what a signed-in shopper reads before they save a design.'),
    ],
    props: { allowRename: true, allowDelete: true, showPictures: true },
  },
  {
    role: 'undo',
    component: DesignUndo,
    displayName: 'Undo',
    description: 'Steps the design back one change: a letter typed, a color picked, a logo added or removed. Greyed out until there is a change.',
    iconPath: mdiUndo.path,
    commands: [STUDIO_COMMANDS.undo],
    attributes: [words('The button’s words.'), buttonStyle(), buttonSize],
    props: { variant: 'text' },
  },
  {
    role: 'startOver',
    component: DesignStartOver,
    displayName: 'Start Over',
    description:
      'Clears the design back to how the template starts it, so a shopper who made a mistake can begin again. Asks first; Undo brings the design back.',
    iconPath: mdiRestart.path,
    commands: [STUDIO_COMMANDS.startOver],
    attributes: [
      words('The button’s words.'),
      buttonStyle(),
      buttonSize,
      {
        name: 'confirm',
        description: 'Ask the shopper first, right where the button is.',
        component: FieldComponentType.SWITCH,
        label: 'Ask first?',
      } as Attribute,
      text('question', 'Question', 'What the shopper is asked, such as “Clear your design and start over?”.'),
      text('yesLabel', 'Yes button', 'The words on the button that clears the design.'),
      text('noLabel', 'No button', 'The words on the button that keeps it.'),
    ],
    props: { variant: 'text', confirm: true },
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

type PresetNode = { $id: null; componentId: string; pluginId: string; props: Record<string, unknown>; nodes?: PresetNode[] }

const node = (role: keyof typeof ROLES, props: Record<string, unknown> = {}, nodes?: PresetNode[]): PresetNode => ({
  $id: null,
  componentId: ROLES[role],
  pluginId: BUNDLE_ID,
  props,
  ...(nodes ? { nodes } : {}),
})

/*
 * The standard elements the layouts are built from (AGL-4310): a preset only
 * names them, so every piece it drops in is the site's own Grid, Stack or
 * Text element, styled by the theme and picked and changed like any other.
 */
const mui = (componentId: string, props: Record<string, unknown> = {}, nodes?: PresetNode[]): PresetNode => ({
  $id: null,
  componentId,
  pluginId: 'mui',
  props,
  ...(nodes ? { nodes } : {}),
})
const commerce = (componentId: string, props: Record<string, unknown> = {}, nodes?: PresetNode[]): PresetNode => ({
  $id: null,
  componentId,
  pluginId: 'commerce',
  props,
  ...(nodes ? { nodes } : {}),
})
const heading = (children: string, variant = 'h5') => mui('muiTypography', { variant, component: 'h2', children })
const note = (children: string) => mui('muiTypography', { variant: 'body2', color: 'text.secondary', children })

/** Undo, Start over and Save in a row that wraps on a phone. */
const actionsRow = () =>
  mui('muiStack', { direction: 'row', spacing: 1, useFlexGap: true, flexWrap: 'wrap' }, [
    node('undo', { variant: 'text' }),
    node('startOver', { variant: 'text', confirm: true }),
    node('save', { variant: 'outlined' }),
  ])

/** One side with its preview and its name under it (AGL-4312). */
const sideWithName = (viewName: string, previewProps: Record<string, unknown> = { showEmptyZones: true }) =>
  node('side', { viewName, followViews: true, clickToOpen: true }, [
    node('preview', previewProps),
    mui('muiTypography', { variant: 'overline', component: 'p', align: 'center', children: viewName }),
  ])

/** A short list beside the design; the rest are one press away (AGL-4348). */
const myDesigns = () => node('myDesigns', { allowRename: true, allowDelete: true, showPictures: true, limit: '3' })

/** The studio as it drops in: every piece inside, ready to rearrange. */
const STUDIO_CHILDREN = [
  node('views'),
  node('preview', { showEmptyZones: true }),
  node('fields', { show: 'view' }),
  node('rights'),
  node('checklist'),
  actionsRow(),
  myDesigns(),
]

/** The preview on one side, everything the shopper fills in on the other; stacked on a phone. */
const sideBySide = (): PresetNode[] => [
  mui('muiGrid', { container: true, spacing: 4 }, [
    mui('muiGrid', { size: 'xs:12 md:6' }, [
      mui('muiStack', { spacing: 2 }, [node('preview', { showEmptyZones: true }), node('views', { fullWidth: true })]),
    ]),
    mui('muiGrid', { size: 'xs:12 md:6' }, [
      mui('muiStack', { spacing: 3 }, [
        heading('Make it yours'),
        note('Add your name, number, logos and colors. The picture changes as you go.'),
        node('fields', { show: 'all' }),
        node('rights'),
        node('checklist', { heading: 'Before you add it to your cart' }),
        actionsRow(),
        myDesigns(),
      ]),
    ]),
  ]),
]

/** One column, the picture first: made for phones and narrow sections. */
const stacked = (): PresetNode[] => [
  mui('muiStack', { spacing: 2 }, [
    node('preview', { showEmptyZones: true }),
    node('views', { fullWidth: true, size: 'medium' }),
    node('fields', { show: 'view' }),
    node('rights'),
    node('checklist'),
    actionsRow(),
    node('summary', { heading: 'Your design' }),
  ]),
]

interface Layout {
  key: string
  displayName: string
  description: string
  iconPath: string
  data: PresetNode
}

/** The ready-made layouts offered beside each element's own preset. */
function layoutsFor(element: Element): Layout[] {
  if (element.role === 'studio') {
    return [
      {
        key: 'side-by-side',
        displayName: 'Design Studio: side by side',
        description: 'The picture on one side and the fields on the other, stacked on a phone',
        iconPath: mdiViewSplitVertical.path,
        data: node('studio', { autoSave: true }, sideBySide()),
      },
      {
        key: 'stacked',
        displayName: 'Design Studio: one column',
        description: 'The picture first, then the fields and buttons: made for phones and narrow sections',
        iconPath: mdiPaletteOutline.path,
        data: node('studio', { autoSave: true }, stacked()),
      },
      {
        key: 'product-designer',
        displayName: 'Product designer with Add to cart',
        description: 'A Product with the studio side by side, its name, price and Add to cart: drop it on a product page',
        iconPath: mdiPaletteOutline.path,
        data: commerce('commerce-product', {}, [
          mui('muiStack', { spacing: 3 }, [
            commerce('product-name'),
            commerce('product-price'),
            node('studio', { autoSave: true }, sideBySide()),
            commerce('product-choices', { style: 'cards' }),
            commerce('product-add-to-cart'),
          ]),
        ]),
      },
    ]
  }
  if (element.role === 'views') {
    return [
      {
        key: 'all-sides',
        displayName: 'Every side, with All and side buttons',
        description: 'Side buttons with All first, over the front and back side by side; add a Design Side for each other side',
        iconPath: mdiViewCarouselOutline.path,
        data: mui('muiStack', { spacing: 2 }, [
          node('views', { allLabel: 'All', size: 'small' }),
          mui('muiGrid', { container: true, spacing: 3 }, [
            mui('muiGrid', { size: 'xs:12 sm:6' }, [sideWithName('Front', { showEmptyZones: true, sampleWords: true })]),
            mui('muiGrid', { size: 'xs:12 sm:6' }, [sideWithName('Back', { showEmptyZones: true, sampleWords: true })]),
          ]),
        ]),
      },
    ]
  }
  if (element.role === 'startOver') {
    return [
      {
        key: 'actions',
        displayName: 'Design buttons: Undo, Start over, Save',
        description: 'The three buttons a shopper uses to fix a mistake or keep a design, in one row',
        iconPath: mdiRestart.path,
        data: actionsRow(),
      },
    ]
  }
  return []
}

const TAGS = ['customize', 'personalize', 'design', 'jersey', 'wrap', 'print', 'logo', 'undo', 'start over', 'reset']

function presetsFor(element: Element): Aglyn.PresetSchema[] {
  const own = {
    $id: presetId(ROLES[element.role]),
    type: NodeType.PRESET,
    displayName: element.displayName,
    pluginId: BUNDLE_ID,
    description: element.description.split('. ')[0],
    category: ComponentCategory.INPUT,
    icon: icon(element.iconPath),
    tags: TAGS,
    data:
      element.role === 'studio'
        ? node('studio', element.props ?? {}, STUDIO_CHILDREN)
        : element.role === 'side'
          ? sideWithName('Front')
          : node(element.role, element.props ?? {}),
  } as Aglyn.PresetSchema
  const layouts = layoutsFor(element).map(
    (layout) =>
      ({
        $id: `${presetId(ROLES[element.role])}.${layout.key}`,
        type: NodeType.PRESET,
        displayName: layout.displayName,
        pluginId: BUNDLE_ID,
        description: layout.description,
        category: ComponentCategory.INPUT,
        icon: icon(layout.iconPath),
        tags: TAGS,
        data: layout.data,
      }) as Aglyn.PresetSchema,
  )
  return [own, ...layouts]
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
