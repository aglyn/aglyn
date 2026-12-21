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

/*==========================================
 * THE STORE AS WOOCOMMERCE DESCRIBES ITSELF.
 *
 * What apps read when they first connect, to decide the store is a
 * WooCommerce store they can work with: the WordPress REST index
 * (`/wp-json/`), the `wc/v3` namespace index, `system_status`, the general
 * settings (currency, units, address), and the webhooks they register. Every
 * store here sells in US dollars with weights in grams, the unit the store
 * keeps them in, and reports UTC, so dates need no conversion. The weight
 * unit is answered wherever WooCommerce answers it, `settings/products`
 * included: an app that can't read it guesses, and its guess may be wrong.
 *=========================================*/

import { PLATFORM_BRAND_NAME } from '@aglyn/aglyn/app-utils/platform-brand'
import { randomBytes } from 'node:crypto'
import type { WooRequestContext } from './woo-context'
import { readWebhooks, type StoredWebhook, writeWebhooks } from './woo-meta'
import { readWooPage, WOO_NAMESPACES, WOO_REPORTED_VERSION, wooDate, wooError, wooInvalidId, wooPaged, WP_REPORTED_VERSION } from './woo-shapes'

export interface WooStoreFacts {
  name: string
  origin: string
  address?: { line1?: string; line2?: string; city?: string; state?: string; postalCode?: string; country?: string }
}

/** `GET /wp-json/`: the WordPress REST index, with the namespaces this store answers. */
export function wpJsonIndex(store: WooStoreFacts): Response {
  return Response.json({
    name: store.name,
    description: '',
    url: store.origin,
    home: store.origin,
    gmt_offset: 0,
    timezone_string: 'UTC',
    namespaces: [...WOO_NAMESPACES],
    authentication: [],
    routes: Object.fromEntries(
      WOO_NAMESPACES.map((namespace) => [`/${namespace}`, { namespace, methods: ['GET'], endpoints: [{ methods: ['GET'], args: {} }] }]),
    ),
    _links: { help: [{ href: 'https://docs.aglyn.com' }] },
  })
}

const WC_V3_ROUTES = [
  '/wc/v3/products',
  '/wc/v3/products/(?P<id>[\\d]+)',
  '/wc/v3/products/batch',
  '/wc/v3/products/(?P<product_id>[\\d]+)/variations',
  '/wc/v3/products/(?P<product_id>[\\d]+)/variations/(?P<id>[\\d]+)',
  '/wc/v3/products/(?P<product_id>[\\d]+)/variations/batch',
  '/wc/v3/products/categories',
  '/wc/v3/orders',
  '/wc/v3/orders/(?P<id>[\\d]+)',
  '/wc/v3/orders/(?P<order_id>[\\d]+)/notes',
  '/wc/v3/orders/(?P<order_id>[\\d]+)/shipment-trackings',
  '/wc/v3/webhooks',
  '/wc/v3/webhooks/(?P<id>[\\d]+)',
  '/wc/v3/system_status',
  '/wc/v3/settings',
  '/wc/v3/settings/general',
  '/wc/v3/data/currencies/current',
]

/** `GET /wp-json/wc/v3`: the namespace index. */
export function wcNamespaceIndex(namespace: string): Response {
  return Response.json({
    namespace,
    routes: Object.fromEntries(
      WC_V3_ROUTES.map((route) => [route.replace('/wc/v3', `/${namespace}`), { namespace, methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] }]),
    ),
  })
}

function generalSettings(store: WooStoreFacts) {
  const address = store.address ?? {}
  const setting = (id: string, label: string, value: string) => ({ id, label, description: '', type: 'text', default: '', value })
  return [
    setting('woocommerce_store_address', 'Address line 1', String(address.line1 ?? '')),
    setting('woocommerce_store_address_2', 'Address line 2', String(address.line2 ?? '')),
    setting('woocommerce_store_city', 'City', String(address.city ?? '')),
    setting('woocommerce_default_country', 'Country / State', [address.country, address.state].filter(Boolean).join(':') || 'US'),
    setting('woocommerce_store_postcode', 'Postcode / ZIP', String(address.postalCode ?? '')),
    setting('woocommerce_currency', 'Currency', 'USD'),
    setting('woocommerce_currency_pos', 'Currency position', 'left'),
    setting('woocommerce_price_thousand_sep', 'Thousand separator', ','),
    setting('woocommerce_price_decimal_sep', 'Decimal separator', '.'),
    setting('woocommerce_price_num_decimals', 'Number of decimals', '2'),
    setting('woocommerce_weight_unit', 'Weight unit', 'g'),
    setting('woocommerce_dimension_unit', 'Dimensions unit', 'cm'),
    setting('woocommerce_calc_taxes', 'Enable taxes', 'yes'),
  ]
}

