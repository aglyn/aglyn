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

import {
  buildWooReturnUrl,
  generateWooCredentials,
  hashWooSecret,
  isWooConsumerKeyFormat,
  isWooConsumerSecretFormat,
  readWooCredentials,
  sameDigest,
  scopesForWooPermissions,
  validateWooAuthorizeRequest,
  wooConsentUrl,
  wooKeyIdFor,
  wooPermissionsOf,
} from './woo-connect'

const valid = {
  app_name: 'Print Shop',
  scope: 'read_write',
  user_id: 'store-42',
  return_url: 'https://app.example.com/stores/return',
  callback_url: 'https://api.example.com/woo/callback',
}

describe('WooCommerce credentials', () => {
  it('mints ck_/cs_ pairs in the shape WooCommerce uses, never the same twice', () => {
    const a = generateWooCredentials()
    const b = generateWooCredentials()
    expect(a.consumerKey).toMatch(/^ck_[0-9a-f]{40}$/)
    expect(a.consumerSecret).toMatch(/^cs_[0-9a-f]{40}$/)
    expect(isWooConsumerKeyFormat(a.consumerKey)).toBe(true)
    expect(isWooConsumerSecretFormat(a.consumerSecret)).toBe(true)
    expect(isWooConsumerKeyFormat(a.consumerSecret)).toBe(false)
    expect(a.consumerKey).not.toBe(b.consumerKey)
  })

  it('compares digests, not secrets', () => {
    const digest = hashWooSecret('cs_abc')
    expect(digest).not.toContain('cs_abc')
    expect(sameDigest(digest, hashWooSecret('cs_abc'))).toBe(true)
    expect(sameDigest(digest, hashWooSecret('cs_abd'))).toBe(false)
    expect(sameDigest(digest, 'short')).toBe(false)
  })

  it('reads HTTP Basic first, then the query parameters', () => {
    const basic = new Headers({ authorization: `Basic ${Buffer.from('ck_1:cs_2').toString('base64')}` })
    expect(readWooCredentials(basic, new URLSearchParams())).toEqual({ consumerKey: 'ck_1', consumerSecret: 'cs_2', via: 'basic' })
    expect(readWooCredentials(new Headers(), new URLSearchParams('consumer_key=ck_3&consumer_secret=cs_4'))).toEqual({
      consumerKey: 'ck_3',
      consumerSecret: 'cs_4',
      via: 'query',
    })
    expect(readWooCredentials(new Headers(), new URLSearchParams('consumer_key=ck_3'))).toBeNull()
  })
})

describe('WooCommerce permissions', () => {
  it('grants only products and orders, and writes only when asked', () => {
    expect(scopesForWooPermissions('read')).toEqual(['products:read', 'orders:read'])
    expect(scopesForWooPermissions('read_write')).toEqual(['products:read', 'orders:read', 'products:write', 'orders:write'])
    expect(scopesForWooPermissions('write')).toContain('orders:write')
    expect(wooPermissionsOf(['products:read', 'orders:read'])).toBe('read')
    expect(wooPermissionsOf(scopesForWooPermissions('write'))).toBe('read_write')
  })
})

describe('validateWooAuthorizeRequest', () => {
  it('accepts WooCommerce’s five parameters', () => {
    const result = validateWooAuthorizeRequest(valid)
    expect(result).toEqual({
      ok: true,
      request: {
        appName: 'Print Shop',
        permissions: 'read_write',
        userId: 'store-42',
        returnUrl: 'https://app.example.com/stores/return',
        callbackUrl: 'https://api.example.com/woo/callback',
      },
    })
  })

  it.each([
    ['no app name', { app_name: '' }],
    ['an unknown scope', { scope: 'admin' }],
    ['no user id', { user_id: '' }],
    ['a return address that is not the web', { return_url: 'javascript:alert(1)' }],
    ['a plain-HTTP callback', { callback_url: 'http://api.example.com/cb' }],
    ['a callback with credentials in it', { callback_url: 'https://user:pass@api.example.com/cb' }],
  ])('refuses %s', (_label, change) => {
    expect(validateWooAuthorizeRequest({ ...valid, ...change }).ok).toBe(false)
  })

  it('refuses an app that names itself as the platform', () => {
    expect(validateWooAuthorizeRequest({ ...valid, app_name: 'Aglyn' }).ok).toBe(false)
  })
})

describe('the addresses around an approval', () => {
  it('sends the app back with success and its user id', () => {
    const back = new URL(buildWooReturnUrl('https://app.example.com/r?x=1', true, 'store-42'))
    expect(back.searchParams.get('success')).toBe('1')
    expect(back.searchParams.get('user_id')).toBe('store-42')
    expect(back.searchParams.get('x')).toBe('1')
    expect(new URL(buildWooReturnUrl('https://app.example.com/r', false, 's')).searchParams.get('success')).toBe('0')
  })

  it('carries only the site and the five parameters to the console', () => {
    const search = new URLSearchParams({ ...valid, consumer_secret: 'leak' })
    const url = new URL(wooConsentUrl('https://app.aglyn.com', 'host1', search))
    expect(url.pathname).toBe('/oauth/woocommerce')
    expect(url.searchParams.get('site')).toBe('host1')
    expect(url.searchParams.get('app_name')).toBe('Print Shop')
    expect(url.searchParams.has('consumer_secret')).toBe(false)
  })

  it('gives each link a stable positive integer key id', () => {
    expect(wooKeyIdFor('g1')).toBe(wooKeyIdFor('g1'))
    expect(wooKeyIdFor('g1')).not.toBe(wooKeyIdFor('g2'))
    expect(Number.isInteger(wooKeyIdFor('g1'))).toBe(true)
    expect(wooKeyIdFor('g1')).toBeGreaterThanOrEqual(0)
  })
})
