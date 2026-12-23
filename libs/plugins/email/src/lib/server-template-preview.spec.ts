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

/**
 * One template's preview for the native apps (AGL-4305).
 *
 * WHAT THIS FILE HAS TO CATCH:
 *
 *  1. **THE GATE.** A reader the console page refuses is refused here: no
 *     role on the site, or no "Manage data". Checked in both directions — a
 *     gate that admits everybody passes every test that only tries an admin.
 *  2. **THE SAME PICTURE.** The HTML is the send path's renderer over the
 *     template's version, with the site's reusable blocks grafted and merge
 *     tokens left standing.
 *  3. **THE TEXT FALLBACK.** A map with no nodes draws its text body through
 *     the send path's text synthesizer, and a design supersedes the text.
 */

const docs = new Map<string, Record<string, unknown>>()
let decoded: { uid: string } = { uid: 'uid-editor' }
let mockHoldsKey = true
const permissionAsks: Array<{ hostId: string; permission: string }> = []

function makeDocRef(path: string): any {
  return {
    id: path.split('/').pop(),
    path,
    get: async () => ({
      exists: docs.has(path),
      data: () => docs.get(path),
      get: (field: string) => (docs.get(path) ?? {})[field],
    }),
    collection: (name: string) => makeCollectionRef(`${path}/${name}`),
  }
}

function makeCollectionRef(path: string): any {
  return { doc: (id: string) => makeDocRef(`${path}/${id}`) }
}

jest.mock('@aglyn/tenant-data-admin', () => ({
  __esModule: true,
  firebaseAdmin: {
    app: () => ({
      auth: () => ({ verifyIdToken: async () => decoded }),
      firestore: () => ({
        collection: (name: string) => makeCollectionRef(name),
      }),
    }),
  },
  getOrgForHost: async () => ({ orgId: 'org-1' }),
  resolveOrgMembership: async (uid: string) => ({ member: { uid } }),
  memberHasPermissionOnHost: async (
    _orgId: string,
    hostId: string,
    _member: unknown,
    permission: string,
  ) => {
    permissionAsks.push({ hostId, permission })
    return mockHoldsKey
  },
}))

const registered: string[] = []
jest.mock('@aglyn/aglyn/server', () => ({
  registerPluginApiRoute: (route: string) => registered.push(route),
}))

import {
  EMAIL_TEMPLATE_PREVIEW_ROUTE,
  emailTemplatePreviewHandler,
  registerEmailTemplatePreviewApi,
  renderEmailPreview,
} from './server-template-preview'

const HOST = 'host-1'
const ROOT = '_@_'

const DESIGN = {
  [ROOT]: { $id: ROOT, componentId: 'div', nodes: ['hdr', 'body', 'prod'] },
  hdr: {
    $id: 'hdr',
    componentId: 'reusableInstance',
    parentId: ROOT,
    props: { refId: 'header-1', propValues: { title: 'Spring edition' } },
    nodes: [],
  },
  body: {
    $id: 'body',
    componentId: 'emailText',
    parentId: ROOT,
    props: { children: 'Hi {{contact.firstName}}, the sale is on.' },
  },
  prod: { $id: 'prod', componentId: 'emailProduct', parentId: ROOT, props: {} },
}

const HEADER = {
  rootId: 'hdrSec',
  props: [{ name: 'title', type: 'text', defaultValue: 'Acme news' }],
  nodes: {
    hdrSec: { $id: 'hdrSec', componentId: 'emailSection', nodes: ['hdrText'] },
    hdrText: {
      $id: 'hdrText',
      componentId: 'emailText',
      parentId: 'hdrSec',
      props: { children: 'Acme header: {{prop.title}}' },
    },
  },
}

interface Reply {
  status: number
  body: any
}

async function call(
  query: Record<string, string>,
  options: { method?: string; token?: string | null } = {},
): Promise<Reply> {
  const reply: Reply = { status: 200, body: null }
  const res: any = {
    status: (code: number) => {
      reply.status = code
      return res
    },
    json: (value: unknown) => {
      reply.body = value
      return res
    },
  }
  const token = options.token === undefined ? 'id-token' : options.token
  await emailTemplatePreviewHandler(
    {
      method: options.method ?? 'GET',
      headers: token ? { authorization: `Bearer ${token}` } : {},
      query,
      body: undefined,
    } as any,
    res,
  )
  return reply
}

