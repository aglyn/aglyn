/**
 * @license
 * Copyright 2026 Aglyn LLC
 * SPDX-License-Identifier: Apache-2.0
 */

import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import sharp from 'sharp'

/**
 * The Design Studio for the native apps' seeded stack (AGL-4305): the bundle
 * installed on the site, three templates a member built (a team tee whose front
 * follows the shirt's Color, a name mug, and a draft that uses every setting a
 * template has, most of which only the console edits: AGL-4354), and one order whose line carries
 * a shopper's design, so the app's Design Studio page and the order page's
 * Open design / Download print pack have something real to show.
 *
 * The install is a site pin (`hosts/{site}/installs/{listing}`) on a version
 * doc that answers as a signed realm release, which is all the console's
 * realm join (`getRealmPluginInstalls`) and the plugin-storage gate
 * (`sitePluginAllowed`) read. No bundle bytes exist for it: the local console
 * cannot run the bundle's own site elements, and nothing here pretends to.
 *
 * Records and files are in the platform's plugin storage shapes
 * (`libs/tenant/data/admin/src/lib/server/plugin-storage.ts`): the record in
 * `hosts/{site}/pluginRecords/{id}`, its files in the emulator's bucket under
 * `hosts/{site}/private/uploads/plugin-aglyn_design-studio/{id}/{file}`. The
 * artwork is small SVG written here; every value is made up.
 */

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

const PLUGIN_ID = 'aglyn.design-studio'
const MANIFEST_ID = 'design-studio'
const LISTING_ID = 'seed-listing-design-studio'
const VERSION = '0.3.0'
const PURPOSE = 'plugin-aglyn_design-studio'

const TEE_TEMPLATE = 'seedDesignTemplateTee0001'
const MUG_TEMPLATE = 'seedDesignTemplateMug0001'
const EVERY_TEMPLATE = 'seedDesignTemplateEvery01'
const DESIGN = 'seedDesignRiley7Order01099'
const ORDER_NUMBER = 1099

const shirt = (fill, stroke) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 1400"><rect width="1200" height="1400" fill="#f4f1ea"/>` +
  `<path id="body" d="M380 120 L250 170 L60 400 L220 520 L300 440 L300 1300 L900 1300 L900 440 L980 520 L1140 400 L950 170 L820 120 Q600 260 380 120 Z" fill="${fill}" stroke="${stroke}" stroke-width="8"/></svg>`

const ARTWORK = {
  'tee-front-white': shirt('#ffffff', '#9ca3af'),
  'tee-front-black': shirt('#1f2937', '#111827'),
  'tee-back': shirt('#ffffff', '#9ca3af'),
  'mug-wrap':
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 850 350"><rect width="850" height="350" fill="#fbf7ef"/>` +
    `<rect id="band" x="0" y="290" width="850" height="60" fill="#2f6b4f"/></svg>`,
  // The shopper's saved picture: the back of a black tee with RILEY 7 on it.
  preview: shirt('#1f2937', '#111827').replace(
    '</svg>',
    `<text x="600" y="420" font-family="Helvetica, Arial, sans-serif" font-size="150" font-weight="700" fill="#ffffff" text-anchor="middle">RILEY</text>` +
      `<text x="600" y="860" font-family="Helvetica, Arial, sans-serif" font-size="400" font-weight="700" fill="#2f6b4f" stroke="#ffffff" stroke-width="12" text-anchor="middle">7</text></svg>`,
  ),
}

const TEAM_PALETTE = {
  id: 'team',
  name: 'Team colors',
  colors: [
    { name: 'Charcoal', hex: '#1f2937' },
    { name: 'Juniper green', hex: '#2f6b4f' },
    { name: 'White', hex: '#ffffff' },
  ],
}

/** The team palette's values, by name, for the saved design below (it picks from this palette). */
const TEAM_HEX = Object.fromEntries(TEAM_PALETTE.colors.map(({ name, hex }) => [name, hex]))

