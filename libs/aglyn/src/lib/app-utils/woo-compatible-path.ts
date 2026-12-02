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
 * THE PATHS A STORE ANSWERS LIKE WOOCOMMERCE.
 *
 * Apps that link stores only through their WooCommerce connector call a
 * store's `/wp-json/…` (or WordPress's plain-permalink form,
 * `/?rest_route=…`) and send its owner to `/wc-auth/v1/authorize`. The
 * tenant middleware hands those to the commerce plugin's WooCommerce route,
 * so both first segments are reserved: no page may be published at them.
 *
 * A leaf with no imports: the middleware's edge bundle takes it.
 *=========================================*/

/** First path segments the WooCommerce surface owns on every site. */
export const WOO_ROUTE_SEGMENTS: readonly string[] = ['wp-json', 'wc-auth']

/** Whether a request on a site's own domain is for its WooCommerce surface. */
export function isWooCompatiblePath(pathname: string, search: Pick<URLSearchParams, 'has'>): boolean {
  if (pathname === '/wp-json' || pathname.startsWith('/wp-json/') || pathname.startsWith('/wc-auth/')) return true
  return (pathname === '/' || pathname === '') && search.has('rest_route')
}
