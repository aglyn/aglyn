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
  ADS_TXT_KIND_HEADER,
  adsTxtFor,
  parseAdsTxtKind,
} from '@aglyn/aglyn/server'
import { visitorContentRefusal } from '@aglyn/tenant-data-admin'
import getHost from '../../../utils/get-host'

export const dynamic = 'force-dynamic'

/**
 * Per-host `/app-ads.txt` and `/ads.txt`: the authorized-seller lists an ad
 * network fetches from a site's root (`libs/aglyn/.../ads-txt.ts`).
 *
 * The middleware rewrites both public paths here, the way it rewrites
 * `robots.txt` to `/api/robots`, and names which file was asked for in
 * {@link ADS_TXT_KIND_HEADER}. The host and the file travel as HEADERS
 * because a rewrite target's query does not reach the handler (AGL-1501);
 * the query is read only as the fallback a direct call can use.
 *
 * A site with no text for the file answers 404, which is what an ad network
 * expects of a publisher that has no seller list, rather than an empty 200
 * that claims a list naming nobody.
 */
export async function GET(request: Request): Promise<Response> {
  const url = new URL(request.url)
  const tenantHost = String(
    request.headers.get('x-aglyn-tenant-host') ?? url.searchParams.get('host') ?? '',
  )
  const kind = parseAdsTxtKind(
    request.headers.get(ADS_TXT_KIND_HEADER) ?? url.searchParams.get('file'),
  )
  if (!tenantHost || !kind) return notFound()

  const { host, error } = await getHost({ host: tenantHost })
  if (error || !host) return notFound()
  /*
    A LOCKED SITE SELLS NOTHING THROUGH ITS OWN TAKEDOWN. The public paths of
    a locked host are already rewritten to `/api/locked`; this closes the
    direct `/api/ads-txt?host=` call too (AGL-2495), the way `/api/llms` does.
  */
  const down = await visitorContentRefusal({ hostId: host.$id })
  if (down) return down

  const body = adsTxtFor(host, kind)
  if (!body) return notFound()

  return new Response(body, {
    status: 200,
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      // As `robots.txt`: five minutes at the CDN, stale up to an hour while
      // it refreshes. An ad network re-crawls these files on a schedule of
      // days, so a pasted change showing within minutes is plenty.
      'Cache-Control': 's-maxage=300, stale-while-revalidate=3600',
    },
  })
}

function notFound(): Response {
  return new Response('Not found', {
    status: 404,
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      // Short, so a file pasted in the console after a crawler found nothing
      // is not hidden behind a cached 404 for long.
      'Cache-Control': 's-maxage=60',
    },
  })
}