function systemStatus(store: WooStoreFacts) {
  return {
    environment: {
      home_url: store.origin,
      site_url: store.origin,
      version: WOO_REPORTED_VERSION,
      wp_version: WP_REPORTED_VERSION,
      wp_multisite: false,
      wp_memory_limit: 268435456,
      wp_debug_mode: false,
      wp_cron: true,
      language: 'en_US',
      external_object_cache: null,
      server_info: PLATFORM_BRAND_NAME,
      php_version: '8.3',
      max_upload_size: 10485760,
      default_timezone: 'UTC',
      remote_post_successful: true,
      remote_get_successful: true,
      secure_connection: true,
      hide_errors: true,
    },
    database: { wc_database_version: WOO_REPORTED_VERSION },
    active_plugins: [
      { plugin: 'woocommerce/woocommerce.php', name: 'WooCommerce', version: WOO_REPORTED_VERSION, url: 'https://woocommerce.com', author_name: 'Automattic', network_activated: false },
    ],
    inactive_plugins: [],
    dropins_mu_plugins: { dropins: [], mu_plugins: [] },
    theme: { name: PLATFORM_BRAND_NAME, version: '1', has_woocommerce_support: true, has_woocommerce_file: false, has_outdated_templates: false, overrides: [] },
    settings: {
      api_enabled: true,
      force_ssl: true,
      currency: 'USD',
      currency_symbol: '$',
      currency_position: 'left',
      thousand_separator: ',',
      decimal_separator: '.',
      number_of_decimals: 2,
      geolocation_enabled: false,
      taxonomies: { external: 'external', grouped: 'grouped', simple: 'simple', variable: 'variable' },
      product_visibility_terms: {},
      woocommerce_com_connected: 'no',
    },
    security: { secure_connection: true, hide_errors: true },
    pages: [],
    post_type_counts: [],
  }
}

function shapeWebhook(hook: StoredWebhook) {
  const [resource, event] = hook.topic.split('.')
  return {
    id: hook.id,
    name: hook.name,
    status: hook.status,
    topic: hook.topic,
    resource: resource ?? '',
    event: event ?? '',
    hooks: [],
    delivery_url: hook.delivery_url,
    date_created: wooDate(hook.atMs),
    date_created_gmt: wooDate(hook.atMs),
    date_modified: wooDate(hook.atMs),
    date_modified_gmt: wooDate(hook.atMs),
  }
}

/**
 * `webhooks…`: registered, listed, changed and deleted as WooCommerce does.
 * Order topics are delivered from the store's order events
 * (`woo-webhooks.ts`); a hook saved active is pinged first, as WooCommerce
 * pings it.
 */