const MUG_PALETTE = {
  id: 'mug',
  name: 'Mug colors',
  colors: [
    { name: 'Juniper green', hex: '#2f6b4f' },
    { name: 'Terracotta', hex: '#c0613f' },
    { name: 'Charcoal', hex: '#1f2937' },
  ],
}

const TEE = {
  name: 'Team tee',
  productIds: ['p-design-tee'],
  views: [
    {
      id: 'front',
      name: 'Front',
      artworkFileId: 'tee-front-white',
      widthIn: 12,
      heightIn: 14,
      bleedIn: 0.125,
      artworkByChoice: {
        option: 'Color',
        files: { White: 'tee-front-white', Black: 'tee-front-black' },
      },
    },
    {
      id: 'back',
      name: 'Back',
      artworkFileId: 'tee-back',
      widthIn: 12,
      heightIn: 14,
      bleedIn: 0.125,
    },
  ],
  zones: [
    {
      id: 'logo',
      viewId: 'front',
      kind: 'logo',
      label: 'Team logo',
      x: 0.36,
      y: 0.2,
      width: 0.28,
      height: 0.18,
      rotation: 0,
      required: false,
      maxLogos: 1,
    },
    {
      id: 'name',
      viewId: 'back',
      kind: 'text',
      label: 'Name on the back',
      x: 0.2,
      y: 0.2,
      width: 0.6,
      height: 0.12,
      rotation: 0,
      required: true,
      maxLength: 12,
      paletteId: 'team',
      placeholder: 'RILEY',
      defaultColor: '#1f2937',
    },
    {
      id: 'number',
      viewId: 'back',
      kind: 'number',
      label: 'Number',
      x: 0.3,
      y: 0.36,
      width: 0.4,
      height: 0.32,
      rotation: 0,
      required: true,
      maxLength: 2,
      paletteId: 'team',
      placeholder: '7',
      outline: true,
      defaultColor: '#2f6b4f',
      defaultOutline: '#ffffff',
    },
  ],
  palettes: [TEAM_PALETTE],
  requireLogoRights: true,
}

const MUG = {
  name: 'Name mug',
  productIds: ['p-design-mug'],
  views: [
    {
      id: 'wrap',
      name: 'Wrap',
      artworkFileId: 'mug-wrap',
      widthIn: 8.5,
      heightIn: 3.5,
      bleedIn: 0.0625,
    },
  ],
  zones: [
    {
      id: 'line',
      viewId: 'wrap',
      kind: 'text',
      label: 'Name or a short line',
      x: 0.1,
      y: 0.25,
      width: 0.8,
      height: 0.4,
      rotation: 0,
      required: true,
      maxLength: 24,
      paletteId: 'mug',
      placeholder: 'Good morning, Sam',
      defaultColor: '#1f2937',
    },
    {
      id: 'band',
      viewId: 'wrap',
      kind: 'color',
      label: 'Band color',
      x: 0,
      y: 0,
      width: 1,
      height: 1,
      rotation: 0,
      required: false,
      paletteId: 'mug',
      fillTargets: ['band'],
    },
  ],
  palettes: [MUG_PALETTE],
  requireLogoRights: false,
}

/** The fixture the native suites keep whole through an edit; its artwork is the tee's. */
const EVERY_FIELD = JSON.parse(
  readFileSync(
    new URL(
      '../../../libs/plugins/design-studio/src/lib/model/template-every-field.fixture.json',
      import.meta.url,
    ),
    'utf8',
  ),
)