const ask = { hostId: HOST, screenId: 'tpl-1' }

beforeEach(() => {
  docs.clear()
  permissionAsks.length = 0
  decoded = { uid: 'uid-editor' }
  mockHoldsKey = true
  docs.set(`hosts/${HOST}`, {
    memberRoles: { 'uid-editor': 'editor' },
    subdomain: 'acme',
  })
  docs.set(`hosts/${HOST}/screens/tpl-1`, {
    kind: 'email',
    versionId: 'v1',
    emailSubject: 'Spring sale',
    emailPreheader: 'Everything is on.',
  })
  docs.set(`hosts/${HOST}/screens/tpl-1/versions/v1`, { nodes: DESIGN })
  docs.set(`hosts/${HOST}/components/header-1`, HEADER)
})

describe('the request', () => {
  it('answers only GET', async () => {
    const reply = await call(ask, { method: 'POST' })
    expect(reply.status).toBe(405)
  })

  it('needs the site and the template', async () => {
    expect((await call({ hostId: HOST })).status).toBe(400)
  })

  it('needs a signed-in reader', async () => {
    expect((await call(ask, { token: null })).status).toBe(401)
  })
})

describe('the gate', () => {
  it('refuses somebody with no role on the site, naming the permission', async () => {
    decoded = { uid: 'uid-stranger' }
    const reply = await call(ask)
    expect(reply.status).toBe(403)
    expect(reply.body.permission).toBe('data.manage')
    expect(reply.body.html).toBeUndefined()
  })

  it('refuses a site member without "Manage data", asked for this site', async () => {
    mockHoldsKey = false
    const reply = await call(ask)
    expect(reply.status).toBe(403)
    expect(reply.body.reason).toBe('permission')
    expect(permissionAsks).toEqual([{ hostId: HOST, permission: 'data.manage' }])
  })

  it('admits a site member holding it', async () => {
    expect((await call(ask)).status).toBe(200)
  })
})

describe('the picture', () => {
  it('renders the template as the send does, header grafted, tokens standing', async () => {
    const reply = await call(ask)
    expect(reply.status).toBe(200)
    expect(reply.body.subject).toBe('Spring sale')
    expect(reply.body.html).toContain('Acme header: Spring edition')
    expect(reply.body.html).toContain('{{contact.firstName}}')
    expect(reply.body.productBlocks).toBe(1)
    expect(reply.body.componentsFailed).toBe(false)
  })

  it('says nothing is drawn for a template never saved', async () => {
    docs.set(`hosts/${HOST}/screens/tpl-1`, { kind: 'email' })
    const reply = await call(ask)
    expect(reply.status).toBe(200)
    expect(reply.body.html).toBeNull()
    expect(reply.body.subject).toBe('')
  })

  it('does not draw a page that is not an email template', async () => {
    docs.set(`hosts/${HOST}/screens/tpl-1`, { kind: 'page', versionId: 'v1' })
    expect((await call(ask)).status).toBe(404)
  })
})

describe('the text fallback', () => {
  it('draws a text-only message through the send path’s text synthesizer', () => {
    const html = renderEmailPreview({
      nodes: {},
      text: 'Hello <there>',
      subject: 'Note',
      theme: {},
      hostId: HOST,
    })
    expect(html).toContain('Hello &lt;there&gt;')
  })

  it('draws nothing for an empty message', () => {
    expect(renderEmailPreview({ nodes: {}, text: '  ', theme: {}, hostId: HOST })).toBeNull()
  })

  it('lets a design supersede the text', () => {
    const html = renderEmailPreview({
      nodes: { [ROOT]: DESIGN[ROOT], body: DESIGN.body },
      text: 'The plain body',
      theme: {},
      hostId: HOST,
    })
    expect(html).toContain('the sale is on')
    expect(html).not.toContain('The plain body')
  })
})

it('registers the route', () => {
  registerEmailTemplatePreviewApi()
  expect(registered).toEqual([EMAIL_TEMPLATE_PREVIEW_ROUTE])
  expect(EMAIL_TEMPLATE_PREVIEW_ROUTE).toBe('email/template-preview')
})