async function webhooks(ctx: WooRequestContext, raw: string | undefined): Promise<Response | null> {
  const method = ctx.request.method
  const list = await readWebhooks(ctx.api.firestore, ctx.hostId)
  if (raw === undefined) {
    if (method === 'GET') return wooPaged(list.map(shapeWebhook), readWooPage(ctx.url.searchParams))
    if (method !== 'POST') return null
    const topic = typeof ctx.body['topic'] === 'string' ? ctx.body['topic'] : ''
    const deliveryUrl = typeof ctx.body['delivery_url'] === 'string' ? ctx.body['delivery_url'] : ''
    if (!/^[a-z_]+\.[a-z_]+$/.test(topic) || !/^https:\/\/\S+$/.test(deliveryUrl)) {
      return wooError(400, 'woocommerce_rest_invalid_param', 'A webhook needs a topic such as order.created and an https delivery_url.')
    }
    const hook: StoredWebhook = {
      id: list.reduce((max, entry) => Math.max(max, entry.id), 0) + 1,
      name: typeof ctx.body['name'] === 'string' ? ctx.body['name'].slice(0, 120) : topic,
      status: 'active',
      topic,
      delivery_url: deliveryUrl.slice(0, 2048),
      secret: typeof ctx.body['secret'] === 'string' ? ctx.body['secret'].slice(0, 200) : randomBytes(16).toString('hex'),
      atMs: Date.now(),
      grantId: ctx.grantId,
      source: ctx.origin,
    }
    if (typeof ctx.body['status'] === 'string' && ['active', 'paused', 'disabled'].includes(ctx.body['status'])) hook.status = ctx.body['status']
    await writeWebhooks(ctx.api.firestore, ctx.hostId, [...list, hook])
    const ping = hook.status === 'active' ? await (await import('./woo-webhooks')).pingWooWebhook(hook, ctx.origin) : null
    ctx.note({ webhookTopic: topic, webhookPing: ping ? ping.status ?? ping.error : null })
    return Response.json(shapeWebhook(hook), { status: 201 })
  }
  const hook = list.find((entry) => entry.id === Number(raw))
  if (!hook) return wooInvalidId('webhook')
  if (method === 'GET') return Response.json(shapeWebhook(hook))
  if (method === 'DELETE') {
    await writeWebhooks(ctx.api.firestore, ctx.hostId, list.filter((entry) => entry !== hook))
    return Response.json(shapeWebhook(hook))
  }
  if (method === 'PUT' || method === 'PATCH' || method === 'POST') {
    const next = {
      ...hook,
      ...(typeof ctx.body['status'] === 'string' ? { status: ctx.body['status'] } : {}),
      ...(typeof ctx.body['delivery_url'] === 'string' && /^https:\/\/\S+$/.test(ctx.body['delivery_url']) ? { delivery_url: ctx.body['delivery_url'] } : {}),
    }
    await writeWebhooks(ctx.api.firestore, ctx.hostId, list.map((entry) => (entry === hook ? next : entry)))
    return Response.json(shapeWebhook(next))
  }
  return null
}

/** The system routes under `/wc/v3`. `null` when the route is not one. */
export async function handleWooSystem(ctx: WooRequestContext, store: WooStoreFacts): Promise<Response | null> {
  const [first, second, third] = ctx.segments
  const get = ctx.request.method === 'GET'
  if (first === 'system_status' && second === undefined && get) return Response.json(systemStatus(store))
  if (first === 'settings' && get) {
    if (second === undefined) {
      return Response.json([
        { id: 'general', label: 'General', description: '', parent_id: '', sub_groups: [] },
        { id: 'products', label: 'Products', description: '', parent_id: '', sub_groups: [] },
      ])
    }
    if (second === 'general') {
      const settings = generalSettings(store)
      if (third === undefined) return Response.json(settings)
      const one = settings.find((setting) => setting.id === third)
      return one ? Response.json(one) : wooError(404, 'rest_setting_setting_invalid', 'Invalid setting.')
    }
    if (second === 'products') {
      const settings = generalSettings(store).filter((setting) => /weight|dimension/.test(setting.id))
      if (third === undefined) return Response.json(settings)
      const one = settings.find((setting) => setting.id === third)
      return one ? Response.json(one) : wooError(404, 'rest_setting_setting_invalid', 'Invalid setting.')
    }
  }
  if (first === 'data' && second === 'currencies' && third === 'current' && get) {
    return Response.json({ code: 'USD', name: 'United States (US) dollar', symbol: '$' })
  }
  if ((first === 'taxes' || first === 'payment_gateways' || first === 'shipping_methods' || first === 'customers') && second === undefined && get) {
    return wooPaged([], readWooPage(ctx.url.searchParams))
  }
  if (first === 'shipping' && second === 'zones' && third === undefined && get) return Response.json([])
  if (first === 'webhooks' && ctx.segments.length <= 2) return webhooks(ctx, second)
  return null
}