export async function seedDesignStudio({
  put,
  putObject,
  uid,
  hostId,
  now: date,
  nameSearchFields,
}) {
  const now = date.getTime()

  // The release the site pins: a signed realm version of the bundle (no bytes behind it locally).
  await put(`marketplaceListings/${LISTING_ID}/pluginVersions/${VERSION}`, {
    sha256: createHash('sha256')
      .update(`seed:${LISTING_ID}:${VERSION}`)
      .digest('hex'),
    signature: 'seed-signature-not-verifiable',
    trust: 'realm',
    identity: PLUGIN_ID,
    manifest: {
      id: MANIFEST_ID,
      name: 'Design Studio',
      version: VERSION,
      hostAbi: 1,
      contributes: {
        console: {
          routes: ['/design-studio'],
          shell: true,
          slots: ['orderLine'],
        },
      },
    },
    createdAtMs: now - 20 * DAY,
  })
  await put(`hosts/${hostId}/installs/${LISTING_ID}`, {
    version: VERSION,
    listingId: LISTING_ID,
    installedAtMs: now - 14 * DAY,
    installedBy: uid,
  })

  // Two products the templates are for: a tee with Color and Size, and a mug.
  const products = [
    {
      id: 'p-design-tee',
      name: 'Custom Team Tee',
      sku: 'TEE-TEAM',
      price: 26,
      options: [
        { name: 'Color', values: ['White', 'Black'] },
        { name: 'Size', values: ['S', 'M', 'L', 'XL'] },
      ],
    },
    {
      id: 'p-design-mug',
      name: 'Custom Name Mug',
      sku: 'MUG-NAME',
      price: 22,
      options: [],
    },
  ]
  for (const product of products) {
    const variants = product.options.length
      ? product.options[0].values.flatMap((color) =>
          product.options[1].values.map((size) => ({
            id: `${color}-${size}`.toLowerCase(),
            sku: `${product.sku}-${color[0]}${size}`,
            options: { Color: color, Size: size },
            priceUsd: product.price,
            inventory: 20,
          })),
        )
      : [
          {
            id: 'default',
            sku: product.sku,
            options: {},
            priceUsd: product.price,
            inventory: 30,
          },
        ]
    await put(`hosts/${hostId}/products/${product.id}`, {
      ...nameSearchFields(product.name),
      slug: product.id.slice(2),
      type: 'physical',
      status: 'active',
      options: product.options,
      variants,
      skus: variants.map((variant) => variant.sku.toLowerCase()),
      inventory: variants.reduce((sum, variant) => sum + variant.inventory, 0),
      priceFromCents: Math.round(product.price * 100),
      deletedAt: null,
      createdAtMs: now - 14 * DAY,
      updatedAtMs: now - 2 * DAY,
    })
  }

  // The shopper's saved picture is a PNG, as the studio saves it (`preview.png`); the template artwork stays SVG.
  const upload = async (recordId, fileId, name) => {
    const svg = Buffer.from(ARTWORK[fileId], 'utf8')
    const png = name.endsWith('.png')
    const bytes = png ? await sharp(svg).resize(600).png().toBuffer() : svg
    const contentType = png ? 'image/png' : 'image/svg+xml'
    if (putObject)
      await putObject(
        `hosts/${hostId}/private/uploads/${PURPOSE}/${recordId}/${fileId}`,
        bytes,
        contentType,
      )
    return [
      fileId,
      {
        name,
        contentType,
        size: bytes.length,
        uploadedAtMs: now - 10 * DAY,
      },
    ]
  }
  const record = (data, files, extra) => ({
    pluginId: PLUGIN_ID,
    data,
    files: Object.fromEntries(files),
    line: null,
    createdAtMs: now - 10 * DAY,
    updatedAtMs: now - 3 * DAY,
    ...extra,
  })

  // The templates a member built: staff records, published so the site offers them.
  const staff = {
    collection: 'templates',
    staff: true,
    published: true,
    createdBy: uid,
    updatedBy: uid,
  }
  await put(
    `hosts/${hostId}/pluginRecords/${TEE_TEMPLATE}`,
    record(
      TEE,
      [
        await upload(TEE_TEMPLATE, 'tee-front-white', 'tee-front-white.svg'),
        await upload(TEE_TEMPLATE, 'tee-front-black', 'tee-front-black.svg'),
        await upload(TEE_TEMPLATE, 'tee-back', 'tee-back.svg'),
      ],
      staff,
    ),
  )
  await put(
    `hosts/${hostId}/pluginRecords/${MUG_TEMPLATE}`,
    record(
      MUG,
      [await upload(MUG_TEMPLATE, 'mug-wrap', 'mug-wrap.svg')],
      staff,
    ),
  )
  await put(
    `hosts/${hostId}/pluginRecords/${EVERY_TEMPLATE}`,
    record(
      EVERY_FIELD,
      [
        await upload(EVERY_TEMPLATE, 'tee-front-white', 'tee-front-white.svg'),
        await upload(EVERY_TEMPLATE, 'tee-front-black', 'tee-front-black.svg'),
        await upload(EVERY_TEMPLATE, 'tee-back', 'tee-back.svg'),
      ],
      { ...staff, published: false },
    ),
  )

  // A shopper's design, bought: the record the order line names, locked by its checkout.
  const summary = [
    'Color: Black',
    'Size: M',
    'Name on the back: RILEY',
    'Number: 7',
  ]
  const preview = await upload(DESIGN, 'preview', 'preview.png')
  await put(
    `hosts/${hostId}/pluginRecords/${DESIGN}`,
    record(
      {
        templateId: TEE_TEMPLATE,
        productId: 'p-design-tee',
        choices: { Color: 'Black', Size: 'M' },
        values: {
          name: { text: 'RILEY', color: TEAM_HEX.White },
          number: { text: '7', color: TEAM_HEX['Juniper green'], outline: TEAM_HEX.White },
        },
        logoRights: false,
        title: 'Riley #7',
      },
      [preview],
      {
        collection: 'designs',
        staff: false,
        published: false,
        ownerKeyHash: createHash('sha256')
          .update('plugin-record:seed-shopper-key-not-secret-000000000')
          .digest('hex'),
        line: {
          productId: 'p-design-tee',
          title: 'Custom design',
          summary,
          previewFileId: 'preview',
        },
        lockedAtMs: now - 2 * DAY,
        lockedBy: `seed-checkout-${ORDER_NUMBER}`,
      },
    ),
  )

  const unitAmountCents = 2600
  const itemsCents = unitAmountCents
  const shippingCents = 599
  const taxCents = Math.round(itemsCents * 0.0825)
  const totalCents = itemsCents + shippingCents + taxCents
  const name = 'Riley Okafor'
  const email = 'riley.okafor@example.test'
  await put(`hosts/${hostId}/orders/o-${ORDER_NUMBER}`, {
    number: ORDER_NUMBER,
    status: 'paid',
    channel: 'online',
    customerName: name,
    customerEmail: email,
    searchTokens: [
      'riley',
      'okafor',
      'riley.okafor@example.test',
      String(ORDER_NUMBER),
    ],
    productIds: ['p-design-tee'],
    lineItems: [
      {
        productId: 'p-design-tee',
        variantId: 'black-m',
        name: 'Custom Team Tee',
        variantLabel: 'Black / M',
        quantity: 1,
        unitAmountCents,
        productType: 'physical',
        requiresShipping: true,
        sku: 'TEE-TEAM-BM',
        extensions: [
          {
            pluginId: PLUGIN_ID,
            ref: DESIGN,
            title: 'Custom design',
            summary,
            previewUrl: `/api/plugin-storage/file?hostId=${hostId}&record=${DESIGN}&file=preview`,
            files: [
              {
                name: preview[1].name,
                contentType: preview[1].contentType,
                size: preview[1].size,
              },
            ],
          },
        ],
      },
    ],
    totals: {
      itemsCents,
      shippingCents,
      taxCents,
      discountCents: 0,
      totalCents,
      feeCents: Math.round(totalCents * 0.029) + 30,
    },
    shippingAddress: {
      name,
      line1: '100 Main St',
      city: 'Austin',
      state: 'TX',
      postalCode: '78701',
      country: 'US',
    },
    paymentIntentId: `pi_demo_${ORDER_NUMBER}`,
    livemode: true,
    createdAtMs: now - 2 * DAY - 3 * HOUR,
  })

  return `Design Studio installed (${LISTING_ID}), 3 templates, order ${ORDER_NUMBER} with a design${putObject ? '' : ' (no artwork files: run with --storage)'}`
}
